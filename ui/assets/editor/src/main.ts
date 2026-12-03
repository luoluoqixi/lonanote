import { Transaction } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { type ImageRetryContext, PurrMDFeatures, commands } from "purrmd";

import { installEditorAppMenuKeys } from "./bridge/app_menu_key";
import { installEditorPointerEvents } from "./bridge/pointer";
import {
  EDITOR_BRIDGE_PROTOCOL_VERSION,
  type EditorBridgeBootstrap,
  type EditorBridgeError,
  type EditorBridgeEvent,
  type EditorBridgeMessage,
  type EditorBridgeRequest,
  type EditorCommand,
  type EditorConsoleLevel,
  type EditorConsolePayload,
  type EditorDocumentRevisionPayload,
  type EditorInitializePayload,
  type EditorInputEnabledPayload,
  type EditorPreferences,
  type EditorResourceActivatedPayload,
  type EditorResourceContext,
  type EditorRuntimeUpdatePayload,
  type EditorStateSnapshot,
  isEditorBridgeBootstrap,
  isEditorCommand,
  isEditorContextCommandPayload,
  isEditorDocumentRevisionPayload,
  isEditorInitializePayload,
  isEditorInputEnabledPayload,
  isEditorPreferencesUpdatePayload,
  isEditorRuntimeUpdatePayload,
  parseEditorBridgeMessage,
} from "./bridge/protocol";
import { applyTextChange, normalizeEditorText, textChange } from "./bridge/text_change";
import { ANDROID_SELECTION_BOTTOM_OFFSET, EDITOR_MESSAGE_DEDUPLICATION_LIMIT } from "./consts";
import { installDesktopBackgroundFocus } from "./core/background_focus";
import { desktopSlashMenu } from "./core/desktop_slash_menu";
import { applyEditorFocusCommand } from "./core/focus_command";
import { loadFont } from "./core/font_loading";
import { createFontPresentation, fontFamilyStack } from "./core/font_presentation";
import { applyEditorInputLease } from "./core/input_lease";
import { resolveSearchMatchRange } from "./core/search_navigation";
import {
  captureEditorViewState,
  restoreEditorScroll,
  restoreEditorViewState,
} from "./core/view_snapshot";
import { createDesktopScrollbar } from "./desktop_scrollbar";
import { LonaEditor } from "./index";
import { getEditorLinkOpenMode, shouldActivateEditorLink } from "./resources/link_activation";
import {
  parseEditorResourceReference,
  resolveEditorResourceReference,
} from "./resources/resource_reference";
import { createEditorResourceRetryUrl, resolveEditorResourceUrl } from "./resources/resource_url";
import "./styles.css";

const root = document.getElementById("editor");

if (!root) {
  throw new Error("编辑器根节点不存在");
}

// 让底部 safe area 进入文档流，避免 WebView/CodeMirror 的溢出内容覆盖它。
const bottomSafeArea = document.createElement("div");
bottomSafeArea.id = "editor-bottom-safe-area";
bottomSafeArea.setAttribute("aria-hidden", "true");
document.body.append(bottomSafeArea);
const desktopScrollbar = createDesktopScrollbar(root);

const TOUCH_CLICK_COORDINATE_MAX_AGE_MS = 1_000;
const TOUCH_TAP_MAX_MOVEMENT_PX = 12;
let lastTouchEnd: { x: number; y: number; recordedAt: number } | null = null;
let activeTouch: { identifier: number; x: number; y: number; moved: boolean } | null = null;
let suppressNextEditorClickUntil = 0;

function takeRecentTouchEnd() {
  const touchEnd = lastTouchEnd;
  lastTouchEnd = null;
  return touchEnd !== null &&
    performance.now() - touchEnd.recordedAt <= TOUCH_CLICK_COORDINATE_MAX_AGE_MS
    ? touchEnd
    : null;
}

function isPurrMdImageWidget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(".purrmd-cm-image-wrap, .purrmd-cm-image-link-wrap") !== null
  );
}

document.body.addEventListener(
  "touchstart",
  (event) => {
    if (session?.runtime.platform !== "ios") {
      activeTouch = null;
      lastTouchEnd = null;
      return;
    }
    if (event.touches.length !== 1 || event.changedTouches.length !== 1) {
      activeTouch = null;
      return;
    }
    const touch = event.changedTouches[0];
    activeTouch = {
      identifier: touch.identifier,
      x: touch.clientX,
      y: touch.clientY,
      moved: false,
    };
  },
  { capture: true, passive: true },
);
document.body.addEventListener(
  "touchmove",
  (event) => {
    if (session?.runtime.platform !== "ios") return;
    if (!activeTouch) return;
    const touch = Array.from(event.changedTouches).find(
      (candidate) => candidate.identifier === activeTouch?.identifier,
    );
    if (!touch) return;
    if (
      Math.hypot(touch.clientX - activeTouch.x, touch.clientY - activeTouch.y) >
      TOUCH_TAP_MAX_MOVEMENT_PX
    ) {
      activeTouch.moved = true;
    }
  },
  { capture: true, passive: true },
);
document.body.addEventListener(
  "touchend",
  (event) => {
    if (session?.runtime.platform !== "ios") {
      activeTouch = null;
      lastTouchEnd = null;
      return;
    }
    const touch = event.changedTouches[0];
    const isTap =
      event.changedTouches.length === 1 &&
      event.touches.length === 0 &&
      activeTouch?.identifier === touch?.identifier &&
      !activeTouch.moved;
    activeTouch = null;
    if (!isTap || !touch) {
      lastTouchEnd = null;
      return;
    }
    lastTouchEnd = { x: touch.clientX, y: touch.clientY, recordedAt: performance.now() };
  },
  { capture: true, passive: true },
);
document.body.addEventListener("touchcancel", () => {
  lastTouchEnd = null;
  activeTouch = null;
});

