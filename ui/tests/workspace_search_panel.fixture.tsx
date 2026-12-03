import { expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import React, { act, useState } from "react";

import type { SearchFileResult } from "../src/api/commands/workspace/workspace_search";

const win = new Window();
for (const key of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "Element",
  "Node",
  "Event",
  "KeyboardEvent",
  "MouseEvent",
  "ShadowRoot",
  "SVGElement",
  "CSSRuleList",
  "MutationObserver",
])
  Object.defineProperty(globalThis, key, {
    configurable: true,
    writable: true,
    value: key === "window" ? win : win[key],
  });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
mock.module("lucide-react-native", () =>
  Object.fromEntries(
    [
      "ChevronDown",
      "ChevronRight",
      "ChevronsDownUp",
      "ChevronsUpDown",
      "ReplaceAll",
      "RotateCw",
      "Square",
    ].map((name) => [name, () => null]),
  ),
);
const RN = await import("react-native-web");
const textRenders: Record<string, number> = {};
let panelRenders = 0;
let listRenders = 0;
mock.module("react-native", () => ({
  ...RN,
  FlatList: ({ data, renderItem }: any) => {
    listRenders++;
    return (
      <div>
        {data.map((item: any, index: number) => (
          <React.Fragment key={item.key}>{renderItem({ item, index })}</React.Fragment>
        ))}
      </div>
    );
  },
}));
mock.module("rn-ui-kit", () => ({
  Text: (props: any) => {
    if (typeof props.children === "string")
      textRenders[props.children] = (textRenders[props.children] ?? 0) + 1;
    return <RN.Text {...props} />;
  },
  Button: ({ children, onPress, isDisabled }: any) => (
    <button disabled={isDisabled} onClick={onPress}>
      {children}
    </button>
  ),
  Tooltip: ({ children }: any) => children,
  useTextFontFamily: () => undefined,
  useUiTheme: () => ({
    background: "#202020",
    foreground: "#dddddd",
    muted: "#888888",
    border: "#444444",
    surface: "#262626",
    accent: "#80c0ff",
    accent03: "#333333",
    danger: "#ffaaaa",
  }),
}));
mock.module(
  "../src/components/search/search_input",
  () => import("../src/components/search/search_input.web"),
);
const replacementPrepares: unknown[] = [];
const regexValues: boolean[] = [];
const navigations: string[] = [];
let navigationError: string | null = null;
const navigate = async (_workspaceId: string, path: string) => {
  navigations.push(path);
  if (navigationError) throw new Error(navigationError);
};
let searchFiles: SearchFileResult[] = [];
let replacementState: any = {
  status: "stopped",
  files: [{ path: "a.md" }],
  issues: [],
  totalMatches: 200,
  appliedFiles: 1,
  appliedMatches: 20,
  conflictFiles: 2,
  failedFiles: 3,
  notExecutedFiles: 4,
};
mock.module("@/hooks/search/use_workspace_replace", () => ({
  useWorkspaceReplace: () => ({
    ...replacementState,
    clear: () => {},
    stop: () => {},
    prepare: async (targets: unknown = []) => {
      replacementPrepares.push(targets);
    },
    apply: async () => {},
  }),
}));
mock.module("@/hooks/search/use_search_result_navigation", () => ({
  useSearchResultNavigation: () => navigate,
}));
mock.module("@/api/commands/workspace/workspace_search", () => ({
  compileReplacementTemplate: async () => [],
}));
mock.module("@/hooks/search/use_workspace_search", () => ({
  useWorkspaceSearch: () => {
    panelRenders++;
    const [query, setQuery] = useState("note"),
      [replacement, setReplacement] = useState("new"),
      [useRegex, setUseRegex] = useState(false);
    return {
      query,
      replacement,
      useRegex,
      caseSensitive: false,
      inputRevision: 0,
      focusRevision: 0,
      files: searchFiles,
      issues: [],
      status: "stopped",
      scannedFiles: 1,
      truncated: true,
      setQuery,
      setReplacement,
      setUseRegex: (value: boolean) => {
        regexValues.push(value);
        setUseRegex(value);
      },
      setCaseSensitive: () => {},
      setComposing: () => {},
      stop: () => {},
      stopDocuments: () => {},
      refresh: () => {},
    };
  },
}));
const { createRoot } = await import("react-dom/client");
const { WorkspaceSearchPanel } = await import("../src/components/search/workspace_search_panel");
const { WorkspaceSearchResults } =
  await import("../src/components/search/workspace_search_results");
const { createSearchRowSelection } = await import("../src/hooks/search/use_search_row_selection");

