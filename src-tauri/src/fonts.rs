//! The text font library: free fonts from Google's collection (OFL or Apache licensed), downloaded the first time one is
//! picked and kept in the app's data folder; the text styles' fonts ship with Craftora (`fonts`). The preview loads their bytes (`font_file`); the export draws with the same
//! file (project.rs `font_path`). Also the fonts installed on this PC (`pc_fonts`), which the page draws by name, and font
//! files the user adds (`add_font`), which it draws from their bytes.

use std::path::{Path, PathBuf};
use std::sync::OnceLock;

use tauri::ipc::Response;
use tauri::{AppHandle, Manager};

/// The only place fonts come from; the editor names a file in it (model.ts `TEXT_FONTS`).
const SOURCE: &str = "https://raw.githubusercontent.com/google/fonts/main/";
/// Bigger than any font in the library: anything larger isn't one.
const MAX_BYTES: usize = 5_000_000;

static DIR: OnceLock<PathBuf> = OnceLock::new();
/// The fonts that ship with Craftora.
static SHIPPED: OnceLock<PathBuf> = OnceLock::new();

/// Remembers the fonts folders, at start-up.
pub(crate) fn init(app: &AppHandle) {
    if let Ok(resources) = app.path().resource_dir() {
        let _ = SHIPPED.set(resources.join("fonts"));
    }
    if let Ok(data) = app.path().app_data_dir() {
        let _ = DIR.set(data.join("fonts"));
    }
}

/// A library font's file on this PC, if it's there (`id` checked).
pub(crate) fn installed(id: &str) -> Option<PathBuf> {
    if !valid_id(id) {
        return None;
    }
    [&SHIPPED, &DIR].into_iter().filter_map(OnceLock::get).map(|dir| dir.join(format!("{id}.ttf"))).find(|file| file.is_file())
}

fn valid_id(id: &str) -> bool {
    !id.is_empty() && id.len() <= 40 && id.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '-')
}

/// `ofl/<family>/<File>.ttf` (or `apache/…`): nothing but letters, digits, `-` and `_` in the names, and a variable
/// font's axes in brackets (`Inter[opsz,wght].ttf`).
fn valid_path(path: &str) -> bool {
    let parts: Vec<&str> = path.split('/').collect();
    let named = |s: &str, extra: &[char]| !s.is_empty() && s.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(&c));
    parts.len() == 3
        && ["ofl", "apache"].contains(&parts[0])
        && named(parts[1], &[])
        && parts[2].strip_suffix(".ttf").is_some_and(|stem| named(stem, &['-', '_', '[', ']', ',']))
}

/// TrueType or OpenType.
fn is_font(bytes: &[u8]) -> bool {
    bytes.starts_with(&[0, 1, 0, 0]) || bytes.starts_with(b"true") || bytes.starts_with(b"OTTO")
}

/// A library font's bytes, downloading it the first time (through the proxy, like every connection).
#[tauri::command]
pub async fn font_file(id: String, path: String) -> Result<Response, String> {
    if !valid_id(&id) || !valid_path(&path) {
        return Err("That isn't a font from Craftora's library.".into());
    }
    let dir = DIR.get().ok_or("Craftora can't find its data folder.")?;
    let file = dir.join(format!("{id}.ttf"));
    if let Some(bytes) = installed(&id).and_then(|there| std::fs::read(there).ok())
        && is_font(&bytes)
    {
        return Ok(Response::new(bytes));
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("Couldn't make a folder for fonts: {e}"))?;
    let client = crate::privacy::client_builder().build().map_err(|e| e.to_string())?;
    let response = client.get(format!("{SOURCE}{}", path.replace('[', "%5B").replace(']', "%5D").replace(',', "%2C"))).send().await.map_err(|e| format!("Couldn't download the font: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("Couldn't download the font: its server answered {}.", response.status()));
    }
    if response.content_length().is_some_and(|n| n as usize > MAX_BYTES) {
        return Err("That font is too big.".into());
    }
    let bytes = response.bytes().await.map_err(|e| format!("The font stopped downloading: {e}"))?;
    if bytes.len() > MAX_BYTES || !is_font(&bytes) {
        return Err("The font didn't download properly. Try again.".into());
    }
    let part = dir.join(format!("{id}.part"));
    std::fs::write(&part, &bytes).map_err(|e| format!("Couldn't save the font: {e}"))?;
    std::fs::rename(&part, &file).map_err(|e| format!("Couldn't save the font: {e}"))?;
    Ok(Response::new(bytes.to_vec()))
}

/// A font family installed on this PC, as the text font picker lists it. `weight` is the face text is drawn with: the
/// one nearest bold among the upright ones, as CSS picks it for bold text, so the page never fakes a bold. `video`: the
/// export can draw that face (FFmpeg opens a file whole: not a variable font, not a later face of a collection).
/// `symbol`: pictures instead of letters (Wingdings…), so the list can't write the name in it.
#[derive(Clone, serde::Serialize)]
pub struct PcFont {
    family: String,
    weight: i32,
    video: bool,
    symbol: bool,
    /// A file the user added, not one Windows has.
    own: bool,
    #[serde(skip)]
    file: PathBuf,
}

static PC_FONTS: OnceLock<Vec<PcFont>> = OnceLock::new();

/// The PC's font families, read once (fonts installed while Craftora runs show after a restart).
fn pc_list() -> &'static [PcFont] {
    PC_FONTS.get_or_init(|| {
        #[cfg(windows)]
        let mut list = system_fonts().unwrap_or_default();
        #[cfg(not(windows))]
        let mut list: Vec<PcFont> = Vec::new();
        list.sort_by_key(|f| f.family.to_lowercase());
        list.dedup_by(|a, b| a.family == b.family);
        list
    })
}

