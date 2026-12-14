mod matcher;
mod replacement;
mod scanner;
mod session;
mod types;
pub(crate) use replacement::ReplaceSessions;
pub use replacement::{ReplaceBatch, ReplaceDocument, ReplaceFile, ReplaceRequest, ReplaceTarget};
pub(crate) use session::SearchSessions;
pub use types::*;

/// 将替换语法编译成展示片段；前端只代入本次 Rust 匹配的捕获值，不解释正则。
pub fn compile_replacement_template(
    query: &str,
    case_sensitive: bool,
    use_regex: bool,
    replacement: &str,
) -> anyhow::Result<Vec<ReplacementPart>> {
    matcher::SearchMatcher::with_options(query, case_sensitive, use_regex)?
        .replacement_template(replacement)
}
