import { expect, mock, test } from "bun:test";
import type { MenuAdapterRequest } from "rn-ui-kit";

const calls: any[] = [];
mock.module("../src/api/common/platform", () => ({ os: () => "macos" }));
const core = await import("@tauri-apps/api/core");
mock.module("@tauri-apps/api/core", () => ({
  ...core,
  invoke: async (command: string, args: unknown) => {
    calls.push({ command, args });
    return command === "show_macos_aligned_dropdown" ? "menu-action-0" : null;
  },
}));
const menu = await import("@tauri-apps/api/menu");
mock.module("@tauri-apps/api/menu", () => ({
  ...menu,
  Menu: {
    new: async () => ({
      popup: async (position: unknown) => calls.push({ command: "menu.popup", args: position }),
      close: async () => {},
    }),
  },
}));
const { createDesktopMenuAdapter } = await import("../src/api/common/desktop_menu_adapter.web");
globalThis.window = { devicePixelRatio: 1.5 } as Window & typeof globalThis;
const request: MenuAdapterRequest = {
  kind: "dropdown",
  source: "pointer",
  items: [],
  x: 990,
  y: 58,
  anchor: { rect: { x: 962, y: 30, width: 28, height: 28 } },
  placement: { side: "bottom", align: "end", sideOffset: 0 },
  signal: new AbortController().signal,
  isCurrent: () => true,
  select: async () => {},
};
test("editor 右上角更多的 end/bottom placement 传到原生宿主", async () => {
  const session = await createDesktopMenuAdapter("wcpopup", "dark").open(request);
  await session.closed;
  expect(calls.at(-1)).toMatchObject({
    command: "show_wcpopup_context_menu",
    args: { x: 990, y: 58, placement: { side: "bottom", align: "end" } },
  });
});
test("ContextMenu 的指针坐标不套用 Dropdown 对齐", async () => {
  const session = await createDesktopMenuAdapter("wcpopup", "dark").open({
    ...request,
    kind: "context-menu",
  });
  await session.closed;
  expect(calls.at(-1).args.placement).toBeUndefined();
});

test("macOS 原生宿主按菜单宽度解释编辑器 Dropdown 的右下角锚点", async () => {
  const selected: string[] = [];
  const session = await createDesktopMenuAdapter("tauri", "dark").open({
    ...request,
    items: [
      {
        id: "save",
        text: "保存",
        onSelect: async () => {
          selected.push("save");
        },
      },
    ],
  });
  await session.closed;
  expect(calls.at(-1)).toMatchObject({
    command: "show_macos_aligned_dropdown",
    args: {
      x: 990,
      y: 58,
      devicePixelRatio: 1.5,
      items: [{ id: "menu-action-0", text: "保存", disabled: false }],
    },
  });
  expect(selected).toEqual(["save"]);
});

test("macOS ContextMenu 仍然使用指针位置", async () => {
  const session = await createDesktopMenuAdapter("tauri", "dark").open({
    ...request,
    kind: "context-menu",
    x: 425,
    y: 133,
  });
  expect(calls.at(-1)).toMatchObject({
    command: "menu.popup",
    args: { type: "Logical", x: 425, y: 133 },
  });
  await session.dispose?.();
});
