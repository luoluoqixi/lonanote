import { useEffect, useRef } from "react";

import type { SearchInputProps } from "./search_input_types";

export function SearchInput(props: SearchInputProps) {
  const ref = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  useEffect(() => {
    if (props.active && !props.disabled && props.focusOnActivate !== false) {
      ref.current?.focus();
      ref.current?.select();
    }
  }, [props.active, props.disabled, props.focusRevision, props.focusOnActivate]);
  const setComposing = (value: boolean) => {
    composing.current = value;
    props.onComposing(value);
  };
  return (
    <input
      ref={ref}
      aria-label={props.label ?? "搜索工作区笔记"}
      placeholder={props.placeholder ?? "搜索笔记"}
      disabled={props.disabled}
      value={props.value}
      maxLength={1024}
      autoComplete="off"
      spellCheck={false}
      enterKeyHint="search"
      onChange={(e) => props.onChange(e.currentTarget.value)}
      onCompositionStart={() => setComposing(true)}
      onCompositionEnd={() => setComposing(false)}
      onFocus={() => props.onFocusChange?.(true)}
      onBlur={() => {
        props.onFocusChange?.(false);
        if (composing.current) setComposing(false);
      }}
      onKeyDown={(e) => {
        if (e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
        if (composing.current || e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
        if (e.key === "ArrowUp" || e.key === "ArrowDown") {
          if (props.navigationEnabled === false) return;
          e.preventDefault();
          props.onNavigate(e.key);
        } else if (e.key === "Enter") {
          e.preventDefault();
          props.onSubmit();
        }
      }}
      style={{
        boxSizing: "border-box",
        width: "100%",
        minWidth: 0,
        minHeight: props.embedded ? 28 : 36,
        borderRadius: props.embedded ? 0 : 6,
        padding: "0 8px",
        fontSize: 13,
        fontFamily:
          props.fontFamily ?? "system-ui, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif",
        fontWeight: 400,
        color: props.foreground,
        backgroundColor: "transparent",
        border: props.embedded ? "none" : `1px solid ${props.border}`,
        outline: props.embedded ? "none" : undefined,
      }}
    />
  );
}
