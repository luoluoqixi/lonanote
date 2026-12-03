import { decodeReplacementError } from "@/api/common/search_replace_error";

import { invokeWorkspaceResult, invokeWorkspaceUnit } from "./invoke_workspace";
import type { SearchIssue, SearchRange, SearchRequest } from "./workspace_search";

export type ReplaceTarget = { path: string; contentVersion: string; range?: SearchRange | null };
export type ReplaceRequest = SearchRequest & {
  useRegex: boolean;
  replacement: string;
  targets: ReplaceTarget[];
};
export type ReplaceFile = {
  path: string;
  count: number;
  before: string;
  after: string;
  contentVersion: string;
  draftRevision: number | null;
};
export type ReplaceBatch = {
  files: ReplaceFile[];
  issues: SearchIssue[];
  scannedFiles: number;
  totalFiles: number;
  totalMatches: number;
  done: boolean;
  complete: boolean;
};
export type ReplaceDocument = {
  text: string;
  contentVersion: string;
  draftRevision: number | null;
};
export interface ReplaceTransport {
  start(request: ReplaceRequest): Promise<string>;
  next(workspaceId: string, planId: string): Promise<ReplaceBatch>;
  document(workspaceId: string, planId: string, path: string): Promise<ReplaceDocument>;
  apply(workspaceId: string, planId: string, path: string): Promise<void>;
  cancel(workspaceId: string, planId: string): Promise<void>;
}
export const workspaceReplace: ReplaceTransport = {
  start: (request) => invokeWorkspaceResult("workspace.search.replace.start", request),
  next: (workspaceId, planId) =>
    invokeWorkspaceResult("workspace.search.replace.next", { workspaceId, planId }),
  document: (workspaceId, planId, path) =>
    invokeWorkspaceResult<ReplaceDocument>("workspace.search.replace.document", {
      workspaceId,
      planId,
      path,
    }).catch((error) => {
      throw decodeReplacementError(error);
    }),
  apply: (workspaceId, planId, path) =>
    invokeWorkspaceUnit("workspace.search.replace.apply", { workspaceId, planId, path }).catch(
      (error) => {
        throw decodeReplacementError(error);
      },
    ),
  cancel: (workspaceId, planId) =>
    invokeWorkspaceUnit("workspace.search.replace.cancel", { workspaceId, planId }),
};
