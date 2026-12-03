import { expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import React, { act, useState } from "react";
import type { TextInputProps } from "react-native";

const win = new Window();
Object.assign(globalThis, { window: win, document: win.document, IS_REACT_ACT_ENVIRONMENT: true });
let field: TextInputProps;
mock.module("react-native", () => ({
  TextInput: (props: TextInputProps) => {
    field = props;
    return null;
  },
}));
const { createRoot } = await import("react-dom/client");
const { SearchInput } = await import("../src/components/search/search_input");

test("清空动作重置尚未提交的原生输入草稿", async () => {
  const root = createRoot(document.createElement("div"));
  const props = {
    active: false,
    disabled: false,
    focusRevision: 0,
    value: "",
    foreground: "black",
    border: "gray",
    onChange: () => {},
    onComposing: () => {},
    onNavigate: () => {},
    onSubmit: () => {},
  };
  try {
    await act(() => root.render(<SearchInput {...props} resetRevision={0} />));
    await act(() => field.onChangeText!("未提交"));
    expect(field.value).toBe("未提交");
    await act(() => root.render(<SearchInput {...props} resetRevision={1} />));
    expect(field.value).toBe("");
  } finally {
    await act(() => root.unmount());
  }
});

test("本地草稿清除旧结果，提交最终候选词后才可打开结果", async () => {
  const queries: string[] = [];
  let opened = 0;
  function Host() {
    const [value, setValue] = useState("旧词");
    return (
      <SearchInput
        active
        disabled={false}
        focusRevision={0}
        value={value}
        foreground="black"
        border="gray"
        onChange={(text) => {
          queries.push(text);
          setValue(text);
        }}
        onComposing={() => {}}
        onNavigate={() => {}}
        onSubmit={() => {
          opened++;
        }}
      />
    );
  }
  const root = createRoot(document.createElement("div"));
  const edit = (value: string) => act(() => field.onChangeText!(value));
  const submit = (text: string) =>
    act(() =>
      field.onSubmitEditing!({ nativeEvent: { text } } as Parameters<
        NonNullable<TextInputProps["onSubmitEditing"]>
      >[0]),
    );
  try {
    await act(() => root.render(<Host />));
    await edit("bi");
    await edit("biji");
    expect(queries).toEqual([""]);
    expect(field.value).toBe("biji");
    await submit("笔记");
    expect(queries).toEqual(["", "笔记"]);
    expect(field.value).toBe("笔记");
    expect(opened).toBe(0);
    await submit("笔记");
    expect(opened).toBe(1);
    await edit("");
    await submit("");
    expect(queries).toEqual(["", "笔记", ""]);
    expect(opened).toBe(1);
  } finally {
    await act(() => root.unmount());
  }
});
