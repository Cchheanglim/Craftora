//! LUTs (Filters > LUTs): colour looks from `.cube` files, as cameras, film packs and other editors share them. Each one
//! added is kept in the app's data folder as `luts\<id>.cube`, its id made from its colours (the same LUT added twice is
//! one), always a plain 3D table over 0 to 1, so the preview (lib/lut.ts) and FFmpeg's `lut3d` draw the same table.
//! A clip's filter names it `lut:<id>:<name>` (effects.ts `LutLook`).

use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};

use serde::Serialize;
use sha2::{Digest, Sha256};
use tauri::AppHandle;
use tauri::ipc::Response;

/// Steps a side of the biggest table kept; bigger ones, curves (1D) and other input ranges are worked out at this size.
const MOST: usize = 65;
/// A 129-step table is about 60 MB of text.
const MAX_BYTES: u64 = 100_000_000;
const NOT_A_LUT: &str = "That isn't a LUT Craftora can read (a .cube file).";

#[derive(Serialize, Debug, PartialEq)]
pub struct Lut {
    id: String,
    name: String,
}

/// A 3D table over 0 to 1: `size` steps a side, red changing fastest.
#[derive(Debug, PartialEq)]
struct Table {
    size: usize,
    rgb: Vec<[f32; 3]>,
}

/// A `.cube` file as it comes: a curve for each colour, a 3D table, or a curve then a table, each over its own range.
struct Cube {
    curve: Vec<[f32; 3]>,
    curve_range: [[f32; 3]; 2],
    table: Table,
    table_range: [[f32; 3]; 2],
}

pub(crate) fn dir(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = crate::store::data_dir(app)?.join("luts");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't create {}: {e}", dir.display()))?;
    Ok(dir)
}

/// The id and name in a filter's `lut:<id>:<name>`.
pub(crate) fn named(look: &str) -> Option<(&str, &str)> {
    let (id, name) = look.strip_prefix("lut:")?.split_once(':')?;
    (id.len() == 16 && id.chars().all(|c| c.is_ascii_hexdigit())).then_some((id, name))
}

/// The LUT's file; taken off the list but used by a project, it's in `kept`.
pub(crate) fn file(dir: &Path, id: &str) -> Option<PathBuf> {
    let name = format!("{id}.cube");
    [dir.join(&name), dir.join("kept").join(&name)].into_iter().find(|p| p.is_file())
}

fn three(mut words: std::str::SplitWhitespace) -> Option<[f32; 3]> {
    let mut next = || words.next()?.parse::<f32>().ok().filter(|v| v.is_finite());
    Some([next()?, next()?, next()?])
}

fn parse(text: &str) -> Option<Cube> {
    let (mut curve_size, mut size) = (0usize, 0usize);
    let mut domain = [[0.0; 3], [1.0; 3]];
    let (mut curve_range, mut table_range) = (None, None);
    let mut rows = Vec::new();
    for line in text.trim_start_matches('\u{feff}').split(['\r', '\n']) {
        let mut words = line.split_whitespace();
        let Some(first) = words.next() else { continue };
        let range = |mut words: std::str::SplitWhitespace| {
            let mut next = || words.next()?.parse::<f32>().ok();
            Some([[next()?; 3], [next()?; 3]])
        };
        match first {
            "LUT_1D_SIZE" => curve_size = words.next()?.parse().ok()?,
            "LUT_3D_SIZE" => size = words.next()?.parse().ok()?,
            "DOMAIN_MIN" => domain[0] = three(words)?,
            "DOMAIN_MAX" => domain[1] = three(words)?,
            "LUT_1D_INPUT_RANGE" => curve_range = Some(range(words)?),
            "LUT_3D_INPUT_RANGE" => table_range = Some(range(words)?),
            // A title, a comment, or a word other programs add.
            _ if first.starts_with(|c: char| c == '#' || c.is_alphabetic()) => {}
            _ => rows.push(three(line.split_whitespace())?),
        }
    }
    let sizes = (curve_size == 0 || (2..=65536).contains(&curve_size)) && (size == 0 || (2..=256).contains(&size)) && curve_size + size > 0;
    if !sizes || rows.len() != curve_size + size.pow(3) {
        return None;
    }
    let table = Table { size, rgb: rows.split_off(curve_size) };
    // A table after a curve takes what the curve gives, 0 to 1 unless it says otherwise.
    let after_curve = if curve_size > 0 { [[0.0; 3], [1.0; 3]] } else { domain };
    let cube = Cube { curve: rows, curve_range: curve_range.unwrap_or(domain), table, table_range: table_range.unwrap_or(after_curve) };
    let sane = |[lo, hi]: [[f32; 3]; 2]| (0..3).all(|k| hi[k] - lo[k] > 1e-6 && (hi[k] - lo[k]).is_finite());
    (sane(cube.curve_range) && sane(cube.table_range)).then_some(cube)
}

