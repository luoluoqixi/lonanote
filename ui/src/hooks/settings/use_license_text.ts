import { startTransition, useEffect, useState } from "react";

import { licenseSource } from "./license_text_data";

type LicenseResource<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
};

const loadingState = { data: null, error: null, loading: true };

function useLicenseResource<T>(
  load: (signal: AbortSignal, name?: string) => Promise<T>,
  name?: string,
): LicenseResource<T> {
  const [result, setResult] = useState<{ name?: string; state: LicenseResource<T> }>();
  useEffect(() => {
    const controller = new AbortController();
    const finish = (state: LicenseResource<T>) => {
      if (!controller.signal.aborted) startTransition(() => setResult({ name, state }));
    };
    load(controller.signal, name).then(
      (data) => {
        finish({ data, error: null, loading: false });
      },
      () => {
        finish({ data: null, error: "读取开源许可失败", loading: false });
      },
    );
    return () => controller.abort();
  }, [load, name]);
  return result && result.name === name ? result.state : loadingState;
}

function loadDetail(signal: AbortSignal, name?: string) {
  return name ? licenseSource.detail(name, signal) : Promise.resolve(null);
}

export function useLicenseList() {
  return useLicenseResource(licenseSource.list);
}

export function useLicenseDetail(name?: string) {
  return useLicenseResource(loadDetail, name);
}

export function loadAllLicenseText() {
  return licenseSource.allText();
}
