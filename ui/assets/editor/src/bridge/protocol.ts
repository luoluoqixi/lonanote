import type { SearchNavigationTarget } from "../core/search_navigation";
import { type ResolvedFont, isResolvedFont } from "./font_types";

export const EDITOR_BRIDGE_PROTOCOL_VERSION = 1;
export const EDITOR_BRIDGE_MAX_SERIALIZED_MESSAGE_LENGTH = 1024 * 1024;

export type EditorBridgeBase = {
  protocolVersion: typeof EDITOR_BRIDGE_PROTOCOL_VERSION;
  messageId: string;
  channelId: string;
  generation: number;
  editorId: string;
  documentId: string;
};

export type EditorBridgeError = {
  code: string;
  message: string;
  retryable: boolean;
  details?: unknown;
};

export type EditorBridgeRequest = EditorBridgeBase & {
  kind: "request";
  requestId: string;
  method: string;
  payload: unknown;
};

export type EditorBridgeResponse = EditorBridgeBase & {
  kind: "response";
  requestId: string;
  result?: unknown;
  error?: EditorBridgeError;
};

export type EditorBridgeEvent = EditorBridgeBase & {
  kind: "event";
  event: string;
  payload: unknown;
};

export type EditorBridgeMessage = EditorBridgeRequest | EditorBridgeResponse | EditorBridgeEvent;

export type EditorBridgeBootstrap = {
  channelId: string;
  generation: number;
  editorId: string;
  documentId: string;
};

export type EditorPlatform = "ios" | "android" | "web" | "macos" | "windows" | "linux";

export type EditorInsets = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

export type EditorSemanticColors = {
  canvas: string;
  text: string;
  textMuted: string;
  accent: string;
  accentForeground: string;
  caret: string;
  selection: string;
  selectionInactive: string;
  gutterText: string;
  gutterActiveText: string;
  border: string;
  codeBackground: string;
  codeText: string;
  inlineCodeBackground: string;
  inlineCodeText: string;
  formatting: string;
  listMarker: string;
  link: string;
  quoteBorder: string;
  highlightBackground: string;
  checkboxBackground: string;
  checkboxBorder: string;
  checkboxChecked: string;
  checkboxCheckmark: string;
  scrollbarThumb: string;
  scrollbarThumbActive: string;
};

export type EditorPreferences = {
  font?: ResolvedFont | null;
  linkOpenRequiresCtrl?: boolean;
  slashMenu?: boolean;
  lineNumbers: boolean;
  lineWrapping: boolean;
  sourceMode: boolean;
};

export type EditorResourceContext =
  | {
      available: true;
      scopeId: string;
      endpoint: string;
      generation: number;
      documentPath: string;
    }
  | {
      available: false;
      reason: "untitled" | "unsupportedDocument" | "providerUnavailable";
    };

export type EditorViewSnapshot = { selection: { anchor: number; head: number }; scrollTop: number };

export type EditorInitializePayload = {
  viewState?: EditorViewSnapshot;
  runtime: {
    revision: number;
    platform: EditorPlatform;
    layoutMode?: "desktop" | "mobile";
    colorScheme: "light" | "dark";
    colors: EditorSemanticColors;
    safeAreaInsets: EditorInsets;
    contentInsets: EditorInsets;
    locale: string;
    pixelRatio: number;
    fontScale: number;
    reducedMotion: boolean;
  };
  document: {
    text: string;
    revision: number;
    displayName: string;
    fileName: string | null;
    workspacePath: string | null;
    readOnly: boolean;
    inputEnabled: boolean;
  };
  preferences: EditorPreferences;
  resources: EditorResourceContext;
};

export type EditorRuntimeUpdatePayload = EditorInitializePayload["runtime"];
export type EditorPreferencesUpdatePayload = EditorPreferences;

