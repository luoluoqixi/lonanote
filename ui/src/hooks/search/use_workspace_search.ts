import { useEffect, useMemo, useState } from "react";
import { useStore } from "zustand";

import { workspaceSearch } from "@/api/commands/workspace/workspace_search";
import { editorStore } from "@/stores/editor";
import {
  createWorkspaceSearchController,
  emptySearchResults,
} from "@/stores/search/search_controller";
import { searchStore } from "@/stores/search/search_store";

export function useWorkspaceSearch(workspaceId: string | null, active: boolean) {
  const state = useStore(searchStore);
  const [composing, setComposing] = useState(false);
  const controller = useMemo(
    () =>
      createWorkspaceSearchController(workspaceSearch, (update) => searchStore.setState(update)),
    [],
  );
  const refresh = () => searchStore.setState((s) => ({ refreshRevision: s.refreshRevision + 1 }));
  useEffect(() => {
    if (searchStore.getState().workspaceId !== workspaceId) {
      controller.stop(false);
      searchStore.setState({
        workspaceId,
        ...emptySearchResults,
      });
    }
  }, [controller, workspaceId]);
  // 只按搜索条件和显式刷新生成快照，编辑器导航／加载／失焦不重扫。
  useEffect(() => {
    controller.stop(false);
    if (!active || composing || !workspaceId) {
      if (searchStore.getState().status === "searching")
        searchStore.setState({ status: "stopped" });
      return;
    }
    if (!state.query) {
      searchStore.setState(emptySearchResults);
      return;
    }
    const timer = setTimeout(() => {
      const drafts = Object.values(editorStore.getState().documentsById).flatMap((doc) =>
        doc.ref.kind === "workspaceFile" &&
        doc.ref.workspaceId === workspaceId &&
        doc.loadState === "ready" &&
        doc.draft !== doc.savedText
          ? [{ path: doc.ref.filePath, text: doc.draft, revision: doc.draftRevision }]
          : [],
      );
      void controller.run({
        workspaceId,
        query: state.query,
        caseSensitive: state.caseSensitive,
        useRegex: state.useRegex,
        drafts,
      });
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.stop(false);
    };
  }, [
    active,
    composing,
    controller,
    state.caseSensitive,
    state.useRegex,
    state.query,
    state.refreshRevision,
    workspaceId,
  ]);
  return {
    ...state,
    composing,
    setComposing,
    refresh,
    stop: () => controller.stop(),
    clear: () => {
      controller.clear();
      setComposing(false);
      searchStore.setState((current) => ({
        query: "",
        replacement: "",
        ...emptySearchResults,
        inputRevision: current.inputRevision + 1,
      }));
    },
    setReplacement: (replacement: string) => searchStore.setState({ replacement }),
    setUseRegex: (useRegex: boolean) => {
      controller.stop(false);
      searchStore.setState({ useRegex, ...emptySearchResults });
    },
    setQuery: (query: string) => {
      controller.stop(false);
      searchStore.setState({ query, ...emptySearchResults });
    },
    setCaseSensitive: (caseSensitive: boolean) => {
      controller.stop(false);
      searchStore.setState({ caseSensitive, ...emptySearchResults });
    },
  };
}
