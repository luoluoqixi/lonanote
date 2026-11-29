import { expect, test } from "bun:test";

import { editorCommandCoordinator } from "../src/components/editor/controllers/editor_command_coordinator";
import { registerEditorMenuInvalidation, retainEditorMenuCaret } from "../src/components/editor/controllers/editor_menu_lifecycle";
import { executeEditorMenuAction } from "../src/components/editor/desktop/editor_menu_actions";
import { editorStore } from "../src/stores/editor/editor_store";

test("重叠菜单只保留一个光标，切走后清除且旧菜单不能影响新菜单", () => {
  const first = editorStore.getState().openEditor({ kind: "untitled" });
  const second = editorStore.getState().openEditor({ kind: "untitled" });
  editorStore.getState().setEditorBridgeState(first.editorId, "ready");
  editorStore.getState().setDocumentEditOwner(first.documentId, first.editorId);
  editorStore.getState().setActiveEditor(first.editorId);
  const visibility: boolean[] = [];
  const stop = editorCommandCoordinator.registerProvider(first.editorId, async (command) => {
    if (command.type === "editor.menuCaret") visibility.push(command.visible);
    return { applied: true, stateRevision: 0 };
  });
  try {
    const releaseFirst = retainEditorMenuCaret();
    const releaseSecond = retainEditorMenuCaret();
    releaseFirst?.();
    expect(visibility).toEqual([true]);
    editorStore.getState().setActiveEditor(second.editorId);
    expect(visibility).toEqual([true, false]);
    editorStore.getState().setActiveEditor(first.editorId);
    const releaseNext = retainEditorMenuCaret();
    releaseSecond?.();
    expect(visibility).toEqual([true, false, true]);
    releaseNext?.();
    expect(visibility).toEqual([true, false, true, false]);
  } finally {
    stop();
  }
});

test("粘贴等待期间切换标签再切回，旧菜单保持失效", async () => {
  const first = editorStore.getState().openEditor({ kind: "untitled" });
  const second = editorStore.getState().openEditor({ kind: "untitled" });
  editorStore.getState().setActiveEditor(first.editorId);
  let valid = true;
  const stop = registerEditorMenuInvalidation(first.editorId, () => {
    valid = false;
  });
  const commands: unknown[] = [];
  let resolveRead!: (text: string) => void;
  const pending = executeEditorMenuAction("paste", {
    text: "",
    isCurrent: () => valid && editorStore.getState().activeEditorId === first.editorId,
    execute: async (command) => {
      commands.push(command);
    },
    clipboard: {
      readText: () =>
        new Promise<string>((resolve) => {
          resolveRead = resolve;
        }),
      writeText: async () => {},
    },
  });
  editorStore.getState().setActiveEditor(second.editorId);
  editorStore.getState().setActiveEditor(first.editorId);
  resolveRead("迟到内容");
  await pending;
  stop();
  expect(valid).toBe(false);
  expect(commands).toEqual([]);
});
