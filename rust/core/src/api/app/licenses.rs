use std::{
    collections::{BTreeSet, HashMap},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, LazyLock, Mutex, OnceLock,
    },
};

use anyhow::{anyhow, ensure, Result};
use cmdreg::command;
use regex::Regex;
use serde::Serialize;
use uuid::Uuid;

const LICENSE_TEXT: &str = include_str!("../../../../../ui/assets/licenses/ALL_LICENSES.txt");
static GROUPS: LazyLock<HashMap<&str, &str>> = LazyLock::new(|| {
    serde_json::from_str(include_str!(
        "../../../../../ui/src/components/settings/license_groups.json"
    ))
    .expect("开源许可分组配置无效")
});
static INDEX: OnceLock<LicenseIndex<'static>> = OnceLock::new();
static REQUESTS: LazyLock<Mutex<HashMap<Uuid, Arc<AtomicBool>>>> =
    LazyLock::new(|| Mutex::new(HashMap::new()));

static HEADING: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?mR)^===== ([^\r\n]+?) =====$").unwrap());
static METADATA: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(.+?) ([0-9][A-Za-z0-9_.+-]*|github:\S+)(?: \((.+)\))?$").unwrap()
});
static HEADING_VERSION: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"^(.+?) ([0-9][A-Za-z0-9_.+-]*(?:, [0-9][A-Za-z0-9_.+-]*)*|github:\S+)$").unwrap()
});
static CRATE_PATH: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^([A-Za-z0-9_.-]+?)-([0-9][A-Za-z0-9_.+-]*)/").unwrap());
static SCOPED_PACKAGE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"^(@[A-Za-z0-9_.-]+)/[A-Za-z0-9_.-]+$").unwrap());
static LICENSE_NAME: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(r"(?imR)^(?:--- LICENSE-([A-Za-z0-9_-]+)(?:\.[A-Za-z0-9_]+)? ---|[ \t]*(?:# )?(?:The )?(MIT|ISC|BSD [23]-Clause) License(?: \(MIT\))?|[ \t]*Apache License\r?\n[ \t]*Version 2\.0, January 2004)[ \t]*$").unwrap()
});

#[derive(Default)]
struct Package<'text> {
    versions: BTreeSet<&'text str>,
    members: BTreeSet<&'text str>,
    declared: Vec<&'text str>,
    inferred: Vec<&'static str>,
    sections: Vec<&'text str>,
}

type LicenseIndex<'text> = Vec<(&'text str, Package<'text>)>;

#[derive(Serialize)]
struct LicenseSummary {
    name: &'static str,
    versions: Vec<&'static str>,
    licenses: Vec<&'static str>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    members: Vec<&'static str>,
}

#[derive(Serialize)]
struct LicenseDetail {
    #[serde(flatten)]
    summary: LicenseSummary,
    blocks: Vec<String>,
}

fn push_unique<T: PartialEq>(items: &mut Vec<T>, value: T) {
    if !items.contains(&value) {
        items.push(value);
    }
}

fn license_group(name: &str) -> Option<&str> {
    if let Some(group) = GROUPS.get(name.to_ascii_lowercase().as_str()) {
        return Some(group);
    }
    let scope = SCOPED_PACKAGE.captures(name)?.get(1)?;
    Some(
        GROUPS
            .get(&name[..=scope.end()])
            .copied()
            .unwrap_or(scope.as_str()),
    )
}

