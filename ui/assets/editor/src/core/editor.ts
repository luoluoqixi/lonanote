// 关于锁定CodeMirror版本:
// CodeMirror6的某个版本出现了一个bug, 中文输入法输入时会偶尔跳到左上角
// 此bug是Chrome的bug, 似乎已经修复, 但需要升级Chrome和Electron
// https://github.com/codemirror/dev/issues/1396
import { autocompletion, closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  redoDepth,
  undo,
  undoDepth,
} from "@codemirror/commands";
import {
  LanguageSupport,
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, Extension, Transaction } from "@codemirror/state";
import {
  EditorView,
  KeyBinding,
  ViewUpdate,
  crosshairCursor,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  rectangularSelection,
} from "@codemirror/view";
import { PurrMDConfig, PurrMDFeatures, PurrMDThemeConfig } from "purrmd";

import { IOS_SELECTION_BOTTOM_GAP } from "../consts";
import { findMarkdownAnchorLine } from "../resources/markdown_anchor";
import { defaultDetectLanguage } from "./detect_language";

const COORDINATE_FOCUS_MAX_VERTICAL_DISTANCE = 72;

export interface LonaEditorConfig {
  /** root */
  root: Element | DocumentFragment;
  /** 文件路径 @default undefined */
  filePath?: string;
  /** 默认值 @default '' */
  defaultValue?: string | null;
  /** 只读模式 @default false */
  readOnly?: boolean;
  /** 扩展 */
  extensions?: Extension[] | null;
  /** 扩展配置 */
  extensionsConfig?: {
    /** 禁用所有插件 @default false */
    disableAll?: boolean;
    /** 自动换行 @default false */
    enableLineWrapping?: boolean;
    /** 行号 @default true */
    enableLineNumbers?: boolean;
    /** 高亮特殊字符 @default true */
    enableHighlightSpecialChars?: boolean;
    /** 历史记录 @default true */
    enableHistory?: boolean;
    /** 是否启用矩形选择 @default false */
    enableDrawSelection?: boolean;
    /** 是否启用拖拽时的放置光标 @default false */
    enableDropCursor?: boolean;
    /** 是否启用自动缩进 @default true */
    enableAutoIndent?: boolean;
    /** 是否启用默认语法高亮 @default false */
    enableSyntaxHighlighting?: boolean;
    /** 是否启用括号匹配 @default false */
    enableBracketMatching?: boolean;
    /** 是否启用自动补全右括号 @default true */
    enableCloseBrackets?: boolean;
    /** 是否启用自动完成 @default true */
    enableAutoCompletion?: boolean;
    /** 是否启用Alt矩形选择 @default true */
    enableRectangularSelection?: boolean;
    /** 是否启用十字光标 @default true */
    enableCrosshairCursor?: boolean;
    /** 是否启用高亮激活行 @default false */
    enableHighlightActiveLine?: boolean;
    /** 是否启用高亮匹配的文本 @default false */
    enableHighlightSelectionMatches?: boolean;
    /** 是否启用折叠功能 @default true */
    enableFoldGutter?: boolean;
    /** 是否启用默认快捷键 @default true */
    enableDefaultKeymap?: boolean;
    /** 是否允许多重选择 @default true */
    allowMultipleSelections?: boolean;
  };
  /** 自定义快捷键 */
  keyBindings?: KeyBinding[] | null;
  /** 主题 @default light */
  theme?:
    | "light"
    | "dark"
    | "none"
    | { mode: "light" | "dark"; theme: Extension | null }
    | undefined;
  /** 语言检测函数并获取插件 */
  detectLanguage?: (filePath: string) => LanguageSupport[] | LanguageSupport | null;
  markdownConfig?: PurrMDConfig;
  markdownTheme?: PurrMDThemeConfig;
  themeColors?: LonaEditorThemeColors;
}