// iOS WKWebView 在隐藏 Markdown formatting 的 decoration 边界偶尔会把合成 mousedown 映射到文档起点。
// 对普通文本触摸使用已记录的 touchend 坐标走安全定位；交互 widget 继续交给自身处理。
document.body.addEventListener(
  "mousedown",
  (event) => {
    if (
      !session ||
      session.runtime.platform !== "ios" ||
      event.button !== 0 ||
      event.detail > 1 ||
      !(event.target instanceof Element)
    )
      return;
    if (!getRoot().contains(event.target)) return;
    if (!event.target.closest(".cm-line")) return;
    // 分割线由 PurrMD 自己的 mousedown handler 选择完整 Markdown 文本，不能提前截断。
    if (event.target.closest(".purrmd-cm-horizontal-rule")) return;
    if (isPurrMdImageWidget(event.target)) {
      takeRecentTouchEnd();
      // 保留 PurrMD 的 mousedown 传播以选择完整图片 Markdown，但禁止 iOS 先闪出原生图片选区。
      event.preventDefault();
      return;
    }
    if (event.target.closest('a, button, img, input, [contenteditable="false"], [role="button"]')) {
      return;
    }
    const touchEnd = takeRecentTouchEnd();
    if (!touchEnd) return;
    // 无法可靠定位时不吞掉原生手势，否则空白/装饰间隙点击会失去输入焦点，iOS 不会弹出软键盘。
    if (!session.editor.focus({ x: touchEnd.x, y: touchEnd.y })) return;
    event.preventDefault();
    event.stopPropagation();
    suppressNextEditorClickUntil = performance.now() + TOUCH_CLICK_COORDINATE_MAX_AGE_MS;
  },
  { capture: true },
);

/** 空白 body 区域点击时，将焦点交给距离触点最近的文档位置。 */
document.body.addEventListener("click", (event) => {
  if (performance.now() <= suppressNextEditorClickUntil) {
    suppressNextEditorClickUntil = 0;
    return;
  }
  if ((event.target !== document.body && event.target !== getRoot()) || !session) {
    return;
  }
  const touchEnd = takeRecentTouchEnd();
  session.editor.focus(
    touchEnd ? { x: touchEnd.x, y: touchEnd.y } : { x: event.clientX, y: event.clientY },
  );
});

function getRoot(): HTMLElement {
  if (!root) {
    throw new Error("编辑器根节点不存在");
  }
  return root;
}

type SurfaceSession = {
  identity: EditorBridgeBootstrap;
  editor: LonaEditor;
  documentRevision: number;
  canUndo: boolean;
  canRedo: boolean;
  localSequence: number;
  lastText: string;
  compositionBoundary: boolean;
  leaseToken?: string;
  identityRevision?: number;
  selectionVersion: number;
  suppressDocumentChange: boolean;
  pendingDocumentChange: boolean;
  stateRevision: number;
  runtime: EditorRuntimeUpdatePayload;
  preferences: EditorPreferences;
  documentReadOnly: boolean;
  inputEnabled: boolean;
  resources: EditorResourceContext;
  documentWorkspacePath: string | null;
};

let bootstrap = getBootstrap();
let session: SurfaceSession | null = null;
installDesktopBackgroundFocus(getRoot(), () => session);
let nextMessageSequence = 1;
const receivedMessageIds = new Set<string>();

function getBootstrap(): EditorBridgeBootstrap | null {
  const preloadedBootstrap = window.__LONANOTE_EDITOR_BRIDGE_BOOTSTRAP__;
  if (isEditorBridgeBootstrap(preloadedBootstrap)) return preloadedBootstrap;
  try {
    const raw = window.ReactNativeWebView?.injectedObjectJson?.();
    const parsed = typeof raw === "string" ? JSON.parse(raw) : null;
    const value = parsed?.lonanoteEditorBridge;
    return isEditorBridgeBootstrap(value) ? value : null;
  } catch {
    return null;
  }
}

function isStandaloneDevelopmentMode(): boolean {
  return (
    import.meta.env.DEV &&
    window.parent === window &&
    new URLSearchParams(window.location.search).get("standalone") === "1"
  );
}

function createStandaloneInitializeRequest(): EditorBridgeRequest {
  const requestedTheme = new URLSearchParams(window.location.search).get("theme");
  const darkMode =
    requestedTheme === "dark" ||
    (requestedTheme !== "light" &&
      (window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false));
  const colorScheme = darkMode ? "dark" : "light";
  const colors = darkMode
    ? {
        canvas: "#111113",
        text: "#f4f4f5",
        textMuted: "#a1a1aa",
        accent: "#c4b5fd",
        accentForeground: "#000000",
        caret: "#c4b5fd",
        selection: "#4c3f70",
        selectionInactive: "#27272a",
        gutterText: "#a1a1aa",
        gutterActiveText: "#f4f4f5",
        border: "#3f3f46",
        codeBackground: "#27272a",
        codeText: "#f4f4f5",
        inlineCodeBackground: "#27272a",
        inlineCodeText: "#c4b5fd",
        formatting: "#c4b5fd",
        listMarker: "#b2a5e6",
        link: "#c4b5fd",
        quoteBorder: "#b2a5e6",
        highlightBackground: "#665200",
        checkboxBackground: "#111113",
        checkboxBorder: "#b2a5e6",
        checkboxChecked: "#b2a5e6",
        checkboxCheckmark: "#000000",
        scrollbarThumb: "#3f3f46",
        scrollbarThumbActive: "#a1a1aa",
      }
    : {
        canvas: "#ffffff",
        text: "#18181b",
        textMuted: "#71717a",
        accent: "#7c3aed",
        accentForeground: "#ffffff",
        caret: "#7c3aed",
        selection: "#ede9fe",
        selectionInactive: "#f4f4f5",
        gutterText: "#71717a",
        gutterActiveText: "#18181b",
        border: "#e4e4e7",
        codeBackground: "#f4f4f5",
        codeText: "#18181b",
        inlineCodeBackground: "#ede9fe",
        inlineCodeText: "#4c1d95",
        formatting: "#7c3aed",
        listMarker: "#894eef",
        link: "#7c3aed",
        quoteBorder: "#894eef",
        highlightBackground: "#fff0a3",
        checkboxBackground: "#ffffff",
        checkboxBorder: "#894eef",
        checkboxChecked: "#894eef",
        checkboxCheckmark: "#ffffff",
        scrollbarThumb: "#e4e4e7",
        scrollbarThumbActive: "#71717a",
      };

  return {
    protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
    messageId: "standalone-initialize-message",
    channelId: "standalone-channel",
    generation: 1,
    editorId: "standalone-editor",
    documentId: "standalone-document",
    kind: "request",
    requestId: "standalone-initialize-request",
    method: "host.initialize",
    payload: {
      runtime: {
        revision: 1,
        platform: "web",
        colorScheme,
        colors,
        safeAreaInsets: { top: 0, right: 0, bottom: 0, left: 0 },
        contentInsets: { top: 0, right: 0, bottom: 0, left: 0 },
        locale: navigator.language || "zh-CN",
        pixelRatio: window.devicePixelRatio || 1,
        fontScale: 1,
        reducedMotion: window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false,
      },
      document: {
        text: "# Editor standalone 测试\n\n当前页面由开发模式自动初始化，可以直接编辑。",
        revision: 1,
        displayName: "standalone.md",
        fileName: "standalone.md",
        workspacePath: null,
        readOnly: false,
        inputEnabled: true,
      },
      preferences: {
        lineNumbers: true,
        lineWrapping: true,
        sourceMode: false,
      },
      resources: {
        available: false,
        reason: "untitled",
      },
    } satisfies EditorInitializePayload,
  };
}

