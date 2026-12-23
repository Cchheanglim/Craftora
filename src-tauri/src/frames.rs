//! A clip's pictures, small, for the page to look through: a few a second in colour to look for people in (Auto
//! reframe), with the moments a new shot starts, or every one in grey to follow a moving thing in.

use std::path::Path;
use std::process::Output;

use tauri::{ipc::Response, AppHandle, State};

use crate::engine::{run_to_end, FFMPEG};
use crate::local::{normalize, OpenedFiles};

/// Pictures a second (lib/watch.ts `RATE` too).
const RATE: u32 = 4;
/// The most seconds one call reads: about 28 MB of pictures. The page asks for a longer clip in parts.
const MAX_SECONDS: f64 = 30.0;
/// The same for grey pictures (lib/follow.ts `RATE` too): about 4 MB a second.
const GREY_RATE: u32 = 30;
const MAX_GREY_SECONDS: f64 = 10.0;

/// The part `start` to `end` (seconds) of an opened video, as bytes (little-endian): width, height and the number of
/// cuts (u32 each), the cuts' times in the file (f32 each), then every picture's pixels (RGBA). Picture `n` is the one
/// showing `n / RATE` seconds after `start`.
#[tauri::command]
pub async fn small_frames(app: AppHandle, opened: State<'_, OpenedFiles>, path: String, start: f64, end: f64) -> Result<Response, String> {
    let start = start.max(0.0);
    // At most 320 px on the long side, in the shape it's shown in (a video's own pixels needn't be square). RGB before
    // `scdet`: in a video's own format it compares brightness alone, and misses a cut between equally bright shots.
    let filter = format!(
        "scale=w='2*trunc(160*min(1,iw*sar/ih))':h='2*trunc(160*min(1,ih/(iw*sar)))':flags=fast_bilinear,setsar=1,format=rgba,scdet=threshold=8,fps={RATE}:start_time=0:round=up"
    );
    let output = read(&app, &opened, &path, start, (end - start).min(MAX_SECONDS), &filter).await?;
    let cuts = cuts_in(&String::from_utf8_lossy(&output.stderr));
    let (width, height, pixels) = unpack(&output.stdout, 4).unwrap_or((0, 0, Vec::new()));
    let mut out = Vec::with_capacity(12 + 4 * cuts.len() + pixels.len());
    for n in [width, height, cuts.len() as u32] {
        out.extend(n.to_le_bytes());
    }
    for t in &cuts {
        out.extend(((t + start) as f32).to_le_bytes());
    }
    out.extend(pixels);
    Ok(Response::new(out))
}

/// Every picture of the part `start` to `end` of an opened video in grey, to follow something in (lib/follow.ts): width
/// and height (u32 each, little-endian), then the pictures, one byte a pixel. Picture `n` is the one on screen
/// `n / GREY_RATE` seconds after `start`: a seek gives only frames that begin after it, so it reads from a little before.
#[tauri::command]
pub async fn grey_frames(app: AppHandle, opened: State<'_, OpenedFiles>, path: String, start: f64, end: f64) -> Result<Response, String> {
    let start = start.max(0.0);
    let (lead, length) = (start.min(0.2), (end - start).clamp(0.0, MAX_GREY_SECONDS));
    let pictures = (length * f64::from(GREY_RATE)).round().max(1.0);
    let filter = format!(
        "setpts=PTS-{lead:.4}/TB,fps={GREY_RATE}:start_time=0:round=up,trim=end_frame={pictures},scale=w='2*trunc(240*min(1,iw*sar/ih))':h='2*trunc(240*min(1,ih/(iw*sar)))':flags=area,setsar=1,format=gray"
    );
    let output = read(&app, &opened, &path, start - lead, lead + length + 0.2, &filter).await?;
    let (width, height, pixels) = unpack(&output.stdout, 1).unwrap_or((0, 0, Vec::new()));
    Ok(Response::new([&width.to_le_bytes(), &height.to_le_bytes(), pixels.as_slice()].concat()))
}

/// `length` seconds of an opened video from `start` on, through `filter`, as PAM files.
async fn read(app: &AppHandle, opened: &OpenedFiles, path: &str, start: f64, length: f64, filter: &str) -> Result<Output, String> {
    let path = normalize(Path::new(path))?;
    if !opened.contains(&path) {
        return Err("Open the file first.".into());
    }
    let (from, length) = (format!("{start:.3}"), format!("{:.3}", length.max(0.05)));
    let args = ["-hide_banner", "-nostats", "-ss", &from, "-t", &length, "-i", &path.to_string_lossy(), "-an", "-sn", "-dn", "-vf", filter, "-c:v", "pam", "-f", "image2pipe", "pipe:1"];
    let output = run_to_end(app, FFMPEG, &args).await?;
    if output.status.success() { Ok(output) } else { Err("Couldn't read this video's pictures.".into()) }
}

/// The times FFmpeg's `scdet` says a new shot starts at.
fn cuts_in(log: &str) -> Vec<f64> {
    log.lines().filter_map(|l| l.split("lavfi.scd.time:").nth(1)?.trim().parse().ok()).collect()
}

/// Pictures one after another as PAM files of `bytes` a pixel, to their size and pixels; `None` when there are none.
fn unpack(files: &[u8], bytes: u32) -> Option<(u32, u32, Vec<u8>)> {
    const END: &[u8] = b"ENDHDR\n";
    let head = files.windows(END.len()).position(|w| w == END)? + END.len();
    let text = std::str::from_utf8(&files[..head]).ok()?;
    let field = |name: &str| text.lines().find_map(|l| l.strip_prefix(name)?.trim().parse::<u32>().ok());
    let (width, height) = (field("WIDTH")?, field("HEIGHT")?);
    // Every picture has the same size, so the same header.
    let pixels = files.chunks_exact(head + (width * height * bytes) as usize).flat_map(|f| &f[head..]).copied().collect();
    Some((width, height, pixels))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_cuts_and_the_pictures() {
        let log = "[scdet @ 000001] lavfi.scd.score: 34.383, lavfi.scd.time: 3.2\nframe=   16\n[scdet @ 000001] lavfi.scd.score: 12.000, lavfi.scd.time: 7.1\n";
        assert_eq!(cuts_in(log), [3.2, 7.1]);
        let picture = |v: u8| [b"P7\nWIDTH 2\nHEIGHT 1\nDEPTH 4\nMAXVAL 255\nTUPLTYPE RGB_ALPHA\nENDHDR\n".as_slice(), &[v; 8]].concat();
        assert_eq!(unpack(&[picture(1), picture(2)].concat(), 4), Some((2, 1, [[1; 8], [2; 8]].concat())));
        assert_eq!(unpack(b"", 4), None);
    }
}
