import { useStore } from "zustand";

import { requestSearchFocus, searchStore } from "@/stores/search/search_store";

export function useSearchFocus() {
  return {
    focusRevision: useStore(searchStore, (state) => state.focusRevision),
    requestFocus: requestSearchFocus,
  };
}
