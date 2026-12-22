//! Save folders that are renamed, moved or deleted while Craftora works. Windows gives a folder a number it keeps, so a
//! renamed one is followed; a deleted one is made again. A finished video always has somewhere to go, and the page tells
//! the user what changed (`check_folders`).
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

/// One thing to tell the user about a folder: "moved" (renamed or moved, `now` is its place), "remade" (it was gone, so
/// it's there again, empty), "gone" (its drive isn't there, say) or "elsewhere" (a finished file was saved in `now`).
#[derive(Serialize, Clone, PartialEq, Debug)]
pub struct News {
    kind: &'static str,
    was: String,
    now: Option<String>,
}

#[derive(Default)]
struct Seen {
    /// Each folder's number, by the path it had when it was last there.
    numbers: HashMap<PathBuf, u64>,
    /// What the user was last told about a folder that isn't where it was, so it's said once.
    told: HashMap<PathBuf, News>,
    news: Vec<News>,
}

static SEEN: LazyLock<Mutex<Seen>> = LazyLock::new(Default::default);

impl Seen {
    fn tell(&mut self, dir: &Path, kind: &'static str, now: Option<&Path>) {
        let text = |p: &Path| p.to_string_lossy().into_owned();
        let news = News { kind, was: text(dir), now: now.map(text) };
        if self.told.insert(dir.to_path_buf(), news.clone()).as_ref() != Some(&news) {
            self.news.push(news);
        }
    }
}

/// Where `dir` is now, ready to save in: there still, followed to its new name or place on the same drive, or made again.
/// None when it can't be.
pub(crate) fn ready(dir: &Path) -> Option<PathBuf> {
    let mut seen = SEEN.lock().unwrap_or_else(|e| e.into_inner());
    if !dir.is_dir() {
        if let Some(now) = seen.numbers.get(dir).and_then(|&n| place_of(dir, n)) {
            seen.tell(dir, "moved", Some(&now));
            return Some(now);
        }
        if std::fs::create_dir_all(dir).is_err() {
            seen.tell(dir, "gone", None);
            return None;
        }
        seen.tell(dir, "remade", Some(dir));
    } else {
        seen.told.remove(dir);
    }
    if let Some(n) = number(dir) {
        seen.numbers.insert(dir.to_path_buf(), n);
    }
    Some(dir.to_path_buf())
}

/// The number `ready` saw `dir` with, to keep in the settings; `know` puts it back after a restart.
pub(crate) fn number_of(dir: &Path) -> Option<u64> {
    SEEN.lock().unwrap_or_else(|e| e.into_inner()).numbers.get(dir).copied()
}

pub(crate) fn know(dir: &Path, number: u64) {
    SEEN.lock().unwrap_or_else(|e| e.into_inner()).numbers.entry(dir.to_path_buf()).or_insert(number);
}

/// A finished file that couldn't go in `dir` is in `now` instead.
pub(crate) fn saved_elsewhere(dir: &Path, now: &Path) {
    SEEN.lock().unwrap_or_else(|e| e.into_inner()).tell(dir, "elsewhere", Some(now));
}

/// What changed since the page last asked.
pub(crate) fn take_news() -> Vec<News> {
    std::mem::take(&mut SEEN.lock().unwrap_or_else(|e| e.into_inner()).news)
}

#[cfg(windows)]
fn open_folder(dir: &Path) -> Option<std::fs::File> {
    use std::os::windows::fs::OpenOptionsExt;
    use windows_sys::Win32::Storage::FileSystem::{FILE_FLAG_BACKUP_SEMANTICS, FILE_READ_ATTRIBUTES};
    // Only a look at it: nobody else is kept from using, renaming or deleting it.
    std::fs::OpenOptions::new().access_mode(FILE_READ_ATTRIBUTES).share_mode(7).custom_flags(FILE_FLAG_BACKUP_SEMANTICS).open(dir).ok()
}

/// The number Windows keeps for this folder whatever it's called (on its drive).
#[cfg(windows)]
fn number(dir: &Path) -> Option<u64> {
    use std::os::windows::io::AsRawHandle;
    use windows_sys::Win32::Storage::FileSystem::{BY_HANDLE_FILE_INFORMATION, GetFileInformationByHandle};
    let folder = open_folder(dir)?;
    // SAFETY: a plain struct of numbers that Windows fills in, and a handle open until the end of this function.
    let (ok, info) = unsafe {
        let mut info: BY_HANDLE_FILE_INFORMATION = std::mem::zeroed();
        (GetFileInformationByHandle(folder.as_raw_handle(), &mut info), info)
    };
    (ok != 0).then_some((u64::from(info.nFileIndexHigh) << 32) | u64::from(info.nFileIndexLow)).filter(|&n| n != 0)
}

