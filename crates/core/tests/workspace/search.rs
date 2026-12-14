use crate::support::{path, provider, WorkspaceTestApp, MANAGED_PROVIDER};
use lonanote_core::workspace::{
    ReplaceRequest, SearchBatch, SearchDraft, WorkspaceId, WorkspaceManager,
};

#[tokio::test]
async fn replacement_prepares_every_match_and_rejects_stale_disk() {
    let app = WorkspaceTestApp::new();
    let manager = app.start().await;
    let ws = manager
        .create_managed_workspace(provider(MANAGED_PROVIDER), "替换测试".into())
        .await
        .unwrap();
    manager
        .write_text(
            &ws.id,
            &path("a.md"),
            &"a.b\r\n".repeat(31),
            Default::default(),
        )
        .await
        .unwrap();
    let id = manager
        .start_replace(
            &ws.id,
            ReplaceRequest {
                query: "a.b".into(),
                case_sensitive: true,
                use_regex: false,
                replacement: "$1".into(),
                drafts: vec![],
                targets: vec![],
            },
        )
        .await
        .unwrap();
    let mut files = vec![];
    loop {
        let batch = manager.next_replace(&ws.id, &id).await.unwrap();
        files.extend(batch.files);
        if batch.done {
            assert!(batch.complete);
            assert_eq!(batch.total_matches, 31);
            break;
        }
    }
    assert_eq!(files[0].count, 31);
    manager
        .apply_replace(&ws.id, &id, &path("a.md"))
        .await
        .unwrap();
    assert_eq!(
        manager.read_text(&ws.id, &path("a.md")).await.unwrap(),
        "$1\r\n".repeat(31)
    );
    assert!(manager
        .apply_replace(&ws.id, &id, &path("a.md"))
        .await
        .is_err());
    manager.cancel_replace(&ws.id, &id).await.unwrap();
    let id = manager
        .start_replace(
            &ws.id,
            ReplaceRequest {
                query: "$1".into(),
                case_sensitive: true,
                use_regex: false,
                replacement: "new".into(),
                drafts: vec![],
                targets: vec![],
            },
        )
        .await
        .unwrap();
    loop {
        if manager.next_replace(&ws.id, &id).await.unwrap().done {
            break;
        }
    }
    manager
        .write_text(&ws.id, &path("a.md"), "changed", Default::default())
        .await
        .unwrap();
    let conflict = manager
        .apply_replace(&ws.id, &id, &path("a.md"))
        .await
        .unwrap_err();
    assert!(conflict.is::<lonanote_core::workspace::ReplaceConflict>());
    assert_eq!(
        manager.read_text(&ws.id, &path("a.md")).await.unwrap(),
        "changed"
    );
    manager.cancel_replace(&ws.id, &id).await.unwrap();
}

async fn collect(manager: &WorkspaceManager, id: &WorkspaceId, search: &str) -> Vec<SearchBatch> {
    let mut batches = vec![];
    for _ in 0..200 {
        let batch = manager.next_search(id, search).await.unwrap();
        let done = batch.done;
        batches.push(batch);
        if done {
            return batches;
        }
    }
    panic!("搜索没有结束");
}

