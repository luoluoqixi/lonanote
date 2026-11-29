import { expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import React, { act } from "react";

const win = new Window({ url: "http://localhost/" });
for (const key of [
  "window",
  "document",
  "navigator",
  "HTMLElement",
  "Element",
  "Node",
  "Event",
  "MouseEvent",
  "ShadowRoot",
])
  globalThis[key] = key === "window" ? win : win[key];
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const RNW = await import("react-native-web");
mock.module("react-native", () => RNW);
const theme = { foreground: "#111111", muted: "#777777", background: "#ffffff", border: "#dddddd" };
mock.module("../node_modules/rn-ui-kit/src/core/components/ui/utils/theme", () => ({
  useUiTheme: () => theme,
}));
mock.module("lucide-react-native", () => ({
  ChevronDown: () => null,
  ChevronUp: () => null,
  ChevronsUpDown: () => null,
}));
mock.module("rn-ui-kit", () => ({ Text: RNW.Text, useUiTheme: () => theme }));
mock.module("@/config", () => ({ TITLE_HEIGHT: 32 }));
let platform = "windows";
mock.module("@/api/common/platform", () => ({ isDesktop: () => true, os: () => platform }));
mock.module("@/api/common", () => ({ isDesktop: () => true, os: () => platform }));
mock.module("@/components/app_menu/app_menu_host", () => ({
  useAppMenuContext: () => ({ presentation: { visible: true, native: true } }),
}));
mock.module("@/components/app_menu/app_menubar", () => ({ AppMenubar: () => null }));
mock.module("@/hooks/editor/use_desktop_window_title", () => ({
  useWindowTitle: () => "测试工作区",
}));
mock.module("@/hooks/ui/use_separator_color", () => ({ useSeparatorColor: () => "#dddddd" }));
const dragOverlay = await import("../src/components/window/titlebar_drag_overlay.web");
mock.module("@/components/window/titlebar_drag_overlay", () => dragOverlay);
mock.module("@/components/window/window_controls", () => ({
  WindowControls: () => null,
  WindowPinControl: () => null,
}));
const { NativeTriggerFace } =
  await import("../node_modules/rn-ui-kit/src/core/components/ui/native_trigger/native_trigger");
const { TitleBar } = await import("../src/components/window/titlebar");
const { EditorTitleBar } = await import("../src/components/window/editor_titlebar");
const { createRoot } = await import("react-dom/client");

test("macOS 标题文字穿透到 Tauri 可命中的标题栏", async () => {
  platform = "macos";
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    for (const bar of [
      <TitleBar key="main" />,
      <EditorTitleBar key="editor" title="独立编辑器" />,
    ]) {
      await act(() => root.render(bar));
      const titleBar = host.firstElementChild!;
      expect(titleBar.hasAttribute("data-tauri-drag-region")).toBe(true);
      expect(win.getComputedStyle(titleBar).pointerEvents).not.toBe("none");
      expect(win.getComputedStyle(titleBar.firstElementChild!).pointerEvents).toBe("none");
    }
  } finally {
    await act(() => root.unmount());
    host.remove();
    platform = "windows";
  }
});

test("macOS 工作台和辅助编辑器在弹窗上方保留标题栏拖拽区域", async () => {
  platform = "macos";
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    for (const { bar, rightInset } of [
      { bar: <TitleBar key="main" />, rightInset: "36px" },
      { bar: <EditorTitleBar key="editor" title="独立编辑器" />, rightInset: "0px" },
      { bar: <EditorTitleBar key="editor-pin" title="独立编辑器" showPin />, rightInset: "36px" },
    ]) {
      await act(() => root.render(bar));
      const region = document.body.querySelector<HTMLElement>(
        ":scope > [data-tauri-drag-region][data-react-aria-top-layer]",
      );
      expect(region?.style.left).toBe("80px");
      expect(region?.style.right).toBe(rightInset);
    }
  } finally {
    await act(() => root.unmount());
    host.remove();
    platform = "windows";
  }
});

test("标题栏和列表选择器外观不使用已弃用的 pointerEvents prop，并保持点击穿透", async () => {
  const messages: string[] = [];
  const originalWarn = console.warn;
  console.warn = (...args) => {
    messages.push(args.join(" "));
  };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(() =>
      root.render(
        <>
          <TitleBar />
          <EditorTitleBar title="独立编辑器" />
          <NativeTriggerFace label="系统" />
          <NativeTriggerFace content={<RNW.Text>自定义值</RNW.Text>} />
        </>,
      ),
    );
    expect(messages.filter((message) => message.includes("props.pointerEvents"))).toEqual([]);
    expect(
      [...host.querySelectorAll("div")].filter(
        (node) => win.getComputedStyle(node).pointerEvents === "none",
      ).length,
    ).toBeGreaterThanOrEqual(4);
    expect(host.textContent).toContain("测试工作区");
    expect(host.textContent).toContain("自定义值");
  } finally {
    console.warn = originalWarn;
    await act(() => root.unmount());
    host.remove();
  }
});
