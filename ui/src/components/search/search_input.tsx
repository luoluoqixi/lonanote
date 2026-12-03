import { useEffect, useRef, useState } from "react";
import { TextInput } from "react-native";

import type { SearchInputProps } from "./search_input_types";

export function SearchInput(props: SearchInputProps) {
  const ref = useRef<TextInput>(null);
  const [draft, setDraft] = useState<string | null>(null);
  const lastSubmitted = useRef<string | null>(null);
  const value = draft ?? props.value;
  const text = useRef(value);
  text.current = value;
  useEffect(() => {
    if (props.active && !props.disabled && props.focusOnActivate !== false) {
      ref.current?.focus();
      ref.current?.setNativeProps({ selection: { start: 0, end: text.current.length } });
    }
  }, [props.active, props.disabled, props.focusRevision, props.focusOnActivate]);
  useEffect(() => {
    setDraft(null);
    lastSubmitted.current = null;
    text.current = props.value;
    props.onPendingChange?.(false);
  }, [props.resetRevision]);
  // 原生 TextInput 不暴露输入法组合状态；只有键盘提交携带已确认的查询。
  const edit = (next: string) => {
    if (text.current === next) return;
    text.current = next;
    setDraft(next);
    props.onPendingChange?.(true);
    lastSubmitted.current = null;
    if (props.value) props.onChange("");
  };
  const submit = (next: string) => {
    text.current = next;
    setDraft(null);
    props.onPendingChange?.(false);
    if (next && next === lastSubmitted.current && next === props.value) {
      props.onSubmit();
      return;
    }
    lastSubmitted.current = next || null;
    if (next || props.value) props.onChange(next);
  };
  return (
    <TextInput
      ref={ref}
      value={value}
      accessibilityLabel={props.label ?? "搜索工作区笔记"}
      placeholder={props.placeholder ?? "搜索笔记"}
      editable={!props.disabled}
      autoCorrect={false}
      autoCapitalize="none"
      maxLength={1024}
      returnKeyType="search"
      placeholderTextColor={props.border}
      submitBehavior="submit"
      onChangeText={edit}
      onFocus={() => props.onFocusChange?.(true)}
      onBlur={() => props.onFocusChange?.(false)}
      onKeyPress={(e) => {
        if (props.navigationEnabled !== false && draft === null && props.value)
          props.onNavigate(e.nativeEvent.key);
      }}
      onSubmitEditing={(e) => submit(e.nativeEvent.text)}
      style={{
        minHeight: props.embedded ? 28 : 36,
        borderRadius: props.embedded ? 0 : 6,
        paddingHorizontal: 8,
        paddingVertical: 0,
        fontSize: 13,
        fontFamily: props.fontFamily,
        borderWidth: props.embedded ? 0 : 1,
        borderColor: props.border,
        color: props.foreground,
      }}
    />
  );
}
