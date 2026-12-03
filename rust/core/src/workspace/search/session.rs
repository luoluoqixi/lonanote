use super::{matcher::SearchMatcher, scanner::SearchScanner, types::*};
use crate::workspace::{WorkspaceId, WorkspaceInstance};
use anyhow::{bail, Result};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc,
    },
    time::{Duration, Instant},
};
use tokio::sync::{watch, Mutex};

const IDLE_TIMEOUT: Duration = Duration::from_secs(30);

struct ScanState {
    scanner: Option<SearchScanner>,
    idle_since: Instant,
}

// 更新发生在释放扫描锁前，包括 next 的 future 被调用方丢弃时。
struct MarkIdleOnDrop<'a>(&'a mut Instant);
impl Drop for MarkIdleOnDrop<'_> {
    fn drop(&mut self) {
        *self.0 = Instant::now();
    }
}

struct Session {
    workspace_id: WorkspaceId,
    cancelled: Arc<AtomicBool>,
    signal: watch::Sender<bool>,
    scan: Mutex<ScanState>,
}
impl Session {
    async fn next(&self) -> Result<SearchBatch> {
        let mut cancelled = self.signal.subscribe();
        let mut scan = self.scan.lock().await;
        if self.cancelled.load(Ordering::SeqCst) {
            bail!("搜索已取消");
        }
        let ScanState {
            scanner,
            idle_since,
        } = &mut *scan;
        let scanner_ref = scanner
            .as_mut()
            .ok_or_else(|| anyhow::anyhow!("搜索已结束"))?;
        let _mark_idle = MarkIdleOnDrop(idle_since);
        let batch = tokio::select! {
            biased;
            _ = cancelled.changed() => { bail!("搜索已取消"); }
            result = scanner_ref.next(self.cancelled.clone()) => result?,
        };
        if batch.done {
            *scanner = None;
        }
        Ok(batch)
    }

    async fn expire_if_idle(&self) -> Option<Instant> {
        let mut scan = self.scan.lock().await;
        let deadline = scan.idle_since + IDLE_TIMEOUT;
        if Instant::now() < deadline {
            return Some(deadline);
        }
        self.request_cancel();
        scan.scanner = None;
        None
    }

    fn request_cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        self.signal.send_replace(true);
    }
}

#[derive(Clone, Default)]
pub(crate) struct SearchSessions {
    sessions: Arc<Mutex<HashMap<String, Arc<Session>>>>,
}

impl SearchSessions {
    pub async fn start(
        &self,
        instance: Arc<WorkspaceInstance>,
        query: String,
        case_sensitive: bool,
        use_regex: bool,
        drafts: Vec<SearchDraft>,
    ) -> Result<String> {
        let matcher = SearchMatcher::with_options(&query, case_sensitive, use_regex)?;
        // 拒绝整个超预算请求，不静默忽略部分草稿。
        if drafts.len() > 128
            || drafts.iter().map(|d| d.text.len()).sum::<usize>() > 16 * 1024 * 1024
        {
            bail!("未保存草稿过多，请先保存部分笔记后搜索");
        }
        let settings = instance.settings().await;
        let mut sessions = self.sessions.lock().await;
        if sessions
            .values()
            .filter(|s| s.workspace_id == instance.id)
            .count()
            >= 4
        {
            bail!("搜索任务过多，请停止旧搜索后重试");
        }
        let (signal, _) = watch::channel(false);
        let idle_since = Instant::now();
        let session = Arc::new(Session {
            workspace_id: instance.id,
            cancelled: Arc::new(AtomicBool::new(false)),
            signal,
            scan: Mutex::new(ScanState {
                scanner: Some(SearchScanner::new(
                    instance.storage_session(),
                    settings,
                    matcher,
                    drafts,
                )),
                idle_since,
            }),
        });
        let id = uuid::Uuid::new_v4().to_string();
        sessions.insert(id.clone(), session.clone());
        drop(sessions);
        let registry = Arc::downgrade(&self.sessions);
        let weak_session = Arc::downgrade(&session);
        let expiry_id = id.clone();
        tokio::spawn(async move {
            let mut deadline = idle_since + IDLE_TIMEOUT;
            loop {
                tokio::time::sleep_until(deadline.into()).await;
                let Some(session) = weak_session.upgrade() else {
                    break;
                };
                if let Some(next_deadline) = session.expire_if_idle().await {
                    deadline = next_deadline;
                    continue;
                }
                if let Some(registry) = registry.upgrade() {
                    registry.lock().await.remove(&expiry_id);
                }
                break;
            }
        });
        Ok(id)
    }