function createMessageId(): string {
  const sequence = nextMessageSequence;
  nextMessageSequence += 1;
  return `surface-${sequence}`;
}

function sendMessage(message: EditorBridgeMessage): void {
  const serializedMessage = JSON.stringify(message);
  if (window.ReactNativeWebView?.postMessage) {
    window.ReactNativeWebView.postMessage(serializedMessage);
    return;
  }
  if (window.parent !== window) {
    window.parent.postMessage(serializedMessage, "*");
  }
}

function emitEvent(event: string, payload: unknown): void {
  const identity = session?.identity ?? bootstrap;
  if (!identity) return;
  const message: EditorBridgeEvent = {
    protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
    messageId: createMessageId(),
    channelId: identity.channelId,
    generation: identity.generation,
    editorId: identity.editorId,
    documentId: identity.documentId,
    kind: "event",
    event,
    payload,
  };
  sendMessage(message);
}

installEditorAppMenuKeys(
  window,
  () => session?.runtime.platform ?? "web",
  (payload) => {
    emitEvent("appMenu.key", payload);
  },
);

const editorConsoleLevels = ["debug", "info", "log", "warn", "error"] as const;
const maxConsoleArguments = 20;
const maxConsoleArgumentLength = 8_000;

function serializeConsoleArgument(value: unknown): string {
  let serialized: string;
  if (typeof value === "string") {
    serialized = value;
  } else if (value instanceof Error) {
    serialized = value.stack || `${value.name}: ${value.message}`;
  } else {
    try {
      const seen = new WeakSet<object>();
      serialized =
        JSON.stringify(value, (_key, nestedValue: unknown) => {
          if (typeof nestedValue === "bigint") return `${nestedValue}n`;
          if (typeof nestedValue === "function")
            return `[Function ${nestedValue.name || "anonymous"}]`;
          if (typeof nestedValue === "symbol") return nestedValue.toString();
          if (typeof nestedValue === "object" && nestedValue !== null) {
            if (seen.has(nestedValue)) return "[Circular]";
            seen.add(nestedValue);
          }
          return nestedValue;
        }) ?? String(value);
    } catch {
      try {
        serialized = String(value);
      } catch {
        serialized = "[Unserializable value]";
      }
    }
  }
  return serialized.length > maxConsoleArgumentLength
    ? `${serialized.slice(0, maxConsoleArgumentLength)}…[truncated]`
    : serialized;
}

function forwardEditorConsole(
  level: EditorConsoleLevel,
  source: EditorConsolePayload["source"],
  args: readonly unknown[],
): void {
  try {
    emitEvent("surface.console", {
      level,
      source,
      arguments: args.slice(0, maxConsoleArguments).map(serializeConsoleArgument),
    } satisfies EditorConsolePayload);
  } catch {
    // console 转发不能干扰 editor 自身执行。
  }
}

function installEditorConsoleForwarding(): void {
  if (window.__LONANOTE_EDITOR_CONSOLE_FORWARDING_INSTALLED__) return;
  window.__LONANOTE_EDITOR_CONSOLE_FORWARDING_INSTALLED__ = true;

  for (const level of editorConsoleLevels) {
    const originalMethod = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      originalMethod(...args);
      forwardEditorConsole(level, "console", args);
    };
  }

  window.addEventListener("error", (event) => {
    const location = event.filename
      ? `${event.filename}:${event.lineno || 0}:${event.colno || 0}`
      : "unknown source";
    forwardEditorConsole("error", "window.error", [event.error ?? event.message, location]);
  });
  window.addEventListener("unhandledrejection", (event) => {
    forwardEditorConsole("error", "unhandledrejection", [event.reason]);
  });
}

installEditorConsoleForwarding();

function respond(request: EditorBridgeRequest, result?: unknown, error?: EditorBridgeError): void {
  const message: EditorBridgeMessage = {
    protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
    messageId: createMessageId(),
    channelId: request.channelId,
    generation: request.generation,
    editorId: request.editorId,
    documentId: request.documentId,
    kind: "response",
    requestId: request.requestId,
    ...(error ? { error } : { result }),
  };
  sendMessage(message);
}

function getViewScrollElement(currentSession: SurfaceSession): HTMLElement {
  return currentSession.runtime.platform === "macos"
    ? getRoot()
    : ((document.scrollingElement ?? document.documentElement) as HTMLElement);
}

function getStateSnapshot(currentSession: SurfaceSession): EditorStateSnapshot {
  const state = currentSession.editor.editor.state;
  const selection = state.selection.main;
  const status = currentSession.editor.getStatusInfo();
  currentSession.stateRevision += 1;
  return {
    viewState: captureEditorViewState(
      currentSession.editor.editor,
      getViewScrollElement(currentSession),
    ),
    revision: currentSession.stateRevision,
    focused: currentSession.editor.editor.hasFocus,
    composing: currentSession.editor.editor.composing,
    canUndo: currentSession.canUndo,
    canRedo: currentSession.canRedo,
    selectionEmpty: selection.empty,
    activeMarks: Object.entries({
      bold: commands.isStrong(state),
      italic: commands.isItalic(state),
      strikethrough: commands.isStrikethrough(state),
      highlight: commands.isHighlight(state),
      inlineCode: commands.isInlineCode(state),
    })
      .filter(([, active]) => active)
      .map(([mark]) => mark),
    block: { type: "paragraph" },
    list: "none",
    row: status.rowIndex,
    column: status.colIndex + 1,
    characterCount: status.charCount,
  };
}