#[tauri::command]
pub async fn pc_fonts() -> Vec<PcFont> {
    tauri::async_runtime::spawn_blocking(|| own_fonts().into_iter().chain(pc_list().iter().cloned()).collect()).await.unwrap_or_default()
}

/// Bigger than Chinese, Japanese and Korean fonts, the largest there are.
pub(crate) const MAX_OWN: u64 = 60_000_000;
/// The one weight an added font has: its file is one face, drawn as it is.
const OWN_WEIGHT: i32 = 400;

pub(crate) fn own_dir() -> Option<PathBuf> {
    Some(DIR.get()?.join("own"))
}

/// The font files the user added, each called by its file's name.
fn own_fonts() -> Vec<PcFont> {
    own_dir().map_or_else(Vec::new, |dir| own_in(&dir))
}

fn own_in(dir: &Path) -> Vec<PcFont> {
    let mut list: Vec<PcFont> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.is_file() && p.extension().is_some_and(|e| e == "ttf"))
        .filter_map(|file| Some(PcFont { family: file.file_stem()?.to_str()?.to_string(), weight: OWN_WEIGHT, video: true, symbol: false, own: true, file }))
        .collect();
    list.sort_by_key(|f| f.family.to_lowercase());
    list
}

/// Keeps a copy of the font in `path`: called by its file's name, or "name 2" when another font has that one.
fn add_in(dir: &Path, path: &Path, taken: impl Fn(&str) -> bool) -> Result<PcFont, String> {
    if std::fs::metadata(path).map_err(|e| format!("Couldn't open the font: {e}"))?.len() > MAX_OWN {
        return Err("That font is too big for Craftora.".into());
    }
    let bytes = std::fs::read(path).map_err(|e| format!("Couldn't open the font: {e}"))?;
    keep(dir, &path.file_stem().unwrap_or_default().to_string_lossy(), &bytes, taken)
}

/// Keeps the font `bytes` in `dir`, called `name` unless another font is (`taken`: one of Windows').
fn keep(dir: &Path, name: &str, bytes: &[u8], taken: impl Fn(&str) -> bool) -> Result<PcFont, String> {
    if !is_font(bytes) {
        return Err("Craftora can't use that font file. It needs a .ttf or .otf one.".into());
    }
    std::fs::create_dir_all(dir).map_err(|e| format!("Couldn't make a folder for fonts: {e}"))?;
    // With its ending, or a name with a dot in it ("Neue 2.0") would lose what's after it.
    let stem = crate::jobs::safe_stem(&format!("{name}.ttf"));
    let font = |family: String, file| PcFont { family, weight: OWN_WEIGHT, video: true, symbol: false, own: true, file };
    for n in 1..1000 {
        let name = if n == 1 { stem.clone() } else { format!("{stem} {n}") };
        let file = dir.join(format!("{name}.ttf"));
        match std::fs::read(&file) {
            // Added before.
            Ok(there) if there == bytes => return Ok(font(name, file)),
            Ok(_) => continue,
            Err(_) if taken(&name) => continue,
            Err(_) => {}
        }
        let part = dir.join(format!("{name}.part"));
        std::fs::write(&part, bytes).and_then(|()| std::fs::rename(&part, &file)).map_err(|e| format!("Couldn't save the font: {e}"))?;
        return Ok(font(name, file));
    }
    Err("There are too many fonts with that name.".into())
}

fn on_this_pc(family: &str) -> bool {
    pc_list().iter().any(|f| f.family.eq_ignore_ascii_case(family))
}

/// The family of a font a project names that may be one of the user's own (pack.rs).
pub(crate) fn own_name(font: &str) -> Option<&str> {
    font.strip_prefix("pc:")?.strip_prefix(&format!("{OWN_WEIGHT}:"))
}

