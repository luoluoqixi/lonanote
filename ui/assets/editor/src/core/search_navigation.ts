export type SearchNavigationTarget = {
  from: number;
  to: number;
  matchedText: string;
  preview: string;
  previewStartsLine: boolean;
  previewEndsLine: boolean;
  ranges: { from: number; to: number }[];
};

/** 快照变化后只接受仍可验证的上下文，不按陈旧偏移选中其他文字。 */
export function resolveSearchMatchRange(
  text: string,
  target: SearchNavigationTarget,
): { from: number; to: number } | null {
  const range = target.ranges[0];
  if (
    !range ||
    (!target.preview && (text.length !== 0 || target.from !== 0 || target.to !== 0)) ||
    !Number.isSafeInteger(target.from) ||
    !Number.isSafeInteger(target.to) ||
    !Number.isSafeInteger(range.from) ||
    !Number.isSafeInteger(range.to) ||
    range.from < 0 ||
    range.to < range.from ||
    range.to > target.preview.length ||
    target.to - target.from !== target.matchedText.length ||
    target.from < 0 ||
    target.to < target.from
  )
    return null;
  const respectsLineBounds = (start: number) => {
    const end = start + target.preview.length;
    return (
      start >= 0 &&
      (!target.previewStartsLine || start === 0 || text[start - 1] === "\n") &&
      (!target.previewEndsLine || end === text.length || text[end] === "\n")
    );
  };
  const contextStart = target.from - range.from;
  if (
    respectsLineBounds(contextStart) &&
    text.slice(target.from, target.to) === target.matchedText &&
    text.slice(contextStart, contextStart + target.preview.length) === target.preview
  )
    return { from: target.from, to: target.to };
  let found: { from: number; to: number } | null = null;
  let at = text.indexOf(target.preview);
  while (at >= 0) {
    const from = at + range.from,
      to = from + target.matchedText.length;
    if (respectsLineBounds(at) && text.slice(from, to) === target.matchedText) {
      if (found) return null;
      found = { from, to };
    }
    at = text.indexOf(target.preview, at + 1);
  }
  return found;
}
