import {
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  ReplaceAll,
  RotateCw,
  Square,
} from "lucide-react-native";
import {
  type ReactNode,
  type Ref,
  memo,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, View } from "react-native";
import { Button, Text, Tooltip, useTextFontFamily, useUiTheme } from "rn-ui-kit";

import { useReplacementPreview } from "@/hooks/search/use_replacement_preview";
import { useSearchResultNavigation } from "@/hooks/search/use_search_result_navigation";
import { useSearchRowSelection } from "@/hooks/search/use_search_row_selection";
import { useWorkspaceReplace } from "@/hooks/search/use_workspace_replace";
import { useWorkspaceSearch } from "@/hooks/search/use_workspace_search";

import { SearchInput } from "./search_input";
import { type SearchRow as Row, WorkspaceSearchResults } from "./workspace_search_results";

type SearchNavigationFeedbackHandle = { show: (error: string | null) => void };

function WorkspaceSearchPanelContent({
  workspaceId,
  active = true,
}: {
  workspaceId: string | null;
  active?: boolean;
}) {
  const search = useWorkspaceSearch(workspaceId, active);
  const replace = useWorkspaceReplace(
    workspaceId,
    search.query,
    search.caseSensitive,
    search.useRegex,
    search.replacement,
    active,
  );
  const theme = useUiTheme();
  const fontFamily = useTextFontFamily();
  const list = useRef<FlatList<Row>>(null);
  const navigationKey = useRef<string | null>(null);
  const selection = useSearchRowSelection();
  const navigationFeedback = useRef<SearchNavigationFeedbackHandle>(null);
  const [expanded, setExpanded] = useState(false);
  const [pendingReplacement, setPendingReplacement] = useState(false);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const navigate = useSearchResultNavigation();
  const preview = useReplacementPreview(
    workspaceId,
    search.query,
    search.caseSensitive,
    search.useRegex,
    search.replacement,
    expanded && !pendingReplacement && active,
  );
  const applying = replace.status === "applying";
  const preparing = replace.status === "preparing";
  const busy = search.status === "searching" || applying || preparing;
  const allCollapsed =
    search.files.length > 0 && search.files.every((file) => collapsed.has(file.path));
  const rows = useMemo(
    () =>
      search.files.flatMap((file): Row[] => [
        { key: file.path, file, collapsed: collapsed.has(file.path) },
        ...(collapsed.has(file.path)
          ? []
          : file.matches.map((match) => ({ key: `${file.path}:${match.from}`, file, match }))),
      ]),
    [search.files, collapsed],
  );
  useEffect(() => {
    navigationKey.current = null;
    selection.select(null);
    navigationFeedback.current?.show(null);
    setCollapsed(new Set());
  }, [search.query, workspaceId, search.useRegex, search.caseSensitive, selection]);
  const navigationIndex = () =>
    Math.max(
      0,
      rows.findIndex((row) => row.key === navigationKey.current),
    );
  const stop = () => {
    search.stop();
    replace.stop();
  };
  const prepare = () => {
    search.stop();
    void replace.prepare();
  };
  const open = useCallback(
    (row: Row) => {
      if (!workspaceId || !row.match) return;
      navigationFeedback.current?.show(null);
      void navigate(workspaceId, row.file.path, row.match).catch((error) =>
        navigationFeedback.current?.show(error instanceof Error ? error.message : String(error)),
      );
    },
    [workspaceId, navigate],
  );
  const activate = useCallback(
    (row: Row) => {
      selection.select(row.key);
      if (!row.match) {
        setCollapsed((previous) => {
          const next = new Set(previous);
          if (next.has(row.file.path)) next.delete(row.file.path);
          else next.add(row.file.path);
          return next;
        });
        return;
      }
      // 点击只记录键盘导航游标，不通过 React state 重建搜索结果。
      navigationKey.current = row.key;
      open(row);
    },
    [open, selection],
  );
  const keyboard = (key: string) => {
    if (key !== "ArrowDown" && key !== "ArrowUp") return;
    const next = Math.max(
      0,
      Math.min(rows.length - 1, navigationIndex() + (key === "ArrowDown" ? 1 : -1)),
    );
    navigationKey.current = rows[next]?.key ?? null;
    selection.select(navigationKey.current);
    if (rows.length) list.current?.scrollToIndex({ index: next, animated: false });
  };
  const hits = search.files.reduce((sum, file) => sum + file.matches.length, 0);
  const input = {
    active,
    focusRevision: search.focusRevision,
    resetRevision: search.inputRevision,
    foreground: theme.foreground,
    fontFamily,
    border: theme.muted,
    embedded: true,
    disabled: !workspaceId || applying,
  };
  const hasPreview =
    replace.status !== "idle" && (replace.status !== "stopped" || replace.files.length > 0);
  return (
    <View style={[styles.root, { backgroundColor: theme.background }]}>
      <View style={styles.controls}>
        <View style={styles.toolbar}>
          <Text style={styles.title}>搜索</Text>
          <View style={{ flex: 1 }} />
          <SearchAction
            label={busy ? "停止搜索与替换" : "刷新搜索"}
            disabled={!workspaceId || (!busy && !search.query)}
            onPress={
              busy
                ? stop
                : () => {
                    replace.clear();
                    search.refresh();
                  }
            }
          >
            {busy ? (
              <Square size={16} color={theme.foreground} />
            ) : (
              <RotateCw size={16} color={theme.foreground} />
            )}
          </SearchAction>
          <SearchAction
            label={allCollapsed ? "展开全部结果" : "折叠全部结果"}
            disabled={!search.files.length}
            onPress={() =>
              setCollapsed(
                allCollapsed ? new Set() : new Set(search.files.map((file) => file.path)),
              )
            }
          >
            {allCollapsed ? (
              <ChevronsUpDown size={17} color={theme.foreground} />
            ) : (
              <ChevronsDownUp size={17} color={theme.foreground} />
            )}
          </SearchAction>
        </View>
        <View style={styles.inputRow}>
          <SearchAction
            label={expanded ? "收起替换" : "展开替换"}
            onPress={() => setExpanded((value) => !value)}
            expanded={expanded}
          >
            {expanded ? (
              <ChevronDown size={17} color={theme.foreground} />
            ) : (
              <ChevronRight size={17} color={theme.foreground} />
            )}
          </SearchAction>
          <SearchInputGroup>
            {(onFocusChange) => (
              <>
                <View style={{ flex: 1, minWidth: 0 }}>
                  <SearchInput
                    {...input}
                    onFocusChange={onFocusChange}
                    value={search.query}
                    onChange={(query) => {
                      replace.clear();
                      search.setQuery(query);
                    }}
                    onComposing={search.setComposing}
                    onNavigate={keyboard}
                    onSubmit={() => {
                      const row = rows[navigationIndex()];
                      if (row) activate(row);
                    }}
                  />
                </View>
                <SearchAction
                  label="区分大小写"
                  selected={search.caseSensitive}
                  disabled={applying}
                  onPress={() => {
                    replace.clear();
                    search.setCaseSensitive(!search.caseSensitive);
                  }}
                >
                  <Text
                    style={[
                      styles.option,
                      { color: search.caseSensitive ? theme.accent : theme.foreground },
                    ]}
                  >
                    Aa
                  </Text>
                </SearchAction>
                <SearchAction
                  label="使用正则表达式（Rust regex）"
                  selected={search.useRegex}
                  disabled={applying}
                  onPress={() => {
                    replace.clear();
                    search.setUseRegex(!search.useRegex);
                  }}
                >
                  <Text
                    style={[
                      styles.option,
                      { color: search.useRegex ? theme.accent : theme.foreground },
                    ]}
                  >
                    .*
                  </Text>
                </SearchAction>
              </>
            )}
          </SearchInputGroup>
        </View>
        {expanded ? (
          <>
            <View style={[styles.inputRow, { paddingLeft: 32 }]}>
              <SearchInputGroup>
                {(onFocusChange) => (
                  <>
                    <View style={{ flex: 1, minWidth: 0 }}>
                      <SearchInput
                        {...input}
                        onFocusChange={onFocusChange}
                        focusOnActivate={false}
                        navigationEnabled={false}
                        placeholder="替换"
                        label="替换内容"
                        value={search.replacement}
                        onChange={(value) => {
                          replace.clear();
                          search.setReplacement(value);
                        }}
                        onComposing={() => {}}
                        onPendingChange={setPendingReplacement}
                        onNavigate={() => {}}
                        onSubmit={() => prepare()}
                      />
                    </View>
                    <SearchAction
                      label="全部替换"
                      hint="预览全部替换，确认后生效；替换内容留空表示删除"
                      disabled={
                        !workspaceId ||
                        !search.query ||
                        search.composing ||
                        pendingReplacement ||
                        preparing ||
                        applying
                      }
                      onPress={() => prepare()}
                    >
                      {preparing ? (
                        <ActivityIndicator size="small" color={theme.accent} />
                      ) : (
                        <ReplaceAll size={16} strokeWidth={1.75} color={theme.foreground} />
                      )}
                    </SearchAction>
                  </>
                )}
              </SearchInputGroup>
            </View>
            {pendingReplacement ? (
              <Text style={styles.status} className="text-muted">
                按键盘“搜索”键确认替换内容
              </Text>
            ) : null}
          </>
        ) : null}
        <Text style={styles.status} className="text-muted">
          {!workspaceId
            ? "请先打开工作区"
            : !search.query
              ? "搜索当前工作区的 Markdown 笔记"
              : `${search.files.length} 个文件中有 ${hits} 个结果`}
        </Text>
        {search.skippedFiles ? (
          <Text style={styles.status} className="text-muted">
            {search.skippedFiles} 项无法搜索：
            {search.issues
              .slice(0, 3)
              .map((issue) => `${issue.path}：${issue.message}`)
              .join("；")}
          </Text>
        ) : null}
        {search.error ? (
          <Text style={[styles.status, { color: theme.danger }]}>{search.error}</Text>
        ) : null}
        <SearchNavigationFeedback ref={navigationFeedback} />
        {preview.error ? (
          <Text style={[styles.status, { color: theme.danger }]}>{preview.error}</Text>
        ) : null}
        {hasPreview ? (
          <ScrollView
            style={{ maxHeight: 240 }}
            contentContainerStyle={[styles.preview, { borderColor: theme.muted }]}
          >
            <Text style={styles.status}>
              {replace.status === "preparing"
                ? `正在准备替换，已扫描 ${replace.scannedFiles} 个文件`
                : replace.status === "done" || replace.status === "stopped"
                  ? `${replace.status === "stopped" ? "已停止 · " : ""}成功 ${replace.appliedFiles} 个文件、${replace.appliedMatches} 处；冲突 ${replace.conflictFiles}；失败 ${replace.failedFiles}；未执行 ${replace.notExecutedFiles}`
                  : `替换预览：${replace.files.length} 个文件、${replace.totalMatches} 处`}
            </Text>
            {replace.status === "ready" && replace.files.length > 0 ? (
              <>
                <Button
                  size="sm"
                  variant="primary"
                  onPress={() => {
                    void replace.apply().then(() => search.refresh());
                  }}
                >
                  确认替换 {replace.totalMatches} 处
                </Button>
                <Text style={styles.status} className="text-muted">
                  已打开笔记更新草稿并保留撤销；其他文件保存并备份
                </Text>
              </>
            ) : null}
            {replace.status === "ready" && !replace.files.length ? (
              <Text style={styles.status}>没有需要修改的内容</Text>
            ) : null}
            {replace.status === "applying" ? (
              <Text style={styles.status}>
                已处理 {replace.appliedFiles + replace.failedFiles + replace.conflictFiles} /{" "}
                {replace.files.length} 个文件，可停止后续修改
              </Text>
            ) : null}
            {replace.error ? (
              <Text style={[styles.status, { color: theme.danger }]}>{replace.error}</Text>
            ) : null}
            {replace.issues.slice(0, 3).map((issue, index) => (
              <Text key={index} style={[styles.status, { color: theme.danger }]}>
                {issue.path}：{issue.message}
              </Text>
            ))}
          </ScrollView>
        ) : null}
      </View>
      <WorkspaceSearchResults
        listRef={list}
        rows={rows}
        selection={selection}
        parts={preview.parts}
        onActivate={activate}
        done={search.status === "done"}
      />
    </View>
  );
}
export const WorkspaceSearchPanel = memo(WorkspaceSearchPanelContent);

