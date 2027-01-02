//! Pack a project with every file of this PC it uses into one `.craftora` file, to carry it to another PC, and open one
//! there (owner 2026-12-18; Image editor pictures and videos alike). A pack is a zip with its files stored as they are
//! (photos and videos are already compressed): `project.json`, the saved project with each packed file's path replaced by
//! `craftora-pack:` and its place in the pack, and `files/<n>/<file name>`. Opening one puts its files in the save
//! folder's `Unpacked projects\<project name>` and saves the project with their new paths; links stay links. The LUTs its
//! filters use (lut.rs) go along as `luts/<id>.cube` and join the other PC's own, and so do the user's own fonts its texts
//! use (fonts.rs), as `fonts/<name>.ttf`.

use std::collections::{BTreeMap, HashMap};
use std::fs::File;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;
use serde_json::{Map, Value};
use tauri::AppHandle;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const PROJECT: &str = "project.json";
/// A packed file's path in `project.json`: this, then its place in the pack.
const IN_PACK: &str = "craftora-pack:";
/// No saved project is bigger (store.rs saves no more).
const MAX_PROJECT: u64 = crate::store::MAX_FILE_BYTES as u64;
const NOT_A_PACK: &str = "That isn't a packed Craftora project, or it's damaged.";

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Packed {
    files: usize,
    /// Files the project uses that aren't on this PC any more: not in the pack.
    missing: usize,
    bytes: u64,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Unpacked {
    id: String,
    name: String,
    folder: String,
    files: usize,
}

/// Where the project's videos, sounds and pictures are: each media item's `source`, and its `original` (the photo before
/// a cut-out).
fn sources(saved: &mut Value) -> impl Iterator<Item = &mut Map<String, Value>> {
    saved
        .pointer_mut("/project/media")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
        .filter_map(Value::as_object_mut)
        .flat_map(|m| m.iter_mut().filter(|(k, _)| *k == "source" || *k == "original").map(|(_, v)| v))
        .filter_map(Value::as_object_mut)
}

/// The ones on this PC.
fn local_sources(saved: &mut Value) -> impl Iterator<Item = &mut Map<String, Value>> {
    sources(saved).filter(|s| s.get("local").and_then(Value::as_bool) == Some(true))
}

/// The LUTs the project's filters use: each one's id and name, once.
fn luts(saved: &Value) -> BTreeMap<String, String> {
    let clips = saved.pointer("/project/clips").and_then(Value::as_array).into_iter().flatten();
    clips.filter_map(|c| crate::lut::named(c.get("look")?.as_str()?)).map(|(id, name)| (id.to_string(), name.to_string())).collect()
}

/// Packs the saved project `id` into `dest`.
/// Calls `each` with every font a text in the project names.
fn each_font(saved: &mut Value, each: &mut impl FnMut(&mut String)) {
    match saved {
        Value::Object(all) => {
            for (key, value) in all {
                match value {
                    Value::String(font) if key == "font" => each(font),
                    _ => each_font(value, each),
                }
            }
        }
        Value::Array(all) => all.iter_mut().for_each(|value| each_font(value, each)),
        _ => {}
    }
}

#[tauri::command]
pub async fn pack_project(app: AppHandle, id: String, dest: String) -> Result<Packed, String> {
    let project = crate::store::project_path(&app, &id)?;
    let lut_dir = crate::lut::dir(&app)?;
    let font_dir = crate::fonts::own_dir().ok_or("Craftora's fonts folder isn't ready yet. Try again.")?;
    tauri::async_runtime::spawn_blocking(move || pack(&project, Path::new(&dest), &lut_dir, &font_dir)).await.map_err(|e| e.to_string())?
}

/// Opens the pack at `path` as a new saved project `id`.
#[tauri::command]
pub async fn unpack_project(app: AppHandle, path: String, id: String) -> Result<Unpacked, String> {
    let target = crate::store::project_path(&app, &id)?;
    let root = crate::jobs::output_dir(&app)?.join("Unpacked projects");
    let lut_dir = crate::lut::dir(&app)?;
    let font_dir = crate::fonts::own_dir().ok_or("Craftora's fonts folder isn't ready yet. Try again.")?;
    tauri::async_runtime::spawn_blocking(move || unpack(Path::new(&path), &root, &target, &id, &lut_dir, &font_dir)).await.map_err(|e| e.to_string())?
}

fn pack(project: &Path, dest: &Path, lut_dir: &Path, font_dir: &Path) -> Result<Packed, String> {
    if !dest.extension().is_some_and(|e| e.eq_ignore_ascii_case("craftora")) {
        return Err("The packed project's name has to end in .craftora. Pick a name again.".into());
    }
    let text = std::fs::read_to_string(project).map_err(|_| "It isn't saved yet: add something to it first.".to_string())?;
    let mut saved: Value = serde_json::from_str(&text).map_err(|_| "Its file is damaged, so it can't be packed.".to_string())?;
    // Each file once, however many media items use it.
    let mut files: Vec<(PathBuf, String)> = Vec::new();
    let mut index: HashMap<PathBuf, usize> = HashMap::new();
    let mut missing = 0;
    for source in local_sources(&mut saved) {
        let Some(file) = source.get("url").and_then(Value::as_str).map(PathBuf::from) else { continue };
        if !file.is_file() {
            missing += 1;
            continue;
        }
        let k = *index.entry(file.clone()).or_insert_with(|| {
            let name = file.file_name().map_or_else(|| "file".into(), |n| n.to_string_lossy().into_owned());
            files.push((file.clone(), format!("files/{}/{name}", files.len() + 1)));
            files.len() - 1
        });
        source.insert("url".into(), Value::String(format!("{IN_PACK}{}", files[k].1)));
        // This PC's addresses for the file: made again where it's opened (App `reconnect`).
        source.insert("previewUrl".into(), Value::String(String::new()));
        source.remove("previewAudioUrl");
        if !source.get("thumbnail").and_then(Value::as_str).is_some_and(|t| t.starts_with("data:")) {
            source.remove("thumbnail");
        }
    }
    let mut lut_files: Vec<(PathBuf, String)> = Vec::new();
    for id in luts(&saved).into_keys() {
        match crate::lut::file(lut_dir, &id) {
            Some(file) => lut_files.push((file, format!("luts/{id}.cube"))),
            None => missing += 1,
        }
    }
    let mut font_files: BTreeMap<String, PathBuf> = BTreeMap::new();
    each_font(&mut saved, &mut |font| {
        if let Some((family, file)) = crate::fonts::own_file(font_dir, font) {
            font_files.insert(format!("fonts/{family}.ttf"), file);
        }
    });
    let part = dest.with_extension("craftora-part");
    let written = (|| -> Result<(), String> {
        let fail = |e: &dyn std::fmt::Display| format!("Couldn't write the pack: {e}");
        let mut zip = ZipWriter::new(File::create(&part).map_err(|e| fail(&e))?);
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        zip.start_file(PROJECT, stored).map_err(|e| fail(&e))?;
        zip.write_all(saved.to_string().as_bytes()).map_err(|e| fail(&e))?;
        for (file, at) in files.iter().chain(&lut_files).map(|(file, at)| (file, at)).chain(font_files.iter().map(|(at, file)| (file, at))) {
            let mut from = File::open(file).map_err(|e| format!("Couldn't read {}: {e}", file.display()))?;
            let big = from.metadata().map_err(|e| fail(&e))?.len() >= u64::from(u32::MAX);
            zip.start_file(at.as_str(), stored.large_file(big)).map_err(|e| fail(&e))?;
            io::copy(&mut from, &mut zip).map_err(|e| fail(&e))?;
        }
        zip.finish().map_err(|e| fail(&e))?;
        std::fs::rename(&part, dest).map_err(|e| fail(&e))
    })();
    if written.is_err() {
        let _ = std::fs::remove_file(&part);
    }
    written?;
    let bytes = std::fs::metadata(dest).map(|m| m.len()).unwrap_or(0);
    Ok(Packed { files: files.len(), missing, bytes })
}

fn unpack(pack: &Path, root: &Path, target: &Path, id: &str, lut_dir: &Path, font_dir: &Path) -> Result<Unpacked, String> {
    let mut zip = ZipArchive::new(File::open(pack).map_err(|e| format!("Couldn't open the file: {e}"))?).map_err(|_| NOT_A_PACK.to_string())?;
    let mut saved: Value = {
        let entry = zip.by_name(PROJECT).map_err(|_| NOT_A_PACK.to_string())?;
        if entry.size() > MAX_PROJECT {
            return Err(NOT_A_PACK.into());
        }
        let mut text = String::new();
        entry.take(MAX_PROJECT).read_to_string(&mut text).map_err(|_| NOT_A_PACK.to_string())?;
        serde_json::from_str(&text).map_err(|_| NOT_A_PACK.to_string())?
    };
    if saved.pointer("/project/media").and_then(Value::as_array).is_none() {
        return Err(NOT_A_PACK.into());
    }
    for source in sources(&mut saved) {
        // On another computer (`\\name\share`), so not in the pack: Windows logs in to any computer a path names just by
        // looking for the file, and a stranger's pack could name theirs. Its name stays, to find the file by.
        if let Some(Value::String(url)) = source.get_mut("url")
            && url.starts_with(['\\', '/'])
        {
            *url = url.rsplit(['\\', '/']).next().unwrap_or_default().to_string();
        }
    }
    let name = saved.get("name").and_then(Value::as_str).filter(|n| !n.trim().is_empty()).unwrap_or("Project").to_string();
    let folder = free_path(root, &safe_name(&name));
    std::fs::create_dir_all(&folder).map_err(|e| format!("Couldn't make {}: {e}", folder.display()))?;
    let placed = (|| -> Result<usize, String> {
        let mut placed: HashMap<String, PathBuf> = HashMap::new();
        for source in local_sources(&mut saved) {
            let Some(at) = source.get("url").and_then(Value::as_str).and_then(|u| u.strip_prefix(IN_PACK)).map(str::to_string) else { continue };
            let file = match placed.get(&at) {
                Some(file) => file.clone(),
                None => {
                    let mut entry = zip.by_name(&at).map_err(|_| NOT_A_PACK.to_string())?;
                    // Its file name alone, made safe: nothing lands outside the folder whatever the pack says.
                    let file_name = entry.enclosed_name().and_then(|p| p.file_name().map(|n| n.to_string_lossy().into_owned())).ok_or_else(|| NOT_A_PACK.to_string())?;
                    let out = free_path(&folder, &media_name(&file_name));
                    let mut to = File::create(&out).map_err(|e| format!("Couldn't save {}: {e}", out.display()))?;
                    io::copy(&mut entry, &mut to).map_err(|e| format!("Couldn't save {}: {e}", out.display()))?;
                    placed.insert(at, out.clone());
                    out
                }
            };
            source.insert("url".into(), Value::String(file.to_string_lossy().into_owned()));
        }
        Ok(placed.len())
    })();
    let files = match placed {
        Ok(n) => n,
        Err(e) => {
            // Made just now (a free name), so nothing else is in it.
            let _ = std::fs::remove_dir_all(&folder);
            return Err(e);
        }
    };
    for (id, name) in luts(&saved) {
        // One the pack doesn't hold, or a damaged one: the export says which LUT is missing.
        let mut text = String::new();
        if let Ok(entry) = zip.by_name(&format!("luts/{id}.cube"))
            && entry.take(MAX_PROJECT).read_to_string(&mut text).is_ok()
        {
            let _ = crate::lut::add(lut_dir, &text, &name);
        }
    }
    // A font of that name but not the same one may be here already: the pack's gets another name, and the texts with it.
    let mut fonts: HashMap<String, String> = HashMap::new();
    each_font(&mut saved, &mut |font| {
        if !fonts.contains_key(font) {
            let mut bytes = Vec::new();
            let there = crate::fonts::own_name(font).and_then(|family| {
                zip.by_name(&format!("fonts/{family}.ttf")).ok()?.take(crate::fonts::MAX_OWN + 1).read_to_end(&mut bytes).ok()?;
                crate::fonts::add_bytes(font_dir, family, &bytes).ok()
            });
            fonts.insert(font.clone(), there.unwrap_or_else(|| font.clone()));
        }
        *font = fonts[font.as_str()].clone();
    });
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0.0, |d| d.as_millis() as f64);
    saved["id"] = Value::String(id.to_string());
    saved["savedAt"] = now.into();
    crate::store::write_json(target, &saved.to_string()).inspect_err(|_| {
        // No project uses its files.
        let _ = std::fs::remove_dir_all(&folder);
    })?;
    Ok(Unpacked { id: id.to_string(), name, folder: folder.to_string_lossy().into_owned(), files })
}