test("跨行匹配在一行内完整展示删除与插入预览，空替换仅删除", async () => {
  const match = {
    from: 0,
    to: 7,
    lineNumber: 1,
    matchedText: "foo\nbar",
    preview: "foo\nbar",
    previewStartsLine: true,
    previewEndsLine: true,
    ranges: [{ from: 0, to: 7 }],
  };
  const file: SearchFileResult = {
    path: "a.md",
    matches: [match],
    fileNameRanges: [],
    contentVersion: "v1",
    draftRevision: null,
    truncated: false,
  };
  const rows = [{ key: "a.md:0", file, match }];
  const selection = createSearchRowSelection();
  const container = document.createElement("div"),
    root = createRoot(container);
  const ref = React.createRef<any>();
  try {
    await act(() =>
      root.render(
        <WorkspaceSearchResults
          rows={rows}
          selection={selection}
          parts={[{ type: "literal", text: "baz\nend" }]}
          onActivate={() => {}}
          listRef={ref}
          done
        />,
      ),
    );
    expect(container.textContent).toContain("foo↵barbaz↵end");
    expect(container.textContent).not.toContain("foo\nbar");
    await act(() =>
      root.render(
        <WorkspaceSearchResults
          rows={rows}
          selection={selection}
          parts={[{ type: "literal", text: "" }]}
          onActivate={() => {}}
          listRef={ref}
          done
        />,
      ),
    );
    expect(container.textContent).toContain("foo↵bar");
    expect(container.textContent).not.toContain("baz");
  } finally {
    await act(() => root.unmount());
  }
});
test("面板移除批量清空入口，保留替换、正则与停止报告", async () => {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const click = async (label: string) => {
    const button = container.querySelector('[aria-label="' + label + '"]')!;
    expect(button).toBeTruthy();
    await act(() => button.dispatchEvent(new win.MouseEvent("click", { bubbles: true })));
  };
  try {
    await act(() => root.render(<WorkspaceSearchPanel workspaceId="ws" />));
    expect(container.querySelectorAll('[aria-label="清空全部输入与结果"]').length).toBe(0);
    expect(container.textContent).toContain("已停止");
    expect(container.textContent).toContain("失败 3");
    expect(container.textContent).toContain("未执行 4");
    await click("展开替换");
    expect(container.querySelector<HTMLInputElement>('[aria-label="替换内容"]')!.value).toBe("new");
    const replaceAll = container.querySelector('[aria-label="全部替换"]');
    expect(replaceAll).toBeTruthy();
    expect(replaceAll!.textContent).toBe("");
    expect(container.textContent).not.toContain("预览全部替换");
    expect(container.textContent).toContain("0 个文件中有 0 个结果");
    expect(container.textContent).not.toContain("搜索仅展示部分结果");
    expect(container.textContent).not.toContain("已扫描");
    expect(container.textContent).not.toContain("处正文匹配");
    await click("全部替换");
    expect(replacementPrepares).toEqual([[]]);
    await click("使用正则表达式（Rust regex）");
    expect(regexValues).toEqual([true]);
    expect(container.querySelector<HTMLInputElement>('[aria-label="搜索工作区笔记"]')!.value).toBe(
      "note",
    );
    expect(container.querySelector<HTMLInputElement>('[aria-label="替换内容"]')!.value).toBe("new");
  } finally {
    await act(() => root.unmount());
    container.remove();
  }
});

