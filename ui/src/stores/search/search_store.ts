import { createStore } from "zustand/vanilla";

import type { SearchFileResult, SearchIssue } from "@/api/commands/workspace/workspace_search";

import type { SearchUpdate } from "./search_controller";

type SearchState = {
  workspaceId: string | null;
  query: string;
  caseSensitive: boolean;
  useRegex: boolean;
  replacement: string;
  inputRevision: number;
  focusRevision: number;
  refreshRevision: number;
  files: SearchFileResult[];
  issues: SearchIssue[];
  status: SearchUpdate["status"];
  scannedFiles: number;
  skippedFiles: number;
  truncated: boolean;
  error: string | null;
};
export const searchStore = createStore<SearchState>(() => ({
  workspaceId: null,
  query: "",
  caseSensitive: false,
  useRegex: false,
  replacement: "",
  inputRevision: 0,
  focusRevision: 0,
  refreshRevision: 0,
  files: [],
  issues: [],
  status: "idle",
  scannedFiles: 0,
  skippedFiles: 0,
  truncated: false,
  error: null,
}));
export const requestSearchFocus = () =>
  searchStore.setState((s) => ({ focusRevision: s.focusRevision + 1 }));

export const subscribeSearchFocus = (onRequest: () => void) =>
  searchStore.subscribe((next, prev) => {
    if (next.focusRevision !== prev.focusRevision) onRequest();
  });
