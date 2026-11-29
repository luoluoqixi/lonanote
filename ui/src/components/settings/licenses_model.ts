import licenseGroups from "./license_groups.json";

export type LicenseEntry = {
  name: string;
  versions: string[];
  licenses: string[];
  members?: string[];
  sections: string[];
};

const groups = new Map(Object.entries(licenseGroups));
const scopedPackage = /^(@[\w.-]+)\/[\w.-]+$/;

function licenseGroup(name: string) {
  const scope = scopedPackage.exec(name)?.[1];
  return groups.get(name.toLowerCase()) ?? (scope && (groups.get(`${scope}/`) ?? scope));
}

const sectionHeading = /^===== (.+?) =====\r?$/gm;
const packageLine = /^(npm|cargo|asset): ([^\r\n]+)\r?$/m;
const packageVersion = /^(.+?) (\d[\w.+-]*|github:\S+)(?: \((.+)\))?$/;
const headingVersion = /^(.+?) (\d[\w.+-]*(?:, \d[\w.+-]*)*|github:\S+)$/;
const cratePath = /^([\w.-]+?)-(\d[\w.+-]*)\//;
const licenseNames = new Map([
  ["0BSD", "0BSD"],
  ["Apache", "Apache-2.0"],
  ["BSD-2-Clause", "BSD-2-Clause"],
  ["BSD-3-Clause", "BSD-3-Clause"],
  ["MIT", "MIT"],
  ["Unlicense", "Unlicense"],
]);

function sectionLicenseNames(text: string) {
  const licenses = new Set<string>();
  for (const match of text.matchAll(
    /^(?:--- LICENSE-([\w-]+)(?:\.[\w]+)? ---|[ \t]*(?:# )?(?:The )?(MIT|ISC|BSD [23]-Clause) License(?: \(MIT\))?|[ \t]*Apache License\r?\n[ \t]*Version 2\.0, January 2004)[ \t]*\r?$/gim,
  )) {
    const name = match[1]
      ? [...licenseNames].find(([label]) => label.toLowerCase() === match[1].toLowerCase())?.[1]
      : (match[2]?.replace(/ /g, "-") ?? "Apache-2.0");
    if (name) licenses.add(name);
  }
  return [...licenses];
}

function sectionPackages(heading: string, body: string) {
  const packages: { name: string; versions: string[]; license?: string }[] = [];
  let metadata = body.trimStart();
  while (
    metadata.startsWith("npm: ") ||
    metadata.startsWith("cargo: ") ||
    metadata.startsWith("asset: ")
  ) {
    const line = packageLine.exec(metadata);
    if (!line || line.index !== 0) break;
    const match = packageVersion.exec(line[2]);
    if (match) packages.push({ name: match[1], versions: [match[2]], license: match[3] });
    metadata = metadata.slice(line[0].length).trimStart();
  }
  if (metadata.startsWith("Components: ")) {
    for (const label of metadata.slice(12).split(/\r?\n/, 1)[0].split(", ")) {
      const match = packageVersion.exec(label);
      if (match) packages.push({ name: match[1], versions: [match[2]], license: match[3] });
    }
  }
  if (packages.length > 0) return packages;

  const label = heading.split(" — ", 1)[0];
  const crate = cratePath.exec(label);
  if (crate) return [{ name: crate[1], versions: [crate[2]] }];
  return label.split("、").map((component) => {
    const match = headingVersion.exec(component);
    return match
      ? { name: match[1], versions: match[2].split(", ") }
      : { name: component, versions: [] };
  });
}

export function throwIfLicenseLoadAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw Object.assign(new Error("许可加载已取消"), { name: "AbortError" });
  }
}

function yieldToEventLoop() {
  return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

export async function parseLicenses(text: string, signal?: AbortSignal): Promise<LicenseEntry[]> {
  throwIfLicenseLoadAborted(signal);
  await yieldToEventLoop();
  throwIfLicenseLoadAborted(signal);
  const entries = new Map<
    string,
    {
      versions: Set<string>;
      declared: Set<string>;
      inferred: Set<string>;
      members: Set<string>;
      sections: Set<string>;
    }
  >();
  const headings = text.matchAll(sectionHeading);
  let nextHeading = headings.next();
  let sectionsInBatch = 0;
  let batchStarted = performance.now();
  while (!nextHeading.done) {
    if (sectionsInBatch >= 64 || performance.now() - batchStarted >= 5) {
      await yieldToEventLoop();
      throwIfLicenseLoadAborted(signal);
      sectionsInBatch = 0;
      batchStarted = performance.now();
    }
    sectionsInBatch++;
    const heading = nextHeading.value;
    nextHeading = headings.next();
    const name = heading[1];
    if (
      name === "Additional Third-Party Notices" ||
      name === "Previously Collected Third-Party Notices"
    )
      continue;
    const end = nextHeading.value?.index ?? text.length;
    const body = text.slice(heading.index + heading[0].length, end);
    if (!body.trim()) continue;
    const section = text.slice(heading.index, end).trimEnd();
    const inferred = sectionLicenseNames(section);
    for (const item of sectionPackages(name, body)) {
      const group = licenseGroup(item.name);
      const displayName = group ?? item.name;
      let entry = entries.get(displayName);
      if (!entry) {
        entry = {
          versions: new Set(),
          declared: new Set(),
          inferred: new Set(),
          members: new Set(),
          sections: new Set(),
        };
        entries.set(displayName, entry);
      }
      if (group && item.name.toLowerCase() !== group.toLowerCase()) entry.members.add(item.name);
      item.versions.forEach((version) => entry.versions.add(version));
      if (item.license) entry.declared.add(item.license);
      inferred.forEach((license) => entry.inferred.add(license));
      entry.sections.add(section);
    }
  }
  const { compare } = new Intl.Collator("en", { sensitivity: "base" });
  return [...entries]
    .map(([name, { versions, declared, inferred, members, sections }]) => {
      const memberNames = [...members].sort();
      const singleton = name.startsWith("@") && memberNames.length === 1;
      return {
        name: singleton ? memberNames[0] : memberNames.length > 1 ? name.replace(/^@/, "") : name,
        versions: [...versions].sort(),
        licenses: [...(declared.size ? declared : inferred)],
        ...(!singleton && memberNames.length ? { members: memberNames } : {}),
        sections: [...sections],
      };
    })
    .sort((left, right) => compare(left.name, right.name));
}

/** 长文本虚拟化显示；不在分页处增删字符，也不拆开 UTF-16 代理对。 */
export function licenseTextBlocks(text: string): { id: string; text: string }[] {
  const blocks: { id: string; text: string }[] = [];
  let offset = 0;
  while (offset < text.length) {
    let end = Math.min(offset + 8192, text.length);
    if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
    blocks.push({ id: String(offset), text: text.slice(offset, end) });
    offset = end;
  }
  return blocks;
}