#[tokio::test]
async fn replacement_scoped_noop_is_complete_and_missing_target_reports_issue() {
    use lonanote_core::workspace::ReplaceTarget;
    let app = WorkspaceTestApp::new();
    let manager = app.start().await;
    let ws = manager
        .create_managed_workspace(provider(MANAGED_PROVIDER), "范围替换".into())
        .await
        .unwrap();
    manager
        .write_text(&ws.id, &path("a.md"), "a", Default::default())
        .await
        .unwrap();
    let search = manager
        .start_search(&ws.id, "a".into(), true, vec![])
        .await
        .unwrap();
    let hash = collect(&manager, &ws.id, &search)
        .await
        .iter()
        .flat_map(|b| &b.files)
        .find(|f| f.path.as_str() == "a.md")
        .unwrap()
        .content_version
        .clone();
    let target = ReplaceTarget {
        path: path("a.md"),
        content_version: hash,
        range: None,
    };
    let id = manager
        .start_replace(
            &ws.id,
            ReplaceRequest {
                query: "a".into(),
                case_sensitive: true,
                use_regex: false,
                replacement: "a".into(),
                drafts: vec![],
                targets: vec![target],
            },
        )
        .await
        .unwrap();
    loop {
        let batch = manager.next_replace(&ws.id, &id).await.unwrap();
        if batch.done {
            assert!(batch.complete, "原值替换应是可完成的无操作");
            assert_eq!(batch.total_matches, 0);
            break;
        }
    }
    manager.cancel_replace(&ws.id, &id).await.unwrap();
    let id = manager
        .start_replace(
            &ws.id,
            ReplaceRequest {
                query: "a".into(),
                case_sensitive: true,
                use_regex: false,
                replacement: "b".into(),
                drafts: vec![],
                targets: vec![ReplaceTarget {
                    path: path("missing.md"),
                    content_version: "hash".into(),
                    range: None,
                }],
            },
        )
        .await
        .unwrap();
    let mut issues = vec![];
    loop {
        let batch = manager.next_replace(&ws.id, &id).await.unwrap();
        issues.extend(batch.issues);
        if batch.done {
            assert!(!batch.complete);
            break;
        }
    }
    assert!(!issues.is_empty(), "目标不存在必须有可见错误");
}

#[tokio::test]
async fn replacement_drafts_never_write_disk_and_close_invalidates_plan() {
    let app = WorkspaceTestApp::new();
    let manager = app.start().await;
    let ws = manager
        .create_managed_workspace(provider(MANAGED_PROVIDER), "草稿替换".into())
        .await
        .unwrap();
    manager
        .write_text(&ws.id, &path("a.md"), "disk", Default::default())
        .await
        .unwrap();
    let id = manager
        .start_replace(
            &ws.id,
            ReplaceRequest {
                query: "draft".into(),
                case_sensitive: true,
                use_regex: false,
                replacement: "new".into(),
                drafts: vec![SearchDraft {
                    path: path("a.md"),
                    text: "draft draft".into(),
                    revision: 9,
                }],
                targets: vec![],
            },
        )
        .await
        .unwrap();
    loop {
        if manager.next_replace(&ws.id, &id).await.unwrap().done {
            break;
        }
    }
    let prepared = manager
        .replace_document(&ws.id, &id, &path("a.md"))
        .await
        .unwrap();
    assert_eq!(prepared.text, "new new");
    assert_eq!(prepared.draft_revision, Some(9));
    assert!(manager
        .apply_replace(&ws.id, &id, &path("a.md"))
        .await
        .is_err());
    assert!(manager
        .next_replace(&WorkspaceId::new(), &id)
        .await
        .is_err());
    assert_eq!(
        manager.read_text(&ws.id, &path("a.md")).await.unwrap(),
        "disk"
    );
    manager.close_workspace(&ws.id).await.unwrap();
    assert!(manager
        .replace_document(&ws.id, &id, &path("a.md"))
        .await
        .is_err());
}

#[tokio::test]
async fn search_finds_unexpanded_markdown_and_converts_crlf_emoji_to_utf16() {
    let app = WorkspaceTestApp::new();
    let manager = app.start().await;
    let ws = manager
        .create_managed_workspace(provider(MANAGED_PROVIDER), "搜索测试".into())
        .await
        .unwrap();
    manager
        .write_text(
            &ws.id,
            &path("deep/note.MD"),
            "标题\r\n😀笔记 a.b\r\n",
            Default::default(),
        )
        .await
        .unwrap();
    manager
        .write_text(&ws.id, &path("ignore.txt"), "笔记", Default::default())
        .await
        .unwrap();
    let search = manager
        .start_search(&ws.id, "笔记".into(), false, vec![])
        .await
        .unwrap();
    let batches = collect(&manager, &ws.id, &search).await;
    let files: Vec<_> = batches.iter().flat_map(|b| &b.files).collect();
    let file = files
        .iter()
        .find(|f| f.path.as_str() == "deep/note.MD")
        .unwrap();
    assert_eq!(file.matches[0].line_number, 2);
    assert_eq!((file.matches[0].from, file.matches[0].to), (5, 7));
    assert_eq!(file.matches[0].preview, "😀笔记 a.b");
    assert_eq!(file.matches[0].ranges[0].from, 2);
    assert!(files.iter().all(|f| !f.path.as_str().ends_with(".txt")));
    let literal = manager
        .start_search(&ws.id, "a.b".into(), false, vec![])
        .await
        .unwrap();
    assert!(collect(&manager, &ws.id, &literal)
        .await
        .iter()
        .flat_map(|b| &b.files)
        .any(|f| f.path.as_str() == "deep/note.MD"));
}