impl Cube {
    fn at(&self, mut c: [f32; 3]) -> [f32; 3] {
        // Where a value falls among `size` steps over its range: the step before it, and how far past that.
        let place = |v: f32, [lo, hi]: [f32; 2], size: usize| {
            let p = ((v - lo) / (hi - lo)).clamp(0.0, 1.0) * (size - 1) as f32;
            let step = (p as usize).min(size - 2);
            (step, p - step as f32)
        };
        if !self.curve.is_empty() {
            for (k, v) in c.iter_mut().enumerate() {
                let (step, past) = place(*v, [self.curve_range[0][k], self.curve_range[1][k]], self.curve.len());
                *v = self.curve[step][k] + past * (self.curve[step + 1][k] - self.curve[step][k]);
            }
        }
        let size = self.table.size;
        if size == 0 {
            return c;
        }
        // Tetrahedral, as `lut3d` and the preview: from the corner below, one colour's step at a time, the furthest first.
        let places: [(usize, f32); 3] = std::array::from_fn(|k| place(c[k], [self.table_range[0][k], self.table_range[1][k]], size));
        let mut corner = places.map(|p| p.0);
        let value = |[r, g, b]: [usize; 3]| self.table.rgb[r + size * (g + size * b)];
        let mut order = [0, 1, 2];
        order.sort_by(|a, b| places[*b].1.total_cmp(&places[*a].1));
        let mut out = value(corner);
        for k in order {
            let before = value(corner);
            corner[k] += 1;
            let after = value(corner);
            out = std::array::from_fn(|i| out[i] + places[k].1 * (after[i] - before[i]));
        }
        out
    }

    /// As it's kept: the file's own table when it's a plain one, else worked out at every step.
    fn plain(self) -> Table {
        if self.curve.is_empty() && self.table.size <= MOST && self.table_range == [[0.0; 3], [1.0; 3]] {
            return self.table;
        }
        let step = |i: usize| i as f32 / (MOST - 1) as f32;
        let rgb = (0..MOST.pow(3)).map(|i| self.at([step(i % MOST), step(i / MOST % MOST), step(i / MOST / MOST)])).collect();
        Table { size: MOST, rgb }
    }
}

impl Table {
    /// As `.cube` text, mixed with the picture's own colours: `amount` 1 is the LUT alone.
    fn text(&self, amount: f32) -> String {
        use std::fmt::Write;
        let own = |i: usize| i as f32 / (self.size - 1) as f32;
        let mut text = format!("LUT_3D_SIZE {}\n", self.size);
        for (i, rgb) in self.rgb.iter().enumerate() {
            let at = [own(i % self.size), own(i / self.size % self.size), own(i / self.size / self.size)];
            let [r, g, b]: [f32; 3] = std::array::from_fn(|k| if amount == 1.0 { rgb[k] } else { at[k] + amount * (rgb[k] - at[k]) });
            let _ = writeln!(text, "{r:.6} {g:.6} {b:.6}");
        }
        text
    }
}

fn read(path: &Path) -> Result<Table, String> {
    let bytes = std::fs::read(path).map_err(|e| format!("Couldn't read {}: {e}", path.display()))?;
    parse(&String::from_utf8_lossy(&bytes)).map(Cube::plain).ok_or_else(|| NOT_A_LUT.into())
}

/// Keeps the LUT in `text` in `dir` as `name`.
pub(crate) fn add(dir: &Path, text: &str, name: &str) -> Result<Lut, String> {
    let table = parse(text).ok_or(NOT_A_LUT)?.plain().text(1.0);
    let id: String = Sha256::digest(&table).iter().take(8).map(|b| format!("{b:02x}")).collect();
    let name: String = name.chars().filter(|c| !c.is_control() && *c != '"').take(80).collect();
    let name = if name.trim().is_empty() { "LUT".to_string() } else { name.trim().to_string() };
    let part = dir.join(format!("{id}.part"));
    std::fs::write(&part, format!("TITLE \"{name}\"\n{table}")).map_err(|e| format!("Couldn't save the LUT: {e}"))?;
    std::fs::rename(&part, dir.join(format!("{id}.cube"))).map_err(|e| format!("Couldn't save the LUT: {e}"))?;
    let _ = std::fs::remove_file(dir.join("kept").join(format!("{id}.cube")));
    Ok(Lut { id, name })
}

