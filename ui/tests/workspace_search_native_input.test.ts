import { test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("原生搜索输入只提交系统键盘确认的查询", () => {
  const result = spawnSync(
    process.execPath,
    [
      "test",
      fileURLToPath(new URL("./workspace_search_native_input.fixture.tsx", import.meta.url)),
    ],
    { encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
});