/// Where the folder with this number is now, on the drive `was` is on; None when it's deleted (the Recycle Bin too).
#[cfg(windows)]
fn place_of(was: &Path, number: u64) -> Option<PathBuf> {
    use std::os::windows::io::{AsRawHandle, FromRawHandle};
    use windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE;
    use windows_sys::Win32::Storage::FileSystem::{
        FILE_FLAG_BACKUP_SEMANTICS, FILE_ID_DESCRIPTOR, FILE_ID_DESCRIPTOR_0, FILE_READ_ATTRIBUTES, FileIdType, GetFinalPathNameByHandleW, OpenFileById,
    };
    let drive = open_folder(was.ancestors().last()?)?;
    let id = FILE_ID_DESCRIPTOR { dwSize: size_of::<FILE_ID_DESCRIPTOR>() as u32, Type: FileIdType, Anonymous: FILE_ID_DESCRIPTOR_0 { FileId: number as i64 } };
    let mut name = [0u16; 1024];
    // SAFETY: the drive's handle and `id` live through the call; the handle it returns is owned by `folder`, which closes it.
    let (folder, length) = unsafe {
        let handle = OpenFileById(drive.as_raw_handle(), &id, FILE_READ_ATTRIBUTES, 7, std::ptr::null(), FILE_FLAG_BACKUP_SEMANTICS);
        if handle == INVALID_HANDLE_VALUE {
            return None;
        }
        let folder = std::fs::File::from_raw_handle(handle);
        (folder, GetFinalPathNameByHandleW(handle, name.as_mut_ptr(), name.len() as u32, 0) as usize)
    };
    // A number can be given to a new file once its folder is gone.
    if !folder.metadata().ok()?.is_dir() || length == 0 || length >= name.len() {
        return None;
    }
    let path = String::from_utf16(&name[..length]).ok()?;
    let path = path.strip_prefix(r"\\?\UNC\").map(|p| format!(r"\\{p}")).unwrap_or_else(|| path.trim_start_matches(r"\\?\").to_string());
    (!path.to_ascii_lowercase().contains(r"\$recycle.bin\")).then(|| PathBuf::from(path)).filter(|p| p.is_dir())
}

#[cfg(not(windows))]
fn number(_: &Path) -> Option<u64> {
    None
}

#[cfg(not(windows))]
fn place_of(_: &Path, _: u64) -> Option<PathBuf> {
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[cfg(windows)]
    #[test]
    fn a_renamed_save_folder_is_followed_and_a_deleted_one_made_again() {
        let root = std::env::temp_dir().join(format!("craftora-folders-{}", std::process::id()));
        let (old, new) = (root.join("Clips"), root.join("sub").join("My clips"));
        std::fs::create_dir_all(&old).unwrap();
        std::fs::create_dir_all(root.join("sub")).unwrap();
        let ours = || take_news().into_iter().filter(|n| n.was.contains("craftora-folders-")).map(|n| n.kind).collect::<Vec<_>>();
        assert_eq!(ready(&old), Some(old.clone()));
        std::fs::rename(&old, &new).unwrap();
        // Followed, as often as asked, and said once.
        for _ in 0..2 {
            let now = ready(&old).unwrap();
            assert_eq!(std::fs::canonicalize(now).unwrap(), std::fs::canonicalize(&new).unwrap());
        }
        assert_eq!(ours(), ["moved"]);
        // Deleted: made again where it was.
        std::fs::remove_dir(&new).unwrap();
        assert_eq!(ready(&old), Some(old.clone()));
        assert!(old.is_dir());
        assert_eq!(ours(), ["remade"]);
        // Nowhere to make it: said, and nothing breaks.
        std::fs::write(root.join("file"), b"x").unwrap();
        assert_eq!(ready(&root.join("file").join("in")), None);
        assert_eq!(ours(), ["gone"]);
        std::fs::remove_dir_all(&root).unwrap();
    }
}
