import { invoke } from "@/api/invoke";

export type LicenseSummary = {
  name: string;
  versions: string[];
  licenses: string[];
  members?: string[];
};

export type LicenseDetail = LicenseSummary & { blocks: string[] };

async function request<T>(
  command: string,
  signal: AbortSignal,
  args?: { name: string },
): Promise<T> {
  const abortError = () => Object.assign(new Error("许可加载已取消"), { name: "AbortError" });
  if (signal.aborted) throw abortError();
  const requestId = await invoke<string>("app.begin_license_request");
  if (!requestId) throw new Error("无法创建许可加载请求");
  let cancelled = false;
  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    void invoke("app.cancel_license_request", { requestId }).catch(() => {});
  };
  signal.addEventListener("abort", cancel);
  try {
    if (signal.aborted) throw abortError();
    const result = await invoke<T>(command, { requestId, ...args });
    if (signal.aborted) throw abortError();
    if (result === undefined) throw new Error("许可加载没有返回结果");
    return result;
  } catch (error) {
    cancel();
    throw signal.aborted ? abortError() : error;
  } finally {
    signal.removeEventListener("abort", cancel);
  }
}

export const licenses = {
  list: (signal: AbortSignal) => request<LicenseSummary[]>("app.list_licenses", signal),
  detail: (name: string, signal: AbortSignal) =>
    request<LicenseDetail | null>("app.get_license", signal, { name }),
  async allText(): Promise<string> {
    const text = await invoke<string>("app.get_all_license_text");
    if (text === undefined) throw new Error("读取开源许可失败");
    return text;
  },
};