function emitStateSnapshot(currentSession: SurfaceSession): void {
  emitEvent("editor.stateChanged", getStateSnapshot(currentSession));
}

function scheduleDocumentChanged(currentSession: SurfaceSession): void {
  if (currentSession.suppressDocumentChange) return;
  currentSession.pendingDocumentChange = true;
  queueMicrotask(() => {
    flushPendingDocumentChange(currentSession);
  });
}

function flushPendingDocumentChange(currentSession: SurfaceSession): void {
  if (!currentSession.pendingDocumentChange || currentSession.editor.editor.composing) return;
  currentSession.pendingDocumentChange = false;
  if (session !== currentSession || currentSession.suppressDocumentChange) return;

  const text = currentSession.editor.getValue();
  if (text === null || text === currentSession.lastText) return;
  const baseRevision = currentSession.documentRevision;
  currentSession.documentRevision += 1;
  currentSession.localSequence += 1;
  const change = textChange(currentSession.lastText, text);
  currentSession.lastText = text;
  emitEvent("document.changed", {
    change,
    historyBoundary: currentSession.compositionBoundary,
    leaseToken: currentSession.leaseToken,
    identityRevision: currentSession.identityRevision,
    baseRevision,
    localSequence: currentSession.localSequence,
  });
  currentSession.compositionBoundary = false;
}

function applyRuntimeStyles(runtime: EditorRuntimeUpdatePayload): void {
  const editorRoot = getRoot();
  document.documentElement.dataset.platform = runtime.platform;
  desktopScrollbar.setEnabled(["windows", "linux"].includes(runtime.platform));
  const colors = runtime.colors;
  const variableTarget = document.documentElement.style;
  const colorVariables = {
    "--lonanote-editor-canvas": colors.canvas,
    "--lonanote-editor-text": colors.text,
    "--lonanote-editor-text-muted": colors.textMuted,
    "--lonanote-editor-accent": colors.accent,
    "--lonanote-editor-accent-foreground": colors.accentForeground,
    "--lonanote-editor-caret": colors.caret,
    "--lonanote-editor-selection": colors.selection,
    "--lonanote-editor-selection-inactive": colors.selectionInactive,
    "--lonanote-editor-gutter-text": colors.gutterText,
    "--lonanote-editor-gutter-active-text": colors.gutterActiveText,
    "--lonanote-editor-border": colors.border,
    "--lonanote-editor-code-background": colors.codeBackground,
    "--lonanote-editor-code-text": colors.codeText,
    "--lonanote-editor-inline-code-background": colors.inlineCodeBackground,
    "--lonanote-editor-inline-code-text": colors.inlineCodeText,
    "--lonanote-editor-formatting": colors.formatting,
    "--lonanote-editor-list-marker": colors.listMarker,
    "--lonanote-editor-link": colors.link,
    "--lonanote-editor-quote-border": colors.quoteBorder,
    "--lonanote-editor-highlight-background": colors.highlightBackground,
    "--lonanote-editor-checkbox-background": colors.checkboxBackground,
    "--lonanote-editor-checkbox-border": colors.checkboxBorder,
    "--lonanote-editor-checkbox-checked": colors.checkboxChecked,
    "--lonanote-editor-checkbox-checkmark": colors.checkboxCheckmark,
    "--lonanote-editor-scrollbar-thumb": colors.scrollbarThumb,
    "--lonanote-editor-scrollbar-thumb-active": colors.scrollbarThumbActive,
  };
  for (const [name, value] of Object.entries(colorVariables)) {
    variableTarget.setProperty(name, value);
  }
  document.documentElement.style.colorScheme = runtime.colorScheme;
  document.documentElement.style.backgroundColor = colors.canvas;
  document.body.style.backgroundColor = colors.canvas;
  editorRoot.style.backgroundColor = colors.canvas;
  editorRoot.style.color = colors.text;
  editorRoot.style.setProperty("--lonanote-editor-content-top", `${runtime.contentInsets.top}px`);
  editorRoot.style.setProperty(
    "--lonanote-editor-content-right",
    `${runtime.contentInsets.right}px`,
  );
  editorRoot.style.setProperty(
    "--lonanote-editor-content-bottom",
    `${runtime.contentInsets.bottom}px`,
  );
  editorRoot.style.setProperty("--lonanote-editor-content-left", `${runtime.contentInsets.left}px`);
  bottomSafeArea.style.height = `${runtime.contentInsets.bottom}px`;
  bottomSafeArea.style.minHeight = `${runtime.contentInsets.bottom}px`;
}

const fontPresentation = createFontPresentation({
  load: loadFont,
  apply: (family) => {
    if (family)
      document.documentElement.style.setProperty("--lonanote-editor-font", fontFamilyStack(family));
    else document.documentElement.style.removeProperty("--lonanote-editor-font");
  },
  measure: () => session?.editor.editor.requestMeasure(),
});

function applyPresentation(currentSession: SurfaceSession): void {
  void fontPresentation
    .applyFont(currentSession.preferences.font ?? null)
    .catch((error) => console.error("编辑器字体加载失败", error));
  currentSession.editor.updatePresentation({
    lineNumbers: currentSession.preferences.lineNumbers,
    lineWrapping: currentSession.preferences.lineWrapping,
    sourceMode: currentSession.preferences.sourceMode,
    slashMenu: currentSession.preferences.slashMenu === true,
    linkOpenMode: getEditorLinkOpenMode(
      currentSession.runtime.platform,
      currentSession.preferences,
    ),
    theme: currentSession.runtime.colorScheme,
    themeColors: currentSession.runtime.colors,
  });
}

