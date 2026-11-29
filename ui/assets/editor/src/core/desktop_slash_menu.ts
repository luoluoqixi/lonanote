import { EditorView, type Rect, ViewPlugin, type ViewUpdate } from "@codemirror/view";

const menuSelector = ".purrmd-slash-menu";
const contentSelector = ".purrmd-slash-menu-content";
const contentHeightLimit = 300;
const viewportMargin = 4;

export function positionDesktopSlashMenu(
  anchor: Rect,
  viewport: { width: number; height: number },
  menu: { width: number; header: number; content: number; firstItem: number },
) {
  const right = viewport.width - viewportMargin;
  const bottom = viewport.height - viewportMargin;
  if (anchor.bottom <= viewportMargin || anchor.top >= bottom) return null;

  const below = Math.max(0, bottom - anchor.bottom);
  const above = Math.max(0, anchor.top - viewportMargin);
  const preferredHeight = menu.header + Math.min(contentHeightLimit, menu.content);
  const opensAbove = below < preferredHeight && above > below;
  const minimumHeight = Math.min(preferredHeight, menu.header + menu.firstItem);
  const height = Math.min(
    bottom - viewportMargin,
    Math.max(minimumHeight, opensAbove ? above : below),
  );

  return {
    left: Math.max(viewportMargin, Math.min(anchor.left, right - menu.width)),
    top: opensAbove
      ? Math.max(anchor.top, viewportMargin + height)
      : Math.min(anchor.bottom, bottom - height),
    shift: opensAbove ? "-100%" : "0%",
    contentHeight: Math.max(0, Math.min(contentHeightLimit, height - menu.header)),
  };
}

const keepSlashMenuInViewport = ViewPlugin.fromClass(
  class {
    private menu: HTMLElement | null = null;
    private content: HTMLElement | null = null;
    private observer = new MutationObserver(() => this.observeMenu());
    constructor(private view: EditorView) {
      this.observer.observe(this.view.scrollDOM, { childList: true });
      this.observeMenu();
      view.dom.ownerDocument.defaultView?.addEventListener("resize", this.scheduleMeasure);
    }

    private observeMenu() {
      const menu = this.view.scrollDOM.querySelector<HTMLElement>(menuSelector);
      if (menu !== this.menu) {
        this.observer.disconnect();
        this.observer.observe(this.view.scrollDOM, { childList: true });
        if (menu) this.observer.observe(menu, { attributes: true, attributeFilter: ["style"] });
        this.menu = menu;
        this.content = menu?.querySelector<HTMLElement>(contentSelector) ?? null;
      }
      this.scheduleMeasure();
    }

    scheduleMeasure = () => {
      if (this.menu?.style.display === "block") this.view.requestMeasure(this.measure);
    };

    private measure = {
      key: this,
      read: (view: EditorView) => {
        const { menu, content } = this;
        if (!menu || !content || menu.style.display !== "block") return null;
        const anchor = view.coordsAtPos(view.state.selection.main.head);
        if (!anchor) return null;
        const viewport = view.dom.ownerDocument.documentElement;
        return positionDesktopSlashMenu(
          anchor,
          { width: viewport.clientWidth, height: viewport.clientHeight },
          {
            width: menu.offsetWidth,
            header: menu.offsetHeight - content.offsetHeight,
            content: content.scrollHeight,
            firstItem: (content.firstElementChild as HTMLElement | null)?.offsetHeight ?? 0,
          },
        );
      },
      write: (position: ReturnType<typeof positionDesktopSlashMenu>, view: EditorView) => {
        const style = view.dom.style;
        style.setProperty("--slash-menu-visibility", position ? "visible" : "hidden");
        if (!position) return;
        style.setProperty("--slash-menu-left", position.left + "px");
        style.setProperty("--slash-menu-top", position.top + "px");
        style.setProperty("--slash-menu-shift", position.shift);
        style.setProperty("--slash-menu-content-height", position.contentHeight + "px");
      },
    };

    update(update: ViewUpdate) {
      if (update.geometryChanged || update.viewportChanged) this.scheduleMeasure();
    }

    destroy() {
      this.observer.disconnect();
      this.view.dom.ownerDocument.defaultView?.removeEventListener("resize", this.scheduleMeasure);
    }
  },
  {
    eventObservers: {
      scroll() {
        this.scheduleMeasure();
      },
    },
  },
);

export const desktopSlashMenu = [
  EditorView.editorAttributes.of({ class: "cm-desktopSlashMenu" }),
  keepSlashMenuInViewport,
];
