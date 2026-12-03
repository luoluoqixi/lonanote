import { invokeWorkspaceResult, invokeWorkspaceUnit } from "./invoke_workspace";

export type SearchRange = { from: number; to: number };
export type SearchMatch = SearchRange & {
  lineNumber: number;
  matchedText: string;
  preview: string;
  previewStartsLine: boolean;
  previewEndsLine: boolean;
  ranges: SearchRange[];
  captures?: string[];
};
export type ReplacementPart =
  | { type: "literal"; text: string }
  | { type: "capture"; index: number };
export const compileReplacementTemplate = (
  workspaceId: string,
  query: string,
  caseSensitive: boolean,
  replacement: string,
): Promise<ReplacementPart[]> =>
  invokeWorkspaceResult("workspace.search.replace.template", {
    workspaceId,
    query,
    caseSensitive,
    useRegex: true,
    replacement,
  });
export type SearchDraft = { path: string; text: string; revision: number };
export type SearchFileResult = {
  path: string;
  fileNameRanges: SearchRange[];
  matches: SearchMatch[];
  contentVersion: string;
  draftRevision: number | null;
  truncated: boolean;
};
export type SearchIssue = { path: string; message: string };
export type SearchBatch = {
  files: SearchFileResult[];
  scannedFiles: number;
  skippedFiles: number;
  issues: SearchIssue[];
  done: boolean;
  truncated: boolean;
};
export type SearchRequest = {
  workspaceId: string;
  query: string;
  caseSensitive: boolean;
  useRegex?: boolean;
  drafts: SearchDraft[];
};
export interface SearchTransport {
  start(request: SearchRequest): Promise<string>;
  next(workspaceId: string, searchId: string): Promise<SearchBatch>;
  cancel(workspaceId: string, searchId: string): Promise<void>;
}
export const workspaceSearch: SearchTransport = {
  start: (request) => invokeWorkspaceResult("workspace.search.start", request),
  next: (workspaceId, searchId) =>
    invokeWorkspaceResult("workspace.search.next", { workspaceId, searchId }),
  cancel: (workspaceId, searchId) =>
    invokeWorkspaceUnit("workspace.search.cancel", { workspaceId, searchId }),
};