    pub async fn next(&self, workspace_id: &WorkspaceId, id: &str) -> Result<SearchBatch> {
        let session = self.get(workspace_id, id).await?;
        let batch = session.next().await?;
        if batch.done {
            self.sessions.lock().await.remove(id);
        }
        Ok(batch)
    }

    async fn get(&self, workspace_id: &WorkspaceId, id: &str) -> Result<Arc<Session>> {
        let sessions = self.sessions.lock().await;
        let session = sessions
            .get(id)
            .ok_or_else(|| anyhow::anyhow!("搜索已结束或已过期，请刷新搜索"))?;
        if session.workspace_id != *workspace_id {
            bail!("搜索不属于当前工作区");
        }
        Ok(session.clone())
    }

    pub async fn cancel(&self, workspace_id: &WorkspaceId, id: &str) -> Result<()> {
        let session = self.sessions.lock().await.get(id).cloned();
        if let Some(session) = session {
            if session.workspace_id != *workspace_id {
                bail!("搜索不属于当前工作区");
            }
            session.request_cancel();
            self.drain(id, &session).await;
        }
        Ok(())
    }

    pub async fn cancel_workspace(&self, id: &WorkspaceId) {
        let sessions: Vec<_> = self
            .sessions
            .lock()
            .await
            .iter()
            .filter(|(_, s)| s.workspace_id == *id)
            .map(|(id, s)| (id.clone(), s.clone()))
            .collect();
        for (_, session) in &sessions {
            session.request_cancel();
        }
        for (id, session) in sessions {
            self.drain(&id, &session).await;
        }
    }

    async fn drain(&self, id: &str, session: &Session) {
        session.scan.lock().await.scanner = None;
        self.sessions.lock().await.remove(id);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::workspace::{MemoryStorage, WorkspaceRelativePath, WorkspaceStorageSession};

    async fn fixture() -> (SearchSessions, Arc<Session>) {
        let registry = SearchSessions::default();
        let (signal, _) = watch::channel(false);
        let session = Arc::new(Session {
            workspace_id: WorkspaceId::new(),
            cancelled: Arc::new(AtomicBool::new(false)),
            signal,
            scan: Mutex::new(ScanState {
                scanner: Some(SearchScanner::new(
                    Arc::new(WorkspaceStorageSession::new(Arc::new(MemoryStorage::new()))),
                    Default::default(),
                    SearchMatcher::new("x", true).unwrap(),
                    (0..9)
                        .map(|i| SearchDraft {
                            path: WorkspaceRelativePath::parse(format!("{i}.md")).unwrap(),
                            text: "x".into(),
                            revision: 1,
                        })
                        .collect(),
                )),
                idle_since: Instant::now(),
            }),
        });
        registry
            .sessions
            .lock()
            .await
            .insert("search".into(), session.clone());
        (registry, session)
    }

    #[tokio::test]
    async fn workspace_close_waits_for_an_already_cancelling_scanner() {
        let (registry, session) = fixture().await;
        let guard = session.scan.lock().await;
        let mut cancel = Box::pin(registry.cancel(&session.workspace_id, "search"));
        assert!(futures::poll!(&mut cancel).is_pending());
        let mut close = Box::pin(registry.cancel_workspace(&session.workspace_id));
        assert!(
            futures::poll!(&mut close).is_pending(),
            "close skipped the active scanner"
        );
        drop(guard);
        cancel.await.unwrap();
        close.await;
        assert!(registry.sessions.lock().await.is_empty());
    }

    #[tokio::test]
    async fn expiry_waits_for_active_scanner_before_deciding_idle_time() {
        let (registry, session) = fixture().await;
        let mut guard = session.scan.lock().await;
        guard.idle_since = Instant::now() - Duration::from_secs(30);
        let mut next = Box::pin(registry.next(&session.workspace_id, "search"));
        assert!(futures::poll!(&mut next).is_pending());
        let mut expiry = Box::pin(session.expire_if_idle());
        assert!(futures::poll!(&mut expiry).is_pending());
        assert!(
            !session.cancelled.load(Ordering::SeqCst),
            "expiry cancelled a running scan"
        );
        let scan_resumed = Instant::now();
        drop(guard);
        assert!(!next.await.unwrap().done);
        let deadline = expiry.await.unwrap();
        assert!(deadline >= scan_resumed + Duration::from_secs(30));
        assert_eq!(
            deadline,
            session.scan.lock().await.idle_since + Duration::from_secs(30)
        );
        session.scan.lock().await.idle_since = Instant::now() - Duration::from_secs(30);
        assert_eq!(session.expire_if_idle().await, None);
    }
}
