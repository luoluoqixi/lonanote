import { useCallback, useMemo, useSyncExternalStore } from "react";

/** 面板局部选择通道，只通知前后选中行，不让整个列表订阅选中索引。 */
export function createSearchRowSelection() {
  let selectedKey: string | null = null;
  const listeners = new Map<string, Set<() => void>>();
  return {
    getKey: () => selectedKey,
    select: (key: string | null) => {
      if (key === selectedKey) return;
      const previous = selectedKey;
      selectedKey = key;
      for (const changed of [previous, key]) {
        if (changed === null) continue;
        for (const notify of [...(listeners.get(changed) ?? [])]) notify();
      }
    },
    subscribe: (key: string, notify: () => void) => {
      const subscribers = listeners.get(key) ?? new Set<() => void>();
      subscribers.add(notify);
      listeners.set(key, subscribers);
      return () => {
        subscribers.delete(notify);
        if (!subscribers.size) listeners.delete(key);
      };
    },
  };
}

export type SearchRowSelection = ReturnType<typeof createSearchRowSelection>;

export function useSearchRowSelection() {
  return useMemo(createSearchRowSelection, []);
}

export function useSearchRowSelected(selection: SearchRowSelection, key: string) {
  const subscribe = useCallback(
    (notify: () => void) => selection.subscribe(key, notify),
    [selection, key],
  );
  const getSnapshot = useCallback(() => selection.getKey() === key, [selection, key]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
