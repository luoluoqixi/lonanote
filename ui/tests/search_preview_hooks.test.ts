import { test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("正则替换预览遵循工作区授权请求契约", () => {
  const result = spawnSync(
    process.execPath,
    ["test", fileURLToPath(new URL("./search_preview_api.fixture.ts", import.meta.url))],
    { encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
}, 30000);

test("搜索快照刷新与替换预览的 hook 集成回归", () => {
  const result = spawnSync(
    process.execPath,
    ["test", fileURLToPath(new URL("./search_preview_hooks.fixture.tsx", import.meta.url))],
    { encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
}, 30000);
