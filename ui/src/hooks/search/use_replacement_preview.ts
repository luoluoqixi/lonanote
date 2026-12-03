import { useEffect, useMemo, useState } from "react";

import {
  type ReplacementPart,
  compileReplacementTemplate,
} from "@/api/commands/workspace/workspace_search";

/** 只编译替换模板，不扫描文件；更换输入后立即隔离迟到的模板结果。 */
export function useReplacementPreview(
  workspaceId: string | null,
  query: string,
  caseSensitive: boolean,
  useRegex: boolean,
  replacement: string,
  active: boolean,
) {
  const key = JSON.stringify([workspaceId, query, caseSensitive, replacement]);
  const literal = useMemo<ReplacementPart[]>(
    () => [{ type: "literal", text: replacement }],
    [replacement],
  );
  const [compiled, setCompiled] = useState<{
    key: string;
    parts: ReplacementPart[] | null;
    error: string | null;
  } | null>(null);
  useEffect(() => {
    if (!active || !workspaceId || !query || !useRegex) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void compileReplacementTemplate(workspaceId, query, caseSensitive, replacement).then(
        (parts) => {
          if (!cancelled) setCompiled({ key, parts, error: null });
        },
        (error) => {
          if (!cancelled) setCompiled({ key, parts: null, error: String(error) });
        },
      );
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [active, workspaceId, key, query, caseSensitive, replacement, useRegex]);
  if (!active || !workspaceId || !query) return { parts: null, error: null };
  if (!useRegex) return { parts: literal, error: null };
  return compiled?.key === key ? compiled : { parts: null, error: null };
}