test("全部折叠后再次点击展开全部，部分折叠时先折叠剩余结果", async () => {
  searchFiles = ["alpha", "beta"].map((name) => ({
    path: name + ".md",
    fileNameRanges: [],
    contentVersion: "v1",
    draftRevision: null,
    truncated: false,
    matches: [
      {
        from: name.length + 1,
        to: name.length + 5,
        lineNumber: 1,
        matchedText: "note",
        preview: name + " note",
        previewStartsLine: true,
        previewEndsLine: true,
        ranges: [{ from: name.length + 1, to: name.length + 5 }],
      },
    ],
  }));
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  const click = async (label: string) => {
    const button = container.querySelector('[aria-label="' + label + '"]');
    expect(Boolean(button)).toBe(true);
    await act(async () => {
      button!.dispatchEvent(new win.MouseEvent("click", { bubbles: true }));
    });
  };
  const expectMatches = (count: number) => {
    expect(container.querySelectorAll('[aria-label*=" 第 1 行："]').length).toBe(count);
  };
  let unselectedBackground = "";
  let unselectedBorder = "";
  const expectSelected = (label: string) => {
    const row = container.querySelector<HTMLElement>('[aria-label="' + label + '"]')!;
    expect(row.getAttribute("aria-selected")).toBe("true");
    expect(container.querySelectorAll('[aria-selected="true"]').length).toBe(1);
    expect(row.style.backgroundColor).not.toBe("");
    expect(row.style.backgroundColor).not.toBe(unselectedBackground);
    expect(row.style.borderColor).not.toBe("");
    expect(row.style.borderColor).not.toBe(unselectedBorder);
  };
  try {
    await act(() => root.render(<WorkspaceSearchPanel workspaceId="ws" />));
    expectMatches(2);
    const initial = container.querySelector<HTMLElement>(
      '[aria-label="alpha.md 第 1 行：alpha note"]',
    )!;
    unselectedBackground = initial.style.backgroundColor;
    unselectedBorder = initial.style.borderColor;
    expect(container.textContent).toContain("2 个文件中有 2 个结果");
    await click("alpha.md");
    expectMatches(1);
    expectSelected("alpha.md");
    expect(navigations).toEqual([]);
    await click("alpha.md");
    expectMatches(2);
    await click("展开替换");
    expect(container.querySelectorAll('[aria-label^="预览替换"]').length).toBe(0);
    expect(container.textContent).not.toContain("替换预览：");
    expect(container.textContent).toContain("new");
    const queryInput = container.querySelector<HTMLInputElement>('[aria-label="搜索工作区笔记"]')!;
    await act(() => queryInput.focus());
    const beforeClicks = { panel: panelRenders, list: listRenders, text: { ...textRenders } };
    await act(() => queryInput.blur());
    await click("alpha.md 第 1 行：alpha note");
    expectSelected("alpha.md 第 1 行：alpha note");
    expect(navigations).toEqual(["alpha.md"]);
    expectMatches(2);
    await click("beta.md 第 1 行：beta note");
    expectSelected("beta.md 第 1 行：beta note");
    expect(
      container
        .querySelector('[aria-label="alpha.md 第 1 行：alpha note"]')!
        .getAttribute("aria-selected"),
    ).toBe("false");
    const unselected = container.querySelector<HTMLElement>(
      '[aria-label="alpha.md 第 1 行：alpha note"]',
    )!;
    expect(unselected.style.backgroundColor).toBe(unselectedBackground);
    expect(unselected.style.borderColor).toBe(unselectedBorder);
    await act(() =>
      queryInput.dispatchEvent(new win.KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true })),
    );
    expectSelected("beta.md");
    await act(() =>
      queryInput.dispatchEvent(
        new win.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }),
      ),
    );
    expectSelected("beta.md 第 1 行：beta note");
    expect(panelRenders).toBe(beforeClicks.panel);
    expect(listRenders).toBe(beforeClicks.list);
    for (const text of ["alpha.md", "beta.md", "note", "new"])
      expect(textRenders[text]).toBe(beforeClicks.text[text]);
    const replacementInput = container.querySelector<HTMLInputElement>('[aria-label="替换内容"]')!;
    await act(() => replacementInput.focus());
    await act(() => replacementInput.blur());
    expect(panelRenders).toBe(beforeClicks.panel);
    expect(listRenders).toBe(beforeClicks.list);
    await click("alpha.md");
    await act(() =>
      queryInput.dispatchEvent(new win.KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
    );
    expect(navigations).toEqual(["alpha.md", "beta.md", "beta.md"]);
    await click("alpha.md");
    await click("折叠全部结果");
    expectMatches(0);
    expect(container.textContent).toContain("alpha.md");
    expect(container.textContent).toContain("beta.md");
    await click("展开全部结果");
    expectMatches(2);
    await click("alpha.md");
    expectMatches(1);
    await click("折叠全部结果");
    expectMatches(0);
    await click("展开全部结果");
    expectMatches(2);
    const beforeError = { panel: panelRenders, list: listRenders };
    navigationError = "笔记已变化，请刷新搜索";
    await click("alpha.md 第 1 行：alpha note");
    expect(container.textContent).toContain(navigationError);
    expect(panelRenders).toBe(beforeError.panel);
    expect(listRenders).toBe(beforeError.list);
    navigationError = null;
    await click("beta.md 第 1 行：beta note");
    expect(container.textContent).not.toContain("笔记已变化，请刷新搜索");
    expect(panelRenders).toBe(beforeError.panel);
    expect(listRenders).toBe(beforeError.list);
    await click("使用正则表达式（Rust regex）");
    expect(container.querySelectorAll('[aria-selected="true"]').length).toBe(0);
    searchFiles = [];
    await act(() => root.render(<WorkspaceSearchPanel workspaceId="empty-ws" />));
    expect(
      container.querySelector('[aria-label="折叠全部结果"]')!.getAttribute("aria-disabled"),
    ).toBe("true");
  } finally {
    navigationError = null;
    searchFiles = [];
    await act(() => root.unmount());
    container.remove();
  }
});
