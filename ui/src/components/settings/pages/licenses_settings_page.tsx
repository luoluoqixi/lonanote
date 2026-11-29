import { memo, startTransition, useDeferredValue, useEffect, useMemo, useState } from "react";
import { FlatList, View } from "react-native";
import {
  Button,
  NativeListItem,
  NativeListNavigationItem,
  NativeListSection,
  SearchField,
  Text,
} from "rn-ui-kit";
import type { NativeListItemBaseProps, NativeListSectionProps } from "rn-ui-kit";

import type { LicenseSummary } from "@/api/commands/app/licenses";
import { clipboard } from "@/api/commands/system";
import { os } from "@/api/common";
import {
  loadAllLicenseText,
  useLicenseDetail,
  useLicenseList,
} from "@/hooks/settings/use_license_text";
import { useToast } from "@/hooks/ui";

import { SettingsList } from "../settings_list";
import type { SettingsPageProps } from "../settings_metadata";
import { useSettingsPresentation } from "../use_settings_presentation";

const LICENSE_LIST_BATCH_SIZE = 24;

function licenseSubtitle(entry: LicenseSummary) {
  const version = entry.members ? `${entry.members.length} 个子包` : entry.versions.join(", ");
  return [version, entry.licenses.join(" / ")].filter(Boolean).join(" · ");
}

function CopyLicensesButton({
  getText,
  label,
}: {
  getText?: () => string | Promise<string>;
  label: string;
}) {
  const { toast } = useToast();
  const [copying, setCopying] = useState(false);
  return (
    <Button
      size="sm"
      variant="secondary"
      disabled={!getText || copying}
      onPress={async () => {
        if (!getText || copying) return;
        setCopying(true);
        try {
          await clipboard.writeText(await getText());
          toast.info("已复制许可文本");
        } catch {
          toast.error("复制失败");
        } finally {
          setCopying(false);
        }
      }}
    >
      {label}
    </Button>
  );
}

function LicenseDetails({
  name,
  paddingHorizontal = 0,
  tracksNavigationBarScrollEdge = false,
}: {
  name?: string;
  paddingHorizontal?: number;
  tracksNavigationBarScrollEdge?: boolean;
}) {
  const { data: entry, error, loading } = useLicenseDetail(name);
  const subtitle = entry && licenseSubtitle(entry);
  const adjustsIosInsets = tracksNavigationBarScrollEdge && os() === "ios";
  return (
    <FlatList
      key={name}
      testID="license-details-scroll"
      style={{ flex: 1, minHeight: 0 }}
      data={entry?.blocks}
      keyExtractor={(_block, index) => String(index)}
      initialNumToRender={8}
      maxToRenderPerBatch={8}
      windowSize={5}
      contentInsetAdjustmentBehavior={adjustsIosInsets ? "automatic" : undefined}
      automaticallyAdjustsScrollIndicatorInsets={adjustsIosInsets ? true : undefined}
      contentContainerStyle={{ paddingHorizontal, paddingVertical: 16 }}
      ListHeaderComponent={
        entry ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, marginBottom: 12 }}>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text className="font-semibold">{entry.name}</Text>
              {subtitle ? <Text className="text-muted">{subtitle}</Text> : null}
            </View>
            <CopyLicensesButton getText={() => entry.blocks.join("")} label="复制" />
          </View>
        ) : (
          <Text className="text-muted">
            {error ?? (loading ? "正在读取开源许可…" : "找不到此许可")}
          </Text>
        )
      }
      renderItem={({ item }) => (
        <Text selectable className="whitespace-pre-wrap" style={{ fontSize: 12, lineHeight: 20 }}>
          {item}
        </Text>
      )}
    />
  );
}

export function LicenseDetailsSettingsPage({
  pageParams,
  tracksNavigationBarScrollEdge,
}: SettingsPageProps) {
  return (
    <LicenseDetails
      name={pageParams?.name}
      paddingHorizontal={16}
      tracksNavigationBarScrollEdge={tracksNavigationBarScrollEdge}
    />
  );
}

