use super::types::*;
use crate::workspace::WorkspaceRelativePath;
use anyhow::{bail, Result};
use regex::{Regex, RegexBuilder};
use sha2::{Digest, Sha256};
use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

#[derive(Clone)]
pub(crate) struct SearchMatcher {
    expression: Regex,
    use_regex: bool,
}

pub(crate) struct ReplacementOutput {
    pub text: String,
    pub count: usize,
    edits: Vec<(usize, usize, String)>,
}

impl ReplacementOutput {
    /// 将 LF 坐标映射回原始字节，只改变命中片段；原文混合换行也完整保留。
    pub fn disk_text(&self, original: &str) -> Result<String> {
        let boundaries: Vec<usize> = self
            .edits
            .iter()
            .flat_map(|(from, to, _)| [*from, *to])
            .collect();
        let bytes = original.as_bytes();
        let mut offsets = Vec::with_capacity(boundaries.len());
        let (mut raw, mut normalized) = (0, 0);
        for boundary in boundaries {
            while normalized < boundary && raw < bytes.len() {
                raw += if bytes[raw] == b'\r' && bytes.get(raw + 1) == Some(&b'\n') {
                    2
                } else {
                    1
                };
                normalized += 1;
            }
            if normalized != boundary {
                bail!("替换换行坐标无效");
            }
            offsets.push(raw);
        }
        let mut output = String::new();
        let mut end = 0;
        let crlf = original.contains("\r\n");
        for (index, (_, _, insert)) in self.edits.iter().enumerate() {
            output.push_str(&original[end..offsets[index * 2]]);
            if crlf {
                output.push_str(&insert.replace('\n', "\r\n"));
            } else {
                output.push_str(insert);
            }
            end = offsets[index * 2 + 1];
            if output.len() > MAX_FILE_BYTES {
                bail!("替换后内容超过 8 MiB 上限");
            }
        }
        output.push_str(&original[end..]);
        if output.len() > MAX_FILE_BYTES {
            bail!("替换后内容超过 8 MiB 上限");
        }
        Ok(output)
    }
}

impl SearchMatcher {
    #[cfg(test)]
    pub fn new(query: &str, case_sensitive: bool) -> Result<Self> {
        Self::with_options(query, case_sensitive, false)
    }

    pub fn with_options(query: &str, case_sensitive: bool, use_regex: bool) -> Result<Self> {
        if query.is_empty() || query.chars().count() > 512 || query.contains(['\r', '\n']) {
            bail!("请输入 1～512 个字符的单行搜索内容");
        }
        Ok(Self {
            expression: RegexBuilder::new(&if use_regex {
                query.to_string()
            } else {
                regex::escape(query)
            })
            .case_insensitive(!case_sensitive)
            .multi_line(true)
            .nest_limit(128)
            .size_limit(1024 * 1024)
            .build()?,
            use_regex,
        })
    }

    pub fn validate_replacement(&self, replacement: &str) -> Result<()> {
        self.replacement_template(replacement).map(|_| ())
    }

    pub fn replacement_template(&self, replacement: &str) -> Result<Vec<ReplacementPart>> {
        if replacement.len() > 64 * 1024 {
            bail!("替换内容超过 64 KiB 上限");
        }
        if !self.use_regex {
            return Ok(vec![ReplacementPart::Literal {
                text: replacement.into(),
            }]);
        }
        let mut parts = Vec::new();
        let mut literal = String::new();
        let mut chars = replacement.char_indices().peekable();
        while let Some((_, ch)) = chars.next() {
            if ch != '$' {
                literal.push(ch);
                continue;
            }
            if chars.peek().is_some_and(|(_, c)| *c == '$') {
                chars.next();
                literal.push('$');
                continue;
            }
            let mut name = String::new();
            if chars.peek().is_some_and(|(_, c)| *c == '{') {
                chars.next();
                let mut closed = false;
                for (_, c) in chars.by_ref() {
                    if c == '}' {
                        closed = true;
                        break;
                    }
                    name.push(c);
                }
                if !closed {
                    bail!("替换捕获组缺少右花括号");
                }
                if name.is_empty() {
                    bail!("替换捕获组不能为空");
                }
            } else {
                while chars
                    .peek()
                    .is_some_and(|(_, c)| c.is_ascii_alphanumeric() || *c == '_')
                {
                    name.push(chars.next().unwrap().1);
                }
            }
            if name.is_empty() {
                literal.push('$');
                continue;
            }
            let index = match name.parse::<usize>() {
                Ok(index) if index < self.expression.captures_len() => Some(index),
                Ok(_) => None,
                Err(_) => self
                    .expression
                    .capture_names()
                    .position(|n| n == Some(name.as_str())),
            }
            .ok_or_else(|| anyhow::anyhow!("未知替换捕获组：{name}"))?;
            if !literal.is_empty() {
                parts.push(ReplacementPart::Literal {
                    text: std::mem::take(&mut literal),
                });
            }
            parts.push(ReplacementPart::Capture { index });
        }
        if !literal.is_empty() {
            parts.push(ReplacementPart::Literal { text: literal });
        }
        Ok(parts)
    }

