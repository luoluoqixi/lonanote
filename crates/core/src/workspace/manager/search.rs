use super::WorkspaceManager;
use crate::workspace::{
    ReplaceBatch, ReplaceDocument, ReplaceRequest, SearchBatch, SearchDraft, WorkspaceId,
    WorkspaceRelativePath,
};

impl WorkspaceManager {
    pub async fn start_replace(
        &self,
        id: &WorkspaceId,
        request: ReplaceRequest,
    ) -> anyhow::Result<String> {
        let _lifecycle = self.lifecycle_lock.read().await;
        self.replace_sessions
            .start(self.get_open_instance(id).await?, request)
            .await
    }
    pub async fn next_replace(
        &self,
        id: &WorkspaceId,
        plan_id: &str,
    ) -> anyhow::Result<ReplaceBatch> {
        self.replace_sessions.next(id, plan_id).await
    }
    pub async fn replace_document(
        &self,
        id: &WorkspaceId,
        plan_id: &str,
        path: &WorkspaceRelativePath,
    ) -> anyhow::Result<ReplaceDocument> {
        self.replace_sessions.document(id, plan_id, path).await
    }
    pub async fn apply_replace(
        &self,
        id: &WorkspaceId,
        plan_id: &str,
        path: &WorkspaceRelativePath,
    ) -> anyhow::Result<()> {
        let _lifecycle = self.lifecycle_lock.read().await;
        let instance = self.get_open_instance(id).await?;
        self.replace_sessions
            .apply(&instance, plan_id, path)
            .await?;
        self.cache_modification(id).await;
        Ok(())
    }
    pub async fn cancel_replace(&self, id: &WorkspaceId, plan_id: &str) -> anyhow::Result<()> {
        self.replace_sessions.cancel(id, plan_id).await
    }
    pub async fn start_search(
        &self,
        id: &WorkspaceId,
        query: String,
        case_sensitive: bool,
        drafts: Vec<SearchDraft>,
    ) -> anyhow::Result<String> {
        let _lifecycle = self.lifecycle_lock.read().await;
        self.search_sessions
            .start(
                self.get_open_instance(id).await?,
                query,
                case_sensitive,
                false,
                drafts,
            )
            .await
    }
    pub async fn start_search_options(
        &self,
        id: &WorkspaceId,
        query: String,
        case_sensitive: bool,
        use_regex: bool,
        drafts: Vec<SearchDraft>,
    ) -> anyhow::Result<String> {
        let _lifecycle = self.lifecycle_lock.read().await;
        self.search_sessions
            .start(
                self.get_open_instance(id).await?,
                query,
                case_sensitive,
                use_regex,
                drafts,
            )
            .await
    }
    pub async fn next_search(
        &self,
        id: &WorkspaceId,
        search_id: &str,
    ) -> anyhow::Result<SearchBatch> {
        self.search_sessions.next(id, search_id).await
    }
    pub async fn cancel_search(&self, id: &WorkspaceId, search_id: &str) -> anyhow::Result<()> {
        self.search_sessions.cancel(id, search_id).await
    }
}
