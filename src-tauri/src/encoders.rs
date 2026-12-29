//! Picks the fastest H.264 encoder this PC has: NVIDIA (NVENC), Intel (Quick Sync) or AMD
//! (AMF) graphics, else the processor (x264). Found once with a tiny test encode, at
//! startup, so exports don't wait for it.

use std::sync::OnceLock;

use serde::Deserialize;
use tauri::AppHandle;

use crate::engine::{run_to_end, FFMPEG};

/// The Export panel's speed choice.
#[derive(Deserialize, Clone, Copy, PartialEq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Quality {
    /// The graphics card when there is one, else a quick processor setting.
    #[default]
    Fast,
    /// The processor at a slow, careful setting: smaller files, longer wait.
    Best,
}

#[derive(Clone, Copy, PartialEq)]
pub enum Encoder {
    Nvenc,
    QuickSync,
    Amf,
    Software,
}

impl Encoder {
    fn codec(self) -> &'static str {
        match self {
            Encoder::Nvenc => "h264_nvenc",
            Encoder::QuickSync => "h264_qsv",
            Encoder::Amf => "h264_amf",
            Encoder::Software => "libx264",
        }
    }

    pub fn is_hardware(self) -> bool {
        self != Encoder::Software
    }

    /// What the Export panel tells the user.
    fn label(self) -> &'static str {
        match self {
            Encoder::Nvenc => "your NVIDIA graphics card",
            Encoder::QuickSync => "your Intel graphics",
            Encoder::Amf => "your AMD graphics card",
            Encoder::Software => "the processor",
        }
    }

    /// FFmpeg arguments for this encoder. Quality levels are set so the hardware and the
    /// quick processor setting look about the same.
    pub fn args(self, quality: Quality) -> Vec<String> {
        let args: &[&str] = match (self, quality) {
            (Encoder::Nvenc, _) => &["-c:v", "h264_nvenc", "-preset", "p4", "-tune", "hq", "-rc", "vbr", "-cq", "23", "-b:v", "0", "-pix_fmt", "yuv420p"],
            (Encoder::QuickSync, _) => &["-c:v", "h264_qsv", "-preset", "faster", "-global_quality", "23", "-pix_fmt", "nv12"],
            (Encoder::Amf, _) => &["-c:v", "h264_amf", "-quality", "speed", "-rc", "cqp", "-qp_i", "22", "-qp_p", "24", "-pix_fmt", "yuv420p"],
            (Encoder::Software, Quality::Fast) => &["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"],
            (Encoder::Software, Quality::Best) => &["-c:v", "libx264", "-preset", "slow", "-crf", "18", "-pix_fmt", "yuv420p"],
        };
        let mut args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
        if self == Encoder::Software && quality == Quality::Fast {
            args.extend(["-threads:v".into(), quick_threads()]);
        }
        args
    }

    /// `args` for an HDR export: 10-bit HEVC marked as HDR10 (PQ, BT.2020), so players and phones show it as HDR.
    /// `hvc1` lets Apple's players open the MP4. The AMD line is untested (no AMD card here); if it fails the export
    /// falls back to the processor.
    pub fn hdr_args(self, quality: Quality) -> Vec<String> {
        let codec: &[&str] = match (self, quality) {
            (Encoder::Nvenc, _) => &["-c:v", "hevc_nvenc", "-preset", "p4", "-tune", "hq", "-rc", "vbr", "-cq", "23", "-b:v", "0", "-profile:v", "main10", "-pix_fmt", "p010le"],
            (Encoder::QuickSync, _) => &["-c:v", "hevc_qsv", "-preset", "faster", "-global_quality", "23", "-profile:v", "main10", "-pix_fmt", "p010le"],
            (Encoder::Amf, _) => &["-c:v", "hevc_amf", "-quality", "speed", "-rc", "cqp", "-qp_i", "22", "-qp_p", "24", "-profile:v", "main10", "-pix_fmt", "p010le"],
            (Encoder::Software, Quality::Fast) => &["-c:v", "libx265", "-preset", "fast", "-crf", "22", "-pix_fmt", "yuv420p10le"],
            (Encoder::Software, Quality::Best) => &["-c:v", "libx265", "-preset", "medium", "-crf", "20", "-pix_fmt", "yuv420p10le"],
        };
        let tags: &[&str] = &["-x265-params", "hdr10=1:repeat-headers=1:log-level=error", "-tag:v", "hvc1", "-color_primaries", "bt2020", "-color_trc", "smpte2084", "-colorspace", "bt2020nc", "-color_range", "tv"];
        // `-x265-params` only means something to libx265.
        let tags = if self == Encoder::Software { tags } else { &tags[2..] };
        codec.iter().chain(tags).map(|s| s.to_string()).collect()
    }
}

