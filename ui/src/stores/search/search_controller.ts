import type {
  SearchBatch,
  SearchFileResult,
  SearchIssue,
  SearchRequest,
  SearchTransport,
} from "@/api/commands/workspace/workspace_search";

export type SearchUpdate = {
  status: "idle" | "searching" | "done" | "stopped" | "error";
  files?: SearchFileResult[];
  issues?: SearchIssue[];
  scannedFiles?: number;
  skippedFiles?: number;
  truncated?: boolean;
  error?: string | null;
};

export const emptySearchResults = {
  status: "idle" as const,
  files: [],
  issues: [],
  scannedFiles: 0,
  skippedFiles: 0,
  truncated: false,
  error: null,
};

/** 只允许当前代查询发布结果；取消不等待正在进行的 IPC。 */
export function createWorkspaceSearchController(
  transport: SearchTransport,
  publish: (update: SearchUpdate) => void,
) {
  let generation = 0;
  let active: { workspaceId: string; id: string } | null = null;
  const cancel = (task: NonNullable<typeof active>) =>
    transport.cancel(task.workspaceId, task.id).catch(() => {});
  const stop = (notify = true) => {
    generation++;
    const previous = active;
    active = null;
    if (previous) void cancel(previous);
    if (notify) publish({ status: "stopped" });
  };
  return {
    stop,
    clear: () => {
      stop(false);
      publish(emptySearchResults);
    },
    run: async (request: SearchRequest) => {
      stop(false);
      const current = generation;
      if (!request.query) {
        publish(emptySearchResults);
        return;
      }
      publish({
        status: "searching",
        files: [],
        issues: [],
        scannedFiles: 0,
        skippedFiles: 0,
        truncated: false,
        error: null,
      });
      let task: typeof active = null;
      try {
        const id = await transport.start(request);
        task = { workspaceId: request.workspaceId, id };
        if (generation !== current) {
          await cancel(task);
          return;
        }
        active = task;
        let files: SearchFileResult[] = [],
          issues: SearchIssue[] = [];
        while (generation === current) {
          const batch: SearchBatch = await transport.next(request.workspaceId, id);
          if (generation !== current) return;
          files = [...files, ...batch.files];
          issues = [...issues, ...batch.issues].slice(0, 100);
          publish({
            status: batch.done ? "done" : "searching",
            files,
            issues,
            scannedFiles: batch.scannedFiles,
            skippedFiles: batch.skippedFiles,
            truncated: batch.truncated,
          });
          if (batch.done) {
            active = null;
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      } catch (error) {
        if (current === generation)
          publish({
            status: "error",
            error: error instanceof Error ? error.message : String(error),
          });
      } finally {
        if (task && active === task) {
          active = null;
          await cancel(task);
        }
      }
    },
  };
}
