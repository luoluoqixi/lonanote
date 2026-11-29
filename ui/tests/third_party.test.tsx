import { afterEach, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import React, { act } from "react";

import * as licensesModel from "../src/components/settings/licenses_model";
import { settingsPageMetadata } from "../src/components/settings/settings_metadata";
import { settingsNavigation } from "../src/components/settings/settings_navigation";
import {
  cargoDependencies,
  generateLicenses,
  npmDependencies,
} from "../tools/licenses/generate.js";

// UI mock 在隔离进程执行，避免污染完整测试集；所有许可回归只保留本文件。
if (process.env.LONANOTE_LICENSE_UI_TEST === "1") {
  const win = new Window();
  for (const key of [
    "window",
    "document",
    "HTMLElement",
    "Element",
    "Node",
    "Event",
    "MouseEvent",
    "ShadowRoot",
  ])
    globalThis[key] = key === "window" ? win : win[key];
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const { createRoot } = await import("react-dom/client");
  const rn = await import("react-native-web");
  let desktop = true;
  let routePage = "licenses";
  let headerOptions: Record<string, unknown> | undefined;
  mock.module("react-native", () => rn);
  mock.module("rn-ui-kit", () => ({
    Text: rn.Text,
    SearchField: ({ value, onChangeText, placeholder }) => (
      <input
        value={value}
        onInput={(event) => onChangeText(event.currentTarget.value)}
        placeholder={placeholder}
      />
    ),
    NativeListItem: ({ title, subtitle, onPress }) => (
      <button onClick={onPress}>
        <span>{title}</span>
        <span>{subtitle}</span>
      </button>
    ),
    NativeListNavigationItem: ({ title, subtitle, onPress }) => (
      <button data-retains-navigation-selection onClick={onPress}>
        <span>{title}</span>
        <span>{subtitle}</span>
      </button>
    ),
    NativeListSection: ({ children }) => <section>{children}</section>,
    Button: ({ onPress, children, ...props }) => (
      <rn.Pressable accessibilityRole="button" onPress={onPress} {...props}>
        <rn.Text>{children}</rn.Text>
      </rn.Pressable>
    ),
  }));
  mock.module("../src/components/settings/settings_list", () => ({ SettingsList: rn.ScrollView }));
  mock.module("../src/components/settings/use_settings_presentation", () => ({
    useSettingsPresentation: () => ({ desktop, item: {}, section: {} }),
  }));
  mock.module("expo-router", () => ({
    Redirect: () => null,
    Stack: {
      Screen: ({ options }) => {
        headerOptions = options;
        return null;
      },
    },
    useRouter: () => ({}),
    useLocalSearchParams: () => ({ page: routePage, name: "Zeta" }),
  }));
  mock.module("../src/api/common", () => ({ os: () => "ios" }));
  mock.module("../src/hooks/settings", () => ({
    useAppBackgroundColors: () => ({ screen: "#f2f2f7" }),
    useUiPreferences: () => ({ preferences: { developer: { optionsEnabled: false } } }),
  }));
  mock.module("../src/hooks/workspace", () => ({ useCurrentWorkspaceId: () => null }));
  const zeta =
    "===== Zeta =====\nnpm: Zeta 2.0.0 (MIT)\n\nCopyright Example\r\n<script>text only</script>";
  const all =
    zeta + "\n\n===== alpha 1.0.0 =====\n\nComponents: alpha 1.0.0\n\nCopyright Indirect\n";
  let copied = "",
    failCopy = false,
    error: string | null = null,
    licenseText = all,
    licenseEntries = await licensesModel.parseLicenses(all);
  const allEntries = licenseEntries;
  let pendingLoad: AbortSignal | undefined;
  let delayLoad = false;
  const messages: string[] = [];
  mock.module("../src/api/commands/system", () => ({
    clipboard: {
      writeText: async (text) => {
        if (failCopy) throw new Error("denied");
        copied = text;
      },
    },
  }));
  mock.module("../src/hooks/ui", () => ({
    useToast: () => ({ toast: { info: (m) => messages.push(m), error: (m) => messages.push(m) } }),
  }));
  mock.module("../src/hooks/settings/license_text_data", () => ({
    licenseSource: {
      async list(signal: AbortSignal) {
        if (delayLoad) {
          pendingLoad = signal;
          await new Promise<void>((_, reject) => {
            signal.addEventListener("abort", () => reject(new Error("cancelled")), { once: true });
          });
        }
        if (error) throw new Error(error);
        return licenseEntries.map(({ name, versions, licenses, members }) => ({
          name,
          versions,
          licenses,
          members,
        }));
      },
      async detail(name: string) {
        const entry = licenseEntries.find((item) => item.name === name);
        return entry && { ...entry, blocks: [entry.sections.join("\n\n")] };
      },
      allText: async () => licenseText,
    },
  }));
  const { LicenseDetailsSettingsPage, LicensesSettingsPage } =
    await import("../src/components/settings/pages/licenses_settings_page");
  mock.module("../src/components/settings/settings_config", () => ({
    getSettingsPage: (id: string) => ({
      ...settingsPageMetadata.find((page) => page.id === id),
      Component: id === "licenses" ? LicensesSettingsPage : LicenseDetailsSettingsPage,
    }),
  }));
  const { MobileSettingsPage } = await import("../src/components/settings/mobile/settings_page");
  test("UI 显示排序后的可搜索列表，支持逐项查看、返回和复制原文", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const button = (label: string) =>
      [...host.querySelectorAll('button, [role="button"]')].find(
        (node) => node.textContent === label,
      )!;
    const click = (element: Element) =>
      act(async () => element.dispatchEvent(new win.MouseEvent("click", { bubbles: true })));
    try {
      await act(async () => root.render(<LicensesSettingsPage />));
      expect(
        [...host.querySelectorAll("section button span:first-child")].map(
          (node) => node.textContent,
        ),
      ).toEqual(["alpha", "Zeta"]);
      expect(host.textContent).not.toContain("Copyright Example");
      await click(button("复制全部"));
      expect(copied).toBe(all);
      const search = host.querySelector("input")!;
      await act(() => {
        search.value = "mIt";
        search.dispatchEvent(new win.Event("input", { bubbles: true }));
      });
      expect(host.querySelector("section")?.textContent).toBe("Zeta2.0.0 · MIT");
      await click(button("Zeta2.0.0 · MIT"));
      expect(host.textContent).toContain("Copyright Example");
      expect(host.querySelector("script")).toBeNull();
      await click(button("复制"));
      expect(copied).toBe(zeta);
      failCopy = true;
      messages.length = 0;
      await click(button("复制"));
      expect(messages).toEqual(["复制失败"]);
      await click(button("返回"));
      expect(host.querySelector("input")?.value).toBe("mIt");
      expect(host.querySelector("[data-retains-navigation-selection]")).toBeNull();
      error = "读取开源许可失败";
      await act(async () => root.render(<LicensesSettingsPage key="reopened" />));
      expect(host.textContent).toContain(error);
    } finally {
      await act(() => root.unmount());
      host.remove();
      error = null;
    }
  });

  test("按子包名称搜索时显示可打开的项目条目", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
      licenseEntries = await licensesModel.parseLicenses(
        "===== CodeMirror =====\nnpm: @codemirror/state 6.0.0 (MIT)\n\nnpm: @codemirror/view 6.0.0 (MIT)\n\nExample Notice",
      );
      await act(async () => root.render(<LicensesSettingsPage />));
      const search = host.querySelector("input")!;
      await act(() => {
        search.value = "@codemirror/view";
        search.dispatchEvent(new win.Event("input", { bubbles: true }));
      });
      const item = host.querySelector("section button")!;
      expect(item.textContent).toBe("CodeMirror2 个子包 · MIT");
      await act(() => item.dispatchEvent(new win.MouseEvent("click", { bubbles: true })));
      expect(host.textContent).toContain("Example Notice");
    } finally {
      await act(() => root.unmount());
      host.remove();
      licenseEntries = allEntries;
    }
  });

  test("许可页卸载时取消加载，重新进入可以正常显示列表", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    delayLoad = true;
    try {
      await act(async () => root.render(<LicensesSettingsPage />));
      expect(host.textContent).toContain("正在读取开源许可");
      expect(pendingLoad?.aborted).toBe(false);
      await act(() => root.render(null));
      expect(pendingLoad?.aborted).toBe(true);
      delayLoad = false;
      await act(async () => root.render(<LicensesSettingsPage />));
      expect(host.querySelectorAll("section button")).toHaveLength(2);
    } finally {
      await act(() => root.unmount());
      host.remove();
      pendingLoad = undefined;
      delayLoad = false;
    }
  });

  test("长列表分批挂载，未挂载的许可也可以搜索和打开", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    const visited: unknown[] = [];
    const originalRequestFrame = globalThis.requestAnimationFrame;
    const originalCancelFrame = globalThis.cancelAnimationFrame;
    const frames = new Map<number, FrameRequestCallback>();
    let frameId = 0;
    const advanceFrame = async () => {
      const callbacks = [...frames.values()];
      frames.clear();
      await act(() => callbacks.forEach((callback) => callback(performance.now())));
    };
    const searchFor = (query: string) =>
      act(() => {
        const search = host.querySelector("input")!;
        search.value = query;
        search.dispatchEvent(new win.Event("input", { bubbles: true }));
      });
    const dependencyCount = 941;
    licenseText = Array.from(
      { length: dependencyCount },
      (_, index) =>
        `===== dependency-${String(index).padStart(3, "0")} 1.0.0 =====\nCopyright Example`,
    ).join("\n\n");
    licenseEntries = await licensesModel.parseLicenses(licenseText);
    try {
      globalThis.requestAnimationFrame = (callback) => {
        frames.set(++frameId, callback);
        return frameId;
      };
      globalThis.cancelAnimationFrame = (id) => {
        frames.delete(id);
      };
      await act(async () =>
        root.render(<LicensesSettingsPage onNavigate={(...args) => visited.push(args)} />),
      );
      const initialRowCount = host.querySelectorAll("section button").length;
      expect(initialRowCount).toBeGreaterThan(0);
      expect(initialRowCount).toBeLessThan(64);
      expect(host.textContent).not.toContain("dependency-940");
      const firstRow = host.querySelector("section button");
      await advanceFrame();
      expect(host.querySelectorAll("section button").length).toBeGreaterThan(initialRowCount);
      expect(host.querySelector("section button")).toBe(firstRow);
      await searchFor("dependency-940");
      const match = host.querySelector("section button")!;
      expect(match.textContent).toContain("dependency-940");
      expect(match.hasAttribute("data-retains-navigation-selection")).toBe(true);
      await act(() => match.dispatchEvent(new win.MouseEvent("click", { bubbles: true })));
      expect(visited).toEqual([["licenseDetails", { name: "dependency-940" }]]);

      await searchFor("");
      expect(host.querySelectorAll("section button")).toHaveLength(initialRowCount);
      for (let frame = 0; frame < dependencyCount && frames.size; frame++) await advanceFrame();
      expect(host.querySelectorAll("section button")).toHaveLength(dependencyCount);
      expect(host.textContent).toContain("dependency-940");

      await searchFor("dependency-940");
      await searchFor("");
      expect(frames.size).toBeGreaterThan(0);
      await act(() => root.render(null));
      expect(frames.size).toBe(0);
    } finally {
      await act(() => root.unmount());
      host.remove();
      licenseText = all;
      licenseEntries = allEntries;
      globalThis.requestAnimationFrame = originalRequestFrame;
      globalThis.cancelAnimationFrame = originalCancelFrame;
    }
  });

  test("iOS 许可列表仅显示搜索框，详情使用页面级滚动和系统导航栏", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    desktop = false;
    try {
      await act(async () => root.render(<MobileSettingsPage />));
      expect(headerOptions).toMatchObject({ headerShown: true, headerTransparent: false });
      expect(host.querySelector('input[placeholder="搜索"]')).not.toBeNull();
      expect(host.textContent).not.toContain("复制全部");
      expect(host.querySelectorAll("section button")).toHaveLength(2);
      routePage = "licenseDetails";
      await act(async () => root.render(<MobileSettingsPage />));
      expect(headerOptions).toMatchObject({ headerShown: true, title: "许可详情" });
      expect(headerOptions).not.toHaveProperty("headerTransparent", false);
      const scrollContent = host.querySelector('[data-testid="license-details-scroll"]');
      expect(scrollContent).toBe(host.firstElementChild);
      expect(scrollContent?.textContent).toContain("Copyright Example");
      expect(scrollContent?.textContent).toContain("Zeta");
      expect(scrollContent?.textContent).toContain("2.0.0 · MIT");
      expect(scrollContent?.querySelector('[role="button"]')?.textContent).toBe("复制");
    } finally {
      await act(() => root.unmount());
      host.remove();
      desktop = true;
      routePage = "licenses";
    }
  });
} else {
  const roots: string[] = [];
  afterEach(async () => {
    await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
  });
  test("自动读取直接 npm 依赖，跳过开发和 workspace 包，保留 LICENSE 和 NOTICE", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "license-generation-"));
    roots.push(root);
    await mkdir(path.join(root, "node_modules/example"), { recursive: true });
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({
        dependencies: { example: "^1", own: "workspace:*" },
        devDependencies: { tool: "1" },
      }),
    );
    await writeFile(
      path.join(root, "node_modules/example/package.json"),
      JSON.stringify({ name: "example", version: "1.2.0", license: "MIT" }),
    );
    await writeFile(
      path.join(root, "bun.lock"),
      JSON.stringify({ packages: { example: ["example@1.2.0", "", {}] } }),
    );
    const body = "Copyright Author\r\nFull LICENSE\n";
    await writeFile(path.join(root, "node_modules/example/LICENSE"), body);
    await writeFile(path.join(root, "node_modules/example/NOTICE"), "Original Notice");
    const dependencies = await npmDependencies(root);
    expect(dependencies).toHaveLength(1);
    expect(dependencies[0].version).toBe("1.2.0");
    expect(dependencies[0].text).toContain(body);
    expect(dependencies[0].text).toContain("Original Notice");
  });
  test("按锁文件补收 UI 库的依赖，跳过旧安装版本和仅开发依赖", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "license-npm-lock-"));
    roots.push(root);
    await mkdir(path.join(root, "node_modules/library/node_modules/helper"), { recursive: true });
    await writeFile(
      path.join(root, "package.json"),
      JSON.stringify({ dependencies: { library: "^1" }, devDependencies: { tool: "1" } }),
    );
    await writeFile(
      path.join(root, "bun.lock"),
      JSON.stringify({
        packages: {
          library: ["library@1.0.0", "", { dependencies: { helper: "^2" } }],
          helper: ["helper@1.0.0", "", {}],
          "library/helper": ["helper@2.0.0", "", {}],
          tool: ["tool@1.0.0", "", {}],
        },
      }),
    );
    const installed = path.join(root, "node_modules/library");
    await writeFile(path.join(installed, "package.json"), '{"name":"library","version":"1.0.0"}');
    await writeFile(path.join(installed, "LICENSE"), "Library Copyright");
    await writeFile(
      path.join(installed, "node_modules/helper/package.json"),
      '{"name":"helper","version":"2.0.1"}',
    );
    await writeFile(path.join(installed, "node_modules/helper/LICENSE"), "Stale Copyright");
    const dependencies = await npmDependencies(root, ["library"]);
    expect(dependencies.map(({ name, version }) => [name, version])).toEqual([
      ["library", "1.0.0"],
      ["helper", "2.0.0"],
    ]);
    expect(dependencies[0].text).toContain("Library Copyright");
    expect(dependencies[1].text).toBe("");
  });
  test("Cargo 直接依赖按锁文件解析，涵盖 target 和 workspace，排除 build/dev/path", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "license-cargo-"));
    roots.push(root);
    await mkdir(path.join(root, "registry/src/index/serde-1.0.1"), { recursive: true });
    await mkdir(path.join(root, "registry/src/index/windows-2.0.0"), { recursive: true });
    for (const [name, version] of [
      ["serde", "1.0.1"],
      ["windows", "2.0.0"],
    ]) {
      await writeFile(
        path.join(root, `registry/src/index/${name}-${version}/Cargo.toml`),
        `[package]\nname="${name}"\nversion="${version}"\nlicense="MIT"\n`,
      );
      await writeFile(
        path.join(root, `registry/src/index/${name}-${version}/LICENSE`),
        `Copyright ${name}`,
      );
    }
    const manifest = `[package]\nname="app"\n[dependencies]\nserde={workspace=true}\nowned={path="../owned"}\n[build-dependencies]\ntool="1"\n[dev-dependencies]\ntestlib="1"\n[target.'cfg(windows)'.dependencies]\nwindows="2"\n`;
    const lock = {
      package: [
        {
          name: "app",
          version: "1",
          dependencies: ["serde", "windows", "owned", "tool", "testlib"],
        },
        { name: "serde", version: "1.0.1", source: "registry+x" },
        { name: "windows", version: "2.0.0", source: "registry+x" },
        { name: "tool", version: "1", source: "registry+x" },
      ],
    };
    const dependencies = await cargoDependencies(
      Bun.TOML.parse(manifest),
      lock,
      { serde: "1" },
      root,
    );
    expect(dependencies.map((d) => d.name).sort()).toEqual(["serde", "windows"]);
    expect(dependencies.every((d) => d.text.includes("Copyright"))).toBe(true);
  });
  test("只生成 ALL_LICENSES.txt，整份替换旧清单与补充声明", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "license-output-"));
    roots.push(root);
    const marker = "\n\n===== Additional Third-Party Notices =====\n\n";
    const preserved = "历史原文\r\nCopyright Author\n" + marker + "手工追加的完整上游声明\r\n";
    const dependencies = [
      { name: "Example", version: "1", license: "MIT", text: "Copyright Example\n", source: "npm" },
    ];
    await writeFile(path.join(root, "ALL_LICENSES.txt"), "旧的直接依赖正文" + marker + preserved);
    const files = await generateLicenses(dependencies, root);
    expect(files).toEqual(["ALL_LICENSES.txt"]);
    expect(await readdir(root)).toEqual(["ALL_LICENSES.txt"]);
    const complete = await readFile(path.join(root, "ALL_LICENSES.txt"), "utf8");
    expect(complete).toContain("Copyright Example\n");
    expect(complete).not.toContain(marker);
    expect(complete).not.toContain(preserved);
    expect(complete).not.toContain("旧的直接依赖正文");
    await generateLicenses(dependencies, root);
    expect(await readFile(path.join(root, "ALL_LICENSES.txt"), "utf8")).toBe(complete);
  });

  test("缺少 Cargo 本地源码时按准确版本 HTTP 下载，校验锁定包并复用临时缓存", async () => {
    const { downloadLicense } = await import("../tools/licenses/download.js");
    const { createHash } = await import("node:crypto");
    const root = await mkdtemp(path.join(os.tmpdir(), "license-http-"));
    roots.push(root);
    const bytes = await new Bun.Archive(
      {
        "example-1.2.3/LICENSE": "Copyright Exact Version\r\n",
        "example-1.2.3/NOTICE": "Original NOTICE",
      },
      { compress: "gzip" },
    ).bytes();
    const dependency = {
      name: "example",
      version: "1.2.3",
      source: "cargo",
      license: "MIT",
      text: "",
      origin: "registry+https://github.com/rust-lang/crates.io-index",
      checksum: createHash("sha256").update(bytes).digest("hex"),
    };
    const urls: string[] = [];
    const get = async (url: string) => {
      urls.push(url);
      return new Response(bytes);
    };
    const first = await downloadLicense(dependency, root, get);
    expect(first).toContain("Copyright Exact Version\r\n");
    expect(first).toContain("Original NOTICE");
    expect(first).toContain("https://static.crates.io/crates/example/example-1.2.3.crate");
    expect(await downloadLicense(dependency, root, get)).toBe(first);
    expect(urls).toEqual(["https://static.crates.io/crates/example/example-1.2.3.crate"]);
    await expect(
      downloadLicense({ ...dependency, checksum: "wrong" }, path.join(root, "invalid"), get),
    ).rejects.toThrow("校验");
    const revision = "a".repeat(40);
    const archive = await new Bun.Archive(
      {
        "example-1.2.3/Cargo.toml":
          '[package]\nname="example"\nrepository="https://github.com/owner/project"\n',
        "example-1.2.3/.cargo_vcs_info.json": JSON.stringify({
          git: { sha1: revision },
          path_in_vcs: "",
        }),
      },
      { compress: "gzip" },
    ).bytes();
    const fromRepo = await downloadLicense(
      { ...dependency, checksum: createHash("sha256").update(archive).digest("hex") },
      path.join(root, "repository"),
      async (url) => {
        if (url.endsWith(".crate")) return new Response(archive);
        if (url.includes("/contents/"))
          return Response.json([{ type: "file", name: "LICENSE", sha: "b".repeat(40) }]);
        return Response.json({
          encoding: "base64",
          content: Buffer.from("Copyright Repository Author").toString("base64"),
        });
      },
    );
    expect(fromRepo).toContain("Copyright Repository Author");
    expect(fromRepo).toContain(`ref=${revision}`);
  });
  test("npm 缺失正文时只取准确版本 gitHead，下载失败不替换为最新分支或许可模板", async () => {
    const { downloadLicense } = await import("../tools/licenses/download.js");
    const root = await mkdtemp(path.join(os.tmpdir(), "license-npm-http-"));
    roots.push(root);
    const revision = "a".repeat(40);
    const urls: string[] = [];
    const get = async (url: string) => {
      urls.push(url);
      if (url === "https://registry.npmjs.org/example/1.2.3")
        return Response.json({
          name: "example",
          version: "1.2.3",
          gitHead: revision,
          repository: { url: "git+https://github.com/owner/project.git" },
        });
      if (url === `https://api.github.com/repos/owner/project/contents/?ref=${revision}`)
        return Response.json([{ type: "file", name: "LICENSE", sha: "b".repeat(40) }]);
      if (url === `https://api.github.com/repos/owner/project/git/blobs/${"b".repeat(40)}`)
        return Response.json({
          encoding: "base64",
          content: Buffer.from("Copyright Publisher\nFull original license").toString("base64"),
        });
      return new Response("not found", { status: 404 });
    };
    const dependency = {
      name: "example",
      version: "1.2.3",
      source: "npm",
      license: "MIT",
      text: "",
    };
    expect(await downloadLicense(dependency, root, get)).toContain(
      "Copyright Publisher\nFull original license",
    );
    expect(urls.every((url) => !/\/(main|master|latest)\//.test(url))).toBe(true);
    expect(
      await downloadLicense(
        { ...dependency, version: "2" },
        root,
        async () => new Response("not found", { status: 404 }),
      ),
    ).toBe("");
  });

  test("通过 Bun 锁定的 SHA-512 核对 npm 发布包许可", async () => {
    const { downloadLicense } = await import("../tools/licenses/download.js");
    const { createHash } = await import("node:crypto");
    const root = await mkdtemp(path.join(os.tmpdir(), "license-npm-tarball-"));
    roots.push(root);
    const bytes = await new Bun.Archive(
      { "package/LICENSE": "Original npm LICENSE" },
      { compress: "gzip" },
    ).bytes();
    const tarball = "https://registry.npmjs.org/example/-/example-1.2.3.tgz";
    const get = async (url: string) =>
      url === tarball
        ? new Response(bytes)
        : Response.json({ name: "example", version: "1.2.3", dist: { tarball } });
    const dependency = {
      name: "example",
      version: "1.2.3",
      source: "npm",
      integrity: `sha512-${createHash("sha512").update(bytes).digest("base64")}`,
    };
    expect(await downloadLicense(dependency, root, get)).toContain("Original npm LICENSE");
    await expect(
      downloadLicense({ ...dependency, integrity: "sha512-wrong" }, path.join(root, "invalid"), get),
    ).rejects.toThrow("校验");
  });

  test("浏览器分批解析让出事件循环，取消后可重试", async () => {
    const text = await readFile(
      new URL("../assets/licenses/ALL_LICENSES.txt", import.meta.url),
      "utf8",
    );
    const controller = new AbortController();
    const pending = licensesModel.parseLicenses(text, controller.signal);
    setTimeout(() => controller.abort(), 0);
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    const result = await licensesModel.parseLicenses(text);
    expect(result.map((entry) => entry.name)).toContain("CodeMirror");
  });

  test("长文本分段不丢原文，不拆开 emoji，空文本没有虚拟项", () => {
    const text = "A".repeat(8191) + "🐱" + "B".repeat(8194) + "\r\nCopyright";
    const blocks = licensesModel.licenseTextBlocks(text);
    expect(blocks.map((block) => block.text).join("")).toBe(text);
    expect(blocks[0].text).toHaveLength(8191);
    expect(new Set(blocks.map((block) => block.id)).size).toBe(blocks.length);
    expect(licensesModel.licenseTextBlocks("")).toEqual([]);
  });

  test("从完整文本解析直接、分组和历史许可，按项目名排序并保留声明原文", async () => {
    const entries = await licensesModel.parseLicenses(
      [
        "Third-Party Licenses",
        "===== Zeta =====\r\nnpm: Zeta 2.0.0 (MIT OR Apache-2.0)\r\n\r\nZeta original",
        "===== Additional Third-Party Notices =====\nThird-Party Notices",
        "===== toolbox 1.0.0, 2.0.0 =====\nComponents: beta 2.0.0, alpha 1.0.0\nSource: example\n\n--- LICENSE-MIT ---\n\nCopyright Alpha and Beta",
        "===== Previously Collected Third-Party Notices =====",
        "===== alpha 0.9.0 =====",
        "===== alpha 0.9.0 — NOTICE =====\n\nOriginal notice \r\n  Indented text",
        "===== alpha-0.9.0/README.md =====\n\nUpstream readme",
        "===== scoped-tool =====\nnpm: @example/tool github:owner/tool#abc (MIT)",
      ].join("\n\n"),
    );
    expect(entries.map((entry) => entry.name)).toEqual(["@example/tool", "alpha", "beta", "Zeta"]);
    expect(entries[1].versions).toEqual(["0.9.0", "1.0.0"]);
    expect(entries[1].licenses).toEqual(["MIT"]);
    expect(entries[1].sections.join("\n")).toContain("Original notice \r\n  Indented text");
    expect(entries[1].sections.join("\n")).toContain("Upstream readme");
    expect(entries[2].sections.join("\n")).toContain("Copyright Alpha and Beta");
    expect(entries[3].licenses).toEqual(["MIT OR Apache-2.0"]);
  });

  test("发布文本收录当前锁定依赖与字体，排除旧依赖和版本", async () => {
    const text = await readFile(
      new URL("../assets/licenses/ALL_LICENSES.txt", import.meta.url),
      "utf8",
    );
    const entries = await licensesModel.parseLicenses(text);
    expect(text).not.toContain("===== Additional Third-Party Notices =====");
    expect(entries.find((entry) => entry.name === "RN Primitives")).toBeUndefined();
    expect(entries.find((entry) => entry.name === "sonner-native")).toBeUndefined();
    expect(entries.find((entry) => entry.name === "rn-ui-kit")?.versions).toEqual(["2.0.1"]);
    for (const [name, version] of [
      ["CodeMirror", "6.38.1"],
      ["HeroUI", "3.2.7"],
      ["UIW CodeMirror", "4.25.1"],
      ["anyhow", "1.0.102"],
      ["Fira Code", "6.2"],
    ]) {
      const entry = entries.find((entry) => entry.name === name);
      expect(entry?.versions).toContain(version);
      expect(entry?.sections.join("\n")).toContain("LICENSE");
    }
    expect(entries.find((entry) => entry.name === "UIW CodeMirror")?.members).toEqual([
      "@uiw/codemirror-theme-dracula",
      "@uiw/codemirror-theme-vscode",
      "@uiw/codemirror-themes",
    ]);
  });

  test("同 scope 的 npm 子包合并历史和当前声明，单包 scope 保持原名", async () => {
    const entries = await licensesModel.parseLicenses(
      [
        "===== CodeMirror =====\nnpm: @codemirror/state 6.0.0 (MIT)\nState Copyright",
        "===== @codemirror/view 0.19.48 — LICENSE =====\nView Copyright",
        "===== babel 7.0.0 =====\nComponents: @babel/runtime 7.0.0\nRuntime Copyright",
        "===== @babel/core =====\nnpm: @babel/core 7.1.0 (MIT)\nCore Copyright",
        "===== @example/independent 1.0.0 =====\nOriginal Copyright",
        "===== @vendor/component 2.0.0 =====\nnpm: @vendor/component 2.0.0 (MIT)\nComponent Copyright",
        "===== @vendor/theme 1.0.0 — NOTICE =====\nTheme Notice",
      ].join("\n\n"),
    );
    const [independent, babel, codeMirror, vendor] = entries;
    expect(entries.map((entry) => entry.name)).toEqual([
      "@example/independent",
      "Babel",
      "CodeMirror",
      "vendor",
    ]);
    expect(independent.members).toBeUndefined();
    expect(vendor.members).toEqual(["@vendor/component", "@vendor/theme"]);
    expect(vendor.versions).toEqual(["1.0.0", "2.0.0"]);
    expect(vendor.sections.join("\n")).toContain("Theme Notice");
    expect(babel.members).toEqual(["@babel/core", "@babel/runtime"]);
    expect(babel.sections.join("\n")).toContain("Runtime Copyright");
    expect(babel.sections.join("\n")).toContain("Core Copyright");
    expect(codeMirror.members).toEqual(["@codemirror/state", "@codemirror/view"]);
    expect(codeMirror.sections.join("\n")).toContain("View Copyright");
  });

  test("各平台构建不自动生成或核验许可", () => {
    for (const mode of ["build:android", "build:ios", "build:web"]) {
      const commands: string[] = [];
      vm.runInNewContext(readFileSync("tools/build/build.cjs", "utf8"), {
        __dirname: path.resolve("tools/build"),
        console: { log() {}, error() {} },
        process: { argv: ["node", "build.cjs", mode, "--dev"], platform: "win32", exit() {} },
        require: (id: string) =>
          id === "node:child_process"
            ? {
                execSync: (cmd: string) => {
                  commands.push(cmd);
                  if (cmd === "bun run build") throw new Error("stop before editor build");
                },
                spawn() {},
              }
            : id === "./app_config.cjs"
              ? {}
              : require(id),
      });
      expect(commands).toContain("bun run build");
      expect(commands.some((cmd) => cmd.includes("licenses:"))).toBe(false);
    }
  });

  test("全部开源许可搜索、详情、复制及错误展示", () => {
    const result = spawnSync(process.execPath, ["test", import.meta.path], {
      encoding: "utf8",
      env: { ...process.env, LONANOTE_LICENSE_UI_TEST: "1" },
    });
    if (result.status !== 0) throw new Error(`${result.stdout}\n${result.stderr}`);
    expect(result.status).toBe(0);
  });
  test("许可文本页面返回关于，切 tab 和重开清理子栈", () => {
    let stack = [{ id: "about", params: {} }];
    stack = settingsNavigation(stack, { type: "push", id: "licenses" });
    stack = settingsNavigation(stack, { type: "back" });
    expect(stack.at(-1)?.id).toBe("about");
    stack = settingsNavigation(stack, { type: "reset", id: "appearance" });
    expect(stack).toEqual([{ id: "appearance", params: {} }]);
    expect(settingsNavigation(stack, { type: "back" })).toBe(stack);
  });
}
