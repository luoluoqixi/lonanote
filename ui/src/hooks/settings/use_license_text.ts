import { useEffect, useState } from "react";

import { loadLicenseText } from "./license_text_data";

type LicenseTextState = {
  text: string;
  error: string | null;
  loading: boolean;
};
export function useLicenseText() {
  const [state, setState] = useState<LicenseTextState>({
    text: "",
    error: null,
    loading: true,
  });
  useEffect(() => {
    let active = true;
    loadLicenseText().then(
      (text) => {
        if (active) setState({ text, error: null, loading: false });
      },
      () => {
        if (active) setState({ text: "", error: "读取开源许可失败", loading: false });
      },
    );
    return () => {
      active = false;
    };
  }, []);
  return state;
}