export type EditorCommand =
  | { type: "navigation.revealSearchMatch"; target: SearchNavigationTarget }
  | { type: "selection.capture" }
  | { type: "selection.selectAll" }
  | { type: "selection.replace"; text: string }
  | { type: "history.undo" }
  | { type: "history.redo" }
  | { type: "editor.focus"; preserveSelection?: boolean }
  | { type: "editor.blur" }
  | { type: "editor.menuCaret"; visible: boolean }
  | { type: "navigation.scrollToAnchor"; fragment: string }
  | { type: "mark.toggle"; mark: "bold" | "italic" | "strikethrough" | "highlight" | "inlineCode" }
  | {
      type: "block.set";
      block: "paragraph" | "blockquote" | "heading";
      level?: 1 | 2 | 3 | 4 | 5 | 6;
    }
  | { type: "list.toggle"; list: "unordered" | "ordered" | "task" }
  | { type: "insert.horizontalRule" }
  | { type: "insert.link" }
  | { type: "insert.image" }
  | { type: "insert.codeBlock" }
  | { type: "insert.table" };

export type EditorMenuSnapshot = {
  revision: number;
  selectionVersion: number;
  from: number;
  to: number;
};
export type EditorContextMenuPayload = EditorMenuSnapshot & {
  x: number;
  y: number;
  text: string;
  activeMarks: string[];
  canUndo: boolean;
  canRedo: boolean;
};
export type EditorContextCommandPayload = { snapshot: EditorMenuSnapshot; command: EditorCommand };

export type EditorCommandResult = {
  applied: boolean;
  stateRevision: number;
  selection?: EditorContextMenuPayload;
};

export type EditorSurfaceCapabilities = {
  protocolVersion: number;
  commands: string[];
};

export type EditorStateSnapshot = {
  viewState?: EditorViewSnapshot;
  revision: number;
  focused: boolean;
  composing: boolean;
  canUndo: boolean;
  canRedo: boolean;
  selectionEmpty: boolean;
  activeMarks: string[];
  block: { type: string; level?: number };
  list: "none" | "unordered" | "ordered" | "task";
  row: number;
  column: number;
  characterCount: number;
};

export type EditorDocumentChangedPayload = {
  baseRevision: number;
  localSequence: number;
  text?: string;
  identityRevision?: number;
  historyBoundary?: boolean;
  leaseToken?: string;
  change?: { from: number; to: number; insert: string };
};

export type EditorDocumentRevisionPayload = {
  selection?: number;
  change?: { from: number; to: number; insert: string };
  revision: number;
  text?: string;
};

export type EditorDocumentCapturePayload = {
  composing?: boolean;
  revision: number;
  text: string;
};

export type EditorFocusChangedPayload = {
  focused: boolean;
};

export type EditorTaskToggledPayload = {
  checked: boolean;
};

export type EditorConsoleLevel = "debug" | "info" | "log" | "warn" | "error";

export type EditorConsolePayload = {
  level: EditorConsoleLevel;
  source: "console" | "window.error" | "unhandledrejection";
  arguments: string[];
};

/** iOS 原生 WebView 在键盘滚动锁期间应采用的内容纵向偏移。 */
export type EditorViewportScrollPayload = {
  y: number;
};

export type EditorResourceActivatedPayload = {
  rawReference: string;
  resolved:
    | { kind: "workspaceFile"; path: string; fragment?: string }
    | { kind: "external"; url: string }
    | { kind: "anchor"; fragment: string };
  modifiers: {
    newView: boolean;
  };
};

export type EditorInputEnabledPayload = {
  leaseToken?: string;
  identityRevision?: number;
  enabled: boolean;
};

export type EditorBridgeApplyResult = {
  applied: boolean;
};

export type EditorBridgeValidationResult =
  | { ok: true; message: EditorBridgeMessage }
  | { ok: false; reason: string };

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.length > 0;
}

const editorSemanticColorKeys = [
  "canvas",
  "text",
  "textMuted",
  "accent",
  "accentForeground",
  "caret",
  "selection",
  "selectionInactive",
  "gutterText",
  "gutterActiveText",
  "border",
  "codeBackground",
  "codeText",
  "inlineCodeBackground",
  "inlineCodeText",
  "formatting",
  "listMarker",
  "link",
  "quoteBorder",
  "highlightBackground",
  "checkboxBackground",
  "checkboxBorder",
  "checkboxChecked",
  "checkboxCheckmark",
  "scrollbarThumb",
  "scrollbarThumbActive",
] as const satisfies readonly (keyof EditorSemanticColors)[];