function LicenseListRowContent({
  entry,
  itemStyle,
  onNavigate,
  onSelect,
}: {
  entry: LicenseSummary;
  itemStyle: Partial<NativeListItemBaseProps>;
  onNavigate: SettingsPageProps["onNavigate"];
  onSelect: (name: string) => void;
}) {
  const Item = onNavigate ? NativeListNavigationItem : NativeListItem;
  return (
    <Item
      {...itemStyle}
      title={entry.name}
      subtitle={licenseSubtitle(entry) || undefined}
      chevron
      onPress={() => {
        if (onNavigate) onNavigate("licenseDetails", { name: entry.name });
        else onSelect(entry.name);
      }}
    />
  );
}

const LicenseListRow = memo(LicenseListRowContent);

function LicenseList({
  entries,
  itemStyle,
  sectionStyle,
  paused,
  onNavigate,
  onSelect,
  tracksNavigationBarScrollEdge,
}: {
  entries: LicenseSummary[];
  itemStyle: Partial<NativeListItemBaseProps>;
  sectionStyle: Partial<NativeListSectionProps>;
  paused: boolean;
  onNavigate: SettingsPageProps["onNavigate"];
  onSelect: (name: string) => void;
  tracksNavigationBarScrollEdge: boolean;
}) {
  const [progress, setProgress] = useState<{ entries: LicenseSummary[]; count: number }>();
  const count = progress?.entries === entries ? progress.count : LICENSE_LIST_BATCH_SIZE;

  useEffect(() => {
    if (paused || count >= entries.length) return;
    const frame = requestAnimationFrame(() => {
      startTransition(() => setProgress({ entries, count: count + LICENSE_LIST_BATCH_SIZE }));
    });
    return () => cancelAnimationFrame(frame);
  }, [count, entries, paused]);

  return (
    <SettingsList
      style={{ flex: 1 }}
      tracksNavigationBarScrollEdge={tracksNavigationBarScrollEdge}
      keyboardShouldPersistTaps="handled"
    >
      <NativeListSection {...sectionStyle}>
        {entries.slice(0, count).map((entry) => (
          <LicenseListRow
            key={entry.name}
            entry={entry}
            itemStyle={itemStyle}
            onNavigate={onNavigate}
            onSelect={onSelect}
          />
        ))}
      </NativeListSection>
    </SettingsList>
  );
}

export function LicensesSettingsPage({
  onNavigate,
  tracksNavigationBarScrollEdge = false,
}: SettingsPageProps = {}) {
  const presentation = useSettingsPresentation();
  const { data: entries, error, loading } = useLicenseList();
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const filter = useDeferredValue(query.trim().toLowerCase());
  const visibleEntries = useMemo(
    () =>
      (entries ?? []).filter(
        (entry) =>
          !filter ||
          [entry.name, ...entry.versions, ...entry.licenses, ...(entry.members ?? [])].some(
            (value) => value.toLowerCase().includes(filter),
          ),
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
            paddingTop: presentation.desktop ? 0 : 8,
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
          {presentation.desktop ? (
            <CopyLicensesButton
              getText={entries ? loadAllLicenseText : undefined}
              label="复制全部"
            />
          ) : null}
        </View>
        {visibleEntries.length === 0 ? (
          <Text className="text-muted" style={{ padding: 16 }}>
            {error ?? (loading ? "正在读取开源许可…" : filter ? "没有匹配的许可" : "暂无许可")}
          </Text>
        ) : (
          <LicenseList
            entries={visibleEntries}
            itemStyle={presentation.item}
            sectionStyle={presentation.section}
            paused={selected !== null}
            onNavigate={onNavigate}
            onSelect={setSelected}
            tracksNavigationBarScrollEdge={tracksNavigationBarScrollEdge}
          />
        )}
      </View>
      {selected ? (
        <View style={{ flex: 1, minHeight: 0 }}>
          <View style={{ alignSelf: "flex-start" }}>
            <Button size="sm" variant="ghost" onPress={() => setSelected(null)}>
              返回
            </Button>
          </View>
          <LicenseDetails name={selected} />
        </View>
      ) : null}
    </View>
  );
}
