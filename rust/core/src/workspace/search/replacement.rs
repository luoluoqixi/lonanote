use super::{
    matcher::SearchMatcher,
    scanner::{SearchScanner, SourceStep},
    types::*,
};
use crate::workspace::{WorkspaceId, WorkspaceInstance, WorkspaceRelativePath};
use anyhow::{bail, Result};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{HashMap, HashSet},
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tokio::sync::{watch, Mutex};

pub(crate) fn version(text: &str) -> String {
    format!("{:x}", Sha256::digest(text.as_bytes()))
}
pub(crate) fn normalized(text: &str) -> String {
    text.replace("\r\n", "\n").replace('\r', "\n")
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceTarget {
    pub path: WorkspaceRelativePath,
    pub content_version: String,
    pub range: Option<SearchRange>,
}

/// 替换准备所需的完整输入，由 Manager 和会话层共同传递。
#[derive(Debug)]
pub struct ReplaceRequest {
    pub query: String,
    pub case_sensitive: bool,
    pub use_regex: bool,
    pub replacement: String,
    pub drafts: Vec<SearchDraft>,
    pub targets: Vec<ReplaceTarget>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceFile {
    pub path: WorkspaceRelativePath,
    pub count: usize,
    pub before: String,
    pub after: String,
    pub content_version: String,
    pub draft_revision: Option<u64>,
}
#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceBatch {
    pub files: Vec<ReplaceFile>,
    pub scanned_files: usize,
    pub total_files: usize,
    pub total_matches: usize,
    pub issues: Vec<SearchIssue>,
    pub done: bool,
    pub complete: bool,
}
#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceDocument {
    pub text: String,
    pub content_version: String,
    pub draft_revision: Option<u64>,
}
struct Entry {
    info: ReplaceFile,
    original: String,
    next: String,
    applied: bool,
}
struct State {
    scanner: Option<SearchScanner>,
    entries: HashMap<WorkspaceRelativePath, Entry>,
    matcher: SearchMatcher,
    replacement: String,
    targets: Vec<ReplaceTarget>,
    seen_targets: HashSet<WorkspaceRelativePath>,
    scanned: usize,
    count: usize,
    bytes: usize,
    done: bool,
    complete: bool,
}
struct Session {
    workspace_id: WorkspaceId,
    cancelled: Arc<AtomicBool>,
    signal: watch::Sender<bool>,
    state: Mutex<State>,
}
#[derive(Clone, Default)]
pub(crate) struct ReplaceSessions {
    sessions: Arc<Mutex<HashMap<String, Arc<Session>>>>,
}

