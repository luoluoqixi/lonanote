import { ArrowDown, ArrowUp, X } from "lucide-react-native";
import { useEffect, useRef, useState } from "react";
import { FlatList, ScrollView, View } from "react-native";
import { Button, Input, Text } from "rn-ui-kit";

import type { FontConsumer, FontFamilyEntry, FontSelection } from "@/api/commands/fonts/types";
import { AdaptiveModal } from "@/components/common/adaptive_modal";
import { fontPreferenceList, fontSelectionKey, fontSelectionName } from "@/fonts/font_selection";
import {
  useFontCapability,
  useFontDirectory,
  useFontPreviewFamily,
} from "@/hooks/settings/use_font_directory";
import { useFontSettings } from "@/hooks/settings/use_font_settings";

import { filterFontFamilies } from "./font_picker_model";

function FontRow({
  entry,
  consumer,
  selected,
  disabled,
  onPress,
}: {
  entry: FontFamilyEntry;
  consumer: FontConsumer;
  selected: boolean;
  disabled: boolean;
  onPress(): void;
}) {
  const available = useFontCapability(entry, consumer);
  const fontFamily = useFontPreviewFamily(entry);
  return (
    <Button
      variant="ghost"
      disabled={disabled || !available}
      accessibilityRole="button"
      accessibilityLabel={entry.displayName}
      accessibilityState={{ selected, disabled: disabled || !available }}
      onPress={onPress}
      style={{ paddingHorizontal: 12, width: "100%", alignSelf: "stretch" }}
      className={selected ? "bg-accent-soft/30" : undefined}
      buttonSize={{ height: 42 }}
    >
      <View
        style={{
          width: "100%",
          opacity: available === false ? 0.4 : 1,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Text
          numberOfLines={1}
          style={{ flex: 1, minWidth: 0, fontSize: 14, fontFamily, fontWeight: "400" }}
        >
          {entry.displayName}
        </Text>
        <Text className="text-muted" style={{ fontSize: 12 }}>
          {available === undefined
            ? "正在验证…"
            : available
              ? selected
                ? "已选择"
                : ""
              : "不可用"}
        </Text>
      </View>
    </Button>
  );
}

export function FontPicker({
  consumer,
  open,
  onOpenChange,
}: {
  consumer: FontConsumer;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const fonts = useFontSettings();
  const directory = useFontDirectory(open);
  const selection = useRef(fonts[consumer].selection);
  selection.current = fonts[consumer].selection;
  const [draft, setDraft] = useState<NonNullable<FontSelection>[]>([]);
  const [query, setQuery] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const generation = useRef(0);
  useEffect(() => {
    generation.current++;
    if (open) {
      setDraft(fontPreferenceList(selection.current));
      setQuery("");
      setError(null);
    }
    return () => {
      generation.current++;
    };
  }, [open, consumer]);
  function move(index: number, offset: -1 | 1) {
    setDraft((current) => {
      const destination = index + offset;
      if (destination < 0 || destination >= current.length) return current;
      const next = [...current];
      [next[index], next[destination]] = [next[destination], next[index]];
      return next;
    });
  }
  async function save() {
    const request = generation.current;
    setSaving(true);
    setError(null);
    try {
      await fonts.select(consumer, draft.length ? draft : null);
      if (request === generation.current) onOpenChange(false);
    } catch (reason) {
      if (request === generation.current)
        setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setSaving(false);
    }
  }
  const selectedKeys = new Set(draft.map(fontSelectionKey));
  const entries = filterFontFamilies(directory.entries, consumer, query);
  const content = (
    <View style={{ flex: 1, gap: 10, padding: 8 }}>
      <Text className="text-muted" style={{ fontSize: 12 }}>
        {draft.length ? "使用列表中第一个可用的字体。" : "未添加字体，使用系统默认。"}
      </Text>
      {draft.length > 0 ? (
        <ScrollView
          style={{ flexGrow: 0, flexShrink: 1, maxHeight: 144 }}
          keyboardShouldPersistTaps="handled"
        >
          {draft.map((font, index) => {
            const name = fontSelectionName(font);
            const key = fontSelectionKey(font);
            return (
              <View key={key} style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <Text numberOfLines={1} style={{ flex: 1 }}>
                  {name}
                </Text>
                <Button
                  variant="ghost"
                  size="sm"
                  accessibilityLabel={`上移 ${name}`}
                  disabled={saving || index === 0}
                  onPress={() => move(index, -1)}
                >
                  <ArrowUp size={14} />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  accessibilityLabel={`下移 ${name}`}
                  disabled={saving || index === draft.length - 1}
                  onPress={() => move(index, 1)}
                >
                  <ArrowDown size={14} />
                </Button>
                <Button
                  variant="ghost"
                  size="sm"
                  accessibilityLabel={`移除 ${name}`}
                  disabled={saving}
                  onPress={() =>
                    setDraft((current) =>
                      current.filter((entry) => fontSelectionKey(entry) !== key),
                    )
                  }
                >
                  <X size={14} />
                </Button>
              </View>
            );
          })}
        </ScrollView>
      ) : null}
      <Input
        value={query}
        onChangeText={setQuery}
        placeholder="搜索本机字体"
        accessibilityLabel="搜索本机字体"
        className="h-8 text-sm"
      />
      {fonts[consumer].unavailable ? (
        <Text className="text-muted" style={{ fontSize: 12 }}>
          已保存的字体均不可用，当前使用系统默认
        </Text>
      ) : null}
      {error ? (
        <Text className="text-danger" style={{ fontSize: 12 }}>
          {error}
        </Text>
      ) : null}
      {directory.error ? (
        <>
          <Text className="text-danger">读取本机字体失败</Text>
          <Button onPress={directory.retry}>重试</Button>
        </>
      ) : null}
      <FlatList
        data={entries}
        keyExtractor={(entry) => fontSelectionKey(entry.selection)}
        style={{ flex: 1 }}
        initialNumToRender={8}
        maxToRenderPerBatch={6}
        windowSize={3}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          <Text className="text-muted">
            {directory.loading ? "正在读取本机字体…" : "没有匹配的字体"}
          </Text>
        }
        renderItem={({ item, index }) => (
          <>
            {index === 0 || entries[index - 1].source !== item.source ? (
              <Text className="text-muted" style={{ fontSize: 12, padding: 8 }}>
                {item.source === "bundled" ? "内置字体" : "本机字体"}
              </Text>
            ) : null}
            <FontRow
              entry={item}
              consumer={consumer}
              selected={selectedKeys.has(fontSelectionKey(item.selection))}
              disabled={saving || selectedKeys.has(fontSelectionKey(item.selection))}
              onPress={() => {
                setDraft((current) =>
                  current.some(
                    (font) => fontSelectionKey(font) === fontSelectionKey(item.selection),
                  )
                    ? current
                    : [...current, item.selection],
                );
              }}
            />
          </>
        )}
      />
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
        <Button variant="outline" size="sm" disabled={saving} onPress={() => onOpenChange(false)}>
          取消
        </Button>
        <Button size="sm" disabled={saving} onPress={() => void save()}>
          {saving ? "保存中…" : "保存"}
        </Button>
      </View>
    </View>
  );
  return (
    <AdaptiveModal
      name={`font-picker-${consumer}`}
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next);
      }}
      title={consumer === "ui" ? "UI 界面字体" : "编辑器字体"}
      dialogSize={{ width: 520, height: 560 }}
    >
      {content}
    </AdaptiveModal>
  );
}
