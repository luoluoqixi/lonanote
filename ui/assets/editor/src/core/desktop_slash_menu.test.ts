import assert from "node:assert/strict";
import { test } from "node:test";

import { positionDesktopSlashMenu } from "./desktop_slash_menu";

const menu = { width: 200, header: 30, content: 450, firstItem: 24 };

test("斜杠菜单优先向下展开，并在狭窄编辑区内横向靠拢", () => {
  assert.deepEqual(
    positionDesktopSlashMenu(
      { left: 220, right: 221, top: 40, bottom: 60 },
      { width: 250, height: 440 },
      menu,
    ),
    { left: 46, top: 60, shift: "0%", contentHeight: 300 },
  );
});

test("斜杠菜单下方空间不足时向上展开并限制列表高度", () => {
  assert.deepEqual(
    positionDesktopSlashMenu(
      { left: 40, right: 41, top: 104, bottom: 124 },
      { width: 300, height: 160 },
      menu,
    ),
    { left: 40, top: 104, shift: "-100%", contentHeight: 70 },
  );
});

test("斜杠菜单在极矮编辑区至少为一项留出空间", () => {
  assert.deepEqual(
    positionDesktopSlashMenu(
      { left: 40, right: 41, top: 26, bottom: 46 },
      { width: 300, height: 80 },
      menu,
    ),
    { left: 40, top: 22, shift: "0%", contentHeight: 24 },
  );
});

test("光标滚出视口后隐藏斜杠菜单", () => {
  assert.equal(
    positionDesktopSlashMenu(
      { left: 40, right: 41, top: 180, bottom: 200 },
      { width: 300, height: 160 },
      menu,
    ),
    null,
  );
});
