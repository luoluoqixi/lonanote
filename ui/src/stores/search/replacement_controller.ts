import type {
  ReplaceFile,
  ReplaceRequest,
  ReplaceTransport,
} from "@/api/commands/workspace/workspace_replace";
import type { SearchIssue } from "@/api/commands/workspace/workspace_search";
import { ReplacementConflictError } from "@/api/common/search_replace_error";

export { ReplacementConflictError } from "@/api/common/search_replace_error";

export type ReplacementState = {
  status: "idle" | "preparing" | "ready" | "applying" | "done" | "stopped" | "error";
  files: ReplaceFile[];
  issues: SearchIssue[];
  totalMatches: number;
  scannedFiles: number;
  appliedFiles: number;
  appliedMatches: number;
  failedFiles: number;
  conflictFiles: number;
  notExecutedFiles: number;
  error: string | null;
};
export const emptyReplacement: ReplacementState = {
  status: "idle",
  files: [],
  issues: [],
  totalMatches: 0,
  scannedFiles: 0,
  appliedFiles: 0,
  appliedMatches: 0,
  failedFiles: 0,
  conflictFiles: 0,
  notExecutedFiles: 0,
  error: null,
};
export function createReplacementController(
  transport: ReplaceTransport,
  applyFile: (workspaceId: string, planId: string, file: ReplaceFile) => Promise<void>,
  publish: (state: ReplacementState) => void,
) {
  type Task = { workspaceId: string; id: string; generation: number };
  let generation = 0;
  let task: Task | null = null;
  let reportingTask: Task | null = null;
  let state = { ...emptyReplacement };
  const update = (patch: Partial<ReplacementState>) => {
    state = { ...state, ...patch };
    publish(state);
  };
  const cancel = (old: NonNullable<typeof task>) =>
    transport.cancel(old.workspaceId, old.id).catch(() => {});
  const stop = () => {
    generation++;
    const old = task;
    task = null;
    if (old) void cancel(old);
    update({ status: "stopped" });
  };
  return {
    stop,
    clear: () => {
      stop();
      reportingTask = null;
      state = { ...emptyReplacement };
      publish(state);
    },
    prepare: async (request: ReplaceRequest) => {
      stop();
      reportingTask = null;
      state = { ...emptyReplacement, status: "preparing" };
      publish(state);
      const current = generation;
      if (!request.query) {
        update({ status: "idle" });
        return;
      }
      try {
        const id = await transport.start(request);
        const candidate = { workspaceId: request.workspaceId, id, generation: current };
        if (current !== generation) {
          await cancel(candidate);
          return;
        }
        task = candidate;
        while (current === generation) {
          const batch = await transport.next(request.workspaceId, id);
          if (current !== generation) return;
          update({
            files: [...state.files, ...batch.files],
            issues: [...state.issues, ...batch.issues].slice(0, 100),
            scannedFiles: batch.scannedFiles,
            totalMatches: batch.totalMatches,
            notExecutedFiles: batch.totalFiles,
          });
          if (batch.done) {
            if (!batch.complete) {
              update({ status: "error", error: "预览未完整完成，请处理错误或缩小范围后重试" });
              task = null;
              await cancel(candidate);
            } else update({ status: "ready" });
            return;
          }
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
      } catch (error) {
        if (current === generation) {
          const old = task;
          task = null;
          if (old) await cancel(old);
          if (current !== generation) return;
          update({
            status: "error",
            error: error instanceof Error ? error.message : String(error),
          });
        }
      }
    },
    apply: async () => {
      const active = task;
      if (!active || state.status !== "ready") return;
      reportingTask = active;
      update({
        status: "applying",
        appliedFiles: 0,
        appliedMatches: 0,
        failedFiles: 0,
        conflictFiles: 0,
        notExecutedFiles: state.files.length,
      });
      for (const file of state.files) {
        if (active.generation !== generation) return;
        try {
          await applyFile(active.workspaceId, active.id, file);
          if (reportingTask !== active) return;
          update({
            appliedFiles: state.appliedFiles + 1,
            appliedMatches: state.appliedMatches + file.count,
            notExecutedFiles: state.notExecutedFiles - 1,
          });
        } catch (error) {
          if (reportingTask !== active) return;
          const conflict = error instanceof ReplacementConflictError;
          update({
            failedFiles: state.failedFiles + (conflict ? 0 : 1),
            conflictFiles: state.conflictFiles + (conflict ? 1 : 0),
            notExecutedFiles: state.notExecutedFiles - 1,
            issues: [
              ...state.issues,
              { path: file.path, message: error instanceof Error ? error.message : String(error) },
            ].slice(0, 100),
          });
        }
      }
      if (active.generation === generation) {
        update({ status: "done" });
        task = null;
        reportingTask = null;
        await cancel(active);
      }
    },
  };
}