fn list(dir: &Path) -> Vec<Lut> {
    let mut luts: Vec<Lut> = std::fs::read_dir(dir)
        .into_iter()
        .flatten()
        .filter_map(|e| {
            let path = e.ok()?.path();
            let id = path.file_name()?.to_str()?.strip_suffix(".cube")?.to_string();
            let mut first = String::new();
            BufReader::new(std::fs::File::open(&path).ok()?).read_line(&mut first).ok()?;
            Some(Lut { id, name: first.trim().strip_prefix("TITLE \"")?.strip_suffix('"')?.to_string() })
        })
        .collect();
    luts.sort_by_key(|l| l.name.to_lowercase());
    luts
}

/// Takes a LUT off the list. Its file is set aside in `kept`, as a project may still use it; ones set aside before that no
/// saved project uses (`projects`: their texts, None when they couldn't all be read) are deleted.
fn remove(dir: &Path, id: &str, projects: Option<&[String]>) -> Result<(), String> {
    let kept = dir.join("kept");
    if let Some(projects) = projects {
        for old in std::fs::read_dir(&kept).into_iter().flatten().flatten() {
            let used = old.path().file_stem().and_then(|s| s.to_str()).is_none_or(|id| projects.iter().any(|p| p.contains(&format!("lut:{id}:"))));
            if !used {
                let _ = std::fs::remove_file(old.path());
            }
        }
    }
    let name = format!("{id}.cube");
    std::fs::create_dir_all(&kept).and_then(|()| std::fs::rename(dir.join(&name), kept.join(&name))).map_err(|e| format!("Couldn't take the LUT away: {e}"))
}

/// The table an export's `lut3d` reads, in its working folder: this LUT at this strength.
pub(crate) fn work_file(id: &str, amount: f64) -> String {
    format!("lut-{id}-{:.0}.cube", amount * 1000.0)
}

/// Writes `work_file` for a filter's `look`, when it's a LUT.
pub(crate) fn write_for_export(app: &AppHandle, look: &str, amount: f64, work: &Path) -> Result<(), String> {
    let Some((id, name)) = named(look) else { return Ok(()) };
    let from = file(&dir(app)?, id).ok_or_else(|| format!("The LUT “{name}” isn't on this PC. Add its .cube file again in Filters > LUTs, or take it off, then export."))?;
    std::fs::write(work.join(work_file(id, amount)), read(&from)?.text(amount as f32)).map_err(|e| format!("Couldn't prepare the LUT “{name}”: {e}"))
}