/// How many threads x264 gets for `Fast` on a processor with `cores`: its usual one and a half for each, but 12 at most. Each holds
/// pictures of its own: at 1080p the 24 of a 16-core one took 300 MB more and saved no time. A small processor gets 6 when
/// less than 2 GB is `free`: 150 MB less, for an export that takes about a tenth longer. `Best` keeps its own number:
/// with 12 it took 340 MB less but 18% longer.
/// shortcut: the video's size isn't counted, though 4K takes four times as much; pass it in if 4K runs out of memory.
fn x264_threads(cores: usize, free: Option<u64>) -> usize {
    let most = if cores <= 8 && free.is_some_and(|free| free < 2 << 30) { 6 } else { 12 };
    (cores * 3 / 2).clamp(1, most)
}

/// `-threads:v` for a quick x264 encode here and now (`x264_threads`): Fast exports, steadied copies (local.rs), enhanced ones (enhance.rs).
pub(crate) fn quick_threads() -> String {
    x264_threads(std::thread::available_parallelism().map_or(4, usize::from), crate::project::free_memory()).to_string()
}

static HARDWARE: OnceLock<Option<Encoder>> = OnceLock::new();

/// Whether `encoder` really works here: drivers can be missing even when FFmpeg knows it.
async fn works(app: &AppHandle, encoder: Encoder) -> bool {
    let args = ["-hide_banner", "-v", "error", "-f", "lavfi", "-i", "color=black:s=640x360:r=30:d=0.5", "-c:v", encoder.codec(), "-f", "null", "-"];
    run_to_end(app, FFMPEG, &args).await.is_ok_and(|out| out.status.success())
}

/// The graphics-card encoder to use, if any (tested once, then remembered).
pub async fn hardware(app: &AppHandle) -> Option<Encoder> {
    if let Some(found) = HARDWARE.get() {
        return *found;
    }
    let mut found = None;
    for encoder in [Encoder::Nvenc, Encoder::QuickSync, Encoder::Amf] {
        if works(app, encoder).await {
            found = Some(encoder);
            break;
        }
    }
    *HARDWARE.get_or_init(|| found)
}

/// The encoder a timeline render uses: the processor for Best, and for Fast too when Settings > Files says so.
pub async fn for_render(app: &AppHandle, quality: Quality) -> Encoder {
    match quality {
        Quality::Fast if crate::store::export_on_gpu(app) => hardware(app).await.unwrap_or(Encoder::Software),
        _ => Encoder::Software,
    }
}

/// What does the encoding for the "Fast" setting, in words, for the Export panel.
#[tauri::command]
pub async fn export_encoder(app: AppHandle) -> String {
    hardware(&app).await.unwrap_or(Encoder::Software).label().to_string()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn x264_gets_twelve_threads_at_most_for_fast_exports_only() {
        let threads = |free: Option<u64>| [2, 4, 8, 16, 32].map(|cores| x264_threads(cores, free));
        assert_eq!([None, Some(2 << 30)].map(threads), [[3, 6, 12, 12, 12]; 2]);
        assert_eq!(threads(Some(1 << 30)), [3, 6, 6, 12, 12]);
        let asked = |encoder: Encoder, quality| encoder.args(quality).iter().any(|a| a == "-threads:v");
        assert!(asked(Encoder::Software, Quality::Fast) && !asked(Encoder::Software, Quality::Best) && !asked(Encoder::Nvenc, Quality::Fast));
    }
}