    #[cfg(test)]
    pub fn replace(
        &self,
        text: &str,
        replacement: &str,
        selection: Option<&SearchRange>,
    ) -> Result<ReplacementOutput> {
        self.replace_cancellable(text, replacement, selection, &AtomicBool::new(false))
    }

    pub fn replace_cancellable(
        &self,
        text: &str,
        replacement: &str,
        selection: Option<&SearchRange>,
        cancelled: &AtomicBool,
    ) -> Result<ReplacementOutput> {
        if cancelled.load(Ordering::Relaxed) {
            bail!("替换已取消");
        }
        self.validate_replacement(replacement)?;
        let started = std::time::Instant::now();
        let mut output = String::new();
        let mut end = 0;
        let mut count = 0;
        let mut edits = Vec::new();
        let byte_at = |units: usize| -> Option<usize> {
            let mut used = 0;
            for (byte, ch) in text.char_indices() {
                if used == units {
                    return Some(byte);
                }
                used += ch.len_utf16();
            }
            if used == units {
                Some(text.len())
            } else {
                None
            }
        };
        let selected = selection
            .map(|s| {
                Ok::<_, anyhow::Error>((
                    byte_at(s.from).ok_or_else(|| anyhow::anyhow!("无效替换范围"))?,
                    byte_at(s.to).ok_or_else(|| anyhow::anyhow!("无效替换范围"))?,
                ))
            })
            .transpose()?;
        for (iterations, captures) in self.expression.captures_iter(text).enumerate() {
            if cancelled.load(Ordering::Relaxed) {
                bail!("替换已取消");
            }
            if started.elapsed().as_secs() >= 2 {
                bail!("单文件正则替换耗时过长，请简化表达式");
            }
            if iterations >= 100_000 {
                bail!("单文件替换匹配数超过 100000 上限");
            }
            let m = captures.get(0).unwrap();
            if let Some((from, to)) = selected {
                if m.start() > from {
                    break;
                }
                if m.start() != from || m.end() != to {
                    continue;
                }
            }
            if count >= 100_000 {
                bail!("单文件替换次数超过 100000 上限");
            }
            output.push_str(&text[end..m.start()]);
            let insert_start = output.len();
            if self.use_regex {
                captures.expand(replacement, &mut output);
            } else {
                output.push_str(replacement);
            }
            if output.len() > MAX_FILE_BYTES {
                bail!("替换后内容超过 8 MiB 上限");
            }
            end = m.end();
            edits.push((m.start(), m.end(), output[insert_start..].to_string()));
            count += 1;
            if selected.is_some() {
                break;
            }
        }
        output.push_str(&text[end..]);
        if output.len() > MAX_FILE_BYTES {
            bail!("替换后内容超过 8 MiB 上限");
        }
        if selection.is_some() && count != 1 {
            bail!("该处匹配已变化，请刷新搜索");
        }
        Ok(ReplacementOutput {
            text: output,
            count,
            edits,
        })
    }

