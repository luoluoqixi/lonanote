import { editorStore } from "@/stores/editor";

import { editorCommandCoordinator } from "./editor_command_coordinator";

const menuCarets = new Map<string, Set<object>>();

export function retainEditorMenuCaret(editorId = editorStore.getState().activeEditorId) {
  if (!editorId) return;
  const isEditable = () => {
    const state = editorStore.getState();
    const editor = state.editorsById[editorId];
    return (
      state.activeEditorId === editorId &&
      editor?.bridgeState === "ready" &&
      !editor.previewMode &&
      !editor.readOnly &&
      state.documentsById[editor.documentId]?.editOwnerEditorId === editorId
    );
  };
  if (!isEditable()) return;
  const setVisible = (visible: boolean) => {
    void editorCommandCoordinator
      .execute(editorId, { type: "editor.menuCaret", visible })
      .catch(() => undefined);
  };
  const owners = menuCarets.get(editorId) ?? new Set<object>();
  const owner = {};
  owners.add(owner);
  menuCarets.set(editorId, owners);
  if (owners.size === 1) setVisible(true);
  const release = () => {
    stop();
    if (!owners.delete(owner) || owners.size > 0) return;
    menuCarets.delete(editorId);
    setVisible(false);
  };
  const stop = editorStore.subscribe(() => {
    if (!isEditable()) release();
  });
  return release;
}

/** 离开标签即永久作废本轮菜单，切回不能重新激活异步剪贴板事务。 */
export function registerEditorMenuInvalidation(editorId: string, invalidate: () => void) {
  return editorStore.subscribe((state, previous) => {
    if (previous.activeEditorId === editorId && state.activeEditorId !== editorId) invalidate();
  });
}
