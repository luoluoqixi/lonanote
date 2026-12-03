import { test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("搜索结果点击零重渲染、折叠展开、替换及停止报告的 DOM 交互", () => {
  const result = spawnSync(
    process.execPath,
    ["test", fileURLToPath(new URL("./workspace_search_panel.fixture.tsx", import.meta.url))],
    { encoding: "utf8" },
  );
  if (result.status !== 0) throw new Error(result.stdout + result.stderr);
}, 30000);
