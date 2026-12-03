import { useEffect, useMemo, useRef, useState } from "react";

import {
  type ReplaceFile,
  type ReplaceTarget,
  workspaceReplace,
} from "@/api/commands/workspace/workspace_replace";
import { documentHistoryService } from "@/components/editor/controllers/document_history";
import { saveCoordinator } from "@/components/editor/controllers/save_coordinator";
import { editorStore } from "@/stores/editor";
import {
  ReplacementConflictError,
  createReplacementController,
  emptyReplacement,
} from "@/stores/search/replacement_controller";
import { workspaceSessionStore } from "@/stores/workspace";
import { workspaceExplorerStore } from "@/stores/workspace/workspace_explorer_runtime";

type Snapshot = { documentId: string; identityRevision: number; revision: number; text: string };
export function useWorkspaceReplace(
  workspaceId: string | null,
  query: string,
  caseSensitive: boolean,
  useRegex: boolean,
  replacement: string,
  active: boolean,
) {
  const [state, setState] = useState(emptyReplacement);
  const snapshots = useRef(new Map<string, Snapshot>());
  const prepareGeneration = useRef(0);
  const controller = useMemo(
    () =>
      createReplacementController(
        workspaceReplace,
        async (id, planId, file: ReplaceFile) => {
          if (workspaceSessionStore.getCurrentWorkspaceId() !== id)
            throw new ReplacementConflictError("工作区已切换");
          const open = Object.values(editorStore.getState().documentsById).find(
            (doc) =>
              doc.ref.kind === "workspaceFile" &&
              doc.ref.workspaceId === id &&
              doc.ref.filePath === file.path,
          );
          if (file.draftRevision === null) {
            if (open) throw new ReplacementConflictError("笔记已打开，请重新准备替换");
            await workspaceReplace.apply(id, planId, file.path);
          } else {
            const before = snapshots.current.get(file.path);
            if (!open || !before || before.documentId !== open.documentId)
              throw new ReplacementConflictError("文档身份已变化，请重新准备");
            await saveCoordinator.withDocumentMutation([open.documentId], async (context) => {
              await context.capture();
              const next = await workspaceReplace.document(id, planId, file.path);
              const current = editorStore.getState().documentsById[open.documentId];
              if (
                !current ||
                current.identityRevision !== before.identityRevision ||
                current.draftRevision !== before.revision ||
                current.draft !== before.text ||
                current.conflict ||
                next.draftRevision !== before.revision
              )
                throw new ReplacementConflictError("草稿已变化，请重新准备替换");
              documentHistoryService.applyWorkspaceReplacement(
                open.documentId,
                before.revision,
                before.text,
                next.text,
              );
            });
          }
          await workspaceExplorerStore
            .getState()
            .invalidatePaths(id, [file.path])
            .catch(() => {});
        },
        setState,
      ),
    [],
  );
  const clear = () => {
    prepareGeneration.current++;
    controller.clear();
  };
  useEffect(() => {
    clear();
    return clear;
  }, [controller, workspaceId, query, caseSensitive, useRegex, replacement, active]);
  return {
    ...state,
    clear,
    stop: () => {
      prepareGeneration.current++;
      controller.stop();
    },
    apply: () => controller.apply(),
    prepare: async (targets: ReplaceTarget[] = []) => {
      if (!workspaceId || !query || !active) return;
      const current = ++prepareGeneration.current;
      controller.clear();
      try {
        const docs = Object.values(editorStore.getState().documentsById).filter(
          (doc) =>
            doc.ref.kind === "workspaceFile" &&
            doc.ref.workspaceId === workspaceId &&
            (!targets.length ||
              targets.some(
                (target) => doc.ref.kind === "workspaceFile" && target.path === doc.ref.filePath,
              )),
        );
        const lockedIds = new Set(docs.map((doc) => doc.documentId));
        await saveCoordinator.withDocumentMutation(
          docs.map((doc) => doc.documentId),
          async (context) => {
            await context.capture();
            if (current !== prepareGeneration.current) return;
            const entries = Object.values(editorStore.getState().documentsById).filter(
              (doc) =>
                lockedIds.has(doc.documentId) &&
                doc.ref.kind === "workspaceFile" &&
                doc.ref.workspaceId === workspaceId,
            );
            if (entries.some((doc) => doc.loadState !== "ready" || doc.conflict))
              throw new Error("请等待笔记加载并处理文件冲突后再替换");
            snapshots.current = new Map(
              entries.map((doc) => [
                doc.ref.kind === "workspaceFile" ? doc.ref.filePath : "",
                {
                  documentId: doc.documentId,
                  identityRevision: doc.identityRevision,
                  revision: doc.draftRevision,
                  text: doc.draft,
                },
              ]),
            );
          },
        );
        if (current !== prepareGeneration.current) return;
        await controller.prepare({
          workspaceId,
          query,
          caseSensitive,
          useRegex,
          replacement,
          targets,
          drafts: [...snapshots.current].map(([path, doc]) => ({
            path,
            text: doc.text,
            revision: doc.revision,
          })),
        });
      } catch (error) {
        if (current === prepareGeneration.current)
          setState({
            ...emptyReplacement,
            status: "error",
            error: error instanceof Error ? error.message : String(error),
          });
      }
    },
  };
}