#[tokio::test]
async fn search_honors_nested_ignores_and_draft_overrides_without_saving() {
    let app = WorkspaceTestApp::new();
    let manager = app.start().await;
    let ws = manager
        .create_managed_workspace(provider(MANAGED_PROVIDER), "覆盖测试".into())
        .await
        .unwrap();
    for (name, text) in [
        ("draft.md", "disk-only"),
        ("nested/.gitignore", "hidden.md\n"),
        ("nested/hidden.md", "DraftNeedle"),
        ("nested/visible.md", "draftneedle"),
    ] {
        manager
            .write_text(&ws.id, &path(name), text, Default::default())
            .await
            .unwrap();
    }
    let search = manager
        .start_search(
            &ws.id,
            "draftneedle".into(),
            false,
            vec![SearchDraft {
                path: path("draft.md"),
                text: "DraftNeedle".into(),
                revision: 9,
            }],
        )
        .await
        .unwrap();
    let batches = collect(&manager, &ws.id, &search).await;
    let files: Vec<_> = batches.iter().flat_map(|b| &b.files).collect();
    assert!(files
        .iter()
        .any(|f| f.path.as_str() == "draft.md" && f.draft_revision == Some(9)));
    assert!(files.iter().any(|f| f.path.as_str() == "nested/visible.md"));
    assert!(!files.iter().any(
        |f| f.path.as_str() == "nested/hidden.md" || f.path.as_str().starts_with(".lonanote/")
    ));
    assert_eq!(
        manager.read_text(&ws.id, &path("draft.md")).await.unwrap(),
        "disk-only"
    );
    let sensitive = manager
        .start_search(&ws.id, "DRAFTNEEDLE".into(), true, vec![])
        .await
        .unwrap();
    assert!(collect(&manager, &ws.id, &sensitive)
        .await
        .iter()
        .all(|b| b.files.is_empty()));
}

#[tokio::test]
async fn search_sessions_are_workspace_scoped_cancelable_and_revoked_on_close() {
    let app = WorkspaceTestApp::new();
    let manager = app.start().await;
    let a = manager
        .create_managed_workspace(provider(MANAGED_PROVIDER), "A".into())
        .await
        .unwrap();
    let b = manager
        .create_managed_workspace(provider(MANAGED_PROVIDER), "B".into())
        .await
        .unwrap();
    let search = manager
        .start_search(&a.id, "x".into(), false, vec![])
        .await
        .unwrap();
    assert!(manager.next_search(&b.id, &search).await.is_err());
    assert!(manager.cancel_search(&b.id, &search).await.is_err());
    manager.cancel_search(&a.id, &search).await.unwrap();
    manager.cancel_search(&a.id, &search).await.unwrap();
    assert!(manager.next_search(&a.id, &search).await.is_err());
    let search = manager
        .start_search(&a.id, "x".into(), false, vec![])
        .await
        .unwrap();
    manager.close_workspace(&a.id).await.unwrap();
    assert!(manager.next_search(&a.id, &search).await.is_err());
    assert!(manager
        .start_search(&a.id, "x".into(), false, vec![])
        .await
        .is_err());
}

