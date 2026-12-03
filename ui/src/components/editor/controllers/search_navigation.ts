import type { EditorCommandResult } from "@/assets/editor/src/bridge/protocol";
import type { SearchNavigationTarget } from "@/assets/editor/src/core/search_navigation";

type Pending = {
  target: SearchNavigationTarget;
  resolve: () => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};
const pending = new Map<string, Pending>();
export function queueSearchNavigation(editorId: string, target: SearchNavigationTarget) {
  const old = pending.get(editorId);
  if (old) {
    clearTimeout(old.timer);
    old.reject(new Error("已选择其他搜索结果"));
  }
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      if (pending.get(editorId)?.timer === timer) {
        pending.delete(editorId);
        reject(new Error("编辑器未能定位，请重试"));
      }
    }, 15000);
    pending.set(editorId, { target, resolve, reject, timer });
  });
}
export async function consumeSearchNavigation(
  editorId: string,
  execute: (command: {
    type: "navigation.revealSearchMatch";
    target: SearchNavigationTarget;
  }) => Promise<EditorCommandResult>,
  synchronize: () => Promise<void>,
) {
  const request = pending.get(editorId);
  if (!request) return;
  pending.delete(editorId);
  clearTimeout(request.timer);
  try {
    await synchronize();
    const result = await execute({ type: "navigation.revealSearchMatch", target: request.target });
    if (!result.applied) throw new Error("笔记内容已变化，请刷新搜索结果");
    request.resolve();
  } catch (error) {
    request.reject(error instanceof Error ? error : new Error(String(error)));
  }
}