    pub fn search(
        &self,
        path: WorkspaceRelativePath,
        text: String,
        revision: Option<u64>,
        cancelled: Arc<AtomicBool>,
    ) -> Result<Option<SearchFileResult>> {
        let text = if text.contains('\r') {
            text.replace("\r\n", "\n").replace('\r', "\n")
        } else {
            text
        };
        let mut result = SearchFileResult {
            file_name_ranges: vec![],
            path,
            matches: vec![],
            content_version: String::new(),
            draft_revision: revision,
            truncated: false,
        };
        for captures in self.expression.captures_iter(&text) {
            let matched = captures.get(0).unwrap();
            if cancelled.load(Ordering::Relaxed) {
                bail!("搜索已取消");
            }
            if result.matches.len() == MAX_FILE_MATCHES {
                result.truncated = true;
                break;
            }
            let mut line_start = text[..matched.start()].rfind('\n').map_or(0, |n| n + 1);
            let mut line_end = text[matched.end()..]
                .find('\n')
                .map_or(text.len(), |n| matched.end() + n);
            if line_start == line_end && !text.is_empty() {
                line_start = text[..line_start.saturating_sub(1)]
                    .rfind('\n')
                    .map_or(0, |n| n + 1);
                line_end = text[matched.end()..]
                    .char_indices()
                    .nth(120)
                    .map_or(text.len(), |(n, _)| matched.end() + n);
                while line_end < text.len() && !text.is_char_boundary(line_end) {
                    line_end += 1;
                }
            }
            let line = &text[line_start..line_end];
            let local_start = matched.start() - line_start;
            let local_end = matched.end() - line_start;
            // 围绕命中截取预览，按字符边界截取，再转换为 JS/CodeMirror 的 UTF-16 坐标。
            let start = line[..local_start]
                .char_indices()
                .rev()
                .nth(60)
                .map(|(p, _)| p)
                .unwrap_or(0);
            let end = line[start..]
                .char_indices()
                .nth(240)
                .map(|(p, _)| start + p)
                .unwrap_or(line.len());
            // 查询可能比预览更长；保留完整命中供定位，预览范围只标记可见部分。
            let from = text[..matched.start()].encode_utf16().count();
            let to = from + matched.as_str().encode_utf16().count();
            // 嵌套捕获可能重复引用整段原文；先累计长度，避免复制后才检查 JSON 预算。
            let capture_values = if self.use_regex {
                let mut size = 0usize;
                for value in captures.iter().flatten() {
                    if cancelled.load(Ordering::Relaxed) {
                        bail!("搜索已取消");
                    }
                    size = size.saturating_add(value.len());
                    if size > 16 * 1024 {
                        bail!("正则捕获内容超过 16 KiB 预览预算，请缩小表达式");
                    }
                }
                Some(
                    captures
                        .iter()
                        .map(|value| value.map_or("", |v| v.as_str()).to_owned())
                        .collect(),
                )
            } else {
                None
            };
            result.matches.push(SearchMatch {
                captures: capture_values,
                line_number: text[..matched.start()]
                    .bytes()
                    .filter(|b| *b == b'\n')
                    .count()
                    + 1,
                from,
                to,
                matched_text: matched.as_str().to_owned(),
                preview: line[start..end].to_owned(),
                preview_starts_line: start == 0
                    && (line_start == 0 || text.as_bytes()[line_start - 1] == b'\n'),
                preview_ends_line: end == line.len()
                    && (line_end == text.len() || text.as_bytes()[line_end] == b'\n'),
                ranges: vec![SearchRange {
                    from: line[start..local_start].encode_utf16().count(),
                    to: line[start..local_end.min(end)].encode_utf16().count(),
                }],
            });
        }
        if result.matches.is_empty() {
            return Ok(None);
        }
        result.content_version = format!("{:x}", Sha256::digest(text.as_bytes()));
        while serde_json::to_vec(&result)?.len() > 32 * 1024 {
            result.truncated = true;
            result.matches.pop();
            if result.matches.is_empty() {
                bail!("搜索结果超过单文件预算");
            }
        }
        Ok(Some(result))
    }
}

#[cfg(test)]
mod replacement_tests {
    use super::*;