/** 导航错误单独呈现，显示与清除反馈都不重建结果。 */
const SearchNavigationFeedback = memo(({ ref }: { ref: Ref<SearchNavigationFeedbackHandle> }) => {
  const [error, setError] = useState<string | null>(null);
  const theme = useUiTheme();
  useImperativeHandle(ref, () => ({ show: setError }), []);
  return error ? <Text style={[styles.status, { color: theme.danger }]}>{error}</Text> : null;
});

/** 输入框聚焦样式局部更新，失焦进入编辑器时不触发面板渲染。 */
function SearchInputGroup({
  children,
}: {
  children: (onFocusChange: (focused: boolean) => void) => ReactNode;
}) {
  const [focused, setFocused] = useState(false);
  const theme = useUiTheme();
  return (
    <View
      style={[
        styles.inputGroup,
        { backgroundColor: theme.surface, borderColor: focused ? theme.accent : theme.border },
      ]}
    >
      {children(setFocused)}
    </View>
  );
}

function SearchAction({
  label,
  hint,
  selected = false,
  expanded,
  disabled = false,
  onPress,
  children,
}: {
  label: string;
  hint?: string;
  selected?: boolean;
  expanded?: boolean;
  disabled?: boolean;
  onPress: () => void;
  children: ReactNode;
}) {
  const theme = useUiTheme();
  const [hovered, setHovered] = useState(false);
  return (
    <Tooltip content={hint ?? label}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ selected, expanded, disabled }}
        accessibilityHint={hint}
        disabled={disabled}
        hitSlop={2}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        onPress={onPress}
        style={({ pressed }) => [
          styles.action,
          {
            opacity: disabled ? 0.4 : 1,
            backgroundColor:
              selected || (!disabled && (hovered || pressed)) ? theme.accent03 : "transparent",
            borderColor: selected ? theme.accent : "transparent",
          },
        ]}
      >
        {children}
      </Pressable>
    </Tooltip>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 0 },
  controls: { paddingHorizontal: 12, paddingVertical: 10, gap: 8 },
  toolbar: { flexDirection: "row", alignItems: "center", gap: 3 },
  title: { fontSize: 12, fontWeight: "500" },
  inputRow: { flexDirection: "row", alignItems: "center", gap: 4 },
  inputGroup: {
    flex: 1,
    minWidth: 0,
    minHeight: 34,
    borderWidth: 1,
    borderRadius: 5,
    flexDirection: "row",
    alignItems: "center",
    padding: 2,
  },
  action: {
    minHeight: 28,
    minWidth: 28,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: 4,
    borderWidth: 1,
    paddingHorizontal: 3,
  },
  option: { fontSize: 13, lineHeight: 18, fontWeight: "500" },
  status: { fontSize: 11, lineHeight: 17 },
  preview: { gap: 8, padding: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 5 },
});