/// Adds the `.cube` file at `path`, named as the file.
#[tauri::command]
pub async fn add_lut(app: AppHandle, path: String) -> Result<Lut, String> {
    let dir = dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        let path = Path::new(&path);
        let size = std::fs::metadata(path).map_err(|e| format!("Couldn't open the LUT: {e}"))?.len();
        if size > MAX_BYTES {
            return Err("That LUT is too big for Craftora.".into());
        }
        let bytes = std::fs::read(path).map_err(|e| format!("Couldn't open the LUT: {e}"))?;
        add(&dir, &String::from_utf8_lossy(&bytes), &path.file_stem().map_or_else(String::new, |s| s.to_string_lossy().into_owned()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub fn list_luts(app: AppHandle) -> Result<Vec<Lut>, String> {
    Ok(list(&dir(&app)?))
}

/// A LUT's table for the preview: 32-bit numbers, the steps a side and then red, green and blue for each, red changing
/// fastest.
#[tauri::command]
pub async fn lut_table(app: AppHandle, id: String) -> Result<Response, String> {
    let (id, _) = named(&format!("lut:{id}:")).map(|(id, name)| (id.to_string(), name.to_string())).ok_or(NOT_A_LUT)?;
    let path = file(&dir(&app)?, &id).ok_or("That LUT isn't on this PC.")?;
    tauri::async_runtime::spawn_blocking(move || {
        let table = read(&path)?;
        let numbers = std::iter::once(table.size as f32).chain(table.rgb.into_iter().flatten());
        Ok(Response::new(numbers.flat_map(f32::to_le_bytes).collect::<Vec<u8>>()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn remove_lut(app: AppHandle, id: String) -> Result<(), String> {
    if named(&format!("lut:{id}:")).is_none() {
        return Err(NOT_A_LUT.into());
    }
    let dir = dir(&app)?;
    tauri::async_runtime::spawn_blocking(move || remove(&dir, &id, crate::store::project_texts(&app).as_deref())).await.map_err(|e| e.to_string())?
}

/// A folder of its own for LUT tests, here and in pack.rs.
#[cfg(test)]
pub(crate) fn test_dir(name: &str) -> PathBuf {
    let d = std::env::temp_dir().join(format!("craftora-lut-test-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&d);
    std::fs::create_dir_all(&d).unwrap();
    d
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A made-up 2-step LUT that swaps red and blue.
    const SWAP: &str = "TITLE \"x\"\r\n# made up\r\nLUT_3D_SIZE 2\r\n0 0 0\r\n0 0 1\r\n0 1 0\r\n0 1 1\r\n1 0 0\r\n1 0 1\r\n1 1 0\r\n1 1 1\r\n";

    fn close(a: [f32; 3], b: [f32; 3]) {
        assert!((0..3).all(|k| (a[k] - b[k]).abs() < 0.002), "{a:?} is not {b:?}");
    }

    #[test]
    fn reads_tables_curves_and_ranges() {
        let swap = parse(SWAP).unwrap();
        close(swap.at([0.2, 0.5, 0.9]), [0.9, 0.5, 0.2]);
        // A plain table is kept as it is.
        assert_eq!(swap.plain().size, 2);
        // A curve alone (each colour's own), worked out as a table: x² at three steps, straight between them.
        let curve = parse("LUT_1D_SIZE 3\n0 0 0\n0.25 0.5 1\n1 1 1\n").unwrap();
        close(curve.at([0.25, 0.25, 0.25]), [0.125, 0.25, 0.5]);
        let baked = curve.plain();
        assert_eq!((baked.size, baked.rgb.len()), (65, 65 * 65 * 65));
        close(baked.rgb[16 + 65 * (16 + 65 * 16)], [0.125, 0.25, 0.5]);
        // A curve, then a table over the curve's own results; a table over 0 to 2.
        close(parse(&format!("LUT_1D_SIZE 2\nLUT_1D_INPUT_RANGE 0.0 1.0\n{}", SWAP.replacen("0 0 0", "0 0 0\r\n0.5 1 1\r\n0 0 0", 1))).unwrap().at([1.0, 0.0, 0.0]), [0.0, 0.0, 0.5]);
        close(parse(&format!("DOMAIN_MIN 0 0 0\nDOMAIN_MAX 2 2 2\n{SWAP}")).unwrap().at([1.0, 0.0, 0.5]), [0.25, 0.0, 0.5]);
        for wrong in ["", "hello", "LUT_3D_SIZE 2\n0 0 0\n", "LUT_3D_SIZE 1\n0 0 0\n", "LUT_3D_SIZE 999999999\n", "LUT_1D_SIZE 2\n0 0 0\n1 inf 1\n", "LUT_1D_SIZE 2\nDOMAIN_MAX 0 0 0\n0 0 0\n1 1 1\n"] {
            assert!(parse(wrong).is_none(), "{wrong:?}");
        }
    }

    #[test]
    fn keeps_lists_and_removes() {
        let d = test_dir("keep");
        let swap = add(&d, SWAP, "Made \"up\" look").unwrap();
        assert_eq!(swap.name, "Made up look");
        // Its own kept file added again, as a packed project does, is the same LUT.
        let kept = std::fs::read_to_string(file(&d, &swap.id).unwrap()).unwrap();
        assert_eq!(add(&d, &kept, "Made up look").unwrap(), swap);
        assert_eq!(list(&d), [Lut { id: swap.id.clone(), name: "Made up look".into() }]);
        assert_eq!(named(&format!("lut:{}:a: b", swap.id)), Some((swap.id.as_str(), "a: b")));
        assert_eq!(named("lut:../../x:y"), None);
        // Off the list, still there for the project using it; gone at the next removal once none does.
        remove(&d, &swap.id, None).unwrap();
        assert!(list(&d).is_empty() && file(&d, &swap.id).is_some());
        let other = add(&d, &SWAP.replace("1 1 1", "1 1 0.5"), "b").unwrap();
        remove(&d, &other.id, Some(&[format!("\"look\":\"lut:{}:x\"", swap.id)])).unwrap();
        assert!(file(&d, &swap.id).is_some());
        add(&d, &SWAP.replace("1 1 1", "1 1 0.4"), "c").map(|c| remove(&d, &c.id, Some(&[]))).unwrap().unwrap();
        assert!(file(&d, &swap.id).is_none() && file(&d, &other.id).is_none());
        let _ = std::fs::remove_dir_all(&d);
    }

    #[test]
    fn strength_mixes_with_the_pictures_own_colours() {
        let half = parse(&parse(SWAP).unwrap().plain().text(0.5)).unwrap();
        close(half.at([1.0, 0.5, 0.0]), [0.5, 0.5, 0.5]);
    }
}
