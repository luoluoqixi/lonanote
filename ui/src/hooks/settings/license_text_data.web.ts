import { licenses } from "@/api/commands/app/licenses";
import { isTauri } from "@/api/common/platform";
import {
  type LicenseEntry,
  licenseTextBlocks,
  parseLicenses,
  throwIfLicenseLoadAborted,
} from "@/components/settings/licenses_model";

import { readLicenseAsset } from "./license_asset";

let browserIndex: { text: string; entries: LicenseEntry[] } | undefined;

function browserText(signal: AbortSignal) {
  return readLicenseAsset(require("../../../assets/licenses/ALL_LICENSES.txt"), signal);
}

async function loadBrowserIndex(signal: AbortSignal) {
  throwIfLicenseLoadAborted(signal);
  if (browserIndex) return browserIndex;
  const text = await browserText(signal);
  const entries = await parseLicenses(text, signal);
  throwIfLicenseLoadAborted(signal);
  return (browserIndex ??= { text, entries });
}

export const licenseSource: typeof licenses = {
  async list(signal) {
    if (isTauri()) return licenses.list(signal);
    const { entries } = await loadBrowserIndex(signal);
    return entries.map(({ name, versions, licenses, members }) => ({
      name,
      versions,
      licenses,
      members,
    }));
  },
  async detail(name, signal) {
    if (isTauri()) return licenses.detail(name, signal);
    const { entries } = await loadBrowserIndex(signal);
    const entry = entries.find((item) => item.name === name);
    if (!entry) return null;
    const { sections, ...summary } = entry;
    const blocks = licenseTextBlocks(sections.join("\n\n")).map((block) => block.text);
    return { ...summary, blocks };
  },
  async allText() {
    if (isTauri()) return licenses.allText();
    return browserIndex?.text ?? browserText(new AbortController().signal);
  },
};
