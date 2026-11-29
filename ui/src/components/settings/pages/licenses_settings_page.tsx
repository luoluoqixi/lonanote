import { useDeferredValue, useMemo, useState } from "react";
import { FlatList, View } from "react-native";
import { Button, NativeListItem, NativeListSection, SearchField, Text } from "rn-ui-kit";

import { clipboard } from "@/api/commands/system";
import { useLicenseText } from "@/hooks/settings/use_license_text";
import { useToast } from "@/hooks/ui";

import { type LicenseEntry, licenseTextBlocks, parseLicenses } from "../licenses_model";
import { SettingsList } from "../settings_list";
import type { SettingsPageProps } from "../settings_metadata";
import { useSettingsPresentation } from "../use_settings_presentation";

function licenseSubtitle(entry: LicenseEntry) {
  return [entry.versions.join(", "), entry.licenses.join(" / ")].filter(Boolean).join(" · ");
}

function CopyLicensesButton({ text, label }: { text: string; label: string }) {
  const { toast } = useToast();
  return (
    <Button
      size="sm"
      variant="secondary"
      disabled={!text}
      onPress={() => {
        void clipboard
          .writeText(text)
          .then(() => toast.info("已复制许可文本"))
          .catch(() => toast.error("复制失败"));
      }}
    >
      {label}
    </Button>
  );
}

function LicenseDetails({ entry, onBack }: { entry: LicenseEntry; onBack?: () => void }) {
  const text = useMemo(() => entry.sections.join("\n\n"), [entry]);
  const blocks = useMemo(() => licenseTextBlocks(text), [text]);
  const subtitle = licenseSubtitle(entry);

  return (
    <View style={{ flex: 1, minHeight: 0, gap: 12 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {onBack ? (
          <Button size="sm" variant="ghost" onPress={onBack}>
            返回
          </Button>
        ) : null}
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text className="font-semibold">{entry.name}</Text>
          {subtitle ? <Text className="text-muted">{subtitle}</Text> : null}
        </View>
        <CopyLicensesButton text={text} label="复制" />
      </View>
      <FlatList
        data={blocks}
        keyExtractor={(block) => block.id}
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={5}
        contentContainerStyle={{ paddingBottom: 16 }}
        renderItem={({ item }) => (
          <Text selectable className="whitespace-pre-wrap" style={{ fontSize: 12, lineHeight: 20 }}>
            {item.text}
          </Text>
        )}
      />
    </View>
  );
}

export function LicenseDetailsSettingsPage({ pageParams }: SettingsPageProps) {
  const { text, error, loading } = useLicenseText();
  const entry = useMemo(
    () => parseLicenses(text).find((license) => license.name === pageParams?.name),
    [text, pageParams?.name],
  );
  return (
    <View style={{ flex: 1, padding: 16 }}>
      {entry ? (
        <LicenseDetails entry={entry} />
      ) : (
        <Text className="text-muted">
          {error ?? (loading ? "正在读取开源许可…" : "找不到此许可")}
        </Text>
      )}
    </View>
  );
}

export function LicensesSettingsPage({
  onNavigate,
  tracksNavigationBarScrollEdge = false,
}: SettingsPageProps = {}) {
  const presentation = useSettingsPresentation();
  const { text, error, loading } = useLicenseText();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<LicenseEntry | null>(null);
  const filter = useDeferredValue(query.trim().toLowerCase());
  const entries = useMemo(() => parseLicenses(text), [text]);
  const visibleEntries = useMemo(
    () =>
      entries.filter(
        (entry) =>
          !filter || `${entry.name} ${licenseSubtitle(entry)}`.toLowerCase().includes(filter),
      ),
    [entries, filter],
  );

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View style={{ flex: 1, minHeight: 0, display: selected ? "none" : "flex" }}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 8,
            paddingHorizontal: presentation.desktop ? 0 : 16,
            paddingBottom: 8,
          }}
        >
          <View style={{ flex: 1, minWidth: 0 }}>
            <SearchField
              accessibilityLabel="搜索开源许可"
              placeholder="搜索"
              value={query}
              onChangeText={setQuery}
              inputProps={{ herouiNativeProps: { autoCapitalize: "none", autoCorrect: false } }}
            />
          </View>
          <CopyLicensesButton text={text} label="复制全部" />
        </View>
        {visibleEntries.length === 0 ? (
          <Text className="text-muted" style={{ padding: 16 }}>
            {error ?? (loading ? "正在读取开源许可…" : filter ? "没有匹配的许可" : "暂无许可")}
          </Text>
        ) : (
          <SettingsList
            style={{ flex: 1 }}
            tracksNavigationBarScrollEdge={tracksNavigationBarScrollEdge}
            keyboardShouldPersistTaps="handled"
          >
            <NativeListSection {...presentation.section}>
              {visibleEntries.map((entry) => (
                <NativeListItem
                  {...presentation.item}
                  key={entry.name}
                  title={entry.name}
                  subtitle={licenseSubtitle(entry) || undefined}
                  chevron
                  onPress={() => {
                    if (onNavigate) onNavigate("licenseDetails", { name: entry.name });
                    else setSelected(entry);
                  }}
                />
              ))}
            </NativeListSection>
          </SettingsList>
        )}
      </View>
      {selected ? <LicenseDetails entry={selected} onBack={() => setSelected(null)} /> : null}
    </View>
  );
}
