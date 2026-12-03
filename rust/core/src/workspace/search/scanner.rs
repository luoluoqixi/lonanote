use super::{matcher::SearchMatcher, types::*};
use crate::workspace::{
    runtime::index_ignore::IndexIgnore, StorageEntryKind, StorageReadOptions,
    WorkspaceRelativePath, WorkspaceSettings, WorkspaceStorageSession,
};
use anyhow::{bail, Result};
use futures::StreamExt;
use std::{
    collections::{HashMap, HashSet},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::Instant,
};

#[derive(serde::Serialize)]
#[serde(untagged)]
enum SearchItem {
    File(SearchFileResult),
    Issue(SearchIssue),
}

pub(crate) struct SearchSource {
    pub path: WorkspaceRelativePath,
    pub text: String,
    pub revision: Option<u64>,
}
pub(crate) enum SourceStep {
    Pending,
    Done,
    File(SearchSource),
    Issue(SearchIssue),
}

pub(crate) struct SearchScanner {
    session: Arc<WorkspaceStorageSession>,
    settings: WorkspaceSettings,
    matcher: SearchMatcher,
    pending: Vec<(WorkspaceRelativePath, bool)>,
    drafts: HashMap<WorkspaceRelativePath, SearchDraft>,
    visited: HashSet<WorkspaceRelativePath>,
    pending_item: Option<SearchItem>,
    ignores: HashMap<WorkspaceRelativePath, Arc<IndexIgnore>>,
    result_files: usize,
    scanned: usize,
    skipped: usize,
    matches: usize,
    finished: bool,
}

impl SearchScanner {
    pub fn restrict_to(&mut self, paths: &[WorkspaceRelativePath]) {
        self.pending = paths.iter().rev().cloned().map(|p| (p, false)).collect();
        self.drafts.retain(|path, _| paths.contains(path));
    }
    pub async fn next_source(&mut self, cancelled: Arc<AtomicBool>) -> SourceStep {
        let entry = self.pending.pop().or_else(|| {
            self.drafts
                .keys()
                .find(|p| !self.visited.contains(*p))
                .cloned()
                .map(|p| (p, false))
        });
        let Some((path, is_dir)) = entry else {
            return SourceStep::Done;
        };
        match self.read_source(path.clone(), is_dir, cancelled).await {
            Ok(Some(source)) => SourceStep::File(source),
            Ok(None) => SourceStep::Pending,
            Err(error) => SourceStep::Issue(SearchIssue {
                path,
                message: error.to_string(),
            }),
        }
    }
    pub fn new(
        session: Arc<WorkspaceStorageSession>,
        settings: WorkspaceSettings,
        matcher: SearchMatcher,
        drafts: Vec<SearchDraft>,
    ) -> Self {
        Self {
            session,
            settings,
            matcher,
            pending: vec![(WorkspaceRelativePath::root(), true)],
            drafts: drafts.into_iter().map(|d| (d.path.clone(), d)).collect(),
            visited: HashSet::new(),
            ignores: HashMap::new(),
            result_files: 0,
            pending_item: None,
            scanned: 0,
            skipped: 0,
            matches: 0,
            finished: false,
        }
    }

    pub async fn next(&mut self, cancelled: Arc<AtomicBool>) -> Result<SearchBatch> {
        let mut batch = SearchBatch::default();
        let mut item_bytes = 0;
        let started = Instant::now();
        for _ in 0..32 {
            if cancelled.load(Ordering::Relaxed) {
                bail!("搜索已取消");
            }
            let item = if let Some(item) = self.pending_item.take() {
                Some(item)
            } else {
                let Some((path, is_dir)) = self.pending.pop() else {
                    if let Some(path) = self
                        .drafts
                        .keys()
                        .find(|p| !self.visited.contains(*p))
                        .cloned()
                    {
                        self.pending.push((path, false));
                        continue;
                    }
                    self.finished = true;
                    break;
                };
                match self.visit(path.clone(), is_dir, cancelled.clone()).await {
                    Ok(file) => file.map(SearchItem::File),
                    Err(error) => {
                        if cancelled.load(Ordering::Relaxed) {
                            return Err(error);
                        }
                        self.skipped += 1;
                        Some(SearchItem::Issue(SearchIssue {
                            path,
                            message: error.to_string(),
                        }))
                    }
                }
            };
            let envelope = SearchBatch {
                scanned_files: self.scanned,
                skipped_files: self.skipped,
                ..Default::default()
            };
            let capacity = MAX_BATCH_BYTES - serde_json::to_vec(&envelope)?.len();
            if let Some(mut item) = item {
                if let SearchItem::File(file) = &mut item {
                    if file.matches.len() > MAX_MATCHES - self.matches {
                        file.matches.truncate(MAX_MATCHES - self.matches);
                        file.truncated = true;
                    }
                }
                let mut size = serde_json::to_vec(&item)?.len();
                if let SearchItem::Issue(issue) = &mut item {
                    if size > capacity {
                        // 根路径表示工作区级报告，避免将截断的显示路径当作可以打开的文件。
                        let prefix: String = issue.path.as_str().chars().take(120).collect();
                        let cause: String = issue.message.chars().take(240).collect();
                        issue.path = WorkspaceRelativePath::root();
                        issue.message = format!("错误详情超过批次上限（路径：{prefix}…）：{cause}");
                        size = serde_json::to_vec(issue)?.len();
                    }
                }
                let comma = match &item {
                    SearchItem::File(_) => !batch.files.is_empty(),
                    SearchItem::Issue(_) => !batch.issues.is_empty(),
                };
                size += usize::from(comma);
                if item_bytes + size > capacity {
                    self.pending_item = Some(item);
                    break;
                }
                item_bytes += size;
                match item {
                    SearchItem::Issue(issue) => batch.issues.push(issue),
                    SearchItem::File(file) => {
                        self.matches += file.matches.len();
                        self.result_files += 1;
                        batch.files.push(file);
                        if self.matches >= MAX_MATCHES || self.result_files >= MAX_MATCHES {
                            batch.truncated = true;
                            self.finished = true;
                            break;
                        }
                    }
                }
            }
            // 下一次扫描最多使两个累计计数分别多一位，布尔值从 false 变 true 只会变短。
            if capacity - item_bytes < 2
                || batch.files.len() >= 8
                || started.elapsed().as_millis() >= 25
            {
                break;
            }
        }
        batch.scanned_files = self.scanned;
        batch.skipped_files = self.skipped;
        batch.done = self.finished;
        Ok(batch)
    }