#[tokio::test]
async fn search_reports_truncation_invalid_utf8_and_large_files() {
    let app = WorkspaceTestApp::new();
    let manager = app.start().await;
    let ws = manager
        .create_managed_workspace(provider(MANAGED_PROVIDER), "预算测试".into())
        .await
        .unwrap();
    manager
        .write_text(
            &ws.id,
            &path("many.md"),
            &"needle\n".repeat(25),
            Default::default(),
        )
        .await
        .unwrap();
    manager
        .write_bytes(
            &ws.id,
            &path("invalid.md"),
            &[0xff, 0xfe],
            Default::default(),
        )
        .await
        .unwrap();
    let root = app.managed_workspace_root(&ws);
    let large = std::fs::File::create(root.join("large.md")).unwrap();
    large.set_len(8 * 1024 * 1024 + 1).unwrap();
    let search = manager
        .start_search(&ws.id, "needle".into(), false, vec![])
        .await
        .unwrap();
    let batches = collect(&manager, &ws.id, &search).await;
    let many = batches
        .iter()
        .flat_map(|b| &b.files)
        .find(|f| f.path.as_str() == "many.md")
        .unwrap();
    assert_eq!(many.matches.len(), 20);
    assert!(many.truncated);
    assert!(batches.last().unwrap().skipped_files >= 2);
    assert!(batches
        .iter()
        .flat_map(|b| &b.issues)
        .any(|i| i.path.as_str() == "large.md"));
    for batch in &batches {
        assert!(serde_json::to_vec(batch).unwrap().len() < 70 * 1024);
    }
}

#[tokio::test]
async fn search_batch_budget_counts_json_escaping_and_unicode_query_lengths() {
    let app = WorkspaceTestApp::new();
    let manager = app.start().await;
    let ws = manager
        .create_managed_workspace(provider(MANAGED_PROVIDER), "转义预算".into())
        .await
        .unwrap();
    let needle = char::from(1).to_string().repeat(512);
    manager
        .write_text(
            &ws.id,
            &path("escaped.md"),
            &(needle.clone() + "\n").repeat(25),
            Default::default(),
        )
        .await
        .unwrap();
    let search = manager
        .start_search(&ws.id, needle, false, vec![])
        .await
        .unwrap();
    let batches = collect(&manager, &ws.id, &search).await;
    assert!(batches
        .iter()
        .all(|b| serde_json::to_vec(b).unwrap().len() <= 64 * 1024));
    assert!(manager
        .start_search(&ws.id, "😀".repeat(513), false, vec![])
        .await
        .is_err());
}

#[tokio::test]
async fn search_matches_body_only_and_ignores_filename_and_directory() {
    let app = WorkspaceTestApp::new();
    let manager = app.start().await;
    let ws = manager
        .create_managed_workspace(provider(MANAGED_PROVIDER), "文件名".into())
        .await
        .unwrap();
    for name in ["😀needle/none.md", "😀needle/😀needle.md"] {
        manager
            .write_text(&ws.id, &path(name), "", Default::default())
            .await
            .unwrap();
    }
    manager
        .write_text(&ws.id, &path("body.md"), "needle", Default::default())
        .await
        .unwrap();
    let search = manager
        .start_search(&ws.id, "needle".into(), true, vec![])
        .await
        .unwrap();
    let batches = collect(&manager, &ws.id, &search).await;
    let files: Vec<_> = batches.iter().flat_map(|b| &b.files).collect();
    assert_eq!(files.len(), 1);
    assert_eq!(files[0].path.as_str(), "body.md");
    let ranges: Vec<_> = files[0]
        .file_name_ranges
        .iter()
        .map(|r| (r.from, r.to))
        .collect();
    assert!(ranges.is_empty());
    assert_eq!(files[0].matches.len(), 1);
}

#[tokio::test]
async fn search_preview_flags_identify_actual_line_boundaries() {
    let app = WorkspaceTestApp::new();
    let manager = app.start().await;
    let ws = manager
        .create_managed_workspace(provider(MANAGED_PROVIDER), "预览".into())
        .await
        .unwrap();
    let padding = "😀".repeat(250);
    let body = format!("needle\r\nneedle{padding}\r\n{padding}needle\r\n{padding}needle{padding}");
    manager
        .write_text(&ws.id, &path("boundaries.md"), &body, Default::default())
        .await
        .unwrap();
    let search = manager
        .start_search(&ws.id, "needle".into(), true, vec![])
        .await
        .unwrap();
    let batches = collect(&manager, &ws.id, &search).await;
    let file = batches
        .iter()
        .flat_map(|b| &b.files)
        .find(|f| f.path.as_str() == "boundaries.md")
        .unwrap();
    let flags: Vec<_> = file
        .matches
        .iter()
        .map(|m| {
            let json = serde_json::to_value(m).unwrap();
            (
                json["previewStartsLine"].as_bool(),
                json["previewEndsLine"].as_bool(),
            )
        })
        .collect();
    assert_eq!(
        flags,
        [
            (Some(true), Some(true)),
            (Some(true), Some(false)),
            (Some(false), Some(true)),
            (Some(false), Some(false))
        ]
    );
}

