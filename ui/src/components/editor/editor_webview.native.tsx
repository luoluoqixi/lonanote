import { useHeaderHeight } from "@react-navigation/elements";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Keyboard, PixelRatio, StyleSheet, View } from "react-native";
import { runOnJS, useAnimatedReaction } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import WebView from "react-native-webview";
import { Text } from "rn-ui-kit";
import { triggerNativeHaptics, useToast, useUiColorScheme, useUiTheme } from "rn-ui-kit";
import { type KeyboardVisibilityPhase, useKeyboardAvoidance } from "rn-ui-kit/core";

import { isDev, isIos26Plus, os, systemLocale } from "@/api/common/platform";
import type { EditorPlatform } from "@/assets/editor/src/bridge/protocol";
import {
  EditorBridgeClient,
  createEditorBridgeBootstrap,
  createEditorInitializePayload,
  logEditorConsole,
} from "@/components/editor/bridge";
import {
  documentHistoryService,
  editorCommandCoordinator,
  editorInputLeaseCoordinator,
  saveCoordinator,
} from "@/components/editor/controllers";
import { useEditorResourceActivation, useEditorResourceContext } from "@/hooks/editor";
import { useGlobalSettings } from "@/hooks/settings";
import { useFontSettings } from "@/hooks/settings/use_font_settings";
import { type DocumentModel, type EditorViewSession, editorStore } from "@/stores/editor";

import { consumeSearchNavigation } from "./controllers/search_navigation";
import { getEditorDevUrl } from "./editor_dev_url";
import { EDITOR_HTML, initEditorHtml } from "./editor_html.native";
import { getMobileEditorToolbarContainerHeight } from "./editor_layout";
import { onError, onHttpError, onLoad, onLoadEnd, onLoadStart } from "./editor_webview_event";
import { resolveEditorSemanticColors } from "./theme/editor_theme";

type EditorWebViewProps = {
  active?: boolean;
  document: DocumentModel;
  editor: EditorViewSession;
  inputMethodEnabled?: boolean;
  mobileToolbarOverlayHeight?: number;
  onContentScroll?: (sample: {
    contentHeight: number;
    offsetY: number;
    viewportHeight: number;
  }) => void;
};

const MAX_SURFACE_RECOVERY_ATTEMPTS = 3;
const MOBILE_EDITOR_TOOLBAR_CONTAINER_HEIGHT = getMobileEditorToolbarContainerHeight(isIos26Plus());

type EditorWebViewHandle = WebView<{}> & {
  setEditorContentOffset?: (y: number) => void;
  setKeyboardScrollLockEnabled?: (enabled: boolean) => void;
};

function getSource(devMode: boolean) {
  const editorDevUrl = devMode ? getEditorDevUrl() : null;
  return editorDevUrl ? { uri: editorDevUrl } : { html: EDITOR_HTML.html };
}

function createBootstrapInjection(
  identity: ReturnType<typeof createEditorBridgeBootstrap>,
  canvas: string,
  text: string,
  colorScheme: "light" | "dark",
): string {
  const bootstrap = JSON.stringify({ canvas, colorScheme, identity, text });
  return `(function(){var bootstrap=${bootstrap};window.__LONANOTE_EDITOR_BRIDGE_BOOTSTRAP__=bootstrap.identity;var root=document.documentElement;if(root){root.style.setProperty("--lonanote-editor-canvas",bootstrap.canvas);root.style.setProperty("--lonanote-editor-text",bootstrap.text);root.style.colorScheme=bootstrap.colorScheme;root.style.backgroundColor=bootstrap.canvas;root.style.color=bootstrap.text;}})();true;`;
}

function getEditorPlatform(): EditorPlatform {
  const currentOs = os();
  return currentOs === "ios" || currentOs === "android" ? currentOs : "android";
}

function getContentBottomInset(
  platform: EditorPlatform,
  safeAreaBottom: number,
  keyboardHeight: number,
  mobileToolbarOverlayHeight: number,
): number {
  if (mobileToolbarOverlayHeight > 0) return mobileToolbarOverlayHeight;
  if (keyboardHeight > 0) {
    return (
      keyboardHeight +
      (platform === "android" ? safeAreaBottom : 0) +
      MOBILE_EDITOR_TOOLBAR_CONTAINER_HEIGHT
    );
  }
  return safeAreaBottom;
}

function getScrollIndicatorBottomInset(
  platform: EditorPlatform,
  safeAreaBottom: number,
  keyboardHeight: number,
  mobileToolbarOverlayHeight: number,
): number {
  if (mobileToolbarOverlayHeight > 0) return mobileToolbarOverlayHeight;
  return keyboardHeight > 0
    ? keyboardHeight +
        (platform === "android" ? safeAreaBottom : 0) +
        MOBILE_EDITOR_TOOLBAR_CONTAINER_HEIGHT
    : safeAreaBottom;
}