    async fn visit(
        &mut self,
        path: WorkspaceRelativePath,
        is_dir: bool,
        cancelled: Arc<AtomicBool>,
    ) -> Result<Option<SearchFileResult>> {
        let Some(source) = self.read_source(path, is_dir, cancelled.clone()).await? else {
            return Ok(None);
        };
        let matcher = self.matcher.clone();
        tokio::task::spawn_blocking(move || {
            matcher.search(source.path, source.text, source.revision, cancelled)
        })
        .await?
    }

    async fn read_source(
        &mut self,
        path: WorkspaceRelativePath,
        is_dir: bool,
        _cancelled: Arc<AtomicBool>,
    ) -> Result<Option<SearchSource>> {
        if is_dir {
            let ignores = self.ignore_rules(&path).await?;
            let mut entries = self.session.list_dir(&path).await?;
            entries.sort_by(|a, b| b.path.as_str().cmp(a.path.as_str()));
            for entry in entries {
                let is_dir = entry.metadata.kind == StorageEntryKind::Directory;
                if !ignores.hidden(&entry.path, is_dir) {
                    self.pending.push((entry.path, is_dir));
                }
            }
            return Ok(None);
        }
        if !self.visited.insert(path.clone()) {
            return Ok(None);
        }
        let extension = path.as_str().rsplit('.').next().unwrap_or("");
        if !extension.eq_ignore_ascii_case("md") && !extension.eq_ignore_ascii_case("markdown") {
            return Ok(None);
        }
        let parent = path.as_str().rsplit_once('/').map(|(p, _)| p).unwrap_or("");
        let ignores = self
            .ignore_rules(&WorkspaceRelativePath::parse(parent)?)
            .await?;
        if ignores.hidden(&path, false) {
            return Ok(None);
        }
        self.scanned += 1;
        let (text, revision) = if let Some(draft) = self.drafts.remove(&path) {
            (draft.text, Some(draft.revision))
        } else {
            let mut stream = self
                .session
                .open_read(&path, StorageReadOptions::default())
                .await?;
            if stream
                .metadata
                .size
                .is_some_and(|size| size > MAX_FILE_BYTES as u64)
            {
                bail!("文件超过 8 MiB 搜索上限");
            }
            let mut bytes = Vec::new();
            while let Some(chunk) = stream.body.next().await {
                let chunk = chunk?;
                if bytes.len() + chunk.len() > MAX_FILE_BYTES {
                    bail!("文件超过 8 MiB 搜索上限");
                }
                bytes.extend_from_slice(&chunk);
            }
            (
                String::from_utf8(bytes)
                    .map_err(|_| anyhow::anyhow!("文件不是有效的 UTF-8 文本"))?,
                None,
            )
        };
        if text.len() > MAX_FILE_BYTES {
            bail!("草稿超过 8 MiB 搜索上限");
        }
        Ok(Some(SearchSource {
            path,
            text,
            revision,
        }))
    }

    async fn ignore_rules(&mut self, path: &WorkspaceRelativePath) -> Result<Arc<IndexIgnore>> {
        if let Some(rules) = self.ignores.get(path) {
            return Ok(rules.clone());
        }
        let rules = Arc::new(IndexIgnore::load(&self.session, path, &self.settings).await?);
        self.ignores.insert(path.clone(), rules.clone());
        Ok(rules)
    }
}