fn inferred_license(heading: &regex::Captures<'_>) -> Option<&'static str> {
    if let Some(label) = heading.get(1) {
        return match label.as_str().to_ascii_lowercase().as_str() {
            "0bsd" => Some("0BSD"),
            "apache" => Some("Apache-2.0"),
            "bsd-2-clause" => Some("BSD-2-Clause"),
            "bsd-3-clause" => Some("BSD-3-Clause"),
            "mit" => Some("MIT"),
            "unlicense" => Some("Unlicense"),
            _ => None,
        };
    }
    match heading.get(2) {
        Some(label) if label.as_str().eq_ignore_ascii_case("MIT") => Some("MIT"),
        Some(label) if label.as_str().eq_ignore_ascii_case("ISC") => Some("ISC"),
        Some(label) if label.as_str().eq_ignore_ascii_case("BSD 2-Clause") => Some("BSD-2-Clause"),
        Some(_) => Some("BSD-3-Clause"),
        None => Some("Apache-2.0"),
    }
}

fn section_packages<'text>(
    heading: &'text str,
    body: &'text str,
    mut add: impl FnMut(&'text str, Option<&'text str>, Option<&'text str>),
) {
    let mut metadata = body.trim_start();
    let mut found = false;
    let mut add_metadata = |label| {
        if let Some(captures) = METADATA.captures(label) {
            add(
                captures.get(1).unwrap().as_str(),
                captures.get(2).map(|version| version.as_str()),
                captures.get(3).map(|license| license.as_str()),
            );
            found = true;
        }
    };
    while let Some(label) = ["npm: ", "cargo: ", "asset: "]
        .iter()
        .find_map(|prefix| metadata.strip_prefix(prefix))
    {
        let line = label.lines().next().unwrap_or_default();
        add_metadata(line);
        metadata = label.get(line.len()..).unwrap_or_default().trim_start();
    }
    if let Some(components) = metadata.strip_prefix("Components: ") {
        for label in components.lines().next().unwrap_or_default().split(", ") {
            add_metadata(label);
        }
    }
    if found {
        return;
    }

    let label = heading.split(" — ").next().unwrap_or(heading);
    if let Some(captures) = CRATE_PATH.captures(label) {
        add(
            captures.get(1).unwrap().as_str(),
            captures.get(2).map(|version| version.as_str()),
            None,
        );
    } else {
        for component in label.split('、') {
            if let Some(captures) = HEADING_VERSION.captures(component) {
                let name = captures.get(1).unwrap().as_str();
                for version in captures.get(2).unwrap().as_str().split(", ") {
                    add(name, Some(version), None);
                }
            } else {
                add(component, None, None);
            }
        }
    }
}

fn parse_index<'text>(text: &'text str, cancelled: &AtomicBool) -> Result<LicenseIndex<'text>> {
    let mut packages: HashMap<&str, Package<'_>> = HashMap::new();
    let mut headings = HEADING.captures_iter(text).peekable();
    while let Some(heading) = headings.next() {
        check_cancelled(cancelled)?;
        let name = heading.get(1).unwrap().as_str();
        if matches!(
            name,
            "Additional Third-Party Notices" | "Previously Collected Third-Party Notices"
        ) {
            continue;
        }
        let range = heading.get(0).unwrap().range();
        let end = headings
            .peek()
            .map_or(text.len(), |next| next.get(0).unwrap().start());
        let body = &text[range.end..end];
        if body.trim().is_empty() {
            continue;
        }
        let section = text[range.start..end].trim_end();
        let inferred: Vec<_> = LICENSE_NAME
            .captures_iter(section)
            .filter_map(|capture| inferred_license(&capture))
            .collect();
        section_packages(name, body, |name, version, declared| {
            let group = license_group(name);
            let package = packages.entry(group.unwrap_or(name)).or_default();
            if group.is_some_and(|group| !name.eq_ignore_ascii_case(group)) {
                package.members.insert(name);
            }
            if let Some(version) = version {
                package.versions.insert(version);
            }
            if let Some(declared) = declared {
                push_unique(&mut package.declared, declared);
            }
            for license in &inferred {
                push_unique(&mut package.inferred, *license);
            }
            push_unique(&mut package.sections, section);
        });
    }
    check_cancelled(cancelled)?;
    let mut packages: LicenseIndex<'_> = packages
        .into_iter()
        .map(|(name, mut package)| {
            let name = if name.starts_with('@') && package.members.len() == 1 {
                package.members.pop_first().unwrap_or(name)
            } else if package.members.len() > 1 {
                name.strip_prefix('@').unwrap_or(name)
            } else {
                name
            };
            (name, package)
        })
        .collect();
    packages.sort_by_cached_key(|(name, _)| (name.to_lowercase(), *name));
    Ok(packages)
}

fn summary(name: &'static str, package: &Package<'static>) -> LicenseSummary {
    LicenseSummary {
        name,
        versions: package.versions.iter().copied().collect(),
        members: package.members.iter().copied().collect(),
        licenses: if package.declared.is_empty() {
            package.inferred.clone()
        } else {
            package.declared.clone()
        },
    }
}

fn check_cancelled(cancelled: &AtomicBool) -> Result<()> {
    ensure!(!cancelled.load(Ordering::Relaxed), "许可加载已取消");
    Ok(())
}

fn index(cancelled: &AtomicBool) -> Result<&'static LicenseIndex<'static>> {
    if let Some(index) = INDEX.get() {
        return Ok(index);
    }
    let parsed = parse_index(LICENSE_TEXT, cancelled)?;
    Ok(INDEX.get_or_init(|| parsed))
}

fn detail_blocks(sections: &[&str], cancelled: &AtomicBool) -> Result<Vec<String>> {
    let text = sections.join("\n\n");
    let mut blocks = Vec::new();
    let mut offset = 0;
    while offset < text.len() {
        check_cancelled(cancelled)?;
        let mut end = (offset + 8192).min(text.len());
        while !text.is_char_boundary(end) {
            end -= 1;
        }
        blocks.push(text[offset..end].to_string());
        offset = end;
    }
    Ok(blocks)
}

#[command("app")]
fn begin_license_request() -> Uuid {
    let id = Uuid::new_v4();
    REQUESTS
        .lock()
        .unwrap()
        .insert(id, Arc::new(AtomicBool::new(false)));
    id
}

#[command("app")]
fn cancel_license_request(request_id: Uuid) {
    if let Some(cancelled) = REQUESTS.lock().unwrap().remove(&request_id) {
        cancelled.store(true, Ordering::Relaxed);
    }
}

async fn run_request<T: Send + 'static>(
    request_id: Uuid,
    work: impl FnOnce(&AtomicBool) -> Result<T> + Send + 'static,
) -> Result<T> {
    let cancelled = REQUESTS
        .lock()
        .unwrap()
        .get(&request_id)
        .cloned()
        .ok_or_else(|| anyhow!("许可加载已取消"))?;
    let result = tokio::task::spawn_blocking(move || {
        check_cancelled(&cancelled)?;
        let output = work(&cancelled)?;
        check_cancelled(&cancelled)?;
        Ok(output)
    })
    .await;
    REQUESTS.lock().unwrap().remove(&request_id);
    result?
}

#[command("app")]
async fn list_licenses(request_id: Uuid) -> Result<Vec<LicenseSummary>> {
    run_request(request_id, |cancelled| {
        Ok(index(cancelled)?
            .iter()
            .map(|(name, package)| summary(name, package))
            .collect())
    })
    .await
}

#[command("app")]
async fn get_license(request_id: Uuid, name: String) -> Result<Option<LicenseDetail>> {
    run_request(request_id, move |cancelled| {
        let Some((name, package)) = index(cancelled)?.iter().find(|(key, _)| *key == name) else {
            return Ok(None);
        };
        Ok(Some(LicenseDetail {
            summary: summary(name, package),
            blocks: detail_blocks(&package.sections, cancelled)?,
        }))
    })
    .await
}

#[command("app")]
async fn get_all_license_text() -> &'static str {
    LICENSE_TEXT
}
