import { expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import React, { act } from "react";

test("Web 搜索输入支持重复选中、组合输入和键盘定位", async () => {
  const win = new Window();
  for (const key of ["window", "document", "HTMLElement", "Node", "Event", "KeyboardEvent"]) {
    Object.defineProperty(globalThis, key, {
      configurable: true,
      writable: true,
      value: key === "window" ? win : win[key],
    });
  }
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = await import("react-dom/client");
  const { SearchInput } = await import("../src/components/search/search_input.web");
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const events: (string | boolean)[] = [];
  const props = {
    active: true,
    disabled: false,
    value: "笔记",
    onChange: () => {},
    onComposing: (v: boolean) => events.push(v),
    onNavigate: (key: string) => events.push(key),
    onSubmit: () => events.push("submit"),
    foreground: "black",
    border: "gray",
  };
  try {
    await act(() => root.render(<SearchInput {...props} focusRevision={1} />));
    const input = container.querySelector("input")!;
    input.setSelectionRange(2, 2);
    await act(() => root.render(<SearchInput {...props} focusRevision={2} />));
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 2]);
    input.dispatchEvent(new win.CompositionEvent("compositionstart", { bubbles: true }));
    input.dispatchEvent(
      new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true, isComposing: true }),
    );
    input.dispatchEvent(new win.CompositionEvent("compositionend", { bubbles: true }));
    const selectionKey = new win.KeyboardEvent("keydown", {
      key: "ArrowUp",
      shiftKey: true,
      bubbles: true,
      cancelable: true,
    });
    input.dispatchEvent(selectionKey);
    expect(selectionKey.defaultPrevented).toBe(false);
    input.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    input.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    input.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(events).toEqual([true, false, "ArrowDown", "ArrowUp", "submit"]);
  } finally {
    await act(() => root.unmount());
    container.remove();
  }
});

test("原生搜索不订阅前台事件，只有显式刷新更新搜索代次", async () => {
  mock.module("@/api/common/platform", () => ({ isWeb: () => false }));
  let notify: ((status: string) => void) | undefined;
  mock.module("react-native", () => ({
    Platform: { OS: "android" },
    AppState: {
      addEventListener: (_event: string, listener: (status: string) => void) => {
        notify = listener;
        return {
          remove: () => {
            notify = undefined;
          },
        };
      },
    },
  }));
  const { createStore } = await import("zustand/vanilla");
  mock.module("@/api/commands/workspace/workspace_search", () => ({ workspaceSearch: {} }));
  mock.module("@/stores/editor", () => ({
    editorStore: createStore(() => ({ documentsById: {}, documentIds: [] })),
  }));
  mock.module("@/stores/workspace/workspace_explorer_runtime", () => ({
    workspaceExplorerStore: createStore(() => ({ workspaces: {} })),
  }));
  mock.module("@/stores/workspace/workspace_state_revision_store", () => ({
    workspaceStateRevisionStore: createStore(() => ({ revisions: {} })),
  }));
  const { useWorkspaceSearch } = await import("../src/hooks/search/use_workspace_search");
  const { searchStore } = await import("../src/stores/search/search_store");
  let actions: ReturnType<typeof useWorkspaceSearch>;
  function Screen({ active }: { active: boolean }) {
    actions = useWorkspaceSearch("A", active);
    return null;
  }
  const { createRoot } = await import("react-dom/client");
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Screen active />));
    const revision = searchStore.getState().refreshRevision;
    expect(notify).toBeUndefined();
    await act(() => actions.refresh());
    expect(searchStore.getState().refreshRevision).toBe(revision + 1);
    await act(() => root.render(<Screen active={false} />));
    expect(notify).toBeUndefined();
  } finally {
    await act(() => root.unmount());
  }
});
