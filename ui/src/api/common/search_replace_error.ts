export class ReplacementConflictError extends Error {}
/** Core 与 Tauri 共用稳定前缀，避免依赖中文文案猜测冲突类型。 */
export function decodeReplacementError(error: unknown): Error {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error !== null && "message" in error
        ? String(error.message)
        : String(error);
  const code = "SEARCH_REPLACE_CONFLICT:";
  const index = message.indexOf(code);
  return index >= 0
    ? new ReplacementConflictError(message.slice(index + code.length))
    : error instanceof Error
      ? error
      : new Error(message);
}
