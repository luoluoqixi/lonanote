import { expect, test } from "bun:test";

import { isEditorCommand } from "../assets/editor/src/bridge/protocol";
import { getViewShortcutAction } from "../assets/editor/src/bridge/view_shortcuts";
import { resolveSearchMatchRange } from "../assets/editor/src/core/search_navigation";
import {
  consumeSearchNavigation,
  queueSearchNavigation,
} from "../src/components/editor/controllers/search_navigation";
import { createWorkspaceSearchController } from "../src/stores/search/search_controller";
import { requestSearchFocus, subscribeSearchFocus } from "../src/stores/search/search_store";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

test("清空全部输入立即取消任务并清除结果，迟到批次不能恢复", async () => {
  const next = deferred<any>();
  const updates: any[] = [];
  const cancelled: string[] = [];
  const controller = createWorkspaceSearchController(
    {
      start: async () => "running",
      next: async () => next.promise,
      cancel: async (_workspaceId, id) => {
        cancelled.push(id);
      },
    },
    (update) => updates.push(update),
  );
  const running = controller.run({
    workspaceId: "a",
    query: "note",
    caseSensitive: false,
    drafts: [],
  });
  await new Promise((resolve) => setTimeout(resolve, 0));
  controller.clear();
  next.resolve({ files: [{ path: "late.md" }], done: true });
  await running;
  expect(cancelled).toEqual(["running"]);
  expect(updates.at(-1)).toMatchObject({ status: "idle", files: [], skippedFiles: 0 });
});

test("迟到 start 必须取消，不恢复已清空查询的结果", async () => {
  const start = deferred<string>();
  const cancelled: string[] = [];
  const updates: { status?: string }[] = [];
  const controller = createWorkspaceSearchController(
    {
      start: async () => start.promise,
      next: async () => {
        throw new Error("旧任务不能拉取结果");
      },
      cancel: async (_workspaceId, id) => {
        cancelled.push(id);
      },
    },
    (state) => updates.push(state),
  );
  const running = controller.run({
    workspaceId: "a",
    query: "笔记",
    caseSensitive: false,
    drafts: [],
  });
  await Promise.resolve();
  controller.stop();
  start.resolve("old");
  await running;
  expect(cancelled).toEqual(["old"]);
  expect(updates.at(-1)?.status).toBe("stopped");
});

test("工作区切换后迟到 next 不得覆盖新任务", async () => {
  const next = deferred<any>();
  const received: any[] = [];
  const cancelled: string[] = [];
  const controller = createWorkspaceSearchController(
    {
      start: async (args) => args.workspaceId,
      next: async (workspaceId) =>
        workspaceId === "a"
          ? next.promise
          : {
              files: [],
              issues: [],
              scannedFiles: 2,
              skippedFiles: 0,
              done: true,
              truncated: false,
            },
      cancel: async (_workspaceId, id) => {
        cancelled.push(id);
      },
    },
    (state) => received.push(state),
  );
  const old = controller.run({ workspaceId: "a", query: "旧", caseSensitive: false, drafts: [] });
  await new Promise((r) => setTimeout(r, 0));
  await controller.run({ workspaceId: "b", query: "新", caseSensitive: false, drafts: [] });
  next.resolve({ files: [{ path: "旧.md" }], issues: [], done: true });
  await old;
  expect(received.at(-1).status).toBe("done");
  expect(received.some((update) => update.files?.some((file: any) => file.path === "旧.md"))).toBe(
    false,
  );
  expect(cancelled).toContain("a");
});

test("结果定位验证 UTF-16 文本与上下文，插入前缀后重定位，删除后拒绝", () => {
  const match = {
    from: 5,
    to: 7,
    matchedText: "笔记",
    preview: "😀笔记内容",
    previewStartsLine: true,
    previewEndsLine: true,
    ranges: [{ from: 2, to: 4 }],
  };
  expect(resolveSearchMatchRange("标题\n😀笔记内容", match)).toEqual({ from: 5, to: 7 });
  expect(resolveSearchMatchRange("新增\n标题\n😀笔记内容", match)).toEqual({ from: 8, to: 10 });
  expect(resolveSearchMatchRange("标题\n😀其他内容", match)).toBeNull();
});