export type LonaEditorThemeColors = {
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

const lonaEditorThemeColorKeys = [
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
] as const satisfies readonly (keyof LonaEditorThemeColors)[];

function areThemeColorsEqual(left: LonaEditorThemeColors, right: LonaEditorThemeColors): boolean {
  return lonaEditorThemeColorKeys.every((key) => left[key] === right[key]);
}

export interface LonaEditorStatusInfo {
  charCount: number;
  rowIndex: number;
  colIndex: number;
}

export interface LonaEditorEvent {
  onSave: (editor: LonaEditor) => void;
  onCreated: (editor: LonaEditor) => void;
  onUpdate: (editor: LonaEditor, update: ViewUpdate) => void;
  onDestroy: (editor: LonaEditor) => void;
  onFocus: (editor: LonaEditor, focus: boolean, event: FocusEvent) => void;
}

export interface LonaEditorSetValueOptions {
  useHistory?: boolean | undefined;
  scrollToTop?: boolean;
}

export interface LonaEditorPresentationOptions {
  slashMenu?: boolean;
  linkOpenMode?: "click" | "controlOrCommand" | "none";
  lineNumbers: boolean;
  lineWrapping: boolean;
  sourceMode: boolean;
  theme: "light" | "dark";
  themeColors: LonaEditorThemeColors;
}

export type LonaEditorViewportInsets = {
  top: number;
  bottom: number;
};

type LonaEditorEventListeners = {
  [K in keyof LonaEditorEvent]?: LonaEditorEvent[K][];
};

export class LonaEditor {
  #editor: EditorView | null = null;
  defaultValue?: string;
  #root: Element | DocumentFragment | null = null;
  readonly #readOnlyEx: Compartment;
  readonly #lineWrappingEx: Compartment;
  readonly #lineNumbersEx: Compartment;
  readonly #languageEx: Compartment;
  readonly #themeEx: Compartment;
  readonly #events: LonaEditorEventListeners;
  #presentation: LonaEditorPresentationOptions | null = null;
  #presentationBase: Pick<
    LonaEditorConfig,
    "filePath" | "detectLanguage" | "markdownConfig" | "markdownTheme"
  > | null = null;

  constructor() {
    this.#readOnlyEx = new Compartment();
    this.#lineWrappingEx = new Compartment();
    this.#lineNumbersEx = new Compartment();
    this.#languageEx = new Compartment();
    this.#themeEx = new Compartment();
    this.#events = {};
  }

  get editor(): EditorView {
    if (!this.#editor) throw new Error("Editor not initialized");
    return this.#editor;
  }

  get root() {
    return this.#root;
  }

  create = ({
    root,
    defaultValue,
    readOnly,
    filePath,
    extensionsConfig,
    keyBindings,
    extensions,
    detectLanguage,
    theme,
    markdownConfig,
    markdownTheme,
    themeColors,
  }: LonaEditorConfig) => {
    const {
      disableAll = false,
      enableLineWrapping = false,
      enableLineNumbers = true,
      enableHighlightSpecialChars = true,
      enableHistory = true,
      enableDrawSelection = false,
      enableDropCursor = false,
      enableAutoIndent = true,
      enableSyntaxHighlighting = false,
      enableBracketMatching = false,
      enableCloseBrackets = true,
      enableAutoCompletion = true,
      enableRectangularSelection = true,
      enableCrosshairCursor = true,
      enableHighlightActiveLine = false,
      enableHighlightSelectionMatches = false,
      enableFoldGutter = true,
      enableDefaultKeymap = true,
      allowMultipleSelections = true,
    } = extensionsConfig || {};
    if (this.#editor != null) {
      console.warn("LonaEditor already created.");
      return;
    }
    this.#root = root;
    const saveBinding: KeyBinding = {
      key: "Mod-s", // Mod 代表 Ctrl（Windows）或 Cmd（Mac）
      preventDefault: true,
      run: () => {
        this.#onSave();
        return true;
      },
    };
    const focusChangeListener = EditorView.domEventHandlers({
      focus: (event) => this.#onFocus(true, event),
      blur: (event) => this.#onFocus(false, event),
    });
    const updateListener = EditorView.updateListener.of((update) => {
      this.#onUpdate(update);
    });
    const resolvedTheme = typeof theme === "string" ? theme : theme?.mode || "light";
    if (!themeColors) throw new Error("Editor theme colors are required");
    this.#presentation = {
      lineNumbers: !disableAll && enableLineNumbers,
      lineWrapping: !disableAll && enableLineWrapping,
      sourceMode: markdownConfig?.formattingDisplayMode === "show",
      slashMenu: markdownConfig?.defaultSlashMenu?.show === true,
      linkOpenMode: markdownConfig?.featuresConfigs?.[PurrMDFeatures.Link]?.clickToOpenInPreview,
      theme: resolvedTheme === "dark" ? "dark" : "light",
      themeColors,
    };
    this.#presentationBase = { filePath, detectLanguage, markdownConfig, markdownTheme };

    const state = EditorState.create({
      doc: defaultValue || this.defaultValue || "",
      extensions: [
        this.#readOnlyEx.of([
          EditorState.readOnly.of(Boolean(readOnly)),
          EditorView.editable.of(!readOnly),
        ]),
        focusChangeListener,
        this.#lineWrappingEx.of(this.#presentation.lineWrapping ? EditorView.lineWrapping : []),
        updateListener,
        this.#lineNumbersEx.of(this.#presentation.lineNumbers ? lineNumbers() : []),
        // 用占位符替换不可打印字符
        !disableAll && enableHighlightSpecialChars ? highlightSpecialChars() : null,
        // 撤销历史
        !disableAll && enableHistory ? history() : null,
        // 替换原始光标选区
        !disableAll && enableDrawSelection ? drawSelection({ drawRangeCursor: true }) : null,
        // 替换拖拽时的放置光标
        !disableAll && enableDropCursor ? dropCursor() : null,
        // Allow multiple cursors/selections
        !disableAll && allowMultipleSelections
          ? EditorState.allowMultipleSelections.of(true)
          : null,
        // 输入特定输入时自动缩进
        !disableAll && enableAutoIndent ? indentOnInput() : null,
        // 高亮显示
        !disableAll && enableSyntaxHighlighting ? syntaxHighlighting(defaultHighlightStyle) : null,
        // 高亮光标旁边的匹配括号
        !disableAll && enableBracketMatching ? bracketMatching() : null,
        // 自动补全右括号
        !disableAll && enableCloseBrackets ? closeBrackets() : null,
        // 自动完成系统
        !disableAll && enableAutoCompletion ? autocompletion() : null,
        // alt-drag 选择矩形区域
        !disableAll && enableRectangularSelection ? rectangularSelection() : null,
        // 按住 alt 时, 光标更改为十字
        !disableAll && enableCrosshairCursor ? crosshairCursor() : null,
        // 高亮激活的行
        !disableAll && enableHighlightActiveLine ? highlightActiveLine() : null,
        // Style the gutter for current line specially
        // highlightActiveLineGutter(),
        // 突出显示与所选文本匹配的文本
        !disableAll && enableHighlightSelectionMatches ? highlightSelectionMatches() : null,
        // 折叠功能
        !disableAll && enableFoldGutter ? foldGutter() : null,
        ...(extensions || []),
        this.#languageEx.of(this.#createLanguageExtensions()),
        // 放在 Markdown extension 之后，以最终语义颜色覆盖 PurrMD 默认变量。
        this.#themeEx.of(this.#createThemeExtension()),
        keymap.of(
          [
            // 保存功能
            saveBinding,
            // 按Tab键缩进
            !disableAll && enableDefaultKeymap ? indentWithTab : null,
            // 关闭括号支持退格
            ...(!disableAll && enableDefaultKeymap ? closeBracketsKeymap : []),
            // 大量基本键绑定
            ...(!disableAll && enableDefaultKeymap ? defaultKeymap : []),
            // 搜索相关的键
            ...(!disableAll && enableDefaultKeymap ? searchKeymap : []),
            // Redo/undo 快捷键
            ...(!disableAll && enableDefaultKeymap ? historyKeymap : []),
            ...(keyBindings || []),
          ].filter(Boolean) as KeyBinding[],
        ),
      ].filter(Boolean) as Extension[],
    });
    this.#editor = new EditorView({
      parent: root,
      state,
    });
    this.#onCreated();
  };

  destroy = () => {
    for (const k of Object.keys(this.#events) as Array<keyof LonaEditorEvent>) {
      this.#events[k] = undefined;
    }
    if (this.#editor) {
      this.#editor.destroy();
      this.#editor = null;
      this.#onDestroy();
    }
  };

  getValue = () => {
    if (!this.#editor) return null;
    return this.#editor.state.doc.toString();
  };

  /** 在当前 Markdown 文档中定位 GitHub 风格 heading fragment。 */
  scrollToAnchor = (fragment: string): boolean => {
    if (!this.#editor) return false;
    const lineNumber = findMarkdownAnchorLine(this.#editor.state.doc.toString(), fragment);
    if (lineNumber === null) return false;
    const position = this.#editor.state.doc.line(lineNumber).from;
    this.#editor.dispatch({
      effects: EditorView.scrollIntoView(position, { y: "start", yMargin: 24 }),
    });
    return true;
  };

  /** 根据当前 scrollMargins，以最小位移让主光标回到有效可见区域。 */
  scrollSelectionIntoView = () => {
    if (!this.#editor) return;
    const position = this.#editor.state.selection.main.head;
    this.#editor.dispatch({
      effects: EditorView.scrollIntoView(position, { x: "nearest", y: "nearest" }),
    });
  };

  /** 计算页面滚动根需要采用的纵向偏移，不直接触发 DOM 滚动。 */
  getSelectionScrollTop = (insets: LonaEditorViewportInsets): number | null => {
    if (!this.#editor || !this.#editor.hasFocus) return null;
    const position = this.#editor.state.selection.main.head;
    const cursor = this.#editor.coordsAtPos(position);
    if (!cursor) return null;

    const root = document.scrollingElement ?? document.documentElement;
    const rootRect = root.getBoundingClientRect();
    const visibleTop = Math.max(rootRect.top, insets.top, 0);
    const viewportHeight = window.visualViewport?.height ?? window.innerHeight;
    const keyboardOverlap = Math.max(window.innerHeight - viewportHeight, 0);
    // 给光标下沿保留少量间距，避免最后一行贴住移动端工具栏边缘。
    const effectiveBottomInset =
      Math.max(insets.bottom - keyboardOverlap, 0) + IOS_SELECTION_BOTTOM_GAP;
    const visibleBottom = Math.min(rootRect.bottom, viewportHeight - effectiveBottomInset);
    if (visibleBottom <= visibleTop) return null;

    let offset = 0;
    if (cursor.top < visibleTop) offset = cursor.top - visibleTop;
    else if (cursor.bottom > visibleBottom) offset = cursor.bottom - visibleBottom;
    if (Math.abs(offset) < 0.5) return null;

    return Math.max(root.scrollTop + offset, 0);
  };

  setValue = (content: string, { useHistory, scrollToTop = true }: LonaEditorSetValueOptions) => {
    try {
      if (!this.#editor) return;
      this.#editor.dispatch({
        annotations: useHistory ? undefined : Transaction.addToHistory.of(false),
        changes: {
          from: 0,
          to: this.#editor.state.doc.length,
          insert: content || "",
        },
      });

      if (scrollToTop) {
        this.#editor.dispatch({
          effects: EditorView.scrollIntoView(0),
        });
      }
    } catch (e) {
      console.error("setValue Error", e);
      throw e;
    }
  };

  setReadonly = (readOnly: boolean) => {
    if (this.#editor && this.#readOnlyEx) {
      if (readOnly) this.setMenuCaretVisible(false);
      this.#editor.dispatch({
        effects: this.#readOnlyEx.reconfigure([
          EditorState.readOnly.of(readOnly),
          EditorView.editable.of(!readOnly),
        ]),
      });
    }
  };

  setMenuCaretVisible = (visible: boolean): void => {
    const view = this.#editor;
    view?.dom.classList.toggle("cm-menuCaretVisible", visible && !view.state.readOnly);
  };

  updatePresentation = (options: LonaEditorPresentationOptions) => {
    if (!this.#editor || !this.#presentation || !this.#presentationBase) return;
    const previous = this.#presentation;
    this.#presentation = options;
    const effects = [];
    if (previous.lineWrapping !== options.lineWrapping) {
      effects.push(
        this.#lineWrappingEx.reconfigure(options.lineWrapping ? EditorView.lineWrapping : []),
      );
    }
    if (previous.lineNumbers !== options.lineNumbers) {
      effects.push(this.#lineNumbersEx.reconfigure(options.lineNumbers ? lineNumbers() : []));
    }
    const themeChanged =
      previous.theme !== options.theme ||
      !areThemeColorsEqual(previous.themeColors, options.themeColors);
    if (
      previous.sourceMode !== options.sourceMode ||
      previous.slashMenu !== options.slashMenu ||
      previous.linkOpenMode !== options.linkOpenMode ||
      themeChanged
    ) {
      effects.push(this.#languageEx.reconfigure(this.#createLanguageExtensions()));
    }
    if (themeChanged) effects.push(this.#themeEx.reconfigure(this.#createThemeExtension()));
    if (effects.length > 0) this.#editor.dispatch({ effects });
  };

  #createLanguageExtensions(): Extension[] {
    if (!this.#presentation || !this.#presentationBase) return [];
    const { filePath, detectLanguage, markdownConfig, markdownTheme } = this.#presentationBase;
    const resolvedMarkdownConfig = {
      ...markdownConfig,
      ...(this.#presentation.linkOpenMode === undefined
        ? {}
        : {
            featuresConfigs: {
              ...markdownConfig?.featuresConfigs,
              [PurrMDFeatures.Link]: {
                ...markdownConfig?.featuresConfigs?.[PurrMDFeatures.Link],
                clickToOpenInPreview: this.#presentation.linkOpenMode,
                clickToOpenInSource: this.#presentation.linkOpenMode,
              },
            },
          }),
      defaultSlashMenu: {
        ...markdownConfig?.defaultSlashMenu,
        show: this.#presentation.slashMenu === true,
      },
      formattingDisplayMode: (this.#presentation.sourceMode
        ? "show"
        : "auto") as PurrMDConfig["formattingDisplayMode"],
    };
    const language = detectLanguage
      ? detectLanguage(filePath || "")
      : defaultDetectLanguage(filePath || "", {
          fileName: filePath || "",
          theme: {
            mode: this.#presentation.theme === "dark" ? "dark" : "light",
            ...(markdownTheme || {}),
            primaryColor: this.#presentation.themeColors.accent,
            formattingColor: this.#presentation.themeColors.formatting,
          },
          config: resolvedMarkdownConfig,
        });
    return Array.isArray(language) ? language : language ? [language] : [];
  }

  #createThemeExtension(): Extension {
    if (!this.#presentation) return [];
    const colors = this.#presentation.themeColors;
    return EditorView.theme(
      {
        "&": {
          backgroundColor: `${colors.canvas} !important`,
          color: `${colors.text} !important`,
        },
        ".cm-content": {
          caretColor: colors.caret,
          "--purrmd-primary-color": colors.accent,
          "--purrmd-formatting-color": colors.formatting,
          "--purrmd-code-block-bg-color": colors.codeBackground,
          "--purrmd-code-block-info-bg-color-hover": colors.selectionInactive,
          "--purrmd-inline-code-bg-color": colors.inlineCodeBackground,
          "--purrmd-inline-code-color": colors.inlineCodeText,
          "--purrmd-formatting-inline-code-color": colors.inlineCodeText,
          "--purrmd-formatting-bullet-list-item-color": colors.listMarker,
          "--purrmd-formatting-bullet-list-item-point-color": colors.listMarker,
          "--purrmd-formatting-bullet-list-task-color": colors.listMarker,
          "--purrmd-formatting-ordered-list-task-color": colors.listMarker,
          "--purrmd-highlight-bg-color": colors.highlightBackground,
          "--purrmd-formatting-blockquote-color": colors.quoteBorder,
          "--purrmd-formatting-blockquote-border-color": colors.quoteBorder,
          "--purrmd-horizontal-rule-color": colors.border,
          "--purrmd-link-color": colors.link,
          "--purrmd-link-url-color": colors.link,
          "--purrmd-link-title-color": colors.link,
          "--purrmd-formatting-link-color": colors.formatting,
          "--purrmd-checkbox-color": colors.checkboxBackground,
          "--purrmd-checkbox-border-color": colors.checkboxBorder,
          "--purrmd-checkbox-checked-color": colors.checkboxChecked,
          "--purrmd-checkbox-checked-border-color": colors.checkboxChecked,
          "--purrmd-image-fallback-bg-color": colors.codeBackground,
          "--purrmd-image-fallback-color": colors.textMuted,
        },
        ".cm-cursor, .cm-dropCursor": {
          borderLeftColor: colors.caret,
        },
        "&.cm-focused .cm-selectionBackground, .cm-selectionBackground": {
          backgroundColor: `${colors.selection} !important`,
        },
        "&:not(.cm-focused) .cm-selectionBackground": {
          backgroundColor: `${colors.selectionInactive} !important`,
        },
        ".cm-content ::selection": {
          backgroundColor: colors.selection,
        },
        ".cm-gutters": {
          backgroundColor: colors.canvas,
          borderColor: colors.border,
          color: colors.gutterText,
        },
        ".cm-activeLineGutter": {
          backgroundColor: "transparent",
          color: colors.gutterActiveText,
        },
        // PurrMD 0.1.5 的 checkmark 仍固定为白色；待其公开变量后删除兼容覆盖。
        ".purrmd-cm-formatting-checkbox:checked::after": {
          backgroundColor: colors.checkboxCheckmark,
        },
      },
      { dark: this.#presentation.theme === "dark" },
    );
  }

  /** 获取焦点；传入坐标时仅在能可靠映射到附近文档位置时移动光标。 */
  focus = (pos?: { x: number; y: number }, options?: { allowDocumentEnd?: boolean }): boolean => {
    if (!this.#editor) throw new Error("Editor not initialized");
    const lastLine = this.#editor.state.doc.lines;
    const lastPos = this.#editor.state.doc.line(lastLine).to;
    let targetPos: number;
    if (pos) {
      const contentRect = this.#editor.contentDOM.getBoundingClientRect();
      if (contentRect.width < 2) return false;
      // PurrMD 的块级装饰和缩进区域可能落在 contentDOM 横向范围外，先夹到正文边缘。
      const boundedPos = {
        x: Math.max(contentRect.left + 1, Math.min(pos.x, contentRect.right - 1)),
        y: pos.y,
      };
      const endCursor = options?.allowDocumentEnd ? this.#editor.coordsAtPos(lastPos) : null;
      // 仅显式确认的桌面背景点击可以落到文末；移动触点继续接受距离校验。
      const isBelowDocument = endCursor !== null && pos.y > endCursor.bottom;
      targetPos = isBelowDocument ? lastPos : this.#editor.posAtCoords(boundedPos, false);
      const cursor = this.#editor.coordsAtPos(targetPos);
      if (!cursor) return false;
      const verticalDistance =
        pos.y < cursor.top ? cursor.top - pos.y : pos.y > cursor.bottom ? pos.y - cursor.bottom : 0;
      // WKWebView 偶发把装饰区点击估算到文档起点；拒绝与实际触点明显不相邻的结果。
      if (!isBelowDocument && verticalDistance > COORDINATE_FOCUS_MAX_VERTICAL_DISTANCE)
        return false;
    } else {
      targetPos = lastPos;
    }

    this.#editor.dispatch({
      selection: { anchor: targetPos, head: targetPos },
      effects: EditorView.scrollIntoView(targetPos, { y: pos ? "nearest" : "center" }),
    });
    this.#editor.focus();
    return true;
  };

  /** 在当前用户手势中获取原生输入焦点，但不修改 CodeMirror 选区。 */
  focusInput = (): void => {
    if (!this.#editor) throw new Error("Editor not initialized");
    this.#editor.focus();
  };

  /** 在当前用户手势中重置原生输入焦点，但不修改 CodeMirror 选区。 */
  restoreInputFocus = (): void => {
    if (!this.#editor) throw new Error("Editor not initialized");
    this.#editor.contentDOM.blur();
    this.focusInput();
  };

  /** 让 CodeMirror 释放原生输入焦点，以便宿主安全收起软键盘。 */
  blur = () => {
    this.setMenuCaretVisible(false);
    this.#editor?.contentDOM.blur();
  };

  getStatusInfo = (): LonaEditorStatusInfo => {
    if (!this.#editor) throw new Error("Editor not initialized");
    const charCount = this.#editor.state.doc.length;
    const cursorPos = this.#editor.state.selection.main.head;
    const line = this.#editor.state.doc.lineAt(cursorPos);
    const rowIndex = line.number;
    const colIndex = cursorPos - line.from;
    return { charCount, rowIndex, colIndex };
  };

  getScrollContainer = (): HTMLElement | null => {
    if (!this.#editor) return null;
    const node = this.#editor.scrollDOM;
    for (let cur: any | null = node; cur; ) {
      if (cur == null) break;
      if (cur.scrollHeight <= cur.clientHeight) {
        cur = cur.parentNode;
        continue;
      }
      return cur;
    }
    return null;
  };

  isCursorInViewport = (container?: HTMLElement): boolean => {
    if (!this.#editor || !this.#editor.hasFocus) return false;

    container = container || this.#editor.scrollDOM;
    if (!container) return false;
    const pos = this.#editor.state.selection.main.head;
    const cursorCoords = this.#editor.coordsAtPos(pos);
    if (!cursorCoords) return false;

    const containerRect = container.getBoundingClientRect();
    let containerTop = containerRect.top;
    let containerBottom = containerRect.bottom;

    if (containerTop < 0) {
      const top = containerTop;
      containerTop = 0;
      containerBottom += -top;
    }
    const isViewport = cursorCoords.top >= containerTop && cursorCoords.bottom <= containerBottom;
    // console.log(
    //   'isViewport:',
    //   isViewport,
    //   cursorCoords.top,
    //   cursorCoords.bottom,
    //   containerTop,
    //   containerBottom,
    // );
    return isViewport;
  };

  getScrollToCursorValue = (container?: Element | null): number | undefined => {
    if (!this.#editor) return undefined;

    const pos = this.#editor.state.selection.main.head;
    const coords = this.#editor.coordsAtPos(pos);
    if (!coords) return undefined;

    container = container || this.getScrollContainer();
    if (!container) return undefined;
    const containerRect = container.getBoundingClientRect();
    let containerTop = containerRect.top;
    let containerBottom = containerRect.bottom;

    if (containerTop < 0) {
      const top = containerTop;
      containerTop = 0;
      containerBottom += -top;
    }

    if (coords.top < containerTop) {
      // 在上方
      const relativeTop = coords.top - containerRect.top;
      const scrollTop = container.scrollTop + relativeTop;
      // console.log('上方', coords.top, containerRect.top, scrollTop);
      return scrollTop;
    } else if (coords.bottom > containerBottom) {
      // 在下方
      const relativeTop = coords.bottom - containerRect.bottom;
      const scrollTop = container.scrollTop + relativeTop;
      // console.log('下方', coords.bottom, containerRect.bottom, scrollTop);
      return scrollTop;
    }
    return undefined;
  };

  scrollToCursor = (
    container?: Element | null,
    force?: boolean,
    getY?: (isTop: boolean) => "nearest" | "start" | "end" | "center",
  ) => {
    if (!this.#editor) return;
    if (!this.#editor) return undefined;

    const pos = this.#editor.state.selection.main.head;
    const coords = this.#editor.coordsAtPos(pos);
    if (!coords) return undefined;

    const scrollDispatch = (isTop: boolean) => {
      this.#editor?.dispatch({
        effects: EditorView.scrollIntoView(pos, {
          y: getY?.(isTop) || "center",
          yMargin: 0,
        }),
      });
    };

    container = container || this.getScrollContainer();
    if (!container) return;
    const containerRect = container.getBoundingClientRect();
    let containerTop = containerRect.top;
    let containerBottom = containerRect.bottom;

    if (containerTop < 0) {
      const top = containerTop;
      containerTop = 0;
      containerBottom += -top;
    }

    if (coords.top < containerTop) {
      // 在上方
      if (force) {
        scrollDispatch(true);
      }
    } else if (coords.bottom > containerBottom) {
      // 在下方
      scrollDispatch(false);
    }
  };

  canUndo = () => {
    return this.#editor ? undoDepth(this.#editor.state) > 0 : false;
  };

  canRedo = () => {
    return this.#editor ? redoDepth(this.#editor.state) > 0 : false;
  };

  undo = () => {
    if (this.#editor) undo(this.#editor);
  };

  redo = () => {
    if (this.#editor) redo(this.#editor);
  };

  addListener = <K extends keyof LonaEditorEvent>(type: K, listener: LonaEditorEvent[K]): void => {
    if (!this.#editor) throw new Error("Editor not initialized");
    if (!this.#events[type]) {
      this.#events[type] = [];
    }
    this.#events[type].push(listener);
  };

  removeListener = <K extends keyof LonaEditorEvent>(
    type: K,
    listener: LonaEditorEvent[K],
  ): void => {
    if (!this.#events[type]) {
      return;
    }
    const index = this.#events[type].indexOf(listener);
    if (index >= 0) {
      this.#events[type].splice(index, 1);
    }
  };

  clearListener = <K extends keyof LonaEditorEvent>(type: K): void => {
    if (!this.#events[type]) {
      return;
    }
    this.#events[type] = undefined;
  };

  #callEvent = <K extends keyof LonaEditorEvent>(
    type: K,
    ...args: Parameters<LonaEditorEvent[K]>
  ) => {
    const listener = this.#events[type];
    if (listener) {
      for (let i = 0; i < listener.length; i++) {
        const cb = listener[i];
        if (cb) {
          try {
            (cb as any)(...args);
          } catch (e) {
            console.error(e);
          }
        }
      }
    }
  };

  #onSave = () => {
    this.#callEvent("onSave", this);
    return true;
  };

  #onCreated = () => {
    this.#callEvent("onCreated", this);
  };

  #onDestroy = () => {
    this.#callEvent("onDestroy", this);
  };

  #onFocus = (focus: boolean, event: FocusEvent) => {
    this.#callEvent("onFocus", this, focus, event);
  };

  #onUpdate = (update: ViewUpdate) => {
    this.#callEvent("onUpdate", this, update);
  };
}
