use std::{io, path::Path};

/// 使用操作系统的原子不覆盖提交；不允许退化为 exists + rename。
pub(super) fn rename_no_replace(from: &Path, to: &Path) -> io::Result<()> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        #[link(name = "kernel32")]
        unsafe extern "system" {
            fn MoveFileExW(from: *const u16, to: *const u16, flags: u32) -> i32;
        }
        let from: Vec<u16> = from.as_os_str().encode_wide().chain(Some(0)).collect();
        let to: Vec<u16> = to.as_os_str().encode_wide().chain(Some(0)).collect();
        // flags=0 明确不带 MOVEFILE_REPLACE_EXISTING。
        if unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), 0) } == 0 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
    #[cfg(any(
        target_os = "linux",
        target_os = "android",
        target_os = "macos",
        target_os = "ios"
    ))]
    {
        use std::{ffi::CString, os::unix::ffi::OsStrExt};
        let from = CString::new(from.as_os_str().as_bytes()).map_err(io::Error::other)?;
        let to = CString::new(to.as_os_str().as_bytes()).map_err(io::Error::other)?;
        #[cfg(target_os = "android")]
        let result = {
            // Bionic 的 renameat2 符号要求 API 30；syscall 可保留 API 24 支持。
            // 内核或文件系统不支持时返回原始错误，不降级为可能覆盖目标的 rename。
            unsafe {
                libc::syscall(
                    libc::SYS_renameat2,
                    libc::AT_FDCWD,
                    from.as_ptr(),
                    libc::AT_FDCWD,
                    to.as_ptr(),
                    libc::RENAME_NOREPLACE,
                )
            }
        };
        #[cfg(target_os = "linux")]
        let result = {
            unsafe extern "C" {
                fn renameat2(
                    olddir: i32,
                    old: *const std::ffi::c_char,
                    newdir: i32,
                    new: *const std::ffi::c_char,
                    flags: u32,
                ) -> i32;
            }
            unsafe { renameat2(-100, from.as_ptr(), -100, to.as_ptr(), 1) }
        };
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        let result = {
            unsafe extern "C" {
                fn renamex_np(
                    old: *const std::ffi::c_char,
                    new: *const std::ffi::c_char,
                    flags: u32,
                ) -> i32;
            }
            unsafe { renamex_np(from.as_ptr(), to.as_ptr(), 4) }
        };
        if result == -1 {
            return Err(io::Error::last_os_error());
        }
        Ok(())
    }
    #[cfg(not(any(
        windows,
        target_os = "linux",
        target_os = "android",
        target_os = "macos",
        target_os = "ios"
    )))]
    {
        let _ = (from, to);
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "文件系统不支持不覆盖提交",
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::rename_no_replace;
    use std::{fs, io};
    use tempfile::TempDir;

    #[test]
    fn rename_file_preserves_existing_target() {
        let root = TempDir::new().unwrap();
        let source = root.path().join("source.md");
        let target = root.path().join("target.md");
        fs::write(&source, b"source").unwrap();
        fs::write(&target, b"target").unwrap();

        let error = rename_no_replace(&source, &target).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(&source).unwrap(), b"source");
        assert_eq!(fs::read(&target).unwrap(), b"target");

        fs::remove_file(&target).unwrap();
        rename_no_replace(&source, &target).unwrap();
        assert!(!source.exists());
        assert_eq!(fs::read(&target).unwrap(), b"source");
    }

    #[test]
    fn rename_directory_preserves_existing_empty_target() {
        let root = TempDir::new().unwrap();
        let source = root.path().join("source");
        let target = root.path().join("target");
        fs::create_dir(&source).unwrap();
        fs::write(source.join("note.md"), b"source").unwrap();
        fs::create_dir(&target).unwrap();

        let error = rename_no_replace(&source, &target).unwrap_err();
        assert_eq!(error.kind(), io::ErrorKind::AlreadyExists);
        assert_eq!(fs::read(source.join("note.md")).unwrap(), b"source");
        assert_eq!(fs::read_dir(&target).unwrap().count(), 0);

        fs::remove_dir(&target).unwrap();
        rename_no_replace(&source, &target).unwrap();
        assert!(!source.exists());
        assert_eq!(fs::read(target.join("note.md")).unwrap(), b"source");
    }
}