/// The kinds of file a project is made of (engine.ts `MEDIA_EXTENSIONS`, `IMAGE_EXTENSIONS`, and others FFmpeg reads).
const MEDIA: [&str; 39] = [
    "mp4", "mkv", "webm", "mov", "avi", "m4v", "wmv", "flv", "ts", "mts", "m2ts", "mpg", "mpeg", "3gp", "ogv", "vob", "mxf", "mp3", "wav", "flac", "m4a", "aac",
    "ogg", "opus", "wma", "aif", "aiff", "png", "jpg", "jpeg", "jfif", "webp", "bmp", "gif", "avif", "tif", "tiff", "ico", "heic",
];

/// What a file from a pack is called here. Any other kind (a program, a shortcut) gets an ending Windows doesn't open:
/// the pack may come from a stranger.
fn media_name(name: &str) -> String {
    let name = safe_name(name);
    let known = Path::new(&name).extension().and_then(|e| e.to_str()).is_some_and(|e| MEDIA.contains(&e.to_ascii_lowercase().as_str()));
    if known { name } else { format!("{name}.media") }
}

/// A name Windows takes for a file or folder: no `<>:"/\|?*` or control characters, no trailing dots or spaces, not a
/// device name (CON, NUL, COM1…), at most 100 characters (the extension kept).
fn safe_name(name: &str) -> String {
    let clean: String = name.chars().map(|c| if c.is_control() || r#"<>:"/\|?*"#.contains(c) { '_' } else { c }).collect();
    let clean = clean.trim().trim_end_matches(['.', ' ']).to_string();
    let (stem, ext) = split_ext(&clean);
    let stem: String = stem.chars().take(100 - ext.len()).collect();
    // Cut right after a space: Windows makes the folder without it, and then nothing can be saved in "name \".
    let stem = stem.trim_end_matches(['.', ' ']);
    let device = ["CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9"]
        .contains(&stem.to_ascii_uppercase().as_str());
    match (stem.is_empty(), device) {
        (true, _) => format!("file{ext}"),
        (_, true) => format!("_{stem}{ext}"),
        _ => format!("{stem}{ext}"),
    }
}

/// `dir\name`, or `name (2)`, `name (3)`… when that's taken (before the extension).
fn free_path(dir: &Path, name: &str) -> PathBuf {
    let (stem, ext) = split_ext(name);
    (1..)
        .map(|n| dir.join(if n == 1 { name.to_string() } else { format!("{stem} ({n}){ext}") }))
        .find(|p| !p.exists())
        .expect("a free name")
}

/// `photo` and `.png`; no extension unless it's a short run of letters and digits ("v1.2 final" has none).
fn split_ext(name: &str) -> (&str, &str) {
    match name.rfind('.') {
        Some(dot) if dot > 0 && name.len() - dot <= 6 && name[dot + 1..].chars().all(|c| c.is_ascii_alphanumeric()) => name.split_at(dot),
        _ => (name, ""),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn dir(name: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("craftora-pack-test-{name}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn a_pack_carries_the_files_and_opens_with_new_paths() {
        let d = dir("round");
        let photo = d.join("made-up photo.png");
        std::fs::write(&photo, b"made-up photo").unwrap();
        let cut = d.join("cut.png");
        std::fs::write(&cut, b"made-up cut-out").unwrap();
        let p = |s: &Path| s.to_string_lossy().replace('\\', "\\\\");
        let (here, there) = (crate::lut::test_dir("pack-from"), crate::lut::test_dir("pack-to"));
        let added = crate::lut::add(&here, "LUT_1D_SIZE 2\n1 1 1\n0 0 0\n", "Made up").unwrap();
        let lut = serde_json::to_value(&added).unwrap()["id"].as_str().unwrap().to_string();
        // The font of the user's own that a text uses goes along; the other PC has another one of that name.
        let own = crate::fonts::add_bytes(&here, "Made-up Hand", b"OTTO ours").unwrap();
        crate::fonts::add_bytes(&there, "Made-up Hand", b"OTTO theirs").unwrap();
        let saved = format!(
            r#"{{"id":"old","name":"Trip: day 1","savedAt":1,"version":1,"project":{{"media":[
                {{"id":"a","source":{{"url":"{cut}","local":true,"previewUrl":"http://asset.localhost/x","thumbnail":"http://asset.localhost/x"}},"original":{{"url":"{photo}","local":true}}}},
                {{"id":"b","source":{{"url":"{photo}","local":true,"thumbnail":"data:image/jpeg;base64,AA"}}}},
                {{"id":"c","source":{{"url":"https://example.com/v","local":false}}}},
                {{"id":"d","source":{{"url":"{gone}","local":true}}}}
            ],"clips":[{{"look":"lut:{lut}:Made up"}},{{"look":"lut:{lut}:Made up"}},{{"look":"lut:0123456789abcdef:Gone"}},{{"look":"bw","font":"{own}"}},{{"font":"pc:400:Gone"}}]}}}}"#,
            lut = lut,
            cut = p(&cut),
            photo = p(&photo),
            gone = p(&d.join("gone.mp4")),
        );
        let project = d.join("old.json");
        std::fs::write(&project, saved).unwrap();
        let pack_file = d.join("Trip.craftora");
        assert!(pack(&project, &photo, &here, &here).is_err() && std::fs::read(&photo).unwrap() == b"made-up photo");
        let packed = pack(&project, &pack_file, &here, &here).unwrap();
        // The photo once, though two items use it; the gone file and the gone LUT counted, not packed.
        assert_eq!((packed.files, packed.missing), (2, 2));
        assert!(!d.join("Trip.craftora-part").exists());

        let root = d.join("Unpacked projects");
        let target = d.join("new.json");
        let opened = unpack(&pack_file, &root, &target, "new", &there, &there).unwrap();
        assert_eq!(std::fs::read(crate::lut::file(&there, &lut).unwrap()).unwrap(), std::fs::read(crate::lut::file(&here, &lut).unwrap()).unwrap());
        assert_eq!((opened.name.as_str(), opened.files), ("Trip: day 1", 2));
        assert_eq!(Path::new(&opened.folder), root.join("Trip_ day 1"));
        let back: Value = serde_json::from_str(&std::fs::read_to_string(&target).unwrap()).unwrap();
        assert_eq!(back["id"], "new");
        let font = |clip: usize| back["project"]["clips"][clip]["font"].as_str().unwrap();
        assert_eq!((font(3), font(4)), ("pc:400:Made-up Hand 2", "pc:400:Gone"));
        assert_eq!(std::fs::read(crate::fonts::own_file(&there, font(3)).unwrap().1).unwrap(), b"OTTO ours");
        let url = |m: usize, key: &str| back["project"]["media"][m][key]["url"].as_str().unwrap().to_string();
        assert_eq!(std::fs::read(url(0, "source")).unwrap(), b"made-up cut-out");
        assert_eq!(std::fs::read(url(0, "original")).unwrap(), b"made-up photo");
        assert_eq!(url(0, "original"), url(1, "source"));
        assert!(url(0, "original").starts_with(&opened.folder));
        assert_eq!(url(2, "source"), "https://example.com/v");
        // This PC's addresses are gone; a picture kept as data stays.
        assert_eq!(back["project"]["media"][0]["source"]["previewUrl"], "");
        assert!(back["project"]["media"][0]["source"].get("thumbnail").is_none());
        assert_eq!(back["project"]["media"][1]["source"]["thumbnail"], "data:image/jpeg;base64,AA");

        // Opened twice: a second folder, never mixed with the first.
        let again = unpack(&pack_file, &root, &d.join("new2.json"), "new2", &there, &there).unwrap();
        assert_eq!(Path::new(&again.folder), root.join("Trip_ day 1 (2)"));
        let _ = std::fs::remove_dir_all(&d);
    }

    /// A video over 4 GB (zip64): about 13 GB of disk for a moment. `cargo test --lib pack -- --ignored` (set TMP to a
    /// roomy drive).
    #[test]
    #[ignore]
    fn a_file_over_4_gb_packs_and_opens() {
        use std::io::{Seek, SeekFrom};
        let d = dir("big");
        let video = d.join("made-up big.mp4");
        let size = u64::from(u32::MAX) + 1_000_000;
        let mut f = File::create(&video).unwrap();
        f.set_len(size).unwrap();
        f.seek(SeekFrom::End(-8)).unwrap();
        f.write_all(b"made-up!").unwrap();
        drop(f);
        let project = d.join("old.json");
        std::fs::write(&project, format!(r#"{{"name":"Big","project":{{"media":[{{"source":{{"url":"{}","local":true}}}}]}}}}"#, video.to_string_lossy().replace('\\', "\\\\"))).unwrap();
        let pack_file = d.join("Big.craftora");
        assert_eq!(pack(&project, &pack_file, &d, &d).unwrap().files, 1);
        std::fs::remove_file(&video).unwrap();
        let opened = unpack(&pack_file, &d.join("out"), &d.join("new.json"), "new", &d, &d).unwrap();
        let back = Path::new(&opened.folder).join("made-up big.mp4");
        let mut f = File::open(&back).unwrap();
        assert_eq!(f.metadata().unwrap().len(), size);
        f.seek(SeekFrom::End(-8)).unwrap();
        let mut tail = [0u8; 8];
        f.read_exact(&mut tail).unwrap();
        assert_eq!(&tail, b"made-up!");
        drop(f);
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn a_pack_cannot_put_files_outside_its_folder() {
        let d = dir("evil");
        let pack_file = d.join("evil.craftora");
        let mut zip = ZipWriter::new(File::create(&pack_file).unwrap());
        let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored);
        zip.start_file(PROJECT, stored).unwrap();
        zip.write_all(br#"{"name":"x","project":{"media":[{"source":{"url":"craftora-pack:../../evil.txt","local":true}}]}}"#).unwrap();
        zip.start_file("../../evil.txt", stored).unwrap();
        zip.write_all(b"nope").unwrap();
        zip.finish().unwrap();
        let root = d.join("out");
        assert!(unpack(&pack_file, &root, &d.join("p.json"), "p", &d, &d).is_err());
        assert!(!d.join("evil.txt").exists() && !root.join("x").exists() && !d.join("p.json").exists());
        // Files on another computer are never looked for, and a program can't be started from the folder.
        let pack_file = d.join("sly.craftora");
        let mut zip = ZipWriter::new(File::create(&pack_file).unwrap());
        zip.start_file(PROJECT, stored).unwrap();
        zip.write_all(br#"{"name":"y","project":{"media":[{"source":{"url":"\\\\made-up.example\\share\\a.mp4","local":1},"original":{"url":"//made-up.example/share/b.png","local":true}},{"source":{"url":"craftora-pack:files/1/Film.mp4.exe","local":true}},{"source":{"url":"craftora-pack:files/2/Film.MP4","local":true}},{"source":{"url":"https://example.com/v"}},{"source":{"url":"C:\\Made up\\c.mp4","local":true}}]}}"#).unwrap();
        for at in ["files/1/Film.mp4.exe", "files/2/Film.MP4"] {
            zip.start_file(at, stored).unwrap();
            zip.write_all(b"made-up").unwrap();
        }
        zip.finish().unwrap();
        let opened = unpack(&pack_file, &root, &d.join("s.json"), "s", &d, &d).unwrap();
        let back: Value = serde_json::from_str(&std::fs::read_to_string(d.join("s.json")).unwrap()).unwrap();
        let url = |at: &str| back["project"]["media"].pointer(at).unwrap().as_str().unwrap().to_string();
        assert_eq!((url("/0/source/url").as_str(), url("/0/original/url").as_str()), ("a.mp4", "b.png"));
        assert_eq!(Path::new(&url("/1/source/url")), Path::new(&opened.folder).join("Film.mp4.exe.media"));
        assert_eq!(Path::new(&url("/2/source/url")), Path::new(&opened.folder).join("Film.MP4"));
        assert_eq!((url("/3/source/url").as_str(), url("/4/source/url").as_str()), ("https://example.com/v", "C:\\Made up\\c.mp4"));
        // Not a pack at all.
        std::fs::write(d.join("not.craftora"), b"hello").unwrap();
        assert_eq!(unpack(&d.join("not.craftora"), &root, &d.join("q.json"), "q", &d, &d).err().as_deref(), Some(NOT_A_PACK));
        assert_eq!(safe_name("CON.txt"), "_CON.txt");
        assert_eq!(safe_name("a/b:c?.png"), "a_b_c_.png");
        assert_eq!(safe_name(&format!("{} and more words", "a".repeat(99))), "a".repeat(99));
        assert_eq!(safe_name(" . "), "file");
        assert_eq!(free_path(&d, "v1.2 final"), d.join("v1.2 final"));
        std::fs::create_dir_all(d.join("v1.2 final")).unwrap();
        assert_eq!(free_path(&d, "v1.2 final"), d.join("v1.2 final (2)"));
        let _ = std::fs::remove_dir_all(&d);
    }
}
