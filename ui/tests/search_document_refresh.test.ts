import { expect, test } from "bun:test";

import { refreshSearchDocument } from "../src/components/editor/controllers/search_document_refresh";
import type { DocumentModel } from "../src/stores/editor";

test("搜索打开已缓存的干净笔记时读取外部修改，脏草稿不读盘覆盖", async () => {
  let document = {
    loadState: "ready",
    identityRevision: 1,
    draftRevision: 2,
    savedRevision: 2,
    draft: "old",
    savedText: "old",
    conflict: null,
  } as DocumentModel;
  let text = "";
  await refreshSearchDocument(
    () => document,
    async () => ({ text: "external", fingerprint: null }),
    (value) => {
      text = value;
    },
  );
  expect(text).toBe("external");
  document = { ...document, draft: "unsaved" };
  await refreshSearchDocument(
    () => document,
    async () => {
      throw new Error("脏草稿不应该读取磁盘");
    },
    () => {
      throw new Error("不能覆盖草稿");
    },
  );
});

test("搜索读取期间开始输入，不得用迟到的磁盘内容覆盖草稿", async () => {
  let document = {
    loadState: "ready",
    identityRevision: 1,
    draftRevision: 2,
    savedRevision: 2,
    draft: "old",
    savedText: "old",
    conflict: null,
  } as DocumentModel;
  let applied = false;
  await refreshSearchDocument(
    () => document,
    async () => {
      document = { ...document, draft: "typing", draftRevision: 3 };
      return { text: "disk", fingerprint: null };
    },
    () => {
      applied = true;
    },
  );
  expect(applied).toBe(false);
  expect(document.draft).toBe("typing");
});
