import { useEffect, useRef } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { Text } from "rn-ui-kit";

import { clipboard } from "@/api/commands/system/clipboard";
import { editorWindows } from "@/api/commands/win/editor_windows";
import { useAppViewShortcuts } from "@/components/app_menu/use_app_view_shortcuts";
import { editorWindowService } from "@/components/editor/controllers/editor_window_service";
import { DesktopEditorArea } from "@/components/editor/desktop/desktop_editor_area";
import { EditorTitleBar } from "@/components/window/editor_titlebar";
import { useDesktopWindowLifecycle } from "@/hooks/editor/use_desktop_window_lifecycle";
import { useWindowTitle } from "@/hooks/editor/use_desktop_window_title";
import { useEditorSession } from "@/hooks/editor/use_editor_session";
import { useEditorWindows } from "@/hooks/editor/use_editor_windows";

export function AuxiliaryEditorShell() {
  const openSearch = async () => {
    await editorWindowService.requestOwner("open-workspace-search", null);
  };
  useAppViewShortcuts(async (action) => {
    if (action === "openWorkspaceSearch") await openSearch();
  });
  useEffect(() => {
    let disposed = false;
    let unlisten: (() => void) | undefined;
    void import("@tauri-apps/api/event")
      .then(async ({ listen }) => {
        const stop = await listen<string>("lonanote://menu-action", ({ payload }) => {
          if (payload === "openWorkspaceSearch") void openSearch().catch(console.warn);
        });
        if (disposed) stop();
        else unlisten = stop;
      })
      .catch(console.warn);
    return () => {
      disposed = true;
      unlisten?.();
    };
  }, []);
  useDesktopWindowLifecycle();
  const title = useWindowTitle();
  const state = useEditorWindows();
  const { openEditorIds } = useEditorSession();
  const hadTabs = useRef(false);
  useEffect(() => {
    if (openEditorIds.length) {
      hadTabs.current = true;
      return;
    }
    if (!state.ready || !hadTabs.current) return;
    const timer = setTimeout(() => {
      void editorWindows.closeCurrent().catch(console.error);
    }, 100);
    return () => clearTimeout(timer);
  }, [state.ready, openEditorIds.length]);
  return (
    <View nativeID="auxiliary-editor-shell" style={styles.root}>
      <EditorTitleBar title={title} showPin />
      <View style={styles.content}>
        <DesktopEditorArea />
        {!state.connected && (
          <View style={styles.disconnected}>
            <Text
              herouiNativeProps={{ accessibilityRole: "alert" }}
              herouiWebProps={{ role: "alert" }}
            >
              {state.ownerDestroyed
                ? "原窗口已意外关闭，草稿已保留。请复制草稿后关闭此窗口。"
                : "编辑器连接已断开，草稿已保留。重新连接前暂停编辑。"}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() =>
                void editorWindowService
                  .getRecoveryDraft()
                  .then(clipboard.writeText)
                  .catch(console.error)
              }
            >
              <Text>复制保留的草稿</Text>
            </Pressable>
            {!state.ownerDestroyed && (
              <Pressable
                accessibilityRole="button"
                onPress={() => void editorWindowService.retry().catch(console.error)}
              >
                <Text>重新连接</Text>
              </Pressable>
            )}
          </View>
        )}
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  root: { flex: 1, minHeight: 0 },
  content: { flex: 1, minHeight: 0, position: "relative" },
  disconnected: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(128,128,128,0.3)",
    alignItems: "center",
    justifyContent: "center",
  },
});