function RenderLoading({
  backgroundColor,
  overlay = false,
}: {
  backgroundColor: string;
  overlay?: boolean;
}) {
  return (
    <View
      style={[styles.statusContainer, overlay ? styles.loadingOverlay : null, { backgroundColor }]}
    >
      <ActivityIndicator />
    </View>
  );
}

export function EditorWebView({
  document,
  editor,
  inputMethodEnabled = true,
  mobileToolbarOverlayHeight = 0,
  onContentScroll,
}: EditorWebViewProps) {
  const { toast } = useToast();
  const toastRef = useRef(toast);
  toastRef.current = toast;
  const devMode = isDev();
  const headerHeight = useHeaderHeight();
  const insets = useSafeAreaInsets();
  const theme = useUiTheme();
  const colorScheme = useUiColorScheme();
  const editorColors = useMemo(
    () => resolveEditorSemanticColors(theme, colorScheme),
    [colorScheme, theme],
  );
  const { settings } = useGlobalSettings();
  const { editor: editorFont } = useFontSettings();
  const onResourceActivated = useEditorResourceActivation(document, editor.editorId);
  const resourceContext = useEditorResourceContext(document);
  const webViewRef = useRef<EditorWebViewHandle | null>(null);
  const bridgeClientRef = useRef<EditorBridgeClient | null>(null);
  const recoveryAttemptsRef = useRef(0);
  const [inited, setInited] = useState<boolean>(false);
  const [hasLoadingError, setHasLoadingError] = useState(false);
  const [keyboardHeight, setKeyboardHeight] = useState(() => Keyboard.metrics()?.height ?? 0);
  const [surfaceGeneration, setSurfaceGeneration] = useState(1);
  const revealSelection = useCallback(() => {
    bridgeClientRef.current?.revealSelection();
  }, []);
  const handleKeyboardPhaseChange = useCallback(
    (phase: KeyboardVisibilityPhase) => {
      if (phase === "visible") {
        revealSelection();
        webViewRef.current?.setKeyboardScrollLockEnabled?.(false);
      } else if (phase === "hidden") {
        webViewRef.current?.setKeyboardScrollLockEnabled?.(false);
      }
    },
    [revealSelection],
  );
  const keyboard = useKeyboardAvoidance({ onPhaseChange: handleKeyboardPhaseChange });
  const updateKeyboardHeight = useCallback(
    (height: number) => {
      setKeyboardHeight(Math.max(height, 0));
      if (os() === "ios" && height > 0) revealSelection();
    },
    [revealSelection],
  );
  useAnimatedReaction(
    () => keyboard.height.value,
    (height, previousHeight) => {
      if (previousHeight !== null && Math.abs(height - previousHeight) < 0.5) return;
      runOnJS(updateKeyboardHeight)(height);
    },
    [updateKeyboardHeight],
  );
  const restartSurface = useCallback(() => {
    if (recoveryAttemptsRef.current >= MAX_SURFACE_RECOVERY_ATTEMPTS) {
      setHasLoadingError(true);
      return;
    }
    recoveryAttemptsRef.current += 1;
    setSurfaceGeneration((generation) => generation + 1);
  }, []);
  const identity = useMemo(
    () =>
      createEditorBridgeBootstrap(
        editor.editorId,
        document.documentId,
        surfaceGeneration,
        resourceContext.revision,
      ),
    [document.documentId, editor.editorId, surfaceGeneration, resourceContext.revision],
  );

  const initializePayload = useMemo(
    () =>
      createEditorInitializePayload(
        document,
        editor,
        {
          platform: getEditorPlatform(),
          colorScheme,
          colors: editorColors,
          safeAreaInsets: insets,
          contentInsets: {
            top: headerHeight,
            right: insets.right,
            bottom: getContentBottomInset(
              getEditorPlatform(),
              insets.bottom,
              keyboardHeight,
              mobileToolbarOverlayHeight,
            ),
            left: insets.left,
          },
          locale: systemLocale(),
          pixelRatio: PixelRatio.get(),
          fontScale: PixelRatio.getFontScale(),
          reducedMotion: false,
        },
        {
          font: editorFont.font,
          lineNumbers:
            editor.preferenceOverrides.lineNumbers ?? settings.editorDefaults.showLineNumber,
          lineWrapping:
            editor.preferenceOverrides.lineWrapping ?? !settings.editorDefaults.disableLineWrap,
          // 预览必须由所见即所得渲染器接管，不能沿用已缓存的源码模式偏好。
          sourceMode:
            !editor.previewMode &&
            (editor.preferenceOverrides.sourceMode ?? settings.editorDefaults.sourceMode),
          linkOpenRequiresCtrl: settings.editorDefaults.linkOpenRequiresCtrl,
        },
        resourceContext.context,
      ),
    [
      colorScheme,
      document,
      editor,
      headerHeight,
      insets,
      keyboardHeight,
      mobileToolbarOverlayHeight,
      resourceContext.context,
      settings,
      editorColors,
      editorFont.font,
    ],
  );
  const initializePayloadRef = useRef(initializePayload);
  initializePayloadRef.current = initializePayload;
  const bridgeClient = useMemo(
    () =>
      new EditorBridgeClient({
        identity,
        send: (serializedMessage) => webViewRef.current?.postMessage(serializedMessage),
        getInitializePayload: () => initializePayloadRef.current,
        onDocumentChanged: (payload) => {
          const accepted = documentHistoryService.submit(
            document.documentId,
            editor.editorId,
            payload,
          );
          if (accepted) saveCoordinator.scheduleAutoSave(document.documentId);
          return accepted;
        },
        onHistoryRequested: (direction) => {
          documentHistoryService.history(document.documentId, direction, editor.editorId);
          saveCoordinator.scheduleAutoSave(document.documentId);
        },
        onEditorReady: () => {
          recoveryAttemptsRef.current = 0;
          bridgeClientRef.current?.syncHistoryStatus(
            documentHistoryService.status(document.documentId),
          );
          editorStore.getState().setEditorBridgeState(editor.editorId, "ready");
          void consumeSearchNavigation(
            editor.editorId,
            (command) => bridgeClientRef.current!.executeCommand(command),
            () => editorInputLeaseCoordinator.synchronizeSearchSurface(editor.editorId),
          );
          if (editorStore.getState().activeEditorId === editor.editorId)
            void editorInputLeaseCoordinator
              .requestLease(editor.editorId)
              .then(() => editorCommandCoordinator.focusIfActive(editor.editorId))
              .catch(() => undefined);
          const pendingAnchor = editorStore.getState().editorsById[editor.editorId]?.pendingAnchor;
          if (pendingAnchor) {
            editorStore.getState().setEditorPendingAnchor(editor.editorId, null);
            void bridgeClientRef.current
              ?.executeCommand({ type: "navigation.scrollToAnchor", fragment: pendingAnchor })
              .catch(() => undefined);
          }
        },
        onEditorStateChanged: (snapshot) =>
          editorStore.getState().setEditorStateSnapshot(editor.editorId, snapshot),
        onEditorFocusChanged: (focused) =>
          editorInputLeaseCoordinator.handleFocusChanged(editor.editorId, focused),
        onEditorInputRequested: () => {
          editorStore.getState().setActiveEditor(editor.editorId);
          void editorInputLeaseCoordinator
            .requestLease(editor.editorId)
            .then(() => editorCommandCoordinator.focusIfActive(editor.editorId))
            .catch(() => undefined);
        },
        onViewportScrollRequested: ({ y }) => {
          if (os() === "ios") webViewRef.current?.setEditorContentOffset?.(y);
        },
        onSaveRequested: () => {
          void saveCoordinator
            .requestSaveDocument(document.documentId)
            .catch((error) =>
              toastRef.current.error(error instanceof Error ? error.message : "保存文档失败"),
            );
        },
        onTaskToggled: () => triggerNativeHaptics(true),
        onConsole: logEditorConsole,
        onResourceActivated,
        onFatal: () => {
          editorStore.getState().setEditorBridgeState(editor.editorId, "failed");
          restartSurface();
        },
      }),
    [document.documentId, editor.editorId, identity, onResourceActivated, restartSurface],
  );
  bridgeClientRef.current = bridgeClient;

  useEffect(() => {
    editorStore.getState().setEditorBridgeState(editor.editorId, "loading", identity.generation);
    return () => {
      bridgeClient.dispose();
      editorStore.getState().setEditorBridgeState(editor.editorId, "detached");
    };
  }, [bridgeClient, editor.editorId, identity.generation]);

  useEffect(
    () =>
      saveCoordinator.registerCaptureProvider(document.documentId, editor.editorId, () =>
        bridgeClient.captureDocument(),
      ),
    [bridgeClient, document.documentId, editor.editorId],
  );

  useEffect(
    () =>
      editorInputLeaseCoordinator.registerProvider(editor.editorId, {
        applyDocumentRevision: (revision, text) =>
          bridgeClient.applyDocumentRevision(revision, text),
        blur: () => bridgeClient.executeCommand({ type: "editor.blur" }).then(() => undefined),
        captureDocument: () => bridgeClient.captureDocument(),
        setInputEnabled: (enabled, token, identityRevision) =>
          bridgeClient.setInputEnabled(enabled, token, identityRevision),
      }),
    [bridgeClient, editor.editorId],
  );

  useEffect(
    () =>
      editorCommandCoordinator.registerProvider(editor.editorId, (command, snapshot) =>
        snapshot
          ? bridgeClient.executeContextCommand(snapshot, command)
          : bridgeClient.executeCommand(command),
      ),
    [bridgeClient, editor.editorId],
  );

  useEffect(() => {
    bridgeClient.syncDocumentRevision(
      document.draftRevision,
      document.draft,
      documentHistoryService.selectionFor(editor.editorId, document.draftRevision),
    );
    bridgeClient.syncHistoryStatus(documentHistoryService.status(document.documentId));
  }, [bridgeClient, document.draft, document.draftRevision]);

  useEffect(() => {
    bridgeClient.syncRuntime(initializePayload.runtime);
    bridgeClient.syncPreferences(initializePayload.preferences);
  }, [bridgeClient, initializePayload.preferences, initializePayload.runtime]);

  useEffect(() => {
    if (devMode) {
      setInited(true);
      return;
    }
    let isActive = true;
    initEditorHtml()
      .then(() => {
        if (isActive) setInited(true);
      })
      .catch(() => {
        if (isActive) setHasLoadingError(true);
      });
    return () => {
      isActive = false;
    };
  }, [devMode]);

  if (hasLoadingError) {
    return (
      <View style={[styles.statusContainer, { backgroundColor: editorColors.canvas }]}>
        <Text style={{ color: editorColors.textMuted }}>编辑器资源加载失败</Text>
      </View>
    );
  }

  if (resourceContext.isLoading) {
    return <RenderLoading backgroundColor={editorColors.canvas} />;
  }
  if (!inited) {
    return <RenderLoading backgroundColor={editorColors.canvas} />;
  }

  return (
    <WebView<{}>
      key={identity.channelId}
      ref={webViewRef}
      decelerationRate={0.998}
      injectedJavaScriptBeforeContentLoaded={createBootstrapInjection(
        identity,
        editorColors.canvas,
        editorColors.text,
        colorScheme,
      )}
      injectedJavaScriptObject={{ lonanoteEditorBridge: identity }}
      hideKeyboardAccessoryView={os() === "ios"}
      inputMethodEnabled={inputMethodEnabled}
      indicatorStyle={colorScheme === "dark" ? "white" : "black"}
      javaScriptEnabled
      onContentProcessDidTerminate={restartSurface}
      onError={(event) => {
        onError(event);
        restartSurface();
      }}
      onHttpError={onHttpError}
      onLoad={(event) => {
        onLoad(event);
        bridgeClient.initializeSurface();
      }}
      onLoadEnd={onLoadEnd}
      onLoadStart={(event) => {
        editorStore.getState().setEditorBridgeState(editor.editorId, "handshaking");
        onLoadStart(event);
      }}
      onMessage={(event) => bridgeClient.handleSerializedMessage(event.nativeEvent.data)}
      onRenderProcessGone={restartSurface}
      onScroll={(event) =>
        onContentScroll?.({
          contentHeight: event.nativeEvent.contentSize.height,
          offsetY: event.nativeEvent.contentOffset.y,
          viewportHeight: event.nativeEvent.layoutMeasurement.height,
        })
      }
      originWhitelist={["*"]}
      removeIosKeyboardObserver={os() === "ios"}
      renderLoading={() => <RenderLoading backgroundColor={editorColors.canvas} overlay />}
      scrollIndicatorInsets={{
        top: headerHeight,
        bottom: getScrollIndicatorBottomInset(
          getEditorPlatform(),
          insets.bottom,
          keyboardHeight,
          mobileToolbarOverlayHeight,
        ),
      }}
      setBuiltInZoomControls={false}
      setDisplayZoomControls={false}
      source={getSource(devMode)}
      startInLoadingState
      containerStyle={{ backgroundColor: editorColors.canvas }}
      style={[styles.webView, { backgroundColor: editorColors.canvas }]}
    />
  );
}

const styles = StyleSheet.create({
  loadingOverlay: {
    ...StyleSheet.absoluteFillObject,
  },
  statusContainer: {
    alignItems: "center",
    flex: 1,
    justifyContent: "center",
  },
  webView: {
    flex: 1,
  },
});
