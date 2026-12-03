import { expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import React, { act } from "react";
import { createStore } from "zustand/vanilla";

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document, IS_REACT_ACT_ENVIRONMENT: true });
mock.module("react-native", () => ({ AppState: { addEventListener: () => ({ remove() {} }) } }));
mock.module("@/api/common/platform", () => ({ isWeb: () => true }));
const editor = createStore(() => ({
  documentsById: {} as Record<string, any>,
  documentIds: [] as string[],
}));
const explorer = createStore(() => ({ workspaces: {} as Record<string, any> }));
mock.module("@/stores/editor", () => ({ editorStore: editor }));
mock.module("@/stores/workspace/workspace_explorer_runtime", () => ({
  workspaceExplorerStore: explorer,
}));
const workspaceRevisions = createStore(() => ({ revisions: {} as Record<string, number> }));
mock.module("@/stores/workspace/workspace_state_revision_store", () => ({
  workspaceStateRevisionStore: workspaceRevisions,
}));
let starts = 0;
const requests: any[] = [];
const templates: Array<(parts: unknown[]) => void> = [];
mock.module("@/api/commands/workspace/workspace_search", () => ({
  workspaceSearch: {
    start: async (request: unknown) => {
      requests.push(request);
      return String(++starts);
    },
    next: async () => ({
      files: [],
      issues: [],
      scannedFiles: 1,
      skippedFiles: 0,
      done: true,
      truncated: false,
    }),
    cancel: async () => {},
  },
  compileReplacementTemplate: (workspaceId: string) => {
    expect(workspaceId).toBe("w");
    return new Promise((resolve) => templates.push(resolve));
  },
}));
const { createRoot } = await import("react-dom/client");
const { useWorkspaceSearch } = await import("../src/hooks/search/use_workspace_search");
const { useReplacementPreview } = await import("../src/hooks/search/use_replacement_preview");
const { searchStore } = await import("../src/stores/search/search_store");
const wait = async (ms: number) => {
  await act(async () => {
    await Bun.sleep(ms);
  });
};

test("搜索保留输入时的结果快照，编辑和焦点不重扫，刷新与查询变化才更新", async () => {
  searchStore.setState({ workspaceId: "w", query: "note" });
  let actions: ReturnType<typeof useWorkspaceSearch>;
  function Host() {
    const search = useWorkspaceSearch("w", true);
    actions = search;
    return <div>{search.query}</div>;
  }
  const root = createRoot(document.createElement("div"));
  try {
    await act(() => root.render(<Host />));
    await wait(240);
    expect(starts).toBe(1);
    const clean = {
      documentId: "d",
      ref: { kind: "workspaceFile", workspaceId: "w", filePath: "a.md" },
      loadState: "ready",
      draft: "note",
      savedText: "note",
      draftRevision: 1,
      savedRevision: 1,
      identityRevision: 0,
    };
    await act(() => editor.setState({ documentsById: { d: clean }, documentIds: ["d"] }));
    await act(() =>
      explorer.setState({
        workspaces: {
          w: { epoch: 1, directories: { "": { snapshot: { entries: [] }, stale: false } } },
        },
      }),
    );
    await act(() => searchStore.setState({ replacement: "new" }));
    await wait(450);
    expect(starts).toBe(1);
    await act(() =>
      editor.setState({
        documentsById: { d: { ...clean, draft: "note changed", draftRevision: 2 } },
      }),
    );
    await act(() => {
      workspaceRevisions.setState({ revisions: { w: 1 } });
      explorer.setState({
        workspaces: {
          w: { epoch: 2, directories: { "": { snapshot: { entries: [] }, stale: true } } },
        },
      });
      window.dispatchEvent(new win.Event("focus"));
    });
    await wait(240);
    await wait(240);
    expect(starts).toBe(1);
    await act(() => actions.refresh());
    await wait(240);
    expect(starts).toBe(2);
    expect(requests[1].drafts).toEqual([{ path: "a.md", text: "note changed", revision: 2 }]);
    await act(() => actions.setQuery("changed"));
    await wait(240);
    expect(starts).toBe(3);
    expect(requests[2].query).toBe("changed");
  } finally {
    await act(() => root.unmount());
  }
});

test("正则预览只接受当前模板响应，普通替换和空值不调用模板命令", async () => {
  function Host({ replacement, regex = true }: { replacement: string; regex?: boolean }) {
    const preview = useReplacementPreview("w", "(note)", true, regex, replacement, true);
    return <div>{preview.parts ? JSON.stringify(preview.parts) : "pending"}</div>;
  }
  const container = document.createElement("div"),
    root = createRoot(container);
  try {
    await act(() => root.render(<Host replacement="first" />));
    await wait(180);
    await act(() => root.render(<Host replacement="second" />));
    expect(container.textContent).toBe("pending");
    await wait(180);
    await act(async () => templates[1]([{ type: "literal", text: "second" }]));
    expect(container.textContent).toContain("second");
    await act(async () => templates[0]([{ type: "literal", text: "first" }]));
    expect(container.textContent).toContain("second");
    expect(container.textContent).not.toContain("first");
    await act(() => root.render(<Host replacement="$1" regex={false} />));
    expect(container.textContent).toContain("$1");
    await act(() => root.render(<Host replacement="" regex={false} />));
    expect(container.textContent).toBe('[{"type":"literal","text":""}]');
    expect(templates.length).toBe(2);
  } finally {
    await act(() => root.unmount());
  }
});