impl ReplaceSessions {
    pub async fn start(
        &self,
        instance: Arc<WorkspaceInstance>,
        request: ReplaceRequest,
    ) -> Result<String> {
        let ReplaceRequest {
            query,
            case_sensitive,
            use_regex,
            replacement,
            drafts,
            targets,
        } = request;
        let replacement = normalized(&replacement);
        let matcher = SearchMatcher::with_options(&query, case_sensitive, use_regex)?;
        matcher.validate_replacement(&replacement)?;
        if drafts.len() > 128
            || drafts.iter().map(|d| d.text.len()).sum::<usize>() > 16 * 1024 * 1024
            || targets.len() > 2000
        {
            bail!("替换准备请求超过资源上限");
        }
        let settings = instance.settings().await;
        let workspace_id = instance.id;
        let paths: Vec<_> = targets.iter().map(|t| t.path.clone()).collect();
        if paths.iter().collect::<HashSet<_>>().len() != paths.len() {
            bail!("替换目标路径重复");
        }
        let mut scanner = SearchScanner::new(
            instance.storage_session(),
            settings,
            matcher.clone(),
            drafts,
        );
        if !paths.is_empty() {
            scanner.restrict_to(&paths);
        }
        let state = State {
            scanner: Some(scanner),
            matcher,
            replacement,
            targets,
            seen_targets: HashSet::new(),
            entries: HashMap::new(),
            scanned: 0,
            count: 0,
            bytes: 0,
            done: false,
            complete: true,
        };
        let mut sessions = self.sessions.lock().await;
        if sessions
            .values()
            .filter(|s| s.workspace_id == workspace_id)
            .count()
            >= 2
        {
            bail!("替换任务过多，请先关闭旧预览");
        }
        let id = uuid::Uuid::new_v4().to_string();
        let (signal, _) = watch::channel(false);
        let session = Arc::new(Session {
            workspace_id,
            signal,
            cancelled: Arc::new(AtomicBool::new(false)),
            state: Mutex::new(state),
        });
        sessions.insert(id.clone(), session.clone());
        let registry = Arc::downgrade(&self.sessions);
        let weak = Arc::downgrade(&session);
        let expiry_id = id.clone();
        // 预览有界保留五分钟，不永久持有 Storage 与草稿。
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_secs(300)).await;
            if let Some(session) = weak.upgrade() {
                session.cancelled.store(true, Ordering::SeqCst);
                session.signal.send_replace(true);
                session.state.lock().await.scanner = None;
            }
            if let Some(registry) = registry.upgrade() {
                registry.lock().await.remove(&expiry_id);
            }
        });
        Ok(id)
    }
    async fn get(&self, workspace_id: &WorkspaceId, id: &str) -> Result<Arc<Session>> {
        let session = self
            .sessions
            .lock()
            .await
            .get(id)
            .cloned()
            .ok_or_else(|| anyhow::anyhow!("替换预览已过期，请重新准备"))?;
        if session.workspace_id != *workspace_id {
            bail!("替换任务不属于当前工作区");
        }
        if session.cancelled.load(Ordering::SeqCst) {
            bail!("替换已取消");
        }
        Ok(session)
    }
    pub async fn next(&self, workspace_id: &WorkspaceId, id: &str) -> Result<ReplaceBatch> {
        let session = self.get(workspace_id, id).await?;
        let mut signal = session.signal.subscribe();
        let mut state = session.state.lock().await;
        let mut batch = ReplaceBatch::default();
        let started = Instant::now();
        for _ in 0..32 {
            if state.done {
                break;
            }
            if session.cancelled.load(Ordering::SeqCst) {
                bail!("替换已取消");
            }
            let step = tokio::select! {
                biased;
                _ = signal.changed() => { bail!("替换已取消"); }
                step = state.scanner.as_mut().unwrap().next_source(session.cancelled.clone()) => step,
            };
            match step {
                SourceStep::Done => {
                    state.done = true;
                    state.scanner = None;
                    if state
                        .targets
                        .iter()
                        .any(|t| !state.seen_targets.contains(&t.path))
                    {
                        state.complete = false;
                        batch.issues.push(SearchIssue {
                            path: WorkspaceRelativePath::root(),
                            message: "部分替换目标不存在、被忽略或无法读取，请刷新搜索".into(),
                        });
                    }
                }
                SourceStep::Pending => {}
                SourceStep::Issue(mut issue) => {
                    state.complete = false;
                    issue.message = issue.message.chars().take(200).collect();
                    if issue.path.as_str().len() > 1024 {
                        issue.path = WorkspaceRelativePath::root();
                    }
                    batch.issues.push(issue);
                }
                SourceStep::File(source) => {
                    state.scanned += 1;
                    let target = state
                        .targets
                        .iter()
                        .find(|t| t.path == source.path)
                        .cloned();
                    if !state.targets.is_empty() && target.is_none() {
                        continue;
                    }
                    state.seen_targets.insert(source.path.clone());
                    let text = normalized(&source.text);
                    let hash = version(&text);
                    let result = if target.as_ref().is_some_and(|t| t.content_version != hash) {
                        Err(anyhow::anyhow!("内容已变化，请刷新搜索结果"))
                    } else {
                        let matcher = state.matcher.clone();
                        let replacement = state.replacement.clone();
                        let selected = target.and_then(|t| t.range);
                        let input = text.clone();
                        let cancelled = session.cancelled.clone();
                        tokio::select! {
                            biased;
                            _ = signal.changed() => { bail!("替换已取消"); }
                            output = tokio::task::spawn_blocking(move || matcher.replace_cancellable(&input, &replacement, selected.as_ref(), &cancelled)) => output?,
                        }
                    };
                    match result {
                        Ok(output) if output.count > 0 && output.text != text => {
                            let next = if source.revision.is_none() {
                                output.disk_text(&source.text)?
                            } else {
                                output.text.clone()
                            };
                            if state.entries.len() >= 2000
                                || state.count + output.count > 100_000
                                || state.bytes + source.text.len() + next.len() > 32 * 1024 * 1024
                                || next.len() > MAX_FILE_BYTES
                                || (source.revision.is_some()
                                    && serde_json::to_vec(&output.text)?.len() > 512 * 1024)
                                || source.path.as_str().len() > 4096
                            {
                                state.complete = false;
                                state.done = true;
                                state.scanner = None;
                                batch.issues.push(SearchIssue { path: source.path, message: "替换达到资源上限：2000 文件／100000 处／32 MiB 预览；已打开文档最大 512 KiB，请缩小范围".into() });
                            } else {
                                let changed = text
                                    .chars()
                                    .zip(output.text.chars())
                                    .take_while(|(a, b)| a == b)
                                    .count()
                                    .saturating_sub(60);
                                let info = ReplaceFile {
                                    path: source.path.clone(),
                                    count: output.count,
                                    before: text.chars().skip(changed).take(180).collect(),
                                    after: output.text.chars().skip(changed).take(180).collect(),
                                    content_version: hash,
                                    draft_revision: source.revision,
                                };
                                state.bytes += source.text.len() + next.len();
                                state.count += output.count;
                                batch.files.push(info.clone());
                                state.entries.insert(
                                    source.path,
                                    Entry {
                                        info,
                                        original: source.text,
                                        next,
                                        applied: false,
                                    },
                                );
                            }
                        }
                        Ok(_) => {}
                        Err(error) => {
                            state.complete = false;
                            batch.issues.push(SearchIssue {
                                path: source.path,
                                message: error.to_string(),
                            });
                        }
                    }
                }
            }
            for issue in &mut batch.issues {
                if issue.path.as_str().len() > 1024 {
                    issue.path = WorkspaceRelativePath::root();
                }
                issue.message = issue.message.chars().take(240).collect();
            }
            if batch.files.len() >= 8
                || batch.issues.len() >= 8
                || serde_json::to_vec(&batch)?.len() >= 32 * 1024
                || started.elapsed().as_millis() >= 25
            {
                break;
            }
        }
        batch.scanned_files = state.scanned;
        batch.total_files = state.entries.len();
        batch.total_matches = state.count;
        batch.done = state.done;
        batch.complete = state.complete && state.done;
        if serde_json::to_vec(&batch)?.len() > MAX_BATCH_BYTES {
            bail!("替换预览批次超过 64 KiB 上限，请缩小范围");
        }
        Ok(batch)
    }
    pub async fn document(
        &self,
        workspace_id: &WorkspaceId,
        id: &str,
        path: &WorkspaceRelativePath,
    ) -> Result<ReplaceDocument> {
        let session = self.get(workspace_id, id).await?;
        let state = session.state.lock().await;
        if !state.done || !state.complete {
            bail!("替换预览未完整完成");
        }
        let entry = state
            .entries
            .get(path)
            .ok_or_else(|| anyhow::anyhow!("预览中没有该笔记"))?;
        if entry.applied {
            bail!("该笔记已替换");
        }
        Ok(ReplaceDocument {
            text: normalized(&entry.next),
            content_version: entry.info.content_version.clone(),
            draft_revision: entry.info.draft_revision,
        })
    }
    pub async fn apply(
        &self,
        instance: &WorkspaceInstance,
        id: &str,
        path: &WorkspaceRelativePath,
    ) -> Result<()> {
        let session = self.get(&instance.id, id).await?;
        let mut state = session.state.lock().await;
        if !state.done || !state.complete {
            bail!("替换预览未完整完成");
        }
        let entry = state
            .entries
            .get_mut(path)
            .ok_or_else(|| anyhow::anyhow!("预览中没有该笔记"))?;
        if entry.applied {
            bail!("该笔记已替换");
        }
        if entry.info.draft_revision.is_some() {
            bail!("已打开笔记必须由文档 owner 替换");
        }
        instance
            .replace_search_checked(path, &entry.original, &entry.next, id)
            .await?;
        entry.applied = true;
        Ok(())
    }
    pub async fn cancel(&self, workspace_id: &WorkspaceId, id: &str) -> Result<()> {
        let session = self.sessions.lock().await.get(id).cloned();
        if let Some(session) = session {
            if session.workspace_id != *workspace_id {
                bail!("替换任务不属于当前工作区");
            }
            session.cancelled.store(true, Ordering::SeqCst);
            session.signal.send_replace(true);
            session.state.lock().await.scanner = None;
            self.sessions.lock().await.remove(id);
        }
        Ok(())
    }
    pub async fn cancel_workspace(&self, workspace_id: &WorkspaceId) {
        let ids: Vec<_> = self
            .sessions
            .lock()
            .await
            .iter()
            .filter(|(_, s)| s.workspace_id == *workspace_id)
            .map(|(id, _)| id.clone())
            .collect();
        for id in ids {
            let _ = self.cancel(workspace_id, &id).await;
        }
    }
}