    #[test]
    fn preview_template_and_captures_agree_with_applied_replacement() {
        let matcher = SearchMatcher::with_options(r"(?P<word>note)-(\d+)", false, true).unwrap();
        let file = matcher
            .search(
                WorkspaceRelativePath::parse("a.md").unwrap(),
                "Note-42".into(),
                None,
                Arc::new(AtomicBool::new(false)),
            )
            .unwrap()
            .unwrap();
        let values = file.matches[0].captures.as_ref().unwrap();
        assert_eq!(values, &["Note-42", "Note", "42"]);
        for replacement in ["${word}:$2 $$", "$0/${1}/$2", "$$$2", "", "$-"] {
            let preview: String = matcher
                .replacement_template(replacement)
                .unwrap()
                .iter()
                .map(|part| match part {
                    ReplacementPart::Literal { text } => text.as_str(),
                    ReplacementPart::Capture { index } => values[*index].as_str(),
                })
                .collect();
            assert_eq!(
                preview,
                matcher.replace("Note-42", replacement, None).unwrap().text
            );
        }
        let anchored = SearchMatcher::with_options("^a|a(.)", true, true).unwrap();
        let file = anchored
            .search(
                WorkspaceRelativePath::parse("a.md").unwrap(),
                "z aX".into(),
                None,
                Arc::new(AtomicBool::new(false)),
            )
            .unwrap()
            .unwrap();
        assert_eq!(file.matches[0].captures.as_ref().unwrap(), &["aX", "X"]);
        assert!(matcher.replacement_template("${missing}").is_err());
    }

    #[test]
    fn nested_captures_are_bounded_before_cloning_strings() {
        let expression = format!("{}.+{}", "(".repeat(64), ")".repeat(64));
        let matcher = SearchMatcher::with_options(&expression, true, true).unwrap();
        let error = matcher
            .search(
                WorkspaceRelativePath::parse("a.md").unwrap(),
                "x".repeat(8192),
                None,
                Arc::new(AtomicBool::new(false)),
            )
            .unwrap_err();
        assert!(error.to_string().contains("捕获内容超过"));
    }

    #[test]
    fn regex_replaces_all_captures_beyond_display_limit() {
        let matcher = SearchMatcher::with_options(r"(?P<word>note)-(\d+)", false, true).unwrap();
        let source = "Note-42 ".repeat(31);
        let result = matcher
            .replace(&source, concat!("$", "{word}:$2 $$"), None)
            .unwrap();
        assert_eq!(result.count, 31);
        assert_eq!(result.text, "Note:42 $ ".repeat(31));
        assert!(matcher.replace(&source, "$missing", None).is_err());
    }

    #[test]
    fn literal_replacement_keeps_dollars_and_empty_value_deletes() {
        let matcher = SearchMatcher::with_options("a.b", true, false).unwrap();
        assert_eq!(
            matcher.replace("a.b axb", "$1", None).unwrap().text,
            "$1 axb"
        );
        assert_eq!(matcher.replace("a.b axb", "", None).unwrap().text, " axb");
    }

    #[test]
    fn replacement_worker_observes_cancellation_before_matching() {
        let matcher = SearchMatcher::with_options("a", true, false).unwrap();
        assert!(matcher
            .replace_cancellable("a", "b", None, &AtomicBool::new(true))
            .is_err());
    }

    #[test]
    fn replacement_preserves_unchanged_mixed_line_endings() {
        let matcher = SearchMatcher::with_options("a", true, false).unwrap();
        let result = matcher.replace("a\nb\nc\n", "x", None).unwrap();
        assert_eq!(result.disk_text("a\r\nb\nc\r").unwrap(), "x\r\nb\nc\r");
    }

    #[test]
    fn regex_searches_multiline_and_zero_width_with_utf16_ranges() {
        let path = WorkspaceRelativePath::parse("note.md").unwrap();
        let matcher = SearchMatcher::with_options(r"😀\nnext|^$", true, true).unwrap();
        let file = matcher
            .search(
                path,
                "😀\nnext\n\nend".into(),
                None,
                Arc::new(AtomicBool::new(false)),
            )
            .unwrap()
            .unwrap();
        assert_eq!((file.matches[0].from, file.matches[0].to), (0, 7));
        assert_eq!((file.matches[1].from, file.matches[1].to), (8, 8));
        assert_eq!(
            SearchMatcher::with_options("^", true, true)
                .unwrap()
                .replace("a\nb", ">", None)
                .unwrap()
                .text,
            ">a\n>b"
        );
        assert!(SearchMatcher::with_options("[", true, true).is_err());
    }
}
