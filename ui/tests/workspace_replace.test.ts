import { expect, test } from "bun:test";

import { decodeReplacementError } from "../src/api/common/search_replace_error";
import { createReplacementController } from "../src/stores/search/replacement_controller";

const request = {
  workspaceId: "ws",
  query: "a",
  replacement: "b",
  caseSensitive: true,
  useRegex: false,
  drafts: [],
  targets: [],
};
const files = ["a.md", "b.md"].map((path) => ({
  path,
  count: 31,
  before: "a",
  after: "b",
  contentVersion: "hash",
  draftRevision: null,
}));
const batch = {
  files,
  issues: [],
  scannedFiles: 2,
  totalFiles: 2,
  totalMatches: 62,
  done: true,
  complete: true,
};
function fixture() {
  const updates: any[] = [],
    applied: string[] = [],
    cancelled: string[] = [];
  const transport = {
    start: async () => "plan",
    next: async () => batch,
    document: async () => ({ text: "b", contentVersion: "hash", draftRevision: null }),
    apply: async () => {},
    cancel: async (_w: string, id: string) => {
      cancelled.push(id);
    },
  };
  const controller = createReplacementController(
    transport,
    async (_w, _id, file) => {
      applied.push(file.path);
    },
    (state) => updates.push(state),
  );
  return { controller, updates, applied, cancelled, transport };
}
test("替换必须完整准备后显式应用，不受搜索显示上限影响", async () => {
  const f = fixture();
  await f.controller.prepare(request);
  expect(f.applied).toEqual([]);
  expect(f.updates.at(-1)).toMatchObject({ status: "ready", totalMatches: 62 });
  await f.controller.apply();
  expect(f.applied).toEqual(["a.md", "b.md"]);
  expect(f.updates.at(-1)).toMatchObject({ status: "done", appliedFiles: 2, appliedMatches: 62 });
});
test("清空使迟到的替换准备响应失效并取消服务端任务", async () => {
  const f = fixture();
  let resolve!: (id: string) => void;
  f.transport.start = () =>
    new Promise((done) => {
      resolve = done;
    });
  const preparing = f.controller.prepare(request);
  f.controller.clear();
  resolve("late");
  await preparing;
  expect(f.cancelled).toContain("late");
  expect(f.updates.at(-1)).toMatchObject({ status: "idle", files: [] });
});
test("准备不完整时不能执行任何替换", async () => {
  const f = fixture();
  f.transport.next = async () => ({ ...batch, complete: false });
  await f.controller.prepare(request);
  await f.controller.apply();
  expect(f.applied).toEqual([]);
  expect(f.updates.at(-1).status).toBe("error");
});

test("停止保留在途文件的最终成功数，清空则不恢复任何旧报告", async () => {
  for (const clear of [false, true]) {
    const updates: any[] = [];
    let finish!: () => void;
    const controller = createReplacementController(
      fixture().transport,
      async () =>
        new Promise<void>((done) => {
          finish = done;
        }),
      (state) => updates.push(state),
    );
    await controller.prepare(request);
    const applying = controller.apply();
    if (clear) controller.clear();
    else controller.stop();
    finish();
    await applying;
    expect(updates.at(-1)).toMatchObject(
      clear
        ? { status: "idle", appliedFiles: 0 }
        : { status: "stopped", appliedFiles: 1, notExecutedFiles: 1 },
    );
  }
});
test("失败总数不受最多100条错误详情的展示限制", async () => {
  const f = fixture();
  const many = Array.from({ length: 150 }, (_, i) => ({ ...files[0], path: i + ".md" }));
  f.transport.next = async () => ({ ...batch, files: many, totalFiles: 150, totalMatches: 4650 });
  const updates: any[] = [];
  const controller = createReplacementController(
    f.transport,
    async () => {
      throw new Error("磁盘写入失败");
    },
    (state) => updates.push(state),
  );
  await controller.prepare(request);
  await controller.apply();
  expect(updates.at(-1)).toMatchObject({ status: "done", failedFiles: 150, notExecutedFiles: 0 });
  expect(updates.at(-1).issues.length).toBe(100);
});

test("Core 和 Tauri 标记的真实版本冲突计为冲突，不混入写入失败", async () => {
  const updates: any[] = [];
  const controller = createReplacementController(
    fixture().transport,
    async () => {
      throw decodeReplacementError("invoke failed: SEARCH_REPLACE_CONFLICT:笔记已在外部修改");
    },
    (state) => updates.push(state),
  );
  await controller.prepare(request);
  await controller.apply();
  expect(updates.at(-1)).toMatchObject({
    status: "done",
    conflictFiles: 2,
    failedFiles: 0,
    notExecutedFiles: 0,
  });
  expect(updates.at(-1).issues[0].message).toBe("笔记已在外部修改");
});
