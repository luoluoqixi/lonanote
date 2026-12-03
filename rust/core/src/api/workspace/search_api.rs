use crate::workspace::{workspace_manager, SearchBatch, SearchDraft, WorkspaceId};
use crate::workspace::{
    ReplaceBatch, ReplaceDocument, ReplaceRequest, ReplaceTarget, WorkspaceRelativePath,
};
use cmdreg::command;

mod replace_api {
    use super::*;
    #[command("workspace.search.replace")]
    fn template(
        workspace_id: WorkspaceId,
        query: String,
        case_sensitive: bool,
        use_regex: bool,
        replacement: String,
    ) -> anyhow::Result<Vec<crate::workspace::ReplacementPart>> {
        // Tauri 通用搜索入口使用该字段验证工作区 owner；模板编译本身不读取文件。
        let _ = workspace_id;
        crate::workspace::compile_replacement_template(
            &query,
            case_sensitive,
            use_regex,
            &replacement,
        )
    }
    fn mapped_error(error: anyhow::Error) -> anyhow::Error {
        if error.is::<crate::workspace::ReplaceConflict>() {
            anyhow::anyhow!("SEARCH_REPLACE_CONFLICT:{error}")
        } else {
            error
        }
    }
    #[command("workspace.search.replace")]
    async fn start(
        workspace_id: WorkspaceId,
        query: String,
        case_sensitive: bool,
        use_regex: bool,
        replacement: String,
        drafts: Vec<SearchDraft>,
        targets: Vec<ReplaceTarget>,
    ) -> anyhow::Result<String> {
        workspace_manager()
            .start_replace(
                &workspace_id,
                ReplaceRequest {
                    query,
                    case_sensitive,
                    use_regex,
                    replacement,
                    drafts,
                    targets,
                },
            )
            .await
    }
    #[command("workspace.search.replace")]
    async fn next(workspace_id: WorkspaceId, plan_id: String) -> anyhow::Result<ReplaceBatch> {
        workspace_manager()
            .next_replace(&workspace_id, &plan_id)
            .await
    }
    #[command("workspace.search.replace")]
    async fn document(
        workspace_id: WorkspaceId,
        plan_id: String,
        path: WorkspaceRelativePath,
    ) -> anyhow::Result<ReplaceDocument> {
        workspace_manager()
            .replace_document(&workspace_id, &plan_id, &path)
            .await
            .map_err(mapped_error)
    }
    #[command("workspace.search.replace")]
    async fn apply(
        workspace_id: WorkspaceId,
        plan_id: String,
        path: WorkspaceRelativePath,
    ) -> anyhow::Result<()> {
        workspace_manager()
            .apply_replace(&workspace_id, &plan_id, &path)
            .await
            .map_err(mapped_error)
    }
    #[command("workspace.search.replace")]
    async fn cancel(workspace_id: WorkspaceId, plan_id: String) -> anyhow::Result<()> {
        workspace_manager()
            .cancel_replace(&workspace_id, &plan_id)
            .await
    }
}

#[command("workspace.search")]
async fn start(
    workspace_id: WorkspaceId,
    query: String,
    case_sensitive: bool,
    use_regex: Option<bool>,
    drafts: Vec<SearchDraft>,
) -> anyhow::Result<String> {
    workspace_manager()
        .start_search_options(
            &workspace_id,
            query,
            case_sensitive,
            use_regex.unwrap_or(false),
            drafts,
        )
        .await
}
#[command("workspace.search")]
async fn next(workspace_id: WorkspaceId, search_id: String) -> anyhow::Result<SearchBatch> {
    workspace_manager()
        .next_search(&workspace_id, &search_id)
        .await
}
#[command("workspace.search")]
async fn cancel(workspace_id: WorkspaceId, search_id: String) -> anyhow::Result<()> {
    workspace_manager()
        .cancel_search(&workspace_id, &search_id)
        .await
}