test("全局搜索快捷键按平台识别，避免输入法与重复执行", () => {
  const event = {
    key: "F",
    ctrlKey: true,
    metaKey: false,
    shiftKey: true,
    altKey: false,
    repeat: false,
    isComposing: false,
  };
  expect(getViewShortcutAction(event, "windows")).toBe("openWorkspaceSearch");
  expect(getViewShortcutAction({ ...event, ctrlKey: false, metaKey: true }, "macos")).toBe(
    "openWorkspaceSearch",
  );
  expect(getViewShortcutAction({ ...event, isComposing: true }, "windows")).toBeNull();
  expect(getViewShortcutAction({ ...event, shiftKey: false }, "windows")).toBeNull();
  expect(getViewShortcutAction({ ...event, repeat: true }, "windows")).toBeNull();
});

test("搜索定位拒绝空预览与非整数范围，避免空串遍历和错位", () => {
  const target = {
    from: 0,
    to: 1,
    matchedText: "a",
    preview: "",
    previewStartsLine: true,
    previewEndsLine: true,
    ranges: [{ from: 0, to: 0 }],
  };
  expect(isEditorCommand({ type: "navigation.revealSearchMatch", target })).toBe(false);
  expect(resolveSearchMatchRange("abc", target)).toBeNull();
});

test("正则零长度命中可定位行首和空文件，跨行结果保持完整范围", () => {
  const empty = {
    from: 0,
    to: 0,
    matchedText: "",
    preview: "",
    previewStartsLine: true,
    previewEndsLine: true,
    ranges: [{ from: 0, to: 0 }],
  };
  expect(isEditorCommand({ type: "navigation.revealSearchMatch", target: empty })).toBe(true);
  expect(resolveSearchMatchRange("", empty)).toEqual({ from: 0, to: 0 });
  const start = { ...empty, preview: "note" };
  expect(resolveSearchMatchRange("note", start)).toEqual({ from: 0, to: 0 });
  const multiline = {
    ...empty,
    to: 6,
    matchedText: "ab\n😀c",
    preview: "ab\n😀c",
    ranges: [{ from: 0, to: 6 }],
  };
  expect(resolveSearchMatchRange("ab\n😀c", multiline)).toEqual({ from: 0, to: 6 });
});

const lineMatch = {
  from: 0,
  to: 3,
  preview: "cat",
  matchedText: "cat",
  ranges: [{ from: 0, to: 3 }],
  previewStartsLine: true,
  previewEndsLine: true,
};
test("辅助窗口与菜单发出的聚焦请求可由移动壳消费，卸载后不再导航", () => {
  let count = 0;
  const stop = subscribeSearchFocus(() => count++);
  requestSearchFocus();
  requestSearchFocus();
  stop();
  requestSearchFocus();
  expect(count).toBe(2);
});
test("原整行被删除后不定位到其他行内部，长行截断仍可重定位", () => {
  expect(resolveSearchMatchRange("scatter", lineMatch)).toBeNull();
  expect(resolveSearchMatchRange("cathedral", lineMatch)).toBeNull();
  expect(
    resolveSearchMatchRange("scatter", {
      ...lineMatch,
      previewStartsLine: false,
      previewEndsLine: false,
    }),
  ).toEqual({ from: 1, to: 4 });
});
test("搜索定位等待目标 surface 完成修订同步", async () => {
  const ack = deferred<void>();
  const executed: string[] = [];
  const result = queueSearchNavigation("e", lineMatch);
  const consuming = consumeSearchNavigation(
    "e",
    async () => {
      executed.push("reveal");
      return { applied: true };
    },
    () => ack.promise,
  );
  await Promise.resolve();
  expect(executed).toEqual([]);
  ack.resolve();
  await Promise.all([consuming, result]);
  expect(executed).toEqual(["reveal"]);
});
test("空查询清除上一轮跳过文件和截断提示", async () => {
  const state = { skippedFiles: 2, truncated: true };
  const controller = createWorkspaceSearchController({} as never, (update) =>
    Object.assign(state, update),
  );
  await controller.run({ workspaceId: "a", query: "", caseSensitive: false, drafts: [] });
  expect(state).toMatchObject({ skippedFiles: 0, truncated: false, status: "idle" });
});