/// The user's own font a project names, in `dir`: its family and file.
pub(crate) fn own_file(dir: &Path, font: &str) -> Option<(String, PathBuf)> {
    let family = own_name(font)?;
    own_in(dir).into_iter().find(|f| f.family == family).map(|f| (f.family, f.file))
}

/// Keeps a font that came in a packed project; what projects call it here.
pub(crate) fn add_bytes(dir: &Path, family: &str, bytes: &[u8]) -> Result<String, String> {
    keep(dir, family, bytes, on_this_pc).map(|f| format!("pc:{OWN_WEIGHT}:{}", f.family))
}

/// Adds the font file at `path` (picked or dropped by the user).
#[tauri::command]
pub async fn add_font(path: String) -> Result<PcFont, String> {
    let dir = own_dir().ok_or("Craftora can't find its data folder.")?;
    tauri::async_runtime::spawn_blocking(move || add_in(&dir, Path::new(&path), on_this_pc)).await.map_err(|e| e.to_string())?
}

/// An added font's bytes; none when `family` isn't one (a font Windows has, or one taken away).
#[tauri::command]
pub async fn own_font(family: String) -> Result<Response, String> {
    match own_fonts().into_iter().find(|f| f.family == family) {
        Some(font) => std::fs::read(&font.file).map(Response::new).map_err(|e| format!("Couldn't open the font: {e}")),
        None => Ok(Response::new(Vec::new())),
    }
}

#[tauri::command]
pub async fn remove_font(family: String) -> Result<(), String> {
    let font = own_fonts().into_iter().find(|f| f.family == family).ok_or("That font isn't there any more.")?;
    std::fs::remove_file(&font.file).map_err(|e| format!("Couldn't take the font away: {e}"))
}

/// The file the export draws a PC font (`pc:<weight>:<family>`, model.ts `pcFontId`) with: the same face the page drew,
/// if the export can draw it.
pub(crate) fn pc_file(font: &str) -> Option<PathBuf> {
    let (weight, family) = font.strip_prefix("pc:")?.split_once(':')?;
    if let Some((_, file)) = own_dir().and_then(|dir| own_file(&dir, font)) {
        return Some(file);
    }
    pc_list().iter().find(|f| f.video && f.family == family && f.weight.to_string() == weight).map(|f| f.file.clone())
}

/// `weights`' pick for bold text by CSS's rule: the lightest from bold up, else the heaviest below.
fn nearest_bold(weights: impl Iterator<Item = i32> + Clone) -> Option<i32> {
    weights.clone().filter(|&w| w >= 700).min().or_else(|| weights.max())
}

#[cfg(windows)]
fn system_fonts() -> windows::core::Result<Vec<PcFont>> {
    use windows::core::{w, Interface, BOOL};
    use windows::Win32::Graphics::DirectWrite::*;
    unsafe {
        let factory: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
        let mut collection = None;
        factory.GetSystemFontCollection(&mut collection, false)?;
        let Some(collection) = collection else { return Ok(Vec::new()) };
        let mut list = Vec::new();
        for i in 0..collection.GetFontFamilyCount() {
            let Ok(family) = collection.GetFontFamily(i) else { continue };
            let names = family.GetFamilyNames()?;
            let (mut at, mut exists) = (0, BOOL(0));
            names.FindLocaleName(w!("en-us"), &mut at, &mut exists)?;
            let at = if exists.as_bool() { at } else { 0 };
            let mut name = vec![0u16; names.GetStringLength(at)? as usize + 1];
            names.GetString(at, &mut name)?;
            let family_name = String::from_utf16_lossy(&name[..name.len() - 1]);
            // Real faces only (DirectWrite also lists made-up bold and slanted ones), upright and normal width when it has them.
            let fonts: Vec<IDWriteFont> = (0..family.GetFontCount()).filter_map(|k| family.GetFont(k).ok()).filter(|f| f.GetSimulations() == DWRITE_FONT_SIMULATIONS_NONE).collect();
            let upright: Vec<&IDWriteFont> = fonts.iter().filter(|f| f.GetStyle() == DWRITE_FONT_STYLE_NORMAL).collect();
            let pool = if upright.is_empty() { fonts.iter().collect() } else { upright };
            let normal: Vec<&IDWriteFont> = pool.iter().copied().filter(|f| f.GetStretch() == DWRITE_FONT_STRETCH_NORMAL).collect();
            let pool = if normal.is_empty() { pool } else { normal };
            let Some(weight) = nearest_bold(pool.iter().map(|f| f.GetWeight().0)) else { continue };
            let Some(font) = pool.into_iter().find(|f| f.GetWeight().0 == weight) else { continue };
            let face = font.CreateFontFace()?;
            let mut count = 1;
            let mut files = [None];
            face.GetFiles(&mut count, Some(files.as_mut_ptr()))?;
            let Some(file) = files[0].take() else { continue };
            let Ok(loader) = file.GetLoader()?.cast::<IDWriteLocalFontFileLoader>() else { continue };
            let (mut key, mut size) = (std::ptr::null_mut(), 0);
            file.GetReferenceKey(&mut key, &mut size)?;
            let mut path = vec![0u16; loader.GetFilePathLengthFromKey(key, size)? as usize + 1];
            loader.GetFilePathFromKey(key, size, &mut path)?;
            let (mut data, mut length, mut context, mut variable) = (std::ptr::null_mut(), 0, std::ptr::null_mut(), BOOL(0));
            face.TryGetFontTable(u32::from_le_bytes(*b"fvar"), &mut data, &mut length, &mut context, &mut variable)?;
            if variable.as_bool() {
                face.ReleaseFontTable(context);
            }
            list.push(PcFont {
                family: family_name,
                weight,
                video: face.GetIndex() == 0 && !variable.as_bool(),
                symbol: font.IsSymbolFont().as_bool(),
                own: false,
                file: PathBuf::from(String::from_utf16_lossy(&path[..path.len() - 1])),
            });
        }
        Ok(list)
    }
}

