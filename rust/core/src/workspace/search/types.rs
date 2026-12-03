use crate::workspace::WorkspaceRelativePath;
use serde::{Deserialize, Serialize};

pub const MAX_FILE_BYTES: usize = 8 * 1024 * 1024;
pub const MAX_FILE_MATCHES: usize = 20;
pub const MAX_MATCHES: usize = 2000;
pub const MAX_BATCH_BYTES: usize = 64 * 1024;

#[derive(Debug, thiserror::Error)]
#[error("{0}")]
pub struct ReplaceConflict(pub String);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchDraft {
    pub path: WorkspaceRelativePath,
    pub text: String,
    pub revision: u64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SearchRange {
    pub from: usize,
    pub to: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchMatch {
    pub line_number: usize,
    pub from: usize,
    pub to: usize,
    pub matched_text: String,
    pub preview: String,
    pub preview_starts_line: bool,
    pub preview_ends_line: bool,
    pub ranges: Vec<SearchRange>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub captures: Option<Vec<String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum ReplacementPart {
    Literal { text: String },
    Capture { index: usize },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchFileResult {
    pub path: WorkspaceRelativePath,
    pub file_name_ranges: Vec<SearchRange>,
    pub matches: Vec<SearchMatch>,
    pub content_version: String,
    pub draft_revision: Option<u64>,
    pub truncated: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchIssue {
    pub path: WorkspaceRelativePath,
    pub message: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchBatch {
    pub files: Vec<SearchFileResult>,
    pub scanned_files: usize,
    pub skipped_files: usize,
    pub issues: Vec<SearchIssue>,
    pub done: bool,
    pub truncated: bool,
}