function revealSelectionInViewport(currentSession: SurfaceSession): void {
  if (!currentSession.editor.editor.hasFocus) return;
  if (currentSession.runtime.platform !== "ios") {
    currentSession.editor.scrollSelectionIntoView();
    return;
  }
  // 合并同一帧的输入与 inset 更新，等 CodeMirror 完成布局后再测量光标。
  currentSession.editor.editor.requestMeasure({
    key: currentSession,
    read: () => currentSession.editor.getSelectionScrollTop(currentSession.runtime.contentInsets),
    write: (scrollTop) => {
      if (
        session === currentSession &&
        currentSession.editor.editor.hasFocus &&
        scrollTop !== null
      ) {
        emitEvent("viewport.scrollRequested", { y: scrollTop });
      }
    },
  });
}

function initializeEditor(request: EditorBridgeRequest, payload: EditorInitializePayload): void {
  if (session) {
    const identity = session.identity;
    if (
      identity.channelId === request.channelId &&
      identity.generation === request.generation &&
      identity.editorId === request.editorId &&
      identity.documentId === request.documentId
    ) {
      respond(request, { initialized: true });
      emitEvent("editor.ready", {
        capabilities: {
          protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
          commands: [],
        },
        state: getStateSnapshot(session),
      });
      return;
    }
    respond(request, undefined, {
      code: "editor_already_initialized",
      message: "Editor 已初始化",
      retryable: false,
    });
    return;
  }

  const identity: EditorBridgeBootstrap = {
    channelId: request.channelId,
    generation: request.generation,
    editorId: request.editorId,
    documentId: request.documentId,
  };
  bootstrap ??= identity;
  const editor = new LonaEditor();
  const currentSession: SurfaceSession = {
    identity,
    editor,
    documentRevision: payload.document.revision,
    canUndo: false,
    canRedo: false,
    localSequence: 0,
    lastText: normalizeEditorText(payload.document.text),
    compositionBoundary: false,
    selectionVersion: 0,
    suppressDocumentChange: false,
    pendingDocumentChange: false,
    stateRevision: 0,
    runtime: payload.runtime,
    preferences: payload.preferences,
    documentReadOnly: payload.document.readOnly,
    inputEnabled: payload.document.inputEnabled,
    resources: payload.resources,
    documentWorkspacePath: payload.document.workspacePath,
  };
  session = currentSession;
  const desktop = ["macos", "windows", "linux"].includes(payload.runtime.platform);

  const emitContextMenu = (event: MouseEvent, view: EditorView) => {
    flushPendingDocumentChange(currentSession);
    const selection = view.state.selection.main;
    emitEvent("editor.contextMenu", {
      revision: currentSession.documentRevision,
      selectionVersion: currentSession.selectionVersion,
      from: selection.from,
      to: selection.to,
      text: view.state.sliceDoc(selection.from, selection.to),
      activeMarks: getStateSnapshot(currentSession).activeMarks,
      x: event.clientX,
      y: event.clientY,
      canUndo: currentSession.canUndo,
      canRedo: currentSession.canRedo,
    });
  };

  editor.create({
    root: getRoot(),
    defaultValue: payload.document.text,
    filePath: payload.document.workspacePath ?? payload.document.fileName ?? undefined,
    readOnly: payload.document.readOnly || !payload.document.inputEnabled,
    extensions: [
      ...(desktop ? desktopSlashMenu : []),
      // 由宿主统一描述 header、键盘、工具栏和底部面板遮挡的区域。
      // CodeMirror 会在点击、选区变化和输入时将光标保持在这些区域之外。
      EditorView.scrollMargins.of(() => {
        const insets = currentSession.runtime.contentInsets;
        if (currentSession.runtime.platform !== "ios") {
          return {
            ...insets,
            bottom: Math.max(insets.bottom + ANDROID_SELECTION_BOTTOM_OFFSET, 0),
          };
        }
        // iOS visualViewport 已扣除键盘，只补充剩余的 Toolbar / 面板遮挡。
        const overlap = Math.max(
          window.innerHeight - (window.visualViewport?.height ?? window.innerHeight),
          0,
        );
        return { ...insets, bottom: Math.max(insets.bottom - overlap, 0) };
      }),
      EditorView.domEventHandlers({
        contextmenu: (event, view) => {
          if (!desktop) return false;
          event.preventDefault();
          // WebKit 的 DOM selectionchange 晚于 contextmenu；下一帧再冻结选区，
          // 让 CodeMirror 先接收本次右键的原生选区变化。
          requestAnimationFrame(() => {
            if (session === currentSession) emitContextMenu(event, view);
          });
          return true;
        },
      }),
      EditorView.scrollHandler.of((view, range, options) => {
        if (
          currentSession.runtime.platform !== "ios" ||
          !view.hasFocus ||
          options.y !== "nearest" ||
          range.head !== view.state.selection.main.head
        )
          return false;
        // 输入事务也走宿主 offset 通道，避免与原生校正同时滚动页面。
        revealSelectionInViewport(currentSession);
        return true;
      }),
    ],
    extensionsConfig: {
      enableDrawSelection: desktop,
      enableLineWrapping: payload.preferences.lineWrapping,
      enableLineNumbers: payload.preferences.lineNumbers,
    },
    theme: payload.runtime.colorScheme,
    themeColors: payload.runtime.colors,
    markdownConfig: {
      formattingDisplayMode: payload.preferences.sourceMode ? "show" : "auto",
      defaultSlashMenu: {
        show: payload.preferences.slashMenu === true,
        title: "插入",
        defaultCommands: {
          heading1: { label: "一级标题" },
          heading2: { label: "二级标题" },
          heading3: { label: "三级标题" },
          heading4: { label: "四级标题" },
          heading5: { label: "五级标题" },
          heading6: { label: "六级标题" },
          unorderedList: { label: "无序列表" },
          orderedList: { label: "有序列表" },
          taskList: { label: "任务列表" },
          table: { label: "表格" },
          blockquote: { label: "引用" },
          image: { label: "图片" },
          link: { label: "链接" },
          codeBlock: { label: "代码块" },
          horizontalRule: { label: "分割线" },
        },
      },
      featuresConfigs: {
        [PurrMDFeatures.Image]: {
          proxyURL: (rawReference: string) =>
            resolveEditorResourceUrl(rawReference, currentSession.resources) ?? rawReference,
          loadRetry: {
            delayMs: 800,
            maxRetries: 1,
            retryOnScrollEnd: true,
            getRetryUrl: (url: string, context: ImageRetryContext) =>
              createEditorResourceRetryUrl(url, context.retryCount),
          },
          // PurrMD 图片 widget 自身只选择 Markdown 范围；Android 首次点击还需要在原始 mousedown 内获取输入焦点。
          onImageDown: () => {
            if (currentSession.runtime.platform === "android") currentSession.editor.focusInput();
          },
          // 必须先由 PurrMD 在原始 touchend 中同步切换图片选区，再恢复输入焦点。
          // 否则 iOS 会按旧图片选区执行 viewport reveal，使本次点击目标在合成 mousedown 前滚出视口。
          onImageTouchEnd: () => {
            if (currentSession.runtime.platform === "ios") {
              currentSession.editor.restoreInputFocus();
            } else if (currentSession.runtime.platform === "android") {
              currentSession.editor.focusInput();
            }
          },
        },
        [PurrMDFeatures.List]: {
          onTaskItemChecked: (checked: boolean) => emitEvent("task.toggled", { checked }),
        },
        [PurrMDFeatures.Link]: {
          clickToOpenInPreview: getEditorLinkOpenMode(
            payload.runtime.platform,
            payload.preferences,
          ),
          clickToOpenInSource: getEditorLinkOpenMode(payload.runtime.platform, payload.preferences),
          onLinkClickPreview: (rawReference: string, event: MouseEvent) =>
            emitResourceActivation(currentSession, rawReference, event),
          onLinkClickSource: (rawReference: string, event: MouseEvent) =>
            emitResourceActivation(currentSession, rawReference, event),
        },
      },
    },
  });
  applyRuntimeStyles(payload.runtime);
  applyPresentation(currentSession);
  if (payload.viewState) {
    restoreEditorViewState(editor.editor, getViewScrollElement(currentSession), payload.viewState);
    const restored = payload.viewState;
    editor.editor.requestMeasure({
      read: () => undefined,
      write: () => {
        if (session !== currentSession) return;
        restoreEditorScroll(getViewScrollElement(currentSession), restored.scrollTop);
        emitStateSnapshot(currentSession);
      },
    });
  }
  editor.addListener("onUpdate", (_editor, update) => {
    if (update.docChanged || update.selectionSet) currentSession.selectionVersion += 1;
    if (update.docChanged) {
      scheduleDocumentChanged(currentSession);
    }
    if (update.docChanged || update.selectionSet || update.focusChanged) {
      emitStateSnapshot(currentSession);
    }
    if (currentSession.runtime.platform === "ios" && (update.docChanged || update.selectionSet)) {
      revealSelectionInViewport(currentSession);
    }
  });
  editor.addListener("onSave", () => {
    emitEvent("editor.saveRequested", {});
  });
  editor.addListener("onFocus", (_editor, focused) => {
    emitEvent("editor.focusChanged", { focused });
  });

  respond(request, { initialized: true });
  emitEvent("editor.ready", {
    capabilities: {
      protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
      commands: [],
    },
    state: getStateSnapshot(currentSession),
  });
}

