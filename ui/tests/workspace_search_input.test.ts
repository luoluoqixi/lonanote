import { expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("隔离验证搜索输入框和原生搜索快照刷新", () => {
  const result = spawnSync(
    process.execPath,
    ["test", fileURLToPath(new URL("./workspace_search_input.fixture.tsx", import.meta.url))],
    { encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
  expect(result.status).toBe(0);
}, 30000);
