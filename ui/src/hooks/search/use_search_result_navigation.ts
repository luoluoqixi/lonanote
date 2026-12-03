import { type Href, useRouter } from "expo-router";
import { useCallback } from "react";

import { workspaceFile } from "@/api/commands/workspace";
import type { SearchMatch } from "@/api/commands/workspace/workspace_search";
import { documentRegistry } from "@/components/editor/controllers/document_registry";
import { editorCommandCoordinator } from "@/components/editor/controllers/editor_command_coordinator";
import { editorInputLeaseCoordinator } from "@/components/editor/controllers/editor_input_lease_coordinator";
import { refreshSearchDocument } from "@/components/editor/controllers/search_document_refresh";
import {
  consumeSearchNavigation,
  queueSearchNavigation,
} from "@/components/editor/controllers/search_navigation";
import { useLayoutMode } from "@/hooks/layout";
import { editorStore } from "@/stores/editor";
import { workspaceSessionStore } from "@/stores/workspace";

export function useSearchResultNavigation() {
  const { layoutMode } = useLayoutMode();
  const router = useRouter();
  return useCallback(
    async (workspaceId: string, path: string, match?: SearchMatch) => {
      const { editorId, documentId } = documentRegistry.openEditor({
        kind: "workspaceFile",
        workspaceId,
        filePath: path,
      });
      await documentRegistry.ensureDocumentLoaded(documentId);
      await refreshSearchDocument(
        () => editorStore.getState().documentsById[documentId],
        async () => {
          const [text, metadata] = await Promise.all([
            workspaceFile.readText(workspaceId, path),
            workspaceFile.metadata(workspaceId, path),
          ]);
          return { text, fingerprint: { size: metadata.size, modifiedAt: metadata.modifiedAt } };
        },
        (text, fingerprint) =>
          editorStore.getState().setDocumentPersistedSnapshot(documentId, text, fingerprint),
      );
      if (workspaceSessionStore.getCurrentWorkspaceId() !== workspaceId)
        throw new Error("工作区已切换，请重新搜索");
      if (editorStore.getState().documentsById[documentId]?.loadState !== "ready")
        throw new Error("笔记加载失败，请刷新后重试");
      const navigation = match ? queueSearchNavigation(editorId, match) : null;
      // 在 surface ready 之前注册，避免初次挂载遗漏定位。
      if (navigation) void navigation.catch(() => {});
      if (layoutMode === "mobile")
        router.push({ pathname: "/editor/[editorId]", params: { editorId } } as Href);
      if (match && editorStore.getState().editorsById[editorId]?.bridgeState === "ready")
        await consumeSearchNavigation(
          editorId,
          (command) => editorCommandCoordinator.execute(editorId, command),
          () => editorInputLeaseCoordinator.synchronizeSearchSurface(editorId),
        );
      if (navigation) await navigation;
    },
    [layoutMode, router],
  );
}