function emitResourceActivation(
  currentSession: SurfaceSession,
  rawReference: string,
  event: MouseEvent,
): void {
  // PurrMD 的自定义回调绕过 clickToOpen 配置，需要在激活入口同步检查修饰键。
  if (!shouldActivateEditorLink(currentSession.runtime.platform, currentSession.preferences, event))
    return;
  event.preventDefault();
  const reference = parseEditorResourceReference(rawReference);
  const resolved = currentSession.documentWorkspacePath
    ? resolveEditorResourceReference(reference, currentSession.documentWorkspacePath)
    : reference;
  if (
    resolved.kind === "unsupported" ||
    resolved.kind === "documentRelative" ||
    resolved.kind === "workspaceRootRelative"
  ) {
    return;
  }
  if (resolved.kind === "anchor") {
    currentSession.editor.scrollToAnchor(resolved.fragment);
    return;
  }

  const payload: EditorResourceActivatedPayload = {
    rawReference,
    resolved:
      resolved.kind === "workspaceFile"
        ? {
            kind: "workspaceFile",
            path: resolved.path,
            ...(resolved.fragment === null ? {} : { fragment: resolved.fragment }),
          }
        : resolved,
    modifiers: { newView: event.ctrlKey || event.metaKey },
  };
  emitEvent("resource.activated", payload);
}

function applyRuntimeUpdate(request: EditorBridgeRequest): void {
  if (!session || !isEditorRuntimeUpdatePayload(request.payload)) {
    respond(request, undefined, {
      code: "invalid_runtime_update",
      message: "runtime.update payload 无效",
      retryable: false,
    });
    return;
  }
  if (request.payload.revision <= session.runtime.revision) {
    respond(request, { applied: false });
    return;
  }
  const previousInsets = session.runtime.contentInsets;
  session.runtime = request.payload;
  applyRuntimeStyles(session.runtime);
  applyPresentation(session);
  const currentInsets = session.runtime.contentInsets;
  if (
    session.editor.editor.hasFocus &&
    (previousInsets.top !== currentInsets.top ||
      previousInsets.right !== currentInsets.right ||
      previousInsets.bottom !== currentInsets.bottom ||
      previousInsets.left !== currentInsets.left)
  ) {
    revealSelectionInViewport(session);
  }
  respond(request, { applied: true });
}

function applyPreferencesUpdate(request: EditorBridgeRequest): void {
  if (!session || !isEditorPreferencesUpdatePayload(request.payload)) {
    respond(request, undefined, {
      code: "invalid_preferences_update",
      message: "preferences.update payload 无效",
      retryable: false,
    });
    return;
  }
  session.preferences = request.payload;
  applyPresentation(session);
  respond(request, { applied: true });
}

