import { expect, mock, test } from "bun:test";

const calls: Array<{ command: string; args: unknown }> = [];
mock.module("@/api/commands/workspace/invoke_workspace", () => ({
  invokeWorkspaceResult: async (command: string, args: unknown) => {
    calls.push({ command, args });
    return [];
  },
  invokeWorkspaceUnit: async () => {},
}));
const { compileReplacementTemplate } =
  await import("../src/api/commands/workspace/workspace_search");

test("正则预览请求携带工作区身份，以通过桌面 owner 授权", async () => {
  await compileReplacementTemplate("w", "(note)", true, "$1");
  expect(calls).toEqual([
    {
      command: "workspace.search.replace.template",
      args: {
        workspaceId: "w",
        query: "(note)",
        caseSensitive: true,
        useRegex: true,
        replacement: "$1",
      },
    },
  ]);
});
