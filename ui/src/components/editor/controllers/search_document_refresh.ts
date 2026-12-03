import type { DocumentModel } from "@/stores/editor";

/** 读取期间一旦产生草稿/身份变更，就不能用磁盘文本覆盖当前文档。 */
export async function refreshSearchDocument(
  getDocument: () => DocumentModel | undefined,
  read: () => Promise<{ text: string; fingerprint: DocumentModel["savedFingerprint"] }>,
  apply: (text: string, fingerprint: DocumentModel["savedFingerprint"]) => void,
) {
  const before = getDocument();
  if (
    !before ||
    before.loadState !== "ready" ||
    before.draft !== before.savedText ||
    before.conflict
  )
    return;
  const disk = await read();
  const current = getDocument();
  if (
    !current ||
    current.identityRevision !== before.identityRevision ||
    current.draftRevision !== before.draftRevision ||
    current.savedRevision !== before.savedRevision ||
    current.draft !== current.savedText ||
    current.conflict
  )
    return;
  apply(disk.text, disk.fingerprint);
}
