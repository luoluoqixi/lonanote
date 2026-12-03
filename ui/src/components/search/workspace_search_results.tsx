import { ChevronDown, ChevronRight } from "lucide-react-native";
import { type ReactNode, type RefObject, memo, useCallback } from "react";
import { FlatList, Pressable, StyleSheet, View } from "react-native";
import { Text, useUiTheme } from "rn-ui-kit";

import type {
  ReplacementPart,
  SearchFileResult,
  SearchMatch,
} from "@/api/commands/workspace/workspace_search";
import {
  type SearchRowSelection,
  useSearchRowSelected,
} from "@/hooks/search/use_search_row_selection";

const SEARCH_ROW_HEIGHT = 32;

export type SearchRow = {
  key: string;
  file: SearchFileResult;
  match?: SearchMatch;
  collapsed?: boolean;
};
type ResultsProps = {
  rows: SearchRow[];
  selection: SearchRowSelection;
  parts: ReplacementPart[] | null;
  onActivate: (row: SearchRow) => void;
  listRef: RefObject<FlatList<SearchRow> | null>;
  done: boolean;
};

/** 结果是搜索输入的快照；选择只更新行容器，不重建列表和命中内容。 */
export const WorkspaceSearchResults = memo(
  ({ rows, selection, parts, onActivate, listRef, done }: ResultsProps) => {
    const renderItem = useCallback(
      ({ item }: { item: SearchRow }) => (
        <SearchResultRow row={item} selection={selection} parts={parts} onActivate={onActivate} />
      ),
      [selection, parts, onActivate],
    );
    return (
      <FlatList
        ref={listRef}
        data={rows}
        renderItem={renderItem}
        keyboardShouldPersistTaps="handled"
        keyExtractor={(row) => row.key}
        initialNumToRender={30}
        getItemLayout={(_data, index) => ({
          length: SEARCH_ROW_HEIGHT,
          offset: SEARCH_ROW_HEIGHT * index,
          index,
        })}
        onScrollToIndexFailed={() => {}}
        ListEmptyComponent={
          done ? (
            <Text style={styles.empty} className="text-muted">
              未找到匹配的笔记
            </Text>
          ) : null
        }
      />
    );
  },
);

const SearchResultRow = memo(
  ({
    row,
    selection,
    parts,
    onActivate,
  }: {
    row: SearchRow;
    selection: SearchRowSelection;
    parts: ReplacementPart[] | null;
    onActivate: ResultsProps["onActivate"];
  }) => {
    const theme = useUiTheme();
    const name = row.file.path.split("/").at(-1) ?? row.file.path;
    const parent = row.file.path.slice(0, -(name.length + 1));
    return (
      <SearchRowFrame row={row} selection={selection} onActivate={onActivate}>
        {row.match ? (
          <>
            <Text style={styles.line} className="text-muted">
              {row.match.lineNumber}
            </Text>
            <View style={styles.content}>
              <MatchPreview match={row.match} parts={parts} />
            </View>
          </>
        ) : (
          <>
            {row.collapsed ? (
              <ChevronRight size={15} color={theme.muted} />
            ) : (
              <ChevronDown size={15} color={theme.muted} />
            )}
            <Text numberOfLines={1} style={styles.file}>
              {name}
            </Text>
            {parent ? (
              <Text numberOfLines={1} style={styles.parent} className="text-muted">
                {parent}
              </Text>
            ) : (
              <View style={styles.content} />
            )}
            <View style={[styles.badge, { backgroundColor: theme.accent03 }]}>
              <Text style={[styles.count, { color: theme.accent }]}>
                {row.file.matches.length}
                {row.file.truncated ? "+" : ""}
              </Text>
            </View>
          </>
        )}
      </SearchRowFrame>
    );
  },
);

function SearchRowFrame({
  row,
  selection,
  onActivate,
  children,
}: {
  row: SearchRow;
  selection: SearchRowSelection;
  onActivate: ResultsProps["onActivate"];
  children: ReactNode;
}) {
  const selected = useSearchRowSelected(selection, row.key);
  const theme = useUiTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={
        row.file.path + (row.match ? ` 第 ${row.match.lineNumber} 行：${row.match.preview}` : "")
      }
      aria-selected={selected}
      aria-expanded={row.match ? undefined : !row.collapsed}
      onPress={() => onActivate(row)}
      style={[
        styles.row,
        {
          backgroundColor: selected ? theme.accent03 : "transparent",
          borderColor: selected ? theme.accent : "transparent",
        },
      ]}
    >
      {children}
    </Pressable>
  );
}

const MatchPreview = memo(
  ({ match, parts }: { match: SearchMatch; parts: ReplacementPart[] | null }) => {
    const theme = useUiTheme();
    const canPreview =
      parts !== null &&
      parts.every((part) => part.type === "literal" || match.captures?.[part.index] !== undefined);
    const replacement = canPreview
      ? parts
          .map((part) => (part.type === "literal" ? part.text : match.captures![part.index]))
          .join("")
      : null;
    let cursor = 0;
    const spans: ReactNode[] = [];
    for (const [index, range] of match.ranges.entries()) {
      spans.push(singleLine(match.preview.slice(cursor, range.from)));
      spans.push(
        <Text
          key={`old-${index}`}
          style={
            replacement === null
              ? { color: theme.accent, backgroundColor: theme.accent03 }
              : {
                  color: theme.danger,
                  backgroundColor: "rgba(220,38,38,0.16)",
                  textDecorationLine: "line-through",
                }
          }
        >
          {range.from === range.to ? "│" : singleLine(match.preview.slice(range.from, range.to))}
        </Text>,
      );
      if (replacement)
        spans.push(
          <Text
            key={`new-${index}`}
            style={{ color: theme.success, backgroundColor: "rgba(22,163,74,0.18)" }}
          >
            {singleLine(replacement)}
          </Text>,
        );
      cursor = range.to;
    }
    spans.push(singleLine(match.preview.slice(cursor)));
    return (
      <Text numberOfLines={1} style={styles.preview}>
        {spans}
      </Text>
    );
  },
);

const singleLine = (text: string) => text.replace(/\r\n|\r|\n/g, "↵");

const styles = StyleSheet.create({
  row: {
    height: SEARCH_ROW_HEIGHT,
    paddingHorizontal: 11,
    borderWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  content: { flex: 1, minWidth: 0 },
  file: { fontSize: 12, fontWeight: "500", flexShrink: 1 },
  parent: { fontSize: 11, flex: 1, minWidth: 0 },
  line: { fontSize: 11, minWidth: 25, textAlign: "right" },
  preview: { fontSize: 12, lineHeight: 20 },
  badge: {
    minWidth: 20,
    height: 20,
    paddingHorizontal: 5,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  count: { fontSize: 11 },
  empty: { padding: 12, fontSize: 12 },
});