#[tokio::test]
async fn search_batch_budget_preserves_each_issue_and_bounds_oversized_paths() {
    let app = WorkspaceTestApp::new();
    let manager = app.start().await;
    let ws = manager
        .create_managed_workspace(provider(MANAGED_PROVIDER), "错误预算".into())
        .await
        .unwrap();
    let paths = [
        format!("a{}.md", "\"".repeat(20_000)),
        format!("b{}.md", "界".repeat(13_000)),
        format!("c{}.md", "界".repeat(23_000)),
    ];
    let drafts = paths
        .iter()
        .map(|name| SearchDraft {
            path: path(name),
            text: "needle".into(),
            revision: 1,
        })
        .collect();
    let search = manager
        .start_search(&ws.id, "needle".into(), true, drafts)
        .await
        .unwrap();
    let batches = collect(&manager, &ws.id, &search).await;
    for batch in &batches {
        let bytes = serde_json::to_vec(batch).unwrap().len();
        assert!(bytes <= 64 * 1024, "实际批次长度 {bytes}");
    }
    let issues: Vec<_> = batches.iter().flat_map(|b| &b.issues).collect();
    assert_eq!(batches.last().unwrap().skipped_files, 3);
    assert_eq!(issues.len(), 3);
    for name in &paths[..2] {
        assert!(issues.iter().any(|issue| issue.path.as_str() == name));
    }
    assert!(issues.iter().all(|issue| !issue.message.is_empty()));
}

#[tokio::test]
async fn search_body_results_are_bounded_across_files() {
    let app = WorkspaceTestApp::new();
    let manager = app.start().await;
    let ws = manager
        .create_managed_workspace(provider(MANAGED_PROVIDER), "文件名预算".into())
        .await
        .unwrap();
    let root = app.managed_workspace_root(&ws);
    for index in 0..2001 {
        std::fs::write(root.join(format!("note-{index:04}.md")), "needle").unwrap();
    }
    let search = manager
        .start_search(&ws.id, "needle".into(), false, vec![])
        .await
        .unwrap();
    let mut count = 0;
    loop {
        let batch = manager.next_search(&ws.id, &search).await.unwrap();
        count += batch.files.len();
        if batch.done {
            assert!(batch.truncated);
            break;
        }
    }
    assert_eq!(count, 2000);
}

#[tokio::test]
#[ignore = "手动执行本地文件系统性能基准"]
async fn search_benchmark_1000_and_10000_notes() {
    for count in [1000, 10000] {
        let app = WorkspaceTestApp::new();
        let manager = app.start().await;
        let ws = manager
            .create_managed_workspace(provider(MANAGED_PROVIDER), "基准".into())
            .await
            .unwrap();
        let root = app.managed_workspace_root(&ws);
        let body = "中文笔记正文 Rust Markdown performance.\n".repeat(128);
        for index in 0..count {
            let folder = root.join(format!("folder-{}", index / 100));
            std::fs::create_dir_all(&folder).unwrap();
            std::fs::write(
                folder.join(format!("note-{index:05}.md")),
                if index % 100 == 0 {
                    format!("{body}独特命中词")
                } else {
                    body.clone()
                },
            )
            .unwrap();
        }
        let started = std::time::Instant::now();
        let search = manager
            .start_search(&ws.id, "独特命中词".into(), false, vec![])
            .await
            .unwrap();
        let mut first = None;
        let mut found = 0;
        let mut scanned;
        loop {
            let batch = manager.next_search(&ws.id, &search).await.unwrap();
            if first.is_none() && !batch.files.is_empty() {
                first = Some(started.elapsed());
            }
            found += batch.files.len();
            scanned = batch.scanned_files;
            if batch.done {
                break;
            }
        }
        println!("SEARCH_BENCH files={count} bytes_each={} first={first:?} total={:?} scanned={scanned} found={found}", body.len(), started.elapsed());
        assert!(scanned >= count);
        assert_eq!(found, count / 100);
    }
}
