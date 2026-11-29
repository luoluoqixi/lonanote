import { readLicenseAsset } from "./license_asset";

export function createLicenseTextLoader(read: () => Promise<string>) {
  let cached: Promise<string> | undefined;
  return () => {
    cached ??= read().catch((error) => {
      cached = undefined;
      throw error;
    });
    return cached;
  };
}

export const loadLicenseText = createLicenseTextLoader(() =>
  readLicenseAsset(require("../../../assets/licenses/ALL_LICENSES.txt")),
);