function applyDocumentRevision(request: EditorBridgeRequest): void {
  if (!session || !isEditorDocumentRevisionPayload(request.payload)) {
    respond(request, undefined, {
      code: "invalid_document_revision",
      message: "document.applyRevision payload 无效",
      retryable: false,
    });
    return;
  }

  const payload: EditorDocumentRevisionPayload = request.payload;
  if (payload.revision <= session.documentRevision) {
    respond(request, { applied: false });
    return;
  }

  session.suppressDocumentChange = true;
  try {
    const currentText = session.editor.getValue() ?? "";
    const change =
      payload.change ?? textChange(currentText, normalizeEditorText(payload.text ?? currentText));
    const text = applyTextChange(currentText, change);
    session.editor.editor.dispatch({
      changes: change,
      selection:
        payload.selection === undefined
          ? undefined
          : { anchor: Math.max(0, Math.min(text.length, payload.selection)) },
      annotations: Transaction.addToHistory.of(false),
    });
    session.lastText = text;
    session.documentRevision = payload.revision;
  } finally {
    session.suppressDocumentChange = false;
  }
  emitStateSnapshot(session);
  respond(request, { applied: true });
}

function applyInputEnabled(request: EditorBridgeRequest): void {
  if (!session || !isEditorInputEnabledPayload(request.payload)) {
    respond(request, undefined, {
      code: "invalid_input_enabled",
      message: "editor.setInputEnabled payload 无效",
      retryable: false,
    });
    return;
  }

  const current = session;
  const applied = applyEditorInputLease(current, request.payload, () =>
    flushPendingDocumentChange(current),
  );
  emitStateSnapshot(session);
  respond(request, { applied });
}

function revealSelection(request: EditorBridgeRequest): void {
  if (!session) {
    respond(request, undefined, {
      code: "editor_not_initialized",
      message: "Editor 尚未初始化",
      retryable: true,
    });
    return;
  }
  revealSelectionInViewport(session);
  respond(request, { applied: true });
}

function executeCommand(request: EditorBridgeRequest): void {
  if (!session || !isEditorCommand(request.payload)) {
    respond(request, undefined, {
      code: "invalid_command",
      message: "editor command 无效",
      retryable: false,
    });
    return;
  }
  const command: EditorCommand = request.payload;
  if (command.type === "navigation.revealSearchMatch") {
    const view = session.editor.editor;
    const range = resolveSearchMatchRange(view.state.doc.toString(), command.target);
    if (range) {
      view.dispatch({
        selection: { anchor: range.from, head: range.to },
        effects: EditorView.scrollIntoView(range.from, { y: "center" }),
      });
      view.focus();
    }
    respond(request, { applied: !!range, stateRevision: session.stateRevision });
    return;
  }
  if (command.type === "editor.menuCaret") {
    session.editor.setMenuCaretVisible(command.visible);
    respond(request, { applied: true, stateRevision: session.stateRevision });
    return;
  }
  if (command.type === "selection.capture") {
    flushPendingDocumentChange(session);
    const view = session.editor.editor;
    const selection = view.state.selection.main;
    respond(request, {
      applied: true,
      stateRevision: session.stateRevision,
      selection: {
        revision: session.documentRevision,
        selectionVersion: session.selectionVersion,
        from: selection.from,
        to: selection.to,
        text: view.state.sliceDoc(selection.from, selection.to),
        activeMarks: getStateSnapshot(session).activeMarks,
        x: 0,
        y: 0,
        canUndo: session.canUndo,
        canRedo: session.canRedo,
      },
    });
    return;
  }

  if (
    command.type !== "editor.focus" &&
    command.type !== "editor.blur" &&
    command.type !== "navigation.scrollToAnchor" &&
    command.type !== "selection.selectAll" &&
    (session.documentReadOnly || !session.inputEnabled)
  ) {
    const snapshot = getStateSnapshot(session);
    respond(request, { applied: false, stateRevision: snapshot.revision });
    return;
  }
  if (
    !["selection.selectAll", "editor.focus", "editor.blur", "navigation.scrollToAnchor"].includes(
      command.type,
    )
  ) {
    flushPendingDocumentChange(session);
    session.compositionBoundary = true;
  }
  if (command.type === "selection.selectAll") {
    const view = session.editor.editor;
    view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } });
  }
  if (command.type === "selection.replace") {
    const view = session.editor.editor;
    view.dispatch(view.state.replaceSelection(command.text));
  }
  if (command.type === "history.undo")
    emitEvent("editor.historyRequested", { direction: "undo", leaseToken: session.leaseToken });
  if (command.type === "history.redo")
    emitEvent("editor.historyRequested", { direction: "redo", leaseToken: session.leaseToken });
  if (command.type === "editor.focus") applyEditorFocusCommand(session.editor, command);
  if (command.type === "editor.blur") session.editor.blur();
  if (command.type === "navigation.scrollToAnchor") session.editor.scrollToAnchor(command.fragment);
  if (command.type === "mark.toggle") {
    const commandByMark = {
      bold: commands.toggleStrongCommand,
      italic: commands.toggleItalicCommand,
      strikethrough: commands.toggleStrikethroughCommand,
      highlight: commands.toggleHighlightCommand,
      inlineCode: commands.toggleInlineCodeCommand,
    };
    runStateCommand(session.editor, commandByMark[command.mark]);
  }
  if (command.type === "block.set") {
    if (command.block === "blockquote")
      runStateCommand(session.editor, commands.toggleBlockquoteCommand);
    else
      runStateCommand(
        session.editor,
        commands.setHeadingCommand(command.block === "heading" ? command.level! : 0),
      );
  }
  if (command.type === "list.toggle") {
    const commandByList = {
      unordered: commands.toggleUnorderedListCommand,
      ordered: commands.toggleOrderedListCommand,
      task: commands.toggleTaskListCommand,
    };
    runStateCommand(session.editor, commandByList[command.list]);
  }
  if (command.type === "insert.horizontalRule")
    runStateCommand(session.editor, commands.insertHorizontalRule);
  if (command.type === "insert.link") runStateCommand(session.editor, commands.insertLink);
  if (command.type === "insert.image") runStateCommand(session.editor, commands.insertImage);
  if (command.type === "insert.codeBlock")
    runStateCommand(session.editor, commands.insertCodeBlock);
  if (command.type === "insert.table") runStateCommand(session.editor, commands.insertTable);
  const snapshot = getStateSnapshot(session);
  emitEvent("editor.stateChanged", snapshot);
  respond(request, { applied: true, stateRevision: snapshot.revision });
}