function isEditorSemanticColors(value: unknown): value is EditorSemanticColors {
  return isRecord(value) && editorSemanticColorKeys.every((key) => isNonEmptyString(value[key]));
}

function hasOwn(value: UnknownRecord, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function isValidBase(value: UnknownRecord): boolean {
  return (
    value.protocolVersion === EDITOR_BRIDGE_PROTOCOL_VERSION &&
    isNonEmptyString(value.messageId) &&
    isNonEmptyString(value.channelId) &&
    Number.isSafeInteger(value.generation) &&
    (value.generation as number) >= 0 &&
    isNonEmptyString(value.editorId) &&
    isNonEmptyString(value.documentId)
  );
}

function isValidError(value: unknown): value is EditorBridgeError {
  return (
    isRecord(value) &&
    isNonEmptyString(value.code) &&
    isNonEmptyString(value.message) &&
    typeof value.retryable === "boolean"
  );
}

function validateBridgeValue(value: unknown): EditorBridgeValidationResult {
  if (!isRecord(value)) {
    return { ok: false, reason: "消息必须是对象" };
  }
  if (!isValidBase(value)) {
    return { ok: false, reason: "消息基础字段无效或协议版本不匹配" };
  }

  if (value.kind === "request") {
    if (
      !isNonEmptyString(value.requestId) ||
      !isNonEmptyString(value.method) ||
      !hasOwn(value, "payload")
    ) {
      return { ok: false, reason: "request 缺少 requestId、method 或 payload" };
    }
    return { ok: true, message: value as EditorBridgeRequest };
  }

  if (value.kind === "response") {
    if (!isNonEmptyString(value.requestId)) {
      return { ok: false, reason: "response 缺少 requestId" };
    }
    const hasResult = hasOwn(value, "result");
    const hasError = hasOwn(value, "error");
    if (hasResult === hasError || (hasError && !isValidError(value.error))) {
      return { ok: false, reason: "response 必须包含 result 或有效的 error" };
    }
    return { ok: true, message: value as EditorBridgeResponse };
  }

  if (value.kind === "event") {
    if (!isNonEmptyString(value.event) || !hasOwn(value, "payload")) {
      return { ok: false, reason: "event 缺少 event 名称" };
    }
    return { ok: true, message: value as EditorBridgeEvent };
  }

  return { ok: false, reason: "消息 kind 无效" };
}

export function parseEditorBridgeMessage(serializedMessage: string): EditorBridgeValidationResult {
  if (serializedMessage.length > EDITOR_BRIDGE_MAX_SERIALIZED_MESSAGE_LENGTH) {
    return { ok: false, reason: "消息超过大小限制" };
  }

  try {
    return validateBridgeValue(JSON.parse(serializedMessage));
  } catch {
    return { ok: false, reason: "消息不是有效 JSON" };
  }
}

export function validateEditorBridgeMessage(value: unknown): EditorBridgeValidationResult {
  return validateBridgeValue(value);
}

export function isEditorBridgeBootstrap(value: unknown): value is EditorBridgeBootstrap {
  return (
    isRecord(value) &&
    isNonEmptyString(value.channelId) &&
    Number.isSafeInteger(value.generation) &&
    (value.generation as number) >= 0 &&
    isNonEmptyString(value.editorId) &&
    isNonEmptyString(value.documentId)
  );
}

export function isEditorInitializePayload(value: unknown): value is EditorInitializePayload {
  if (!isRecord(value) || !isRecord(value.runtime) || !isRecord(value.document)) {
    return false;
  }

  const { runtime, document } = value;
  return (
    (value.viewState === undefined || isEditorViewSnapshot(value.viewState)) &&
    Number.isSafeInteger(runtime.revision) &&
    isNonEmptyString(runtime.platform) &&
    (runtime.layoutMode === undefined ||
      runtime.layoutMode === "desktop" ||
      runtime.layoutMode === "mobile") &&
    (runtime.colorScheme === "light" || runtime.colorScheme === "dark") &&
    isEditorSemanticColors(runtime.colors) &&
    isRecord(runtime.safeAreaInsets) &&
    isRecord(runtime.contentInsets) &&
    isNonEmptyString(runtime.locale) &&
    typeof runtime.pixelRatio === "number" &&
    typeof runtime.fontScale === "number" &&
    typeof runtime.reducedMotion === "boolean" &&
    typeof document.text === "string" &&
    Number.isSafeInteger(document.revision) &&
    isNonEmptyString(document.displayName) &&
    (document.fileName === null || typeof document.fileName === "string") &&
    (document.workspacePath === null || typeof document.workspacePath === "string") &&
    typeof document.readOnly === "boolean" &&
    typeof document.inputEnabled === "boolean" &&
    isRecord(value.preferences) &&
    (value.preferences.linkOpenRequiresCtrl === undefined ||
      typeof value.preferences.linkOpenRequiresCtrl === "boolean") &&
    (value.preferences.font == null || isResolvedFont(value.preferences.font)) &&
    typeof value.preferences.lineNumbers === "boolean" &&
    typeof value.preferences.lineWrapping === "boolean" &&
    typeof value.preferences.sourceMode === "boolean" &&
    (value.preferences.slashMenu === undefined ||
      typeof value.preferences.slashMenu === "boolean") &&
    isRecord(value.resources) &&
    typeof value.resources.available === "boolean"
  );
}

export function isEditorRuntimeUpdatePayload(value: unknown): value is EditorRuntimeUpdatePayload {
  return (
    isRecord(value) &&
    Number.isSafeInteger(value.revision) &&
    isNonEmptyString(value.platform) &&
    (value.layoutMode === undefined ||
      value.layoutMode === "desktop" ||
      value.layoutMode === "mobile") &&
    (value.colorScheme === "light" || value.colorScheme === "dark") &&
    isEditorSemanticColors(value.colors) &&
    isRecord(value.safeAreaInsets) &&
    isRecord(value.contentInsets) &&
    isNonEmptyString(value.locale) &&
    typeof value.pixelRatio === "number" &&
    typeof value.fontScale === "number" &&
    typeof value.reducedMotion === "boolean"
  );
}

export function isEditorPreferencesUpdatePayload(
  value: unknown,
): value is EditorPreferencesUpdatePayload {
  return (
    isRecord(value) &&
    (value.font == null || isResolvedFont(value.font)) &&
    (value.linkOpenRequiresCtrl === undefined || typeof value.linkOpenRequiresCtrl === "boolean") &&
    typeof value.lineNumbers === "boolean" &&
    typeof value.lineWrapping === "boolean" &&
    typeof value.sourceMode === "boolean" &&
    (value.slashMenu === undefined || typeof value.slashMenu === "boolean")
  );
}

export function isEditorViewSnapshot(value: unknown): value is EditorViewSnapshot {
  return (
    isRecord(value) &&
    isRecord(value.selection) &&
    Number.isSafeInteger(value.selection.anchor) &&
    Number.isSafeInteger(value.selection.head) &&
    typeof value.scrollTop === "number" &&
    Number.isFinite(value.scrollTop) &&
    value.scrollTop >= 0
  );
}
export function isEditorStateSnapshot(value: unknown): value is EditorStateSnapshot {
  return (
    isRecord(value) &&
    (value.viewState === undefined || isEditorViewSnapshot(value.viewState)) &&
    Number.isSafeInteger(value.revision) &&
    typeof value.focused === "boolean" &&
    typeof value.composing === "boolean" &&
    typeof value.canUndo === "boolean" &&
    typeof value.canRedo === "boolean" &&
    typeof value.selectionEmpty === "boolean" &&
    Array.isArray(value.activeMarks) &&
    isRecord(value.block) &&
    isNonEmptyString(value.block.type) &&
    (value.list === "none" ||
      value.list === "unordered" ||
      value.list === "ordered" ||
      value.list === "task") &&
    Number.isSafeInteger(value.row) &&
    Number.isSafeInteger(value.column) &&
    Number.isSafeInteger(value.characterCount)
  );
}

export function isEditorCommand(value: unknown): value is EditorCommand {
  if (
    value &&
    typeof value === "object" &&
    (value as { type?: string }).type === "navigation.revealSearchMatch"
  ) {
    const target = (value as { target?: SearchNavigationTarget }).target;
    return (
      !!target &&
      Number.isSafeInteger(target.from) &&
      Number.isSafeInteger(target.to) &&
      target.from >= 0 &&
      target.to >= target.from &&
      typeof target.matchedText === "string" &&
      target.matchedText.length === target.to - target.from &&
      target.matchedText.length <= 32768 &&
      typeof target.preview === "string" &&
      typeof target.previewStartsLine === "boolean" &&
      typeof target.previewEndsLine === "boolean" &&
      (target.preview.length > 0 || (target.from === 0 && target.to === 0)) &&
      target.preview.length <= 480 &&
      Array.isArray(target.ranges) &&
      target.ranges.length === 1 &&
      target.ranges.every(
        (range) =>
          !!range &&
          Number.isSafeInteger(range.from) &&
          Number.isSafeInteger(range.to) &&
          range.from >= 0 &&
          range.to >= range.from &&
          range.to <= target.preview.length,
      )
    );
  }
  if (!isRecord(value) || typeof value.type !== "string") return false;
  if (value.type === "editor.focus")
    return value.preserveSelection === undefined || typeof value.preserveSelection === "boolean";
  if (value.type === "editor.menuCaret") return typeof value.visible === "boolean";
  if (
    value.type === "selection.capture" ||
    value.type === "selection.selectAll" ||
    value.type === "history.undo" ||
    value.type === "history.redo" ||
    value.type === "editor.blur"
  )
    return true;
  if (value.type === "selection.replace") return typeof value.text === "string";
  if (value.type === "navigation.scrollToAnchor") return isNonEmptyString(value.fragment);
  if (value.type === "mark.toggle")
    return (
      value.mark === "bold" ||
      value.mark === "italic" ||
      value.mark === "strikethrough" ||
      value.mark === "highlight" ||
      value.mark === "inlineCode"
    );
  if (value.type === "block.set")
    return (
      value.block === "paragraph" ||
      value.block === "blockquote" ||
      (value.block === "heading" &&
        (value.level === 1 ||
          value.level === 2 ||
          value.level === 3 ||
          value.level === 4 ||
          value.level === 5 ||
          value.level === 6))
    );
  if (value.type === "list.toggle")
    return value.list === "unordered" || value.list === "ordered" || value.list === "task";
  return (
    value.type === "insert.horizontalRule" ||
    value.type === "insert.link" ||
    value.type === "insert.image" ||
    value.type === "insert.codeBlock" ||
    value.type === "insert.table"
  );
}

export function isEditorCommandResult(value: unknown): value is EditorCommandResult {
  return (
    isRecord(value) &&
    typeof value.applied === "boolean" &&
    Number.isSafeInteger(value.stateRevision) &&
    (value.selection === undefined || isEditorContextMenuPayload(value.selection))
  );
}

function isTextChange(value: unknown): boolean {
  return (
    isRecord(value) &&
    Number.isSafeInteger(value.from) &&
    Number.isSafeInteger(value.to) &&
    (value.from as number) >= 0 &&
    (value.to as number) >= (value.from as number) &&
    typeof value.insert === "string"
  );
}
export function isEditorDocumentChangedPayload(
  value: unknown,
): value is EditorDocumentChangedPayload {
  return (
    isRecord(value) &&
    Number.isSafeInteger(value.baseRevision) &&
    Number.isSafeInteger(value.localSequence) &&
    (value.localSequence as number) > 0 &&
    (value.baseRevision as number) >= 0 &&
    (value.leaseToken === undefined || typeof value.leaseToken === "string") &&
    (value.identityRevision === undefined ||
      (Number.isSafeInteger(value.identityRevision) && (value.identityRevision as number) >= 0)) &&
    (value.historyBoundary === undefined || typeof value.historyBoundary === "boolean") &&
    (value.change === undefined || isTextChange(value.change)) &&
    (typeof value.text === "string" || isTextChange(value.change))
  );
}

export function isEditorDocumentRevisionPayload(
  value: unknown,
): value is EditorDocumentRevisionPayload {
  return (
    isRecord(value) &&
    Number.isSafeInteger(value.revision) &&
    (typeof value.text === "string" || isTextChange(value.change)) &&
    (value.change === undefined || isTextChange(value.change))
  );
}

export function isEditorDocumentCapturePayload(
  value: unknown,
): value is EditorDocumentCapturePayload {
  return (
    isRecord(value) &&
    (value.composing === undefined || typeof value.composing === "boolean") &&
    isEditorDocumentRevisionPayload(value) &&
    typeof value.text === "string"
  );
}

export function isEditorInputEnabledPayload(value: unknown): value is EditorInputEnabledPayload {
  return isRecord(value) && typeof value.enabled === "boolean";
}

export function isEditorFocusChangedPayload(value: unknown): value is EditorFocusChangedPayload {
  return isRecord(value) && typeof value.focused === "boolean";
}

export function isEditorTaskToggledPayload(value: unknown): value is EditorTaskToggledPayload {
  return isRecord(value) && typeof value.checked === "boolean";
}

export function isEditorConsolePayload(value: unknown): value is EditorConsolePayload {
  return (
    isRecord(value) &&
    (value.level === "debug" ||
      value.level === "info" ||
      value.level === "log" ||
      value.level === "warn" ||
      value.level === "error") &&
    (value.source === "console" ||
      value.source === "window.error" ||
      value.source === "unhandledrejection") &&
    Array.isArray(value.arguments) &&
    value.arguments.every((argument) => typeof argument === "string")
  );
}

export function isEditorViewportScrollPayload(
  value: unknown,
): value is EditorViewportScrollPayload {
  return isRecord(value) && typeof value.y === "number" && Number.isFinite(value.y) && value.y >= 0;
}

export function isEditorResourceActivatedPayload(
  value: unknown,
): value is EditorResourceActivatedPayload {
  if (!isRecord(value) || !isNonEmptyString(value.rawReference) || !isRecord(value.resolved)) {
    return false;
  }
  if (!isRecord(value.modifiers) || typeof value.modifiers.newView !== "boolean") return false;

  if (value.resolved.kind === "workspaceFile") {
    return (
      isNonEmptyString(value.resolved.path) &&
      (value.resolved.fragment === undefined || typeof value.resolved.fragment === "string")
    );
  }
  if (value.resolved.kind === "external") return isNonEmptyString(value.resolved.url);
  return value.resolved.kind === "anchor" && typeof value.resolved.fragment === "string";
}

export function isEditorBridgeApplyResult(value: unknown): value is EditorBridgeApplyResult {
  return isRecord(value) && typeof value.applied === "boolean";
}

function isEditorMenuSnapshot(value: unknown): value is EditorMenuSnapshot & UnknownRecord {
  return (
    isRecord(value) &&
    [value.revision, value.selectionVersion, value.from, value.to].every(
      (n) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0,
    ) &&
    (value.to as number) >= (value.from as number)
  );
}
export function isEditorContextMenuPayload(value: unknown): value is EditorContextMenuPayload {
  return (
    isRecord(value) &&
    isEditorMenuSnapshot(value) &&
    typeof value.x === "number" &&
    Number.isFinite(value.x) &&
    typeof value.y === "number" &&
    Number.isFinite(value.y) &&
    typeof value.text === "string" &&
    Array.isArray(value.activeMarks) &&
    value.activeMarks.every(
      (mark) =>
        typeof mark === "string" &&
        ["bold", "italic", "strikethrough", "highlight", "inlineCode"].includes(mark),
    ) &&
    typeof value.canUndo === "boolean" &&
    typeof value.canRedo === "boolean"
  );
}
export function isEditorContextCommandPayload(
  value: unknown,
): value is EditorContextCommandPayload {
  return isRecord(value) && isEditorMenuSnapshot(value.snapshot) && isEditorCommand(value.command);
}
