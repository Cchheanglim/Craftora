//! The text font library: free fonts from Google's collection (OFL or Apache licensed), downloaded the first time one is
//! picked and kept in the app's data folder. The preview loads their bytes (`font_file`); the export draws with the same
//! file (project.rs `font_path`). Also the fonts installed on this PC (`pc_fonts`), which the page draws by name.

use std::path::PathBuf;
use std::sync::OnceLock;

use tauri::ipc::Response;
use tauri::{AppHandle, Manager};

/// The only place fonts come from; the editor names a file in it (model.ts `TEXT_FONTS`).
const SOURCE: &str = "https://raw.githubusercontent.com/google/fonts/main/";
/// Bigger than any font in the library: anything larger isn't one.
const MAX_BYTES: usize = 5_000_000;

static DIR: OnceLock<PathBuf> = OnceLock::new();

/// Remembers the fonts folder, at start-up.
pub(crate) fn init(app: &AppHandle) {
    if let Ok(data) = app.path().app_data_dir() {
        let _ = DIR.set(data.join("fonts"));
    }
}

/// A library font's file on this PC, if it's there (`id` checked).
pub(crate) fn installed(id: &str) -> Option<PathBuf> {
    let file = DIR.get()?.join(format!("{id}.ttf"));
    (valid_id(id) && file.is_file()).then_some(file)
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
    if let Ok(bytes) = std::fs::read(&file)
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
    tauri::async_runtime::spawn_blocking(|| pc_list().to_vec()).await.unwrap_or_default()
}

/// The file the export draws a PC font (`pc:<weight>:<family>`, model.ts `pcFontId`) with: the same face the page drew,
/// if the export can draw it.
pub(crate) fn pc_file(font: &str) -> Option<PathBuf> {
    let (weight, family) = font.strip_prefix("pc:")?.split_once(':')?;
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