function runStateCommand(
  editor: LonaEditor,
  command: Parameters<typeof commands.toggleStrongCommand>[0] extends never
    ? never
    : typeof commands.toggleStrongCommand,
): void {
  command({
    state: editor.editor.state,
    dispatch: (transaction) => editor.editor.dispatch(transaction),
  });
}

function disposeEditor(request: EditorBridgeRequest): void {
  if (session) {
    session.editor.destroy();
    session = null;
  }
  respond(request, { disposed: true });
}

function handleRequest(request: EditorBridgeRequest): void {
  if (request.method === "host.initialize") {
    if (!isEditorInitializePayload(request.payload)) {
      respond(request, undefined, {
        code: "invalid_initialize_payload",
        message: "host.initialize payload 无效",
        retryable: false,
      });
      return;
    }
    initializeEditor(request, request.payload);
    return;
  }
  if (request.method === "document.applyRevision") {
    applyDocumentRevision(request);
    return;
  }
  if (request.method === "editor.setInputEnabled") {
    applyInputEnabled(request);
    return;
  }
  if (request.method === "editor.revealSelection") {
    revealSelection(request);
    return;
  }
  if (request.method === "runtime.update") {
    applyRuntimeUpdate(request);
    return;
  }
  if (request.method === "preferences.update") {
    applyPreferencesUpdate(request);
    return;
  }
  if (request.method === "editor.executeContextCommand") {
    if (!session || !isEditorContextCommandPayload(request.payload)) {
      respond(request, { applied: false, stateRevision: session?.stateRevision ?? 0 });
      return;
    }
    flushPendingDocumentChange(session);
    const { snapshot, command } = request.payload;
    const selection = session.editor.editor.state.selection.main;
    if (
      snapshot.revision !== session.documentRevision ||
      snapshot.selectionVersion !== session.selectionVersion ||
      snapshot.from !== selection.from ||
      snapshot.to !== selection.to
    ) {
      respond(request, { applied: false, stateRevision: session.stateRevision });
      return;
    }
    executeCommand({ ...request, payload: command });
    return;
  }
  if (request.method === "editor.executeCommand") {
    executeCommand(request);
    return;
  }
  if (request.method === "history.update") {
    const payload = request.payload as { canUndo?: unknown; canRedo?: unknown };
    if (session && typeof payload?.canUndo === "boolean" && typeof payload?.canRedo === "boolean") {
      session.canUndo = payload.canUndo;
      session.canRedo = payload.canRedo;
      emitStateSnapshot(session);
      respond(request, { applied: true });
    } else respond(request, { applied: false });
    return;
  }
  if (request.method === "document.capture") {
    if (session) {
      flushPendingDocumentChange(session);
    }
    const text = session?.editor.getValue();
    respond(request, {
      text: text ?? "",
      revision: session?.documentRevision ?? 0,
      composing: session?.editor.editor.composing ?? false,
    });
    return;
  }
  if (request.method === "editor.dispose") {
    disposeEditor(request);
    return;
  }

  respond(request, undefined, {
    code: "unsupported_method",
    message: `不支持的 bridge method: ${request.method}`,
    retryable: false,
  });
}

function rememberMessage(messageId: string): boolean {
  if (receivedMessageIds.has(messageId)) return false;
  receivedMessageIds.add(messageId);
  if (receivedMessageIds.size > EDITOR_MESSAGE_DEDUPLICATION_LIMIT) {
    const firstMessageId = receivedMessageIds.values().next().value;
    if (firstMessageId) receivedMessageIds.delete(firstMessageId);
  }
  return true;
}

function receiveMessage(rawMessage: unknown): void {
  if (typeof rawMessage !== "string") return;
  const parsed = parseEditorBridgeMessage(rawMessage);
  if (!parsed.ok || !rememberMessage(parsed.message.messageId)) return;

  const message = parsed.message;
  const identity = session?.identity ?? bootstrap;
  if (
    identity &&
    (message.channelId !== identity.channelId ||
      message.generation !== identity.generation ||
      message.editorId !== identity.editorId ||
      message.documentId !== identity.documentId)
  ) {
    return;
  }
  if (message.kind === "request") {
    handleRequest(message);
  }
}

window.addEventListener("message", (event) => receiveMessage(event.data));
document.addEventListener("message", (event) => receiveMessage((event as MessageEvent).data));
installEditorPointerEvents(document, (payload) => {
  if (session && ["windows", "macos", "linux", "web"].includes(session.runtime.platform))
    emitEvent("editor.pointer", payload);
});

if (bootstrap) {
  emitEvent("bridge.ready", {
    protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
    capabilities: {
      protocolVersion: EDITOR_BRIDGE_PROTOCOL_VERSION,
      commands: [],
    },
  });
} else if (isStandaloneDevelopmentMode()) {
  receiveMessage(JSON.stringify(createStandaloneInitializeRequest()));
}

// surface 不保留独立快捷键历史，所有撤销请求交回 owner。
document.addEventListener(
  "keydown",
  (event) => {
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;
    const key = event.key.toLowerCase();
    if (key !== "z" && key !== "y") return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (session?.inputEnabled) {
      flushPendingDocumentChange(session);
      emitEvent("editor.historyRequested", {
        direction: key === "y" || event.shiftKey ? "redo" : "undo",
        leaseToken: session.leaseToken,
      });
    }
  },
  true,
);

// 非持有视图保持选择/滚动；正文点击通过 bridge 显式申请输入权。
getRoot().addEventListener(
  "pointerdown",
  () => {
    if (session && !session.documentReadOnly && !session.inputEnabled)
      emitEvent("editor.inputRequested", {});
  },
  true,
);

getRoot().addEventListener("compositionend", () => {
  const current = session;
  if (!current) return;
  current.compositionBoundary = true;
  // 等待 CodeMirror 应用 composition 最后一笔事务后再发布一个边界。
  setTimeout(() => {
    if (session === current) flushPendingDocumentChange(current);
  }, 0);
});

let scrollSnapshotScheduled = false;
document.addEventListener(
  "scroll",
  () => {
    if (!session || scrollSnapshotScheduled) return;
    const current = session;
    scrollSnapshotScheduled = true;
    requestAnimationFrame(() => {
      scrollSnapshotScheduled = false;
      if (session === current) emitStateSnapshot(current);
    });
  },
  true,
);