#[cfg(test)]
mod tests {
    use super::{is_font, nearest_bold, valid_id, valid_path};

    #[test]
    fn bold_text_takes_the_face_css_would() {
        assert_eq!(nearest_bold([400, 700, 900].into_iter()), Some(700));
        assert_eq!(nearest_bold([300, 800, 900].into_iter()), Some(800));
        assert_eq!(nearest_bold([300, 400, 600].into_iter()), Some(600));
        assert_eq!(nearest_bold(std::iter::empty()), None);
    }

    #[cfg(windows)]
    #[test]
    fn lists_the_pcs_fonts_sorted_once_each() {
        let list = super::pc_list();
        assert!(list.iter().any(|f| f.family == "Arial" && f.weight == 700 && f.video && f.file.is_file()), "Arial Bold");
        assert!(list.windows(2).all(|p| p[0].family.to_lowercase() <= p[1].family.to_lowercase() && p[0].family != p[1].family));
        assert!(list.iter().any(|f| f.family == "Wingdings" && f.symbol));
        assert_eq!(super::pc_file("pc:700:Arial").and_then(|p| p.file_name().map(|n| n.to_ascii_lowercase())), Some("arialbd.ttf".into()));
        assert!(super::pc_file("pc:400:Arial").is_none() && super::pc_file("Arial").is_none());
    }

    #[test]
    fn keeps_the_users_own_fonts() {
        let dir = std::env::temp_dir().join(format!("craftora-own-fonts-{}", std::process::id()));
        let from = dir.join("from");
        std::fs::create_dir_all(&from).unwrap();
        let (own, file) = (dir.join("own"), |name: &str, bytes: &[u8]| {
            std::fs::write(from.join(name), bytes).unwrap();
            from.join(name)
        });
        let add = |path: &std::path::Path| super::add_in(&own, path, |name| name == "Arial").map(|f| f.family);
        assert_eq!(add(&file("Made up.otf", b"OTTO one")).unwrap(), "Made up");
        // The same one again is the same font; another one with its name, or with one of Windows', gets a number.
        assert_eq!(add(&file("Made up.otf", b"OTTO one")).unwrap(), "Made up");
        assert_eq!(add(&file("Made up.ttf", b"OTTO two")).unwrap(), "Made up 2");
        assert_eq!(add(&file("Arial.ttf", b"OTTO three")).unwrap(), "Arial 2");
        assert_eq!(add(&file("Neue 2.0.ttf", b"OTTO four")).unwrap(), "Neue 2.0");
        assert!(add(&file("page.ttf", b"<html>")).is_err() && add(&from.join("gone.ttf")).is_err());
        assert_eq!(super::own_in(&own).iter().map(|f| f.family.as_str()).collect::<Vec<_>>(), ["Arial 2", "Made up", "Made up 2", "Neue 2.0"]);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn only_library_fonts_are_fetched() {
        assert!(valid_path("ofl/bebasneue/BebasNeue-Regular.ttf"));
        assert!(valid_path("apache/permanentmarker/PermanentMarker-Regular.ttf"));
        assert!(valid_path("ofl/inter/Inter[opsz,wght].ttf"));
        for bad in ["ofl/../x.ttf", "ofl/a/b.exe", "https://evil/a.ttf", "ofl/a/b/c.ttf", "other/a/b.ttf", "ofl/a/.ttf", "ofl/a b/c.ttf", "ofl/a/b[../c].ttf", "ofl/a/b?x.ttf"] {
            assert!(!valid_path(bad), "{bad}");
        }
        assert!(valid_id("bebas-neue") && !valid_id("../x") && !valid_id("A") && !valid_id(""));
        assert!(is_font(&[0, 1, 0, 0, 9]) && is_font(b"OTTO..") && !is_font(b"<html>"));
    }
}
