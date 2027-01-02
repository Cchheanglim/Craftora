//! Rendering a whole timeline in one FFmpeg pass. Every picture clip is scaled, placed and
//! faded over a black frame (lower tracks first, later clips on a track over earlier ones),
//! text is drawn on top, and every sound is mixed.
//!
//! Each clip is its own FFmpeg input that starts at the clip's first frame (`-ss`/`-t`
//! before `-i`), so a clip from the end of a long video doesn't decode everything before it.
//! Links are fetched first by yt-dlp, just the parts the timeline uses.

use std::collections::{BTreeMap, HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use serde::Deserialize;
use tauri::{AppHandle, Emitter, Manager};

use crate::encoders::{self, Encoder, Quality};
use crate::engine::{run_to_end, FFMPEG};
use crate::jobs::{
    deliver_late, download, export_dir, is_web_link, keep_work, progress_event, run_ffmpeg, run_streaming, safe_stem, secs,
    spawn_job, work_dir, Container, Download, DownloadTarget, JobEvent, Jobs, Output,
};
use crate::local::{normalize, probe, OpenedFiles, ProbeInfo, HDR_TO_PQ, HDR_TO_SDR, SDR_TO_PQ};

/// Video and sound clips: a sanity bound on the timeline sent (a long one is drawn in parts, `PART_INPUTS`).
const MAX_CLIPS: usize = 5000;
/// Inputs one FFmpeg run opens at most: with many open, each video's decoder gets two threads (`draw`), measured at
/// ~52 MB per 1080p H.264 file (48 at once: 2.5 GB; with a thread per core it was 7.2 GB). A timeline with more is drawn
/// in parts, each opening only the clips that show in it, and joined. Fewer when little memory is free (`split`).
const PART_INPUTS: usize = 48;
/// What each of those takes in memory, for each pixel of the video (~52 MB at 1080p).
const INPUT_BYTES: f64 = 25.0;
/// Seconds of a file read before a clip and cut off again (`draw`), after it too for sound alone: after a jump, a compressed file's
/// first packets come out silent (MP3) or not at all (AAC, Opus), which left a gap at every cut.
const SOUND_MARGIN: f64 = 0.5;
/// Text clips are only drawn on the picture: a 3-hour video's captions fit.
const MAX_TEXT_CLIPS: usize = 5000;
const MAX_TEXT: usize = 500;

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct RenderSpec {
    id: String,
    media: Vec<MediaSpec>,
    clips: Vec<ClipSpec>,
    width: u32,
    height: u32,
    fps: u32,
    output: Output,
    container: Container,
    file_name: String,
    #[serde(default)]
    quality: Quality,
    /// Video files: the cover picture (a JPEG data URL from the editor's Cover), built in as the file's cover.
    #[serde(default)]
    cover: String,
    /// Images: the colour under every layer (#rrggbb); black when empty.
    #[serde(default)]
    background: String,
    /// PNG images: see-through where no layer covers it, instead of the background colour.
    #[serde(default)]
    transparent: bool,
    /// JPG images: 1–100 (high when absent).
    #[serde(default)]
    image_quality: Option<u32>,
    /// GIF exports: width in pixels (480, 720 or 1080; 720 when absent) and frame rate (10, 15 or 24; 15 when absent).
    #[serde(default)]
    gif_width: Option<u32>,
    #[serde(default)]
    gif_fps: Option<u32>,
    /// Keep HDR videos HDR (`hdr_out`): everything drawn as 10-bit PQ, BT.2020 and saved as HDR10 HEVC.
    #[serde(default)]
    hdr: bool,
    /// The folder picked for this export in the Export window; the usual save folder when absent.
    #[serde(default)]
    dir: Option<String>,
}

/// An HDR export: asked for, and a video file that can hold one.
fn hdr_out(spec: &RenderSpec) -> bool {
    spec.hdr && spec.output == Output::Video && matches!(spec.container, Container::Mp4 | Container::Mkv)
}

/// Marks a picture as PQ, BT.2020: drawtext then turns its colours into numbers that way, and the file is marked so.
const PQ_TAGS: &str = "setparams=color_primaries=bt2020:color_trc=smpte2084:colorspace=bt2020nc:range=tv";
/// SD's colours (BT.601) into HD's. Only the matrix changes, which is quick; the primaries and curve are named or it would
/// refuse unlabelled ones.
const SD_TO_HD: &str = "colorspace=space=bt709:ispace=smpte170m:primaries=bt709:iprimaries=bt709:trc=bt709:itrc=bt709";
/// What an ordinary video export says about its colours: HD's (BT.709), which its picture is made in from the start.
const HD_TAGS: &str = "setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709:range=tv";

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct MediaSpec {
    id: String,
    /// `src` is a file on this PC rather than a link.
    local: bool,
    src: String,
    /// yt-dlp format selector for links.
    #[serde(default)]
    format: String,
    /// A still picture, shown for as long as its clips last.
    #[serde(default)]
    image: bool,
    /// Animated GIF: its loop length in seconds.
    #[serde(default)]
    animated: Option<f64>,
    /// Stabilize's level (1–3): the clips using this entry draw from the file's steadied copy (local.rs `steadied`).
    #[serde(default)]
    steady: u8,
    /// AI enhance: how many times as big (1 or 2) and its level (1–3). The clips draw from the enhanced copy
    /// (enhance.rs), steadied after that.
    #[serde(default)]
    enhance: Option<(u8, u8)>,
}

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Role {
    /// A clip on a video track: a picture (and its sound).
    Video,
    Audio,
    Text,
    /// A filter or effect block (effects.ts): changes the pictures under it while it lasts.
    Effect,
    /// A shape (shapes.ts): the editor sends it drawn on a whole-frame PNG (`picture`), laid over the pictures.
    Shape,
}

#[derive(Deserialize, Clone, Copy, PartialEq, Default, Debug)]
#[serde(rename_all = "kebab-case")]
enum TransitionKind {
    #[default]
    Crossfade,
    /// Fade to black, then up from black.
    Dip,
    /// The same through white (a flash).
    Flash,
    FadeWhite,
    Dissolve,
    Blur,
    Squeeze,
    /// The outgoing clip moves out to the left as the incoming one pushes in from the right.
    Slide,
    /// The same to the right, up and down.
    SlideRight,
    SlideUp,
    SlideDown,
    CoverLeft,
    CoverRight,
    RevealLeft,
    RevealRight,
    /// The outgoing clip zooms in; the incoming one fades in over it, settling from 1.5× to its own size.
    Zoom,
    ZoomInBlur,
    /// The incoming clip is uncovered from its left edge, the edge moving right.
    Wipe,
    /// From its right edge moving left, from the bottom moving up, from the top moving down.
    WipeLeft,
    WipeUp,
    WipeDown,
    WipeDiag,
    SmoothLeft,
    SmoothRight,
    /// The incoming clip is uncovered through a circle growing from its centre.
    Circle,
    CircleClose,
    Radial,
    Wind,
    /// Like Zoom, with the outgoing clip turning a quarter clockwise and the incoming one turning in from a quarter back.
    Spin,
}

impl TransitionKind {
    /// Where a slide brings the incoming clip from, in frame widths and heights (the outgoing one leaves the other way).
    fn slide_from(self) -> (i8, i8) {
        match self {
            TransitionKind::Slide | TransitionKind::CoverLeft => (1, 0),
            TransitionKind::SlideRight | TransitionKind::CoverRight => (-1, 0),
            TransitionKind::SlideUp => (0, 1),
            TransitionKind::SlideDown => (0, -1),
            _ => (0, 0),
        }
    }

    /// Whether the outgoing clip slides out as the next one comes in (Cover leaves the outgoing clip in place).
    fn slides_out(self) -> bool {
        matches!(self, TransitionKind::Slide | TransitionKind::SlideRight | TransitionKind::SlideUp | TransitionKind::SlideDown)
    }

    /// Whether the incoming picture fades in over the outgoing one (the others move it in or uncover it).
    fn fades_in(self) -> bool {
        matches!(
            self,
            TransitionKind::Crossfade
                | TransitionKind::Blur
                | TransitionKind::Zoom
                | TransitionKind::ZoomInBlur
                | TransitionKind::Spin
        )
    }
}

fn one() -> f64 {
    1.0
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ClipSpec {
    role: Role,
    /// Drawing order: higher is on top.
    #[serde(default)]
    layer: i64,
    #[serde(default)]
    media_id: Option<String>,
    /// Timeline position in seconds.
    start: f64,
    /// Part of the source used, in source seconds (text clips: 0..length).
    #[serde(rename = "in")]
    in_point: f64,
    out: f64,
    /// 2 plays twice as fast and takes half as long on the timeline.
    #[serde(default = "one")]
    speed: f64,
    #[serde(default = "one")]
    volume: f64,
    #[serde(default)]
    mirror: bool,
    #[serde(default)]
    reverse: bool,
    /// Pictures: degrees turned clockwise (0, 90, 180 or 270), after the crop.
    #[serde(default)]
    rotate: u16,
    /// Slowed down with in-between frames made by motion interpolation (Smooth slow-mo).
    #[serde(default)]
    smooth: bool,
    /// Filter blocks: the colour steps, in order (effects.ts `LookStep`): CSS filter names, or a LUT (lut.rs), and amounts.
    #[serde(default)]
    look: Vec<(String, f64)>,
    /// Remove a colour, before the colour steps: effects.ts `keyLine` ([r, g, b, edge, width]).
    #[serde(default)]
    key: Option<[f64; 5]>,
    /// Effect blocks: effects.ts `PICTURE_EFFECTS` id.
    #[serde(default)]
    effect: String,
    /// The effect's Strength as a multiple of how it was made (0–2) and Speed (0.5–3×): effects.ts `effectStrength`,
    /// `effectSpeed`.
    #[serde(default = "one")]
    effect_strength: f64,
    #[serde(default = "one")]
    effect_speed: f64,
    /// Shapes: the whole frame as a PNG data URL with the shape drawn on it.
    #[serde(default)]
    picture: String,
    /// Cover size × the frame (what spills over is cut off by the frame) instead of fitting inside.
    #[serde(default)]
    fill: bool,
    /// Stretched box height / width in frame pixels (pictures and videos); the picture's own ratio when absent.
    #[serde(default)]
    aspect: Option<f64>,
    /// Seconds of fade in and out (picture from/to transparent, sound from/to silence).
    #[serde(default)]
    fade_in: f64,
    #[serde(default)]
    fade_out: f64,
    /// Seconds the sound alone fades in and out (the picture stays).
    #[serde(default)]
    sound_fade_in: f64,
    #[serde(default)]
    sound_fade_out: f64,
    /// Voice changer: lib/voiceFx.ts `VoiceId` ("" keeps the clip's own voice) and extra semitones (−12…12).
    #[serde(default)]
    voice: String,
    #[serde(default)]
    pitch: f64,
    /// Reduce noise: hum, fan and room noise taken out of the sound (`denoise_filter`).
    #[serde(default)]
    denoise: bool,
    /// Speed curve (model.ts `Clip.curve`): [share of the clip's part of the file 0–1, speed] points with straight lines
    /// between, in the order it plays; a steady `speed` when empty.
    #[serde(default)]
    curve: Vec<(f64, f64)>,
    /// Lower while someone talks (`duck_sound`): model.ts `duckKeys` points, [seconds into the clip, gain].
    #[serde(default)]
    duck: Vec<(f64, f64)>,
    /// Fractions of the picture cut off: left, top, right, bottom.
    #[serde(default)]
    crop: [f64; 4],
    /// Seconds this clip overlaps the clip before it on its track, and how.
    #[serde(default)]
    transition_in: f64,
    #[serde(default)]
    transition_in_kind: TransitionKind,
    /// Seconds the next clip overlaps this clip's end, and how.
    #[serde(default)]
    transition_out: f64,
    #[serde(default)]
    transition_out_kind: TransitionKind,
    /// How loud the sound stays in the middle of each transition, 0–1 (`transition_sound`).
    #[serde(default = "one")]
    transition_in_volume: f64,
    #[serde(default = "one")]
    transition_out_volume: f64,
    /// Video: scale where 1 fills the frame as far as the shape allows. Text: height / frame.
    #[serde(default = "one")]
    size: f64,
    /// Position across the free space, 0 = left/top, 1 = right/bottom.
    #[serde(default)]
    x: f64,
    #[serde(default)]
    y: f64,
    #[serde(default)]
    text: String,
    #[serde(default)]
    color: String,
    /// Text font (model.ts `TEXT_FONTS`); Segoe UI when empty.
    #[serde(default)]
    font: String,
    /// "outline", "box", or a soft shadow when empty.
    #[serde(default)]
    edge: String,
    /// Text style presets (model.ts `Clip`): the edge's colour (#rrggbb) and strength; absent, black and 1.
    #[serde(default)]
    edge_color: Option<String>,
    #[serde(default)]
    edge_size: Option<f64>,
    /// A glow round the letters (the Neon style): its blur in shares of the letter height and its colour (#rrggbb).
    #[serde(default)]
    glow: Option<f64>,
    #[serde(default)]
    glow_color: Option<String>,
    /// Text: how far its first baseline is under its box's top, in letter heights, as the page lays it out (textPicture.ts
    /// `textLayout`); Segoe UI Bold's when absent.
    #[serde(default = "segoe_rise")]
    rise: f64,
    /// Text animations (textMotion.ts `TextMotion`), drawn as the preview draws them; still text when absent.
    #[serde(default)]
    motion: Option<Motion>,
    /// Captions with the word being said lit up, drawn instead of `text`.
    #[serde(default)]
    lit: Option<Lit>,
    /// Pictures and text (an Image editor layer's opacity), 0–1. A shape's, or a text's drawn by the page, is in its picture
    /// already: here it only says that it's see-through.
    #[serde(default = "one")]
    opacity: f64,
    /// Video editor: turned this many degrees about its box's centre, on top of `rotate`'s quarter turns.
    #[serde(default)]
    angle: f64,
    /// Keyframes (keyframes.ts `keyPoints`): place, size, angle, opacity and volume moving over the clip's time.
    #[serde(default)]
    keys: Option<KeyPoints>,
    /// A shape or text the page drew at its reference pose (centred, at its largest size, upright): that box in pixels.
    #[serde(default)]
    reference: Option<(f64, f64)>,
    /// A keyframed text's typewriter steps (`motion.typing`, one each): drawn like `picture`, each with its own box.
    #[serde(default)]
    steps: Vec<Step>,
    /// Video → Mask (maskShapes.ts `MaskParams`): the picture shows only inside this shape; its keyframes are in `keys`.
    #[serde(default)]
    shape_mask: Option<ShapeMask>,
    /// Video editor videos and pictures: how they mix with what's under them (model.ts `VIDEO_BLENDS`); normal when absent.
    #[serde(default)]
    blend: Option<Blend>,
    /// Video editor videos and pictures: what fills the whole frame behind them; what's under them when absent.
    #[serde(default)]
    behind: Option<Behind>,
}

/// What fills the frame behind a clip while it plays (model.ts `Behind`): its own picture blurred, a #rrggbb colour, or
/// a picture of the spec's media.
#[derive(Deserialize, Clone, PartialEq, Debug)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Behind {
    Blur { amount: f64 },
    Color { color: String },
    #[serde(rename_all = "camelCase")]
    Picture { media_id: String },
}

/// A blurred one is drawn this wide, then stretched over the frame; its blur at 100 is this share of the frame's width
/// (behind.ts has the same two).
const BEHIND_WIDTH: u32 = 240;
const BEHIND_BLUR: f64 = 0.05;

impl Behind {
    /// Its values go into the filter graph.
    fn valid(&self, media: &[MediaSpec]) -> bool {
        match self {
            Behind::Blur { amount } => (1.0..=100.0).contains(amount),
            Behind::Color { color } => color.len() == 7 && color.starts_with('#') && color[1..].chars().all(|c| c.is_ascii_hexdigit()),
            Behind::Picture { media_id } => media.iter().any(|m| m.id == *media_id && m.image && m.local),
        }
    }
}

/// The small blurred picture's height for a `w` × `h` frame: even, as the HDR step needs (behind.ts `behindHeight`).
fn behind_height(w: u32, h: u32) -> u32 {
    ((f64::from(BEHIND_WIDTH * h) / f64::from(w) / 2.0).round() as u32 * 2).max(2)
}

/// The video editor's blend modes, named as CSS names them (Add is `plus-lighter`).
#[derive(Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "kebab-case")]
enum Blend {
    Darken,
    Multiply,
    ColorBurn,
    Lighten,
    Screen,
    ColorDodge,
    PlusLighter,
    Overlay,
    SoftLight,
    HardLight,
    Difference,
    Exclusion,
}

/// A blend mode's sums (the W3C compositing spec's, which the preview's mix-blend-mode follows) as a lut2 expression: x
/// is what's under the clip, y the clip, each 0 to the top of its bit depth. lut2 works the table out once. `hdr`: they're
/// PQ, where white is 0.58, so each is turned back to ordinary numbers for it; light brighter than white under the clip stays so.
fn blend_sums(blend: Blend, hdr: bool) -> String {
    // ld(0): under, ld(1): the clip, both 0–1.
    let sum = match blend {
        Blend::Darken => "min(ld(0),ld(1))",
        Blend::Multiply => "ld(0)*ld(1)",
        Blend::ColorBurn => "if(gte(ld(0),1),1,if(lte(ld(1),0),0,1-min(1,(1-ld(0))/ld(1))))",
        Blend::Lighten => "max(ld(0),ld(1))",
        Blend::Screen => "ld(0)+ld(1)-ld(0)*ld(1)",
        Blend::ColorDodge => "if(lte(ld(0),0),0,if(gte(ld(1),1),1,min(1,ld(0)/(1-ld(1)))))",
        Blend::PlusLighter => "min(1,ld(0)+ld(1))",
        Blend::Overlay => "if(lte(ld(0),0.5),2*ld(0)*ld(1),ld(1)+(2*ld(0)-1)-ld(1)*(2*ld(0)-1))",
        Blend::HardLight => "if(lte(ld(1),0.5),2*ld(1)*ld(0),ld(0)+(2*ld(1)-1)-ld(0)*(2*ld(1)-1))",
        Blend::SoftLight => "if(lte(ld(1),0.5),ld(0)-(1-2*ld(1))*ld(0)*(1-ld(0)),ld(0)+(2*ld(1)-1)*(if(lte(ld(0),0.25),((16*ld(0)-12)*ld(0)+4)*ld(0),sqrt(ld(0)))-ld(0)))",
        Blend::Difference => "abs(ld(0)-ld(1))",
        Blend::Exclusion => "ld(0)+ld(1)-2*ld(0)*ld(1)",
    };
    if !hdr {
        return format!("st(0,x/(pow(2,bdx)-1));st(1,y/(pow(2,bdy)-1));floor((pow(2,bdx)-1)*clip({sum},0,1)+0.5)");
    }
    // As `pq_colour`, and the way back.
    let ordinary = |v: &str| format!("st(3,pow({v}/1023,1/78.84375));st(2,pow(pow(max(ld(3)-0.8359375,0)/(18.8515625-18.6875*ld(3)),1/0.1593017578125)*10000/203,1/2.4))");
    format!(
        "{};st(1,min(ld(2),1));{};st(0,min(ld(2),1));st(3,pow(pow(clip({sum},0,1)*max(ld(2),1),2.4)*203/10000,0.1593017578125));\
         floor(1023*pow((0.8359375+18.8515625*ld(3))/(1+18.6875*ld(3)),78.84375)+0.5)",
        ordinary("y"),
        ordinary("x")
    )
}

/// PQ's brightest (10,000 nits) in ordinary numbers, where white (203 nits) is 1: what 16 bits hold in `ORDINARY`.
const BRIGHTEST: f64 = 5.07236;

/// 16-bit PQ into ordinary numbers, or `back`: light is only mixed right in those (white at half over black came out 69
/// of 255 as PQ, not 129). As `pq_colour` counts.
fn ordinary(back: bool) -> String {
    let sum = if back {
        format!("st(0,pow(pow(val/maxval*{BRIGHTEST},2.4)*203/10000,0.1593017578125));maxval*pow((0.8359375+18.8515625*ld(0))/(1+18.6875*ld(0)),78.84375)")
    } else {
        format!("st(0,pow(val/maxval,1/78.84375));maxval/{BRIGHTEST}*pow(pow(max(ld(0)-0.8359375,0)/(18.8515625-18.6875*ld(0)),1/0.1593017578125)*10000/203,1/2.4)")
    };
    format!("lutrgb=r='{sum}':g='{sum}':b='{sum}'")
}

/// `steps` (one picture in, one out) on `picture` for frames `first..last` only, into `out`: the ones before and after go
/// round them. Not a `trim` laid back over the whole picture: overlay keeps every frame in memory till the first trimmed one
/// comes (5 GB for each minute before a 1080p effect). `id` names its labels; every piece is `format`.
fn only_frames(picture: &str, out: &str, id: &str, (first, last): (u64, u64), format: &str, fps: u32, steps: &str) -> String {
    format!(
        "[{picture}]{format},split=3[{id}l][{id}m][{id}r];[{id}l]trim=end_frame={first}[{id}s];\
         [{id}m]trim=start_frame={first}:end_frame={last},{steps},{format},setpts=PTS-STARTPTS[{id}t];\
         [{id}r]trim=start_frame={last},setpts=PTS-STARTPTS[{id}u];[{id}s][{id}t][{id}u]concat=n=3:v=1:a=0,settb=1/{fps},setpts=N[{out}]"
    )
}

/// A clip's mask (maskShapes.ts): its middle in shares of the box, its size and soft edge in the box's shorter sides.
#[derive(Deserialize, Clone)]
struct ShapeMask {
    kind: MaskKind,
    x: f64,
    y: f64,
    w: f64,
    h: f64,
    angle: f64,
    soft: f64,
    round: f64,
    invert: bool,
}

#[derive(Deserialize, Clone, Copy, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
enum MaskKind {
    Split,
    Band,
    Circle,
    Rect,
    Heart,
    Star,
}

impl ShapeMask {
    /// Numbers that go into the filter graph: finite and in a sane range.
    fn valid(&self) -> bool {
        let within = |v: f64, lo: f64, hi: f64| v.is_finite() && (lo..=hi).contains(&v);
        within(self.x, -5.0, 6.0)
            && within(self.y, -5.0, 6.0)
            && within(self.w, 0.0, 10.0)
            && within(self.h, 0.0, 10.0)
            && within(self.angle, -3600.0, 3600.0)
            && within(self.soft, 0.0, 2.0)
            && within(self.round, 0.0, 1.0)
    }
}

/// A typewriter step of a keyframed text: a PNG data URL at the reference pose, and its box in pixels.
#[derive(Deserialize, Clone)]
struct Step {
    #[serde(default)]
    picture: String,
    reference: (f64, f64),
}

/// A clip's keyframes as [seconds from the clip's start, value] points, straight lines between them (keyframes.ts
/// `keyPoints` samples the eased stretches). `size` is a share of the clip's own (largest) size.
#[derive(Deserialize, Default, Clone)]
struct KeyPoints {
    #[serde(default)]
    x: Vec<(f64, f64)>,
    #[serde(default)]
    y: Vec<(f64, f64)>,
    #[serde(default)]
    size: Vec<(f64, f64)>,
    #[serde(default)]
    angle: Vec<(f64, f64)>,
    #[serde(default)]
    opacity: Vec<(f64, f64)>,
    #[serde(default)]
    volume: Vec<(f64, f64)>,
    /// The mask's (`ShapeMask`): its middle, size, turn and soft edge.
    #[serde(default, rename = "maskX")]
    mask_x: Vec<(f64, f64)>,
    #[serde(default, rename = "maskY")]
    mask_y: Vec<(f64, f64)>,
    #[serde(default, rename = "maskW")]
    mask_w: Vec<(f64, f64)>,
    #[serde(default, rename = "maskH")]
    mask_h: Vec<(f64, f64)>,
    #[serde(default, rename = "maskAngle")]
    mask_angle: Vec<(f64, f64)>,
    #[serde(default, rename = "maskSoft")]
    mask_soft: Vec<(f64, f64)>,
}

impl KeyPoints {
    fn all(&self) -> [&Vec<(f64, f64)>; 6] {
        [&self.x, &self.y, &self.size, &self.angle, &self.opacity, &self.volume]
    }
    fn mask(&self) -> [&Vec<(f64, f64)>; 6] {
        [&self.mask_x, &self.mask_y, &self.mask_w, &self.mask_h, &self.mask_angle, &self.mask_soft]
    }
}

/// Room round a posed clip's layer, see-through, so turning or shrinking it never smears its edge pixels outwards.
const POSE_MARGIN: u32 = 4;

/// A clip's animation (textMotion.ts `TextMotion`): [seconds from the clip's start, value] points joined by straight lines.
#[derive(Deserialize, Default, Clone)]
struct Motion {
    #[serde(default)]
    alpha: Vec<(f64, f64)>,
    #[serde(default)]
    scale: Vec<(f64, f64)>,
    /// Moved right by this share of the frame's width.
    #[serde(default)]
    dx: Vec<(f64, f64)>,
    /// Moved down by this share of the frame's height.
    #[serde(default)]
    dy: Vec<(f64, f64)>,
    /// Turned by this many degrees, on top of the clip's own angle.
    #[serde(default)]
    turn: Vec<(f64, f64)>,
    #[serde(default, rename = "loop")]
    cycle: Option<Cycle>,
    #[serde(default)]
    typing: Vec<Typed>,
}

/// A looping move: one cycle of points over `period` seconds, repeated from the clip's start.
#[derive(Deserialize, Clone)]
struct Cycle {
    period: f64,
    #[serde(default)]
    alpha: Vec<(f64, f64)>,
    #[serde(default)]
    scale: Vec<(f64, f64)>,
    #[serde(default)]
    dx: Vec<(f64, f64)>,
    #[serde(default)]
    dy: Vec<(f64, f64)>,
    #[serde(default)]
    turn: Vec<(f64, f64)>,
}

/// A caption with the word being said lit up, as the page measured it (textPicture.ts `LitRuns`): lengths in letter
/// heights, places from the text's middle.
#[derive(Deserialize, Clone)]
struct Lit {
    width: f64,
    height: f64,
    /// A line's baseline under its middle, which a word grows about.
    rise: f64,
    /// The word's colour, or its box's.
    color: String,
    #[serde(rename = "box")]
    boxed: Option<LitBox>,
    /// The word's size ×, by seconds since it lit up.
    pop: Vec<(f64, f64)>,
    runs: Vec<LitRun>,
}

/// A lit word's box: its letters' colour, and how far it goes over and under the baseline.
#[derive(Deserialize, Clone)]
struct LitBox {
    ink: String,
    up: f64,
    down: f64,
}

/// Words of one line drawn in one colour: their middle at `x`, their baseline at `y`, for some of the clip's seconds.
/// `wide`: a lit word's box.
#[derive(Deserialize, Clone)]
struct LitRun {
    text: String,
    x: f64,
    y: f64,
    from: f64,
    until: f64,
    lit: bool,
    wide: f64,
}

impl Lit {
    /// Numbers and colours that go into the filter graph.
    fn valid(&self, length: f64, hex: impl Fn(&str) -> bool) -> bool {
        let near = |v: f64| (-200.0..=200.0).contains(&v);
        near(self.width) && near(self.height) && near(self.rise)
            && hex(&self.color)
            && self.boxed.as_ref().is_none_or(|b| hex(&b.ink) && near(b.up) && near(b.down))
            && self.pop.len() <= 64
            && self.pop.iter().all(|&(t, v)| (0.0..=10.0).contains(&t) && (0.1..=3.0).contains(&v))
            && self.pop.windows(2).all(|w| w[1].0 - w[0].0 > 0.00005)
            && self.runs.len() <= 4 * MAX_TEXT
            && self.runs.iter().all(|r| near(r.x) && near(r.y) && near(r.wide) && r.from >= 0.0 && r.until > r.from && r.until <= length + 0.01 && r.text.chars().count() <= MAX_TEXT)
    }
}

/// Typewriter: `text` shows until `until` seconds after the clip's start.
#[derive(Deserialize, Clone)]
struct Typed {
    text: String,
    until: f64,
}

impl Motion {
    /// Numbers that go into the filter graph: finite, in range, a few points each, times in order within the clip.
    fn valid(&self, length: f64, text: &str) -> bool {
        let points = |p: &[(f64, f64)], span: f64, lo: f64, hi: f64| {
            p.len() <= 64
                && p.iter().all(|&(t, v)| (0.0..=span + 0.01).contains(&t) && (lo..=hi).contains(&v))
                && p.windows(2).all(|w| w[1].0 - w[0].0 > 0.00005)
        };
        let all = |alpha: &[(f64, f64)], scale: &[(f64, f64)], dx: &[(f64, f64)], dy: &[(f64, f64)], turn: &[(f64, f64)], span: f64| {
            points(alpha, span, 0.0, 1.0) && points(scale, span, 0.0, 3.0) && points(dx, span, -2.0, 2.0) && points(dy, span, -2.0, 2.0) && points(turn, span, -1080.0, 1080.0)
        };
        all(&self.alpha, &self.scale, &self.dx, &self.dy, &self.turn, length)
            && self.cycle.as_ref().is_none_or(|c| (0.1..=10.0).contains(&c.period) && all(&c.alpha, &c.scale, &c.dx, &c.dy, &c.turn, c.period))
            && self.typing.len() <= 64
            && self.typing.iter().all(|s| (0.0..=length + 0.01).contains(&s.until) && s.text.len() <= text.len() + 1)
            && self.typing.windows(2).all(|w| w[1].until > w[0].until)
    }
}

/// Gain at `t` over the stretches `lo..=hi` of duck `points`, as halves of ifs: stretch k runs from point k-1 to point
/// k (0 is before the first, `points.len()` after the last). FFmpeg works out just the stretch at `t`, and the
/// expression stays a few levels deep: it gives up past ~96 (one long sum of lines broke at ~48 talk stretches).
fn duck_tree(points: &[(f64, f64)], lo: usize, hi: usize) -> String {
    // Bounds and lines rounded alike, so each line meets its bound.
    let ms = |t: f64| (t * 1000.0).round() / 1000.0;
    if lo == hi {
        return match (lo.checked_sub(1).map(|k| points[k]), points.get(lo)) {
            (Some((t0, g0)), Some(&(t1, g1))) if g1 != g0 => format!("{g0:.3}{:+.3}*(t{:+.3})/{:.3}", g1 - g0, -ms(t0), ms(t1) - ms(t0)),
            (Some((_, g)), _) => format!("{g:.3}"),
            (None, _) => format!("{:.3}", points[0].1),
        };
    }
    let mid = (lo + hi).div_ceil(2);
    format!("if(lt(t,{:.3}),{},{})", ms(points[mid - 1].0), duck_tree(points, lo, mid - 1), duck_tree(points, mid, hi))
}

/// A clip's mask (maskShapes.ts `maskAlpha`) as a geq expression of pixel X, Y in a W × H box at T seconds into the
/// clip: 0–255. Registers: 0 and 8 the mask's middle in pixels, 4 and 5 the pixel along the mask's own across and down
/// (in the box's shorter sides), 6 and 7 its half width and height, 9 how far round it anything can show (pixels for each
/// of those), 1–3 scratch. What changes only with time (0, 6–9) is worked out at each row's first pixel and kept, and
/// pixels too far away for the mask skip the sums: with both, a moving mask takes a fifth of the time.
fn mask_expr(m: &ShapeMask, keys: &KeyPoints) -> String {
    let at = |points: &[(f64, f64)], rest: f64| lerp(points, "T").unwrap_or_else(|| format!("{rest:.6}"));
    let (x, y, w, h) = (at(&keys.mask_x, m.x), at(&keys.mask_y, m.y), at(&keys.mask_w, m.w), at(&keys.mask_h, m.h));
    let soft = at(&keys.mask_soft, m.soft);
    let row = format!("if(eq(X,0),st(0,({x})*W-0.5);st(8,({y})*H-0.5);st(6,max({w},0.0001)/2);st(7,max({h},0.0001)/2);st(9,1.05*min(W,H)+(max({soft},0)*min(W,H)+2)/min(ld(6),ld(7))))");
    let turned = if keys.mask_angle.is_empty() {
        let (sin, cos) = m.angle.to_radians().sin_cos();
        format!("st(2,X-ld(0));st(3,Y-ld(8));st(4,(ld(2)*({cos:.9})+ld(3)*({sin:.9}))/min(W,H));st(5,(ld(3)*({cos:.9})-ld(2)*({sin:.9}))/min(W,H))")
    } else {
        format!(
            "st(1,({})*PI/180);st(2,X-ld(0));st(3,Y-ld(8));st(4,(ld(2)*cos(ld(1))+ld(3)*sin(ld(1)))/min(W,H));st(5,(ld(3)*cos(ld(1))-ld(2)*sin(ld(1)))/min(W,H))",
            at(&keys.mask_angle, m.angle)
        )
    };
    // The same sums as maskShapes.ts `maskDistance`, kind by kind.
    let (k1x, k1y) = (0.809_016_994_375, -0.587_785_252_292);
    let (bax, bay) = (0.5 * -k1y, 0.5 * k1x - 1.0);
    let distance = match m.kind {
        MaskKind::Split => "-ld(5)".to_string(),
        MaskKind::Band => "abs(ld(5))-ld(7)".to_string(),
        MaskKind::Circle => "(hypot(ld(4)/ld(6),ld(5)/ld(7))-1)*min(ld(6),ld(7))".to_string(),
        MaskKind::Rect => format!(
            "st(1,{:.6}*min(ld(6),ld(7)));st(2,abs(ld(4))-ld(6)+ld(1));st(3,abs(ld(5))-ld(7)+ld(1));hypot(max(ld(2),0),max(ld(3),0))+min(max(ld(2),ld(3)),0)-ld(1)",
            m.round.clamp(0.0, 1.0)
        ),
        MaskKind::Heart => "st(1,abs(ld(4)/(2*ld(6))*1.2071));st(2,(0.5-ld(5)/(2*ld(7)))*1.1036);st(3,0.5*max(ld(1)+ld(2),0));\
             if(gt(ld(1)+ld(2),1),hypot(ld(1)-0.25,ld(2)-0.75)-sqrt(2)/4,sqrt(min(ld(1)*ld(1)+(ld(2)-1)*(ld(2)-1),(ld(1)-ld(3))*(ld(1)-ld(3))+(ld(2)-ld(3))*(ld(2)-ld(3))))*sgn(ld(1)-ld(2)))\
             *min(2*ld(6)/1.2071,2*ld(7)/1.1036)"
            .to_string(),
        MaskKind::Star => format!(
            "st(1,abs(ld(4)/(2*ld(6))*1.902));st(2,-ld(5)/(2*ld(7))*1.809+0.0955);\
             st(3,2*max({k1x}*ld(1)+({k1y})*ld(2),0));st(1,ld(1)-ld(3)*{k1x});st(2,ld(2)-ld(3)*({k1y}));\
             st(3,2*max(-{k1x}*ld(1)+({k1y})*ld(2),0));st(1,ld(1)+ld(3)*{k1x});st(2,ld(2)-ld(3)*({k1y}));\
             st(1,abs(ld(1)));st(2,ld(2)-1);st(3,clip((ld(1)*{bax}+ld(2)*({bay}))/{},0,1));\
             hypot(ld(1)-{bax}*ld(3),ld(2)-({bay})*ld(3))*sgn(ld(2)*{bax}-ld(1)*({bay}))*min(2*ld(6)/1.902,2*ld(7)/1.809)",
            bax * bax + bay * bay
        ),
    };
    // Eased over the soft edge (at least a pixel); inverted, the other way round.
    let shown = "ld(1)*ld(1)*(3-2*ld(1))";
    let shown = if m.invert { format!("(1-{shown})") } else { shown.to_string() };
    let shown = format!("{turned};st(1,clip(0.5-({distance})/max({soft},1/min(W,H)),0,1));255*{shown}");
    let (across, down) = if keys.mask_angle.is_empty() && m.angle == 0.0 { ("ld(6)", "ld(7)") } else { ("hypot(ld(6),ld(7))", "hypot(ld(6),ld(7))") };
    match m.kind {
        // Without an end to them.
        MaskKind::Split | MaskKind::Band => format!("{row};{shown}"),
        _ => format!("{row};if(gt(abs(X-ld(0)),{across}*ld(9))+gt(abs(Y-ld(8)),{down}*ld(9)),{},{shown})", if m.invert { 255 } else { 0 }),
    }
}

/// A typewriter step's box side at `u` seconds as an FFmpeg expression: the first step whose `until` is still ahead,
/// `whole` after the last. Halves of ifs, so 64 steps stay 6 levels deep (FFmpeg gives up on deep expressions).
fn step_tree(steps: &[(f64, &Step)], whole: f64, side: fn(&Step) -> f64, u: &str) -> String {
    if steps.is_empty() {
        return format!("{whole:.2}");
    }
    // Before the middle step's end: that step or an earlier one; after it: a later one or the whole text.
    let mid = steps.len() / 2;
    format!("if(lt({u},{:.4}),{},{})", steps[mid].0, step_tree(&steps[..mid], side(steps[mid].1), side, u), step_tree(&steps[mid + 1..], whole, side, u))
}

/// `points`' value at `u` seconds, as `lerp`'s expression gives it (keyframes.ts `keyValue` for sampled points).
fn points_at(points: &[(f64, f64)], u: f64) -> f64 {
    let Some(&(_, last)) = points.last() else { return 1.0 };
    match points.iter().position(|&(t, _)| u < t) {
        Some(0) => points[0].1,
        None => last,
        Some(k) => {
            let ((t0, v0), (t1, v1)) = (points[k - 1], points[k]);
            v0 + (v1 - v0) * ((u - t0) / (t1 - t0)).clamp(0.0, 1.0)
        }
    }
}

/// Animation points (`Motion`) as an FFmpeg expression of `u` seconds: straight lines between them, the first and last
/// values held outside them (textMotion.ts `pointsAt`). None without points. An eased keyframe's many points go as the
/// one curve they lie on (`curve_from`): perspective reads the whole expression again for every frame.
fn lerp(points: &[(f64, f64)], u: &str) -> Option<String> {
    /// A stretch's last point, and its curve when it's more than a line.
    type Stretch = (usize, usize, Option<[f64; 4]>);
    fn tree(points: &[(f64, f64)], stretches: &[Stretch], u: &str) -> String {
        // Halves of halves: FFmpeg gives up on ifs some 96 deep, which nine smooth keyframes one inside the other are.
        if stretches.len() > 1 {
            let (before, after) = stretches.split_at(stretches.len() / 2);
            return format!("if(lt({u},{:.4}),{},{})", points[after[0].0].0, tree(points, before, u), tree(points, after, u));
        }
        let (from, to, curve) = &stretches[0];
        let ((t0, v0), (t1, v1)) = (points[*from], points[*to]);
        let p = format!("clip(({u}-{t0:.4})/{:.4},0,1)", t1 - t0);
        match curve {
            Some([a, b, c, d]) => format!("if(lt({u},{t1:.4}),{a:.6}+{p}*({b:.6}+{p}*({c:.6}+({d:.6})*{p})),{v1:.4})"),
            None => format!("if(lt({u},{t1:.4}),{v0:.4}+({:.4})*{p},{v1:.4})", v1 - v0),
        }
    }
    let (&(_, first), rest) = points.split_first()?;
    if rest.is_empty() {
        return Some(format!("{first:.4}"));
    }
    let mut stretches = Vec::new();
    let mut from = 0;
    while from + 1 < points.len() {
        let (to, curve) = curve_from(points, from).map_or((from + 1, None), |(to, c)| (to, Some(c)));
        stretches.push((from, to, curve));
        from = to;
    }
    Some(tree(points, &stretches, u))
}

/// The longest run of points from `from` on (at least ten, so corners stay corners) that lie on one curve
/// a + b·p + c·p² + d·p³, `p` 0 to 1 along it: its last point, and a, b, c and d.
fn curve_from(points: &[(f64, f64)], from: usize) -> Option<(usize, [f64; 4])> {
    let fit = |to: usize| {
        let ((t0, a), long) = (points[from], points[to].0 - points[from].0);
        // Through its ends and two points between.
        let at = |k: usize| ((points[k].0 - t0) / long, points[k].1 - a);
        let ((p, e), (q, f), (_, g)) = (at(from + (to - from) / 3), at(from + (to - from) * 2 / 3), at(to));
        // b + c·p + d·p² = e/p, and so on: Newton's divided differences.
        let (e, f) = (e / p, f / q);
        let (ef, fg) = ((f - e) / (q - p), (g - f) / (1.0 - q));
        let d = (fg - ef) / (1.0 - p);
        let c = ef - d * (p + q);
        let b = e - c * p - d * p * p;
        let near = |k: usize| {
            let (x, v) = at(k);
            // The points' times are rounded to a ten-thousandth of a second, so a fast curve is off by what it goes in that:
            // a turn, hundreds of degrees a second, stayed all its points.
            let speed = (b + x * (2.0 * c + x * 3.0 * d)).abs() / long;
            (x * (b + x * (c + x * d)) - v).abs() < 0.0002 + 0.0001 * speed
        };
        (from..=to).all(near).then_some([a, b, c, d])
    };
    let mut best = None;
    let mut to = from + 9;
    while to < points.len() {
        let Some(curve) = fit(to) else { break };
        best = Some((to, curve));
        to += 1;
    }
    best
}

/// A value that changes from frame to frame (from each frame number on) as an FFmpeg expression of `frame`.
fn frame_tree(steps: &[(u64, f64)], frame: &str) -> String {
    match steps {
        [] => "0".into(),
        [(_, v)] => v.to_string(),
        _ => {
            let (before, after) = steps.split_at(steps.len() / 2);
            format!("if(lt({frame},{}),{},{})", after[0].0, frame_tree(before, frame), frame_tree(after, frame))
        }
    }
}

/// Keyframes of a place (or `rest` without any) in pixels, on an even one wherever it rests, so it's sharp there: what
/// that's off by is shared out over the moves between.
fn on_even_pixels(points: &[(f64, f64)], rest: f64, to_pixels: impl Fn(f64) -> f64) -> Vec<(f64, f64)> {
    let points = if points.is_empty() { &[(0.0, rest)] } else { points };
    let rests = |i: usize| i == 0 || i + 1 == points.len() || points[i].1 == points[i - 1].1 || points[i].1 == points[i + 1].1;
    // As `placed` rounds.
    let off = |v: f64| 2.0 * (v / 2.0 - 0.5).ceil() - v;
    let offs: Vec<(f64, f64)> = points.iter().enumerate().filter(|&(i, _)| rests(i)).map(|(_, &(t, v))| (t, off(to_pixels(v)))).collect();
    points.iter().map(|&(t, v)| (t, to_pixels(v) + points_at(&offs, t))).collect()
}

/// When (in seconds `t` of the clip) any of `lists` isn't at its rest value, as a filter's `enable`: "0" when never.
fn busy(lists: &[(&Vec<(f64, f64)>, f64)], length: f64) -> String {
    let mut spans = Vec::new();
    for &(points, rest) in lists {
        let (Some(&first), Some(&last)) = (points.first(), points.last()) else { continue };
        let moves = points.windows(2).filter(|w| w.iter().any(|p| p.1 != rest)).map(|w| (w[0].0, w[1].0));
        // The first and last values hold outside the points.
        spans.extend((first.1 != rest).then_some((0.0, first.0)).into_iter().chain(moves).chain((last.1 != rest).then_some((last.0, length + 1.0))));
    }
    spans.sort_by(|a: &(f64, f64), b| a.0.total_cmp(&b.0));
    let mut joined: Vec<(f64, f64)> = Vec::new();
    for (from, to) in spans {
        match joined.last_mut() {
            Some(before) if from <= before.1 + 0.001 => before.1 = before.1.max(to),
            _ => joined.push((from, to)),
        }
    }
    if joined.is_empty() { "0".into() } else { joined.iter().map(|(a, b)| format!("between(t,{a:.4},{b:.4})")).collect::<Vec<_>>().join("+") }
}

/// A fade over the clip's own time: `fade_in` from `start` for `length`, or out.
struct Ramp {
    fade_in: bool,
    /// Through white (a flash transition) instead of see-through.
    white: bool,
    start: f64,
    length: f64,
}

/// Seconds a speed curve's piece takes to play the file from `a` to `x` (up to `b`), its speed going in a straight line
/// from `s0` at `a` to `s1` at `b`: the sum of 1 / speed, a logarithm (model.ts `curveSeconds`).
fn curve_seconds(a: f64, b: f64, s0: f64, s1: f64, x: f64) -> f64 {
    let k = (s1 - s0) / (b - a);
    if k.abs() < 1e-9 {
        (x - a) / s0
    } else {
        ((s0 + k * (x - a)) / s0).ln() / k
    }
}

impl ClipSpec {
    /// Seconds on the timeline (after the speed change).
    fn length(&self) -> f64 {
        if self.curve.is_empty() {
            (self.out - self.in_point) / self.speed
        } else {
            self.curve_pieces().map(|(a, b, s0, s1)| curve_seconds(a, b, s0, s1, b)).sum()
        }
    }
    /// The speed curve's straight pieces in seconds of the file played: (from, to, speed at from, speed at to).
    fn curve_pieces(&self) -> impl Iterator<Item = (f64, f64, f64, f64)> + '_ {
        let d = self.out - self.in_point;
        self.curve.windows(2).map(move |w| (w[0].0 * d, w[1].0 * d, w[0].1, w[1].1))
    }
    /// The picture's speed change: steady, or the curve's (each frame at `curve_seconds` of its time in the file, T).
    fn retime(&self) -> String {
        if self.curve.is_empty() {
            return if self.speed == 1.0 { String::new() } else { format!(",setpts=PTS/{:.4}", self.speed) };
        }
        let pieces: Vec<String> = self
            .curve_pieces()
            .map(|(a, b, s0, s1)| {
                let x = format!("(clip(T,{a:.4},{b:.4})-{a:.4})");
                let k = (s1 - s0) / (b - a);
                if k.abs() < 1e-9 {
                    format!("{x}/{s0:.4}")
                } else {
                    format!("log(1+{:.6}*{x})/{k:.6}", k / s0)
                }
            })
            .collect();
        format!(",setpts='({})/TB'", pieces.join("+"))
    }
    /// The sound's speed change, keeping its pitch: steady (`atempo`), or the curve's: rubberband told a new tempo every
    /// 0.1 s of the file, each step's length the exact `curve_seconds` so the sound stays with the picture (atempo lost
    /// ~1 ms at each new tempo: 0.1 s in 4 s). `i` names this clip's rubberband apart from other clips'.
    /// rubberband takes a new tempo up to a block early, and starts off by as much as its first tempo is from 1: in slow
    /// parts the sound drifted 0.24 s from the picture. So it starts on a moment of silence at 1x, cut off again, and
    /// hears each tempo a little late. Both times are measured at 48 kHz (`a_curves_sound_stays_with_its_picture`).
    fn tempo(&self, i: usize) -> String {
        if self.curve.is_empty() {
            return if self.speed == 1.0 { String::new() } else { atempo(self.speed) };
        }
        const STEP: f64 = 0.1;
        const SILENCE: f64 = 0.196;
        const LATE: f64 = 0.06;
        let pieces: Vec<_> = self.curve_pieces().collect();
        let seconds = |m: f64| -> f64 {
            pieces.iter().map(|&(a, b, s0, s1)| if m <= a { 0.0 } else { curve_seconds(a, b, s0, s1, m.min(b)) }).sum()
        };
        let d = self.out - self.in_point;
        let tempos: Vec<f64> = (0..(d / STEP).ceil().max(1.0) as usize)
            .map(|n| {
                let (from, to) = (n as f64 * STEP, ((n + 1) as f64 * STEP).min(d));
                (to - from) / (seconds(to) - seconds(from)).max(1e-6)
            })
            .collect();
        // The first at the block that starts nearest the silence's end; short blocks, as commands land between them.
        let commands: Vec<String> = tempos.iter().enumerate().map(|(n, t)| format!("{:.3} rubberband@c{i} tempo {t:.5}", if n == 0 { 0.26 } else { SILENCE + n as f64 * STEP + LATE })).collect();
        let silence = (SILENCE * 48000.0).round();
        format!(",aresample=48000,adelay={silence}S:all=1,asetnsamples=n=128:p=0,asendcmd=c='{}',rubberband@c{i}=tempo=1,atrim=start_sample={silence},asetpts=N/SR/TB", commands.join(";"))
    }
    fn end(&self) -> f64 {
        self.start + self.length()
    }
    /// Seconds of the file played `u` seconds into the clip: `length`'s sums the other way (model.ts `playedAt`).
    fn played(&self, u: f64) -> f64 {
        if self.curve.is_empty() {
            return u * self.speed;
        }
        let mut left = u;
        for (a, b, s0, s1) in self.curve_pieces() {
            let whole = curve_seconds(a, b, s0, s1, b);
            if left <= whole {
                let k = (s1 - s0) / (b - a);
                return a + if k.abs() < 1e-9 { left * s0 } else { s0 * ((k * left).exp() - 1.0) / k };
            }
            left -= whole;
        }
        self.out - self.in_point
    }
    /// A snapshot `at` seconds on the timeline: how many of the clip's first frames it can leave out, all but the last
    /// two before it. None until its transition in is over, which is made from its first frames (`reveal_in`).
    fn skipped(&self, at: f64, fps: u32) -> u64 {
        let u = at - self.start;
        if u < self.transition_in + 0.1 { 0 } else { ((u * f64::from(fps)) as u64).saturating_sub(2) }
    }

    /// The picture behind it, as the id of its media.
    fn behind_picture(&self) -> Option<&str> {
        match &self.behind {
            Some(Behind::Picture { media_id }) => Some(media_id),
            _ => None,
        }
    }

    /// The clip in its own time, without its fades, transitions and opacity: how it's drawn on what's behind it
    /// (`behind`); those then go on the two together.
    fn bare(&self) -> ClipSpec {
        let mut clip = ClipSpec { start: 0.0, fade_in: 0.0, fade_out: 0.0, transition_in: 0.0, transition_out: 0.0, opacity: 1.0, ..self.clone() };
        if let Some(keys) = &mut clip.keys {
            keys.opacity.clear();
        }
        clip
    }

    /// Every fade the clip has, in its own time: fades, and its share of transitions. A
    /// crossfade fades the incoming clip in over the outgoing one (whose picture stays); a dip
    /// fades the outgoing clip out in the first half and the incoming one in the second half.
    /// The sound's share of transitions is `transition_sound` instead.
    fn ramps(&self, sound: bool) -> Vec<Ramp> {
        let length = self.length();
        let mut ramps = Vec::new();
        if self.fade_in > 0.0 {
            ramps.push(Ramp { white: false, fade_in: true, start: 0.0, length: self.fade_in });
        }
        if self.fade_out > 0.0 {
            ramps.push(Ramp { white: false, fade_in: false, start: length - self.fade_out, length: self.fade_out });
        }
        if sound && self.sound_fade_in > 0.0 {
            ramps.push(Ramp { white: false, fade_in: true, start: 0.0, length: self.sound_fade_in.min(length) });
        }
        if sound && self.sound_fade_out > 0.0 {
            let d = self.sound_fade_out.min(length);
            ramps.push(Ramp { white: false, fade_in: false, start: length - d, length: d });
        }
        if self.transition_in > 0.0 && !sound {
            let white = matches!(self.transition_in_kind, TransitionKind::Flash | TransitionKind::FadeWhite);
            match self.transition_in_kind {
                TransitionKind::Dip | TransitionKind::Flash | TransitionKind::FadeWhite => ramps.push(Ramp {
                    white,
                    fade_in: true,
                    start: self.transition_in / 2.0,
                    length: self.transition_in / 2.0,
                }),
                // Otherwise the picture moves in or is uncovered (`slide`, `reveal_in`).
                k if k.fades_in() => ramps.push(Ramp { white: false, fade_in: true, start: 0.0, length: self.transition_in }),
                _ => {}
            }
            // A flash's incoming clip stays hidden until the outgoing one is all white, or its own white covers that.
            if white {
                ramps.push(Ramp { white: false, fade_in: true, start: self.transition_in / 2.0, length: 0.001 });
            }
        }
        // Otherwise the picture stays under the incoming one (moved or zoomed, but whole).
        if self.transition_out > 0.0
            && !sound
            && matches!(self.transition_out_kind, TransitionKind::Dip | TransitionKind::Flash | TransitionKind::FadeWhite)
        {
            ramps.push(Ramp {
                white: matches!(self.transition_out_kind, TransitionKind::Flash | TransitionKind::FadeWhite),
                fade_in: false,
                start: length - self.transition_out,
                length: self.transition_out / 2.0,
            });
        }
        ramps
    }

    /// The sound through its transitions, matching the preview (model.ts `transitionGain`): an equal-power crossfade
    /// (sine in, cosine out, so the two clips together stay as loud), dipped in the middle down to the transition's
    /// volume. A `volume` filter over the clip's own time; nothing without transitions.
    fn transition_sound(&self) -> String {
        let dip = |p: &str, volume: f64| format!("(1-{:.3}*sin(PI*{p}))", 1.0 - volume.clamp(0.0, 1.0));
        let mut gain = Vec::new();
        if self.transition_in > 0.0 {
            let p = format!("clip(t/{},0,1)", secs(self.transition_in));
            gain.push(format!("sin(PI/2*{p})*{}", dip(&p, self.transition_in_volume)));
        }
        if self.transition_out > 0.0 {
            let p = format!("clip((t-{})/{},0,1)", secs(self.length() - self.transition_out), secs(self.transition_out));
            gain.push(format!("cos(PI/2*{p})*{}", dip(&p, self.transition_out_volume)));
        }
        if gain.is_empty() {
            return String::new();
        }
        format!(",volume='{}':eval=frame", gain.join("*"))
    }

    /// Picture filters after the cut: reverse, mirror, crop, speed. Each starts with a comma.
    fn picture_edits(&self) -> String {
        let mut chain = String::new();
        // First: it keeps every frame in memory, and until an edit a repeated frame (`clip_frames`) is one picture.
        if self.reverse {
            chain.push_str(",reverse");
        }
        if self.mirror {
            chain.push_str(",hflip");
        }
        let [l, t, r, b] = self.crop;
        if l > 0.0 || t > 0.0 || r > 0.0 || b > 0.0 {
            // Each side to its nearest pixel: `crop` alone takes even ones, and up to 2 px of what was cut off showed.
            let (right, bottom) = (1.0 - r, 1.0 - b);
            chain.push_str(&format!(
                ",crop=w='max(1,round(iw*{right:.6})-round(iw*{l:.6}))':h='max(1,round(ih*{bottom:.6})-round(ih*{t:.6}))':x='round(iw*{l:.6})':y='round(ih*{t:.6})':exact=1"
            ));
        }
        // Turned after the crop (the crop is set on the upright picture), as the preview does.
        chain.push_str(match self.rotate {
            90 => ",transpose=clock",
            180 => ",hflip,vflip",
            270 => ",transpose=cclock",
            _ => "",
        });
        chain.push_str(&self.retime());
        chain
    }

    /// Smooth slow-mo: in-between frames up to the export's frame rate, made from the motion
    /// between frames (slow: a few frames a second), instead of each frame shown longer.
    fn smooth_frames(&self, fps: u32) -> String {
        if self.smooth && self.speed < 1.0 && self.curve.is_empty() {
            format!(",minterpolate=fps={fps}:mi_mode=mci:mc_mode=aobmc:me_mode=bidir:vsbmc=1")
        } else {
            String::new()
        }
    }

    /// Picture edits, scaling into the frame, and Smooth slow-mo in-between frames.
    fn picture_chain(&self, w: u32, h: u32, fps: u32) -> String {
        format!("setpts=PTS-STARTPTS{},{}", self.picture_edits(), self.scaled(w, h, fps))
    }

    /// `picture_chain` after the edits.
    fn scaled(&self, w: u32, h: u32, fps: u32) -> String {
        let scale = match self.aspect {
            Some(a) => {
                // Stretched box matching Preview `PictureLayer` and `layerBox.ts`, even dimensions for 4:2:0 / filters.
                let (fw, fh) = (f64::from(w), f64::from(h));
                let (box_aspect, frame_aspect) = (1.0 / a, fw / fh);
                let wider = box_aspect >= frame_aspect;
                let fit_w = if self.fill {
                    if wider { box_aspect / frame_aspect } else { 1.0 }
                } else if wider {
                    1.0
                } else {
                    box_aspect / frame_aspect
                };
                let even = |v: f64| ((v / 2.0).round() * 2.0).max(2.0);
                let raw_w = fw * fit_w * self.size;
                let (sw, sh) = (even(raw_w), even(raw_w * a));
                format!("scale=w={sw}:h={sh}")
            }
            None => format!("scale={}", self.fitted(w, h)),
        };
        format!(
            "{scale},setsar=1{}{}",
            self.smooth_frames(fps),
            self.see_through()
        )
    }

    /// The size of a picture without a stretched box, as `scale`'s options: inside size × the frame (or covering it, with
    /// `fill`), keeping its shape, to the nearest even sides: always rounded down, an 854 × 480 video left a black line
    /// along the frame.
    fn fitted(&self, w: u32, h: u32) -> String {
        let (bw, bh) = (f64::from(w) * self.size, f64::from(h) * self.size);
        let pick = if self.fill { "max" } else { "min" };
        format!("w='max(2,2*round({pick}({bw:.2},{bh:.2}*iw/ih)/2))':h='max(2,2*round({pick}({bh:.2},{bw:.2}*ih/iw)/2))'")
    }

    fn see_through(&self) -> String {
        if self.opacity < 1.0 { format!(",format=rgba,colorchannelmixer=aa={:.3}", self.opacity) } else { String::new() }
    }

    /// See-through for more than a fade or a soft edge: an HDR export mixes it in ordinary numbers (`ordinary`).
    /// shortcut: fades, crossfades and soft masks are mixed as PQ, so darker halfway than in the preview (65 ms more for each
    /// 1080p frame otherwise); mix those frames too if it's noticed.
    fn seen_through(&self) -> bool {
        self.opacity < 1.0 || self.keys.as_ref().is_some_and(|k| !k.opacity.is_empty())
    }

    /// A posed clip that moves: the filters that shift each of its frames by part of a pixel, and the even pixel the overlay
    /// puts it on (4:2:0 colour needs even ones, and a slow move on those alone went 2, 0, 2 pixels a frame), as steps from
    /// a frame number on. None when it stays put. `canvas`: the see-through one `pose` centres it on, at least this big.
    /// `layer`: a drawn picture's size, as `pose` crops it.
    /// The shift is `convolution` by commands: perspective reads its expressions again for every frame, and those of a
    /// long way took a quarter of a second each.
    #[allow(clippy::type_complexity, clippy::too_many_arguments)]
    fn moved(&self, i: usize, (w, h, fps): (u32, u32, u32), own: (f64, f64), layer: (f64, f64), canvas: Option<(u32, u32)>, motion: &Motion, work: &Path) -> Result<Option<(String, Vec<(u64, f64)>, Vec<(u64, f64)>)>, String> {
        let keys = self.keys.clone().unwrap_or_default();
        let looped = motion.cycle.as_ref();
        let slides = !motion.dx.is_empty() || !motion.dy.is_empty() || looped.is_some_and(|c| !c.dx.is_empty() || !c.dy.is_empty());
        if !self.steps.is_empty() || !(slides || keys.x.len() > 1 || keys.y.len() > 1 || !keys.size.is_empty()) {
            return Ok(None);
        }
        let frames = (self.length() * f64::from(fps)).ceil().max(1.0) as u64;
        // Where the layer's left (or top) goes in each frame, in pixels.
        let way = |side: u32, own: f64, drawn: f64, canvas: Option<u32>, points: &[(f64, f64)], rest: f64, slide: &[(f64, f64)], sway: &[(f64, f64)]| -> Vec<f64> {
            let side = f64::from(side);
            let even = 2.0 * (own / 2.0).round();
            // The box, and its layer: itself, cropped to the frame on a canvas, or the picture it's drawn in.
            let (whole, layer) = match (self.reference.is_some(), canvas.is_some()) {
                (true, _) => (own, drawn),
                (false, true) => (own.min(side), even.min(side)),
                (false, false) => (own, even),
            };
            let layer = canvas.map_or(layer + 4.0, |c| layer + 4.0 * ((f64::from(c) - layer) / 4.0).ceil());
            let rests = on_even_pixels(points, rest, |v| v * (side - whole) + (whole - layer) / 2.0);
            (0..=frames)
                .map(|n| {
                    let u = n as f64 / f64::from(fps);
                    let at = if keys.size.is_empty() {
                        points_at(&rests, u)
                    } else {
                        let whole = whole * points_at(&keys.size, u).max(0.001);
                        (if points.is_empty() { rest } else { points_at(points, u) }) * (side - whole) + (whole - layer) / 2.0
                    };
                    let slid = if slide.is_empty() { 0.0 } else { points_at(slide, u) };
                    let swayed = looped.filter(|_| !sway.is_empty()).map_or(0.0, |c| points_at(sway, u % c.period));
                    at + (slid + swayed) * side
                })
                .collect()
        };
        let none = Vec::new();
        let across = way(w, own.0, layer.0, canvas.map(|c| c.0), &keys.x, self.x, &motion.dx, looped.map_or(&none, |c| &c.dx));
        let down = way(h, own.1, layer.1, canvas.map(|c| c.1), &keys.y, self.y, &motion.dy, looped.map_or(&none, |c| &c.dy));
        if across.iter().all(|x| *x == across[0]) && down.iter().all(|y| *y == down[0]) {
            return Ok(None);
        }
        // Each frame the mean of the pixels it lies between, in 128ths; colour at half the size goes half as far.
        let nearest = |p: f64| 2.0 * ((p + 1.0) / 2.0).floor();
        let taps = |by: f64| {
            let k = (by.abs() * 128.0).round() as i64;
            if by >= 0.0 { [k, 128 - k, 0] } else { [0, 128 - k, k] }
        };
        let matrix = |x: f64, y: f64| taps(y).iter().flat_map(|v| taps(x).map(|h| (v * h).to_string())).collect::<Vec<_>>().join(" ");
        let drawn = self.reference.is_some();
        let (mut commands, mut last, mut spans) = (String::new(), String::new(), Vec::<(f64, f64)>::new());
        for (n, (x, y)) in across.iter().zip(&down).enumerate() {
            let (by_x, by_y) = (x - nearest(*x), y - nearest(*y));
            let (full, half) = (matrix(by_x, by_y), matrix(by_x / 2.0, by_y / 2.0));
            let from = (n as f64 - 0.5).max(0.0) / f64::from(fps);
            if full != last {
                let colour = if drawn { &full } else { &half };
                commands.push_str(&format!("{from:.4} convolution@v{i} 0m '{full}', convolution@v{i} 3m '{full}', convolution@v{i} 1m '{colour}', convolution@v{i} 2m '{colour}';\n"));
                last = full;
            }
            if by_x.abs().max(by_y.abs()) >= 1.0 / 256.0 {
                let until = from + 1.0 / f64::from(fps);
                match spans.last_mut() {
                    Some(before) if from - before.1 < 0.5 => before.1 = until,
                    _ => spans.push((from, until)),
                }
            }
        }
        std::fs::write(work.join(format!("move{i}.cmd")), commands).map_err(|e| format!("Couldn't prepare a move: {e}"))?;
        let only = if spans.is_empty() { "0".to_string() } else { spans.iter().map(|(a, b)| format!("between(t,{a:.4},{b:.4})")).collect::<Vec<_>>().join("+") };
        let (format, room) = (if drawn { "gbrap" } else { "yuva420p|yuva420p10le" }, if canvas.is_some() { "" } else { "pad=w=iw+4:h=ih+4:x=2:y=2:color=black@0," });
        // Mixed with the empty rim premultiplied, or a dark line would run along a light clip's edges.
        let shift = format!(",format={format},{room}premultiply=inplace=1:enable='{only}',sendcmd=f=move{i}.cmd,convolution@v{i}=enable='{only}',unpremultiply=inplace=1:enable='{only}'");
        let steps = |way: &[f64]| {
            let mut steps: Vec<(u64, f64)> = way.iter().enumerate().map(|(n, p)| (n as u64, nearest(*p))).collect();
            steps.dedup_by_key(|s| s.1);
            steps
        };
        Ok(Some((shift, steps(&across), steps(&down))))
    }

    /// Opacity keyframes times an animation's own fade and its loop's, as commands in `alpha{id}.cmd`, one a frame where
    /// it changes. Empty without any.
    fn keyed_fade(&self, id: &str, motion: &Motion, fps: u32, work: &Path) -> Result<String, String> {
        let none = Vec::new();
        let keys = self.keys.as_ref().map_or(&none, |k| &k.opacity);
        let looped = motion.cycle.as_ref();
        if keys.is_empty() && motion.alpha.is_empty() && looped.is_none_or(|c| c.alpha.is_empty()) {
            return Ok(String::new());
        }
        let frames = (self.length() * f64::from(fps)).ceil().max(1.0) as u64;
        let value = |n: u64| {
            let u = n as f64 / f64::from(fps);
            (points_at(keys, u) * points_at(&motion.alpha, u) * looped.map_or(1.0, |c| points_at(&c.alpha, u % c.period))).clamp(0.0, 1.0)
        };
        let mut commands = String::new();
        let mut last = -1.0;
        for n in 0..=frames {
            let v = value(n);
            if (v - last).abs() >= 0.002 {
                // Half a frame early: a time rounded up past its frame would only reach the next one.
                commands.push_str(&format!("{:.4} colorchannelmixer@a{id} aa {v:.3};\n", (n as f64 - 0.5).max(0.0) / f64::from(fps)));
                last = v;
            }
        }
        std::fs::write(work.join(format!("alpha{id}.cmd")), commands).map_err(|e| format!("Couldn't prepare a fade: {e}"))?;
        // No format named: FFmpeg picks one with see-through that keeps an HDR layer's 10 bits.
        Ok(format!(",sendcmd=f=alpha{id}.cmd,colorchannelmixer@a{id}=aa={:.3}", value(0)))
    }

    /// Moved, sized, turned or faded by keyframes or an animation (a text's own, `draw_text` does), or turned by a free
    /// angle, or drawn centred by the page (`reference`): drawn by `pose`, not placed as it is.
    fn posed(&self) -> bool {
        self.reference.is_some() || self.angle.abs() > 0.01 || (self.role != Role::Text && self.motion.is_some()) || self.keys.as_ref().is_some_and(|k| k.all()[..5].iter().any(|p| !p.is_empty()))
    }

    /// A video or picture's box in the export at its own (largest) size, as `picture_chain` scales it, in pixels.
    /// `shown`: the file's picture size, when known.
    fn own_box(&self, shown: Option<(u32, u32)>, w: u32, h: u32) -> (f64, f64) {
        let (fw, fh) = (f64::from(w), f64::from(h));
        match (self.aspect, shown) {
            (Some(a), _) => {
                let (box_aspect, frame_aspect) = (1.0 / a, fw / fh);
                let wider = box_aspect >= frame_aspect;
                let fit_w = match (self.fill, wider) {
                    (true, true) | (false, false) => box_aspect / frame_aspect,
                    _ => 1.0,
                };
                let bw = fw * fit_w * self.size;
                (bw, bw * a)
            }
            (None, Some((sw, sh))) => {
                let [l, t, r, b] = self.crop;
                let (mut sw, mut sh) = (f64::from(sw) * (1.0 - l - r), f64::from(sh) * (1.0 - t - b));
                if self.rotate == 90 || self.rotate == 270 {
                    std::mem::swap(&mut sw, &mut sh);
                }
                let (bw, bh) = (fw * self.size, fh * self.size);
                let k = if self.fill { (bw / sw).max(bh / sh) } else { (bw / sw).min(bh / sh) };
                (sw * k, sh * k)
            }
            (None, None) => (fw * self.size, fh * self.size),
        }
    }

    /// How much of the frame-sized picture the page drew (`reference`) has anything on it, as far to both sides of its middle:
    /// only that is turned, sized and moved (as whole frames, a title and a shape took an export three times as long). None
    /// for all of it, also a typewriter's: each of its steps is a picture of its own.
    fn drawn_part(&self, w: u32, h: u32) -> Option<(u32, u32)> {
        self.reference.filter(|_| self.steps.is_empty())?;
        let picture = image::load_from_memory(&shape_bytes(&self.picture)?).ok()?.into_rgba8();
        if picture.dimensions() != (w, h) {
            return None;
        }
        // Each pixel's far edge from the middle, twice: the side that takes it in.
        let (across, down) = picture.enumerate_pixels().filter(|(_, _, p)| p[3] > 0).fold((0_u32, 0_u32), |(across, down), (x, y, _)| (across.max((2 * x + 1).abs_diff(w) + 1), down.max((2 * y + 1).abs_diff(h) + 1)));
        Some((across.max(16).min(w), down.max(16).min(h)))
    }

    /// A posed clip, its layer centred in a see-through canvas (as big as it gets, or its diagonal when it turns): the filters that size, turn and
    /// fade it for each of its frames (`in` counts them from its first), and the overlay's x and y (timeline `t`) that
    /// put it where its keyframes say, as the preview's box (`x` is a share of the room left round the box). Opacity
    /// keyframes are commands (`keyed_fade`). A text's own animation (`motion`) adds
    /// its size × about the middle, its move down and its fade; a typewriter step is placed by its own box (`steps`).
    /// `deep`: a 10-bit layer (an HDR export's video or picture), turned by `rotate` and sized by `scale`, which keep its
    /// bits (perspective is 8-bit); its canvas then changes size as it's sized, and the overlay centres it by `w` and `h`.
    /// One that moves goes by parts of a pixel (`moved`), but not a `deep` one that's sized. `snapshot`: its frames keep
    /// their own times (`starting`).
    fn pose(&self, i: usize, (w, h, fps): (u32, u32, u32), own_box: (f64, f64), work: &Path, deep: bool, snapshot: bool) -> Result<(String, String, String), String> {
        // A picture's box is cropped to the frame (`room`); a drawn one is as big as it is.
        let (bw, bh) = if self.reference.is_some() { own_box } else { (own_box.0.min(f64::from(w)), own_box.1.min(f64::from(h))) };
        let keys = self.keys.clone().unwrap_or_default();
        let still = Motion::default();
        let motion = self.motion.as_ref().unwrap_or(&still);
        let at = |points: &[(f64, f64)], u: &str, rest: f64| lerp(points, u).unwrap_or_else(|| format!("{rest:.4}"));
        // The text animation's points and its loop's, at `u` seconds into the clip (`draw_text` does the same).
        let animated = |points: &[(f64, f64)], cycle: fn(&Cycle) -> &[(f64, f64)], u: &str| {
            let looped = motion.cycle.as_ref().and_then(|c| lerp(cycle(c), &format!("mod({u},{:.4})", c.period)));
            [lerp(points, u), looped].into_iter().flatten().collect::<Vec<_>>()
        };
        let grows = !motion.scale.is_empty() || motion.cycle.as_ref().is_some_and(|c| !c.scale.is_empty());
        // Size keys are shares of the clip's largest size, the one its layer is drawn at; that size places the box.
        let zoom = |u: &str| lerp(&keys.size, u).map_or_else(|| "1".to_string(), |share| format!("max(0.001,{share})"));
        // The layer itself is also sized by its animation, which the preview does about the box's middle, after placing it.
        let layer_zoom = |u: &str| {
            let grow = animated(&motion.scale, |c| &c.scale, u);
            if grow.is_empty() { zoom(u) } else { format!("max(0.001,{}*{})", zoom(u), grow.join("*")) }
        };
        let turn = |u: &str| {
            let own: String = animated(&motion.turn, |c| &c.turn, u).iter().map(|t| format!("+{t}")).collect();
            format!("(({}{own})*PI/180)", at(&keys.angle, u, self.angle))
        };
        // The layer, and what of it stays in sight as it turns: a picture that couldn't be cropped to what's drawn on it is a
        // whole frame round its box.
        let drawn = self.drawn_part(w, h).map(|(dw, dh)| (f64::from(dw), f64::from(dh)));
        let seen = drawn.unwrap_or((bw, bh));
        let layer = if self.reference.is_some() { drawn.unwrap_or((f64::from(w), f64::from(h))) } else { seen };
        // The canvas takes in the layer; it's as wide and tall as its diagonal when it turns, so a corner, turned and moved
        // off the middle, is never cut by the canvas's edge.
        let looped = motion.cycle.as_ref();
        let turns = self.angle.abs() > 0.01 || !keys.angle.is_empty() || !motion.turn.is_empty() || looped.is_some_and(|c| !c.turn.is_empty());
        // One that also grows while it's moved off the middle: as big as it gets, or the canvas's edge would show.
        let most = |points: &[(f64, f64)]| points.iter().map(|p| p.1).fold(1.0, f64::max);
        let grown = most(&motion.scale) * looped.map_or(1.0, |c| most(&c.scale));
        // A shape bigger than the frame comes as large as it fits, its size keys past 1 (engine.ts `posedShape`): room for all
        // of that too, but no more than reaches the frame's far edge from the box's middle, wherever that goes.
        let largest = most(&keys.size);
        let farthest = |points: &[(f64, f64)], rest: f64| points.iter().map(|p| (p.1 - rest).abs()).fold(0.0, f64::max);
        let far_edge = |side: u32, own: f64, points: &[(f64, f64)], at: f64, slide: &[(f64, f64)], sway: &[(f64, f64)]| {
            let side = f64::from(side);
            let off = farthest(points, 0.5).max((at - 0.5).abs()) * side.max(own * largest - side);
            side + 2.0 * (off + (farthest(slide, 0.0) + farthest(sway, 0.0)) * side)
        };
        let none = Vec::new();
        let edges = (
            far_edge(w, bw, &keys.x, self.x, &motion.dx, looped.map_or(&none, |c| &c.dx)),
            far_edge(h, bh, &keys.y, self.y, &motion.dy, looped.map_or(&none, |c| &c.dy)),
        );
        let room_for = |layer: f64, seen_side: f64, edge: f64| {
            let reach = if turns { seen.0.hypot(seen.1) } else { seen_side } * grown;
            (layer.max(reach).max((reach * largest).min(edge)) / 2.0).ceil() as u32 * 2 + 2 * POSE_MARGIN
        };
        let (cw, ch) = (room_for(layer.0, seen.0, edges.0), room_for(layer.1, seen.1, edges.1));
        // Each output corner shows the canvas point the turn and size, undone about the middle, take it to.
        // perspective's `in` is 1 on the first frame.
        let own = format!("((in-1)/{fps})");
        let (z, a) = (layer_zoom(&own), turn(&own));
        let corner = |px: &str, py: &str| {
            let (dx, dy) = (format!("({px}-W/2)"), format!("({py}-H/2)"));
            (format!("W/2+(cos({a})*{dx}+sin({a})*{dy})/{z}"), format!("H/2+(-sin({a})*{dx}+cos({a})*{dy})/{z}"))
        };
        let corners = [corner("0", "0"), corner("W", "0"), corner("0", "H"), corner("W", "H")];
        let perspective = corners.iter().enumerate().map(|(k, (x, y))| format!("x{k}='{x}':y{k}='{y}'")).collect::<Vec<_>>().join(":");
        // Only moved or faded: placed as it is, no canvas (perspective is 8-bit, and slow on a big frame).
        let sized = !keys.size.is_empty() || grows;
        let canvas = turns || sized;
        // An even number of pixels round each side: pad rounds an odd one down, and the picture sat 2 pixels off the middle.
        let room = format!(",crop=w='min(iw,{w})':h='min(ih,{h})',pad=w='iw+4*ceil(({cw}-iw)/4)':h='ih+4*ceil(({ch}-ih)/4)':x=(ow-iw)/2:y=(oh-ih)/2:color=black@0");
        // A deep layer's time is its own from 0 here (`t`; these filters' `n` starts at 1). It's sized last: a format
        // change after it (the fade's colorchannelmixer works in RGB) would be scaled back to the first frame's size.
        let deep_own = "t";
        // Only animated, not sized or turned otherwise: left alone (and quicker) while the animation rests.
        let steady = keys.size.is_empty() && keys.angle.is_empty() && self.angle.abs() <= 0.01 && looped.is_none_or(|c| c.scale.is_empty() && c.turn.is_empty());
        let only_when = if steady { format!(":enable='{}'", busy(&[(&motion.scale, 1.0), (&motion.turn, 0.0)], self.length())) } else { String::new() };
        let (posed, resized) = match (canvas, deep) {
            (false, _) => (String::new(), String::new()),
            (true, false) => (format!("{room},perspective={perspective}:interpolation=linear:eval=frame{only_when}"), String::new()),
            (true, true) => {
                let turned = if turns { format!(",rotate=a='{}':fillcolor=none", turn(deep_own)) } else { String::new() };
                let z = layer_zoom(deep_own);
                // Even sizes for 4:2:0.
                let resized = if sized { format!(",scale=w='max(2,trunc(iw*{z}/2)*2)':h='max(2,trunc(ih*{z}/2)*2)':eval=frame") } else { String::new() };
                (format!("{room}{turned}"), resized)
            }
        };
        let mut filters = drawn.map_or(String::new(), |(dw, dh)| format!(",crop={dw}:{dh}")) + &posed;
        let moved = if deep && sized { None } else { self.moved(i, (w, h, fps), own_box, layer, canvas.then_some((cw, ch)), motion, work)? };
        if let Some((shift, _, _)) = &moved {
            filters.push_str(shift);
        }
        filters.push_str(&self.keyed_fade(&i.to_string(), motion, fps, work)?);
        filters.push_str(&resized);
        if let Some((_, x, y)) = moved {
            let frame = if snapshot { format!("floor((t-{})*{fps}+0.01)", secs(self.start)) } else { format!("(round(t*{fps})-{})", frame_at(self.start, fps)) };
            return Ok((filters, frame_tree(&x, &frame), frame_tree(&y, &frame)));
        }
        // Where the box's middle is at timeline time `t`, minus the canvas's half: the canvas's top left.
        let u = format!("(t-{})", secs(self.start));
        let (kx, ky) = (at(&keys.x, &u, self.x), at(&keys.y, &u, self.y));
        let moved = |points: Vec<String>, side: char| if points.is_empty() { String::new() } else { format!("+({})*{side}", points.join("+")) };
        let right = moved(animated(&motion.dx, |c| &c.dx, &u), 'W');
        let down = moved(animated(&motion.dy, |c| &c.dy, &u), 'H');
        // The box placed: the whole text's, or a typewriter step's while it shows.
        let typing = motion.typing.iter().map(|s| s.until).zip(&self.steps).collect::<Vec<_>>();
        let (bw, bh) = (step_tree(&typing, bw, |s| s.reference.0, &u), step_tree(&typing, bh, |s| s.reference.1, &u));
        if !canvas {
            return Ok(match self.reference {
                // Drawn centred on a picture of its own: that picture moved so the box's middle is where the preview's is.
                Some(_) => (filters, format!("({kx})*(W-{bw})+({bw})/2-w/2{right}"), format!("({ky})*(H-{bh})+({bh})/2-h/2{down}")),
                None => (filters, format!("({kx})*(W-w){right}"), format!("({ky})*(H-h){down}")),
            });
        }
        // The canvas's middle on the box's: `w` and `h` are its size now (a deep one changes size as it's sized).
        let z = zoom(&u);
        let x = format!("({kx})*(W-({bw})*{z})+({bw})*{z}/2-w/2{right}");
        let y = format!("({ky})*(H-({bh})*{z})+({bh})*{z}/2-h/2{down}");
        Ok((filters, x, y))
    }

    /// Picture fades to transparent (what's below shows through; black at the bottom).
    fn picture_fades(&self) -> String {
        self.ramps(false)
            .iter()
            // A flash fades the picture itself to white (each clip is fully white at the join, the later one on top).
            .map(|r| format!(",fade=t={}:st={}:d={}:{}", if r.fade_in { "in" } else { "out" }, secs(r.start.max(0.0)), secs(r.length), if r.white { "color=white" } else { "alpha=1" }))
            .collect()
    }

    /// Slide transitions: added to the overlay's x (`axis` 'W') or y ('H') in timeline time `t`, eased like the preview
    /// (model.ts `transitionMix`). Empty without one.
    fn slide(&self, axis: char) -> String {
        let ease = |from: f64, d: f64| format!("(0.5-0.5*cos(PI*clip((t-{})/{},0,1)))", secs(from), secs(d));
        let along = |kind: TransitionKind| {
            let (x, y) = kind.slide_from();
            if axis == 'W' { x } else { y }
        };
        let sign = |d: i8| if d > 0 { '+' } else { '-' };
        let mut moved = String::new();
        let from = along(self.transition_in_kind);
        if self.transition_in > 0.0 && from != 0 {
            moved.push_str(&format!("{}{axis}*(1-{})", sign(from), ease(self.start, self.transition_in)));
        }
        // The outgoing clip leaves the way the next one comes in (Cover keeps it still; Reveal slides it out at an even
        // speed while xfade uncovers the incoming one).
        if self.transition_out > 0.0 {
            let out_from = self.end() - self.transition_out;
            if self.transition_out_kind.slides_out() {
                let to = -along(self.transition_out_kind);
                if to != 0 {
                    moved.push_str(&format!("{}{axis}*{}", sign(to), ease(out_from, self.transition_out)));
                }
            } else if axis == 'W' && matches!(self.transition_out_kind, TransitionKind::RevealLeft | TransitionKind::RevealRight) {
                let dir = if self.transition_out_kind == TransitionKind::RevealLeft { '-' } else { '+' };
                moved.push_str(&format!("{dir}W*clip((t-{})/{},0,1)", secs(out_from), secs(self.transition_out)));
            }
        }
        moved
    }

    /// Zoom, spin, squeeze and blur transitions on the clip's own picture, in its own time (`in` counts its frames, `t`
    /// is seconds), after it has a see-through layer (the turned corners), for a `w` × `h` frame. Each starts with a comma.
    fn transition_moves(&self, (w, h, fps): (u32, u32, u32)) -> String {
        let mut chain = String::new();
        let mut step = |from: f64, d: f64, incoming: bool, kind: TransitionKind| {
            let e = |time: &str| format!("(0.5-0.5*cos(PI*clip(({time}-{})/{},0,1)))", secs(from), secs(d));
            // Only while it lasts: perspective, rotate and gblur redraw every pixel.
            let on = format!("enable='between(t,{},{})'", secs(from), secs(from + d));
            if kind == TransitionKind::Spin {
                // Turned first, then zoomed, as the preview's `rotate() scale()`: the outgoing clip turns a quarter
                // clockwise, the incoming one comes in from a quarter back.
                let a = if incoming { format!("-PI/2*(1-{})", e("t")) } else { format!("PI/2*{}", e("t")) };
                chain.push_str(&format!(",{}", timed(&format!("rotate=a='{a}':c=black@0"), &on)));
            }
            if matches!(kind, TransitionKind::Zoom | TransitionKind::ZoomInBlur | TransitionKind::Spin) {
                // The incoming clip settles from 1.5× to 1×; the outgoing one zooms from 1× to 1.5×.
                let z = if incoming { format!("(1.5-0.5*{})", e(&format!("(in-1)/{fps}"))) } else { format!("(1+0.5*{})", e(&format!("(in-1)/{fps}"))) };
                chain.push_str(&format!(",{}", timed(&warp(&z, "0", "0"), &on)));
            }
            if incoming && kind == TransitionKind::Squeeze {
                // Stretches horizontally from the middle (`scaleX = max(0.001, e(p))`). Its edges are made see-through
                // first: perspective fills what's outside the picture with them.
                let sx = format!("max(0.001,{})", e(&format!("(in-1)/{fps}")));
                let (left, right) = (format!("W/2-W/2/{sx}"), format!("W/2+W/2/{sx}"));
                let on = format!("enable='gte(t,{})*lt(t,{})'", secs(from), secs(from + d));
                for x in ["0", "iw-2"] {
                    chain.push_str(&format!(",drawbox=x={x}:y=0:w=2:h=ih:color=black@0:t=fill:replace=1:{on}"));
                }
                let squeeze = format!("perspective=x0='{left}':y0='0':x1='{right}':y1='0':x2='{left}':y2='H':x3='{right}':y3='H':eval=frame");
                chain.push_str(&format!(",{}", timed(&squeeze, &on)));
            }
            // Shares of the frame's longer side, as the preview's `cqmax` (model.ts `transitionMix`).
            let peak = f64::from(w.max(h))
                * match kind {
                    TransitionKind::Blur => 0.0175,
                    TransitionKind::ZoomInBlur => 0.015,
                    _ => 0.0,
                };
            if peak > 0.0 {
                // gblur's sigma is fixed per filter: 8 slices follow `peak * (1 - e(p))` in and `peak * e(p)` out.
                for k in 0..8 {
                    let p = (f64::from(k) + 0.5) / 8.0;
                    let ease = 0.5 - 0.5 * (std::f64::consts::PI * p).cos();
                    let sigma = (peak * if incoming { 1.0 - ease } else { ease }).max(0.1);
                    let (t0, t1) = (secs(from + d * f64::from(k) / 8.0), secs(from + d * f64::from(k + 1) / 8.0));
                    chain.push_str(&format!(",gblur=sigma={sigma:.1}:enable='gte(t,{t0})*lt(t,{t1})'"));
                }
            }
        };
        if self.transition_in > 0.0
            && matches!(
                self.transition_in_kind,
                TransitionKind::Blur | TransitionKind::Squeeze | TransitionKind::Zoom | TransitionKind::ZoomInBlur | TransitionKind::Spin
            )
        {
            step(0.0, self.transition_in, true, self.transition_in_kind);
        }
        if self.transition_out > 0.0
            && matches!(
                self.transition_out_kind,
                TransitionKind::Blur | TransitionKind::Zoom | TransitionKind::ZoomInBlur | TransitionKind::Spin
            )
        {
            step(self.length() - self.transition_out, self.transition_out, false, self.transition_out_kind);
        }
        chain
    }

    /// A wipe or circle into this clip: its picture uncovered at an even speed, by xfade from a see-through copy. Only
    /// the transition's first `n` frames go through it (xfade on the whole clip made a Wipe's export ~2× slower), then
    /// the rest is joined back on. Pads are named after clip `i`. Empty without one.
    fn reveal_in(&self, i: usize, fps: u32) -> String {
        // How far across each row has come in (a share of the width), for the two xfade draws unlike the preview.
        let edge = match self.transition_in_kind {
            TransitionKind::WipeDiag => Some(format!("2*T/{}-(Y+0.5)/H", secs(self.transition_in))),
            TransitionKind::Wind => lerp(&WIND, "((Y+0.5)/H)").map(|lag| format!("1.35*T/{}-{lag}", secs(self.transition_in))),
            _ => None,
        };
        let shape = match self.transition_in_kind {
            TransitionKind::Dissolve => "dissolve",
            TransitionKind::RevealLeft => "wipeleft",
            TransitionKind::RevealRight => "wiperight",
            TransitionKind::Wipe => "wiperight",
            TransitionKind::WipeLeft => "wipeleft",
            TransitionKind::WipeUp => "wipeup",
            TransitionKind::WipeDown => "wipedown",
            TransitionKind::WipeDiag | TransitionKind::Wind => "",
            TransitionKind::SmoothLeft => "smoothleft",
            TransitionKind::SmoothRight => "smoothright",
            TransitionKind::Circle => "circleopen",
            TransitionKind::CircleClose => "circleclose",
            TransitionKind::Radial => "radial",
            _ => return String::new(),
        };
        if self.transition_in <= 0.0 {
            return String::new();
        }
        let d = secs(self.transition_in);
        let n = (self.transition_in * f64::from(fps) - 1e-6).ceil().max(1.0) as u64;
        let reveal = if let Some(edge) = edge {
            // Drawn small and stretched over the layer: geq on every pixel of a big frame is slow.
            format!(
                "split[w{i}a][w{i}b];[w{i}b]alphaextract,split=3[w{i}c][w{i}d][w{i}e];[w{i}d]format=gray,scale=480:270,geq=lum='if(eq(X,0),st(0,{edge}));255*clip((ld(0)*W-X)/2+0.25,0,1)'[w{i}f];[w{i}f][w{i}e]scale=w=rw:h=rh[w{i}g];[w{i}c][w{i}g]blend=all_mode=multiply[w{i}h];[w{i}a][w{i}h]alphamerge"
            )
        } else if matches!(shape, "circleopen" | "circleclose") {
            // xfade's circle has a soft edge as wide as the whole picture: its middle third, cut at half, is a sharp
            // circle growing evenly from nothing to the corners (or closing from the corners to the middle). Padding
            // puts the clip's frames in that third.
            // shortcut: about 3 s of export time per 1 s of circle at 1080p (three times the frames through xfade).
            format!(
                "tpad=start={n}:stop={n}:stop_mode=clone:color=black@0,split[w{i}a][w{i}b];[w{i}a]lut=a=0[w{i}c];[w{i}c][w{i}b]xfade=transition={shape}:duration={}:offset=0,trim=start_frame={n}:end_frame={},setpts=PTS-STARTPTS,lut=a='if(gte(val,128),255,0)'",
                secs(3.0 * n as f64 / f64::from(fps)),
                2 * n
            )
        } else {
            format!("split[w{i}a][w{i}b];[w{i}a]lut=a=0[w{i}c];[w{i}c][w{i}b]xfade=transition={shape}:duration={d}:offset=0")
        };
        format!(",split[h{i}a][h{i}b];[h{i}a]trim=end_frame={n},{reveal},format=yuva420p[h{i}h];[h{i}b]trim=start_frame={n},setpts=PTS-STARTPTS[h{i}r];[h{i}h][h{i}r]concat=n=2:v=1:a=0")
    }

    /// Video → Mask (maskShapes.ts): the layer's see-through times the mask's (`mask_expr`). A mask that doesn't move is
    /// worked out once, on the first frame, at full size (blend repeats it); a keyframed one each frame at half size,
    /// then stretched to the layer (geq takes ~35 ms a frame at 960 × 540, four times that at 1080p). Empty without one.
    fn masking(&self, i: usize) -> String {
        let Some(mask) = &self.shape_mask else { return String::new() };
        let keys = self.keys.clone().unwrap_or_default();
        let expr = mask_expr(mask, &keys);
        let (copies, drawn) = if keys.mask().iter().any(|p| p.len() > 1) {
            ("3", format!("[q{i}d]format=gray,scale=w='max(2,trunc(iw/4)*2)':h='max(2,trunc(ih/4)*2)',geq=lum='{expr}'[q{i}f];[q{i}f][q{i}e]scale=w=rw:h=rh[q{i}g]"))
        } else {
            ("2", format!("[q{i}d]trim=end_frame=1,format=gray,geq=lum='{expr}'[q{i}g]"))
        };
        let third = if copies == "3" { format!("[q{i}e]") } else { String::new() };
        format!(",split=2[q{i}a][q{i}b];[q{i}b]alphaextract,split={copies}[q{i}c][q{i}d]{third};{drawn};[q{i}c][q{i}g]blend=all_mode=multiply:repeatlast=1[q{i}h];[q{i}a][q{i}h]alphamerge")
    }

    /// Sound filters after the cut: reverse, speed, volume, fades. Each starts with a comma; `i` is the clip's place (`tempo`).
    fn sound_edits(&self, i: usize) -> String {
        let mut chain = String::new();
        if self.reverse {
            chain.push_str(",areverse");
        }
        chain.push_str(&self.tempo(i));
        chain.push_str(&voice_filter(&self.voice, self.pitch, self.denoise));
        let mut gain = match self.keys.as_ref().and_then(|k| lerp(&k.volume, "t")) {
            // Keyframed: the keys are the volume (the clip's own is the first key's).
            Some(volume) => format!(",volume='{volume}':eval=frame"),
            None => format!(",volume={:.2}", self.volume),
        };
        for r in self.ramps(true) {
            gain.push_str(&format!(",afade=t={}:st={}:d={}", if r.fade_in { "in" } else { "out" }, secs(r.start.max(0.0)), secs(r.length)));
        }
        gain.push_str(&self.transition_sound());
        gain.push_str(&self.duck_sound());
        // `eval=frame` sets the volume once for each block of sound: at a file's own ~20 ms the steps are heard as clicks.
        // Back in ordinary blocks after, or mixing takes twice the time.
        if gain.contains(":eval=frame") {
            gain = format!(",asetnsamples=n=128:p=0{gain},asetnsamples=n=1024:p=0");
        }
        chain + &gain
    }

    /// Lower while someone talks, as the preview plays it (model.ts `duckGain`): straight lines between the points over
    /// the clip's own time, the first and last gains held outside them (`duck_tree`). Nothing without points.
    fn duck_sound(&self) -> String {
        if self.duck.is_empty() {
            return String::new();
        }
        format!(",volume='{}':eval=frame", duck_tree(&self.duck, 0, self.duck.len()))
    }

    /// drawtext's opacity over time for faded text, or nothing.
    fn text_alpha(&self) -> Option<String> {
        let ramps = self.ramps(false);
        if ramps.is_empty() {
            return None;
        }
        // The lowest of all ramps, each 0–1 in timeline time.
        let terms: Vec<String> = ramps
            .iter()
            .map(|r| {
                let from = self.start + r.start;
                if r.fade_in {
                    format!("clip((t-{})/{},0,1)", secs(from), secs(r.length))
                } else {
                    format!("clip(({}-t)/{},0,1)", secs(from + r.length), secs(r.length))
                }
            })
            .collect();
        Some(terms.iter().skip(1).fold(terms[0].clone(), |acc, t| format!("min({acc},{t})")))
    }
}

/// Reduce noise's RNNoise model (resources `models/rnnoise.rnnn`), set at start-up when it's there.
pub(crate) static NOISE_MODEL: OnceLock<PathBuf> = OnceLock::new();

/// Reduce noise, starting with a comma. RNNoise (`arnndn`) wants whole 10 ms blocks at 48 kHz (a part-filled last block
/// came out as NaN) and answers 10 ms late: the end is padded and the late start cut, so the sound stays in sync.
fn denoise_filter(model: Option<&Path>) -> String {
    match model {
        Some(model) => {
            let model = model.to_string_lossy().replace('\\', "/").replace(':', "\\:");
            format!(",aresample=48000,apad=pad_dur=0.01,asetnsamples=n=480,arnndn=m='{model}',atrim=start=0.01,asetpts=PTS-STARTPTS")
        }
        // Without the model (a build that skipped fetch-sidecars): FFmpeg's FFT denoiser, milder, 25 ms late.
        None => ",apad=pad_dur=0.025,afftdn=nr=20:nf=-30:tn=1,atrim=start=0.025,asetpts=PTS-STARTPTS".into(),
    }
}

/// A voice changer's filters (after Reduce noise when `denoise`), each starting with a comma (empty for none).
/// lib/voiceFx.ts plays the same voices in the preview: keep the two alike.
pub(crate) fn voice_filter(voice: &str, pitch: f64, denoise: bool) -> String {
    let (shift, rest) = match voice {
        "chipmunk" => (7.0, ""),
        "deep" => (-5.0, ""),
        "monster" => (-9.0, ",lowpass=f=2200,volume=2,asoftclip=type=tanh"),
        // Every frequency's phase set to 0 (an even buzz at the window's rate, the voice's words kept), then a short
        // metal ring. The buzz comes out much quieter than the voice, so it's raised.
        "robot" => (0.0, ",afftfilt=real='hypot(re,im)':imag='0':win_size=512:overlap=0.75,volume=4,aecho=0.8:0.6:10:0.5"),
        // vibrato first plays 5 ms of memory it never filled (often not numbers, which fails the encoder): silence goes
        // in ahead and is cut off with it.
        "alien" => (4.0, ",adelay=10:all=1,vibrato=f=7:d=0.8,atrim=start=0.01,asetpts=PTS-STARTPTS"),
        // A cave: walls close by and far, each answer fainter.
        "echo" => (0.0, ",aecho=0.8:0.7:60|110|170|260|380:0.5|0.4|0.32|0.25|0.18"),
        "radio" => (0.0, ",highpass=f=400,lowpass=f=3200,volume=2,asoftclip=type=tanh,volume=0.7"),
        "megaphone" => (0.0, ",highpass=f=700,lowpass=f=3500,volume=8,asoftclip=type=tanh,volume=0.5"),
        _ => (0.0, ""),
    };
    let semitones = shift + if pitch.is_finite() { pitch.clamp(-12.0, 12.0) } else { 0.0 };
    let mut chain = if denoise { denoise_filter(NOISE_MODEL.get().map(PathBuf::as_path)) } else { String::new() };
    if semitones.abs() > 0.01 {
        chain.push_str(&format!(",rubberband=pitch={:.5}", 2f64.powf(semitones / 12.0)));
    }
    chain + rest
}

/// FFmpeg's atempo takes 0.5–2 per step; chain steps for 0.25 or 4.
fn atempo(speed: f64) -> String {
    let mut rest = speed;
    let mut chain = String::new();
    while rest < 0.5 {
        chain.push_str(",atempo=0.5");
        rest /= 0.5;
    }
    while rest > 2.0 {
        chain.push_str(",atempo=2.0");
        rest /= 2.0;
    }
    chain.push_str(&format!(",atempo={rest:.4}"));
    chain
}

/// A short stretch of a file on this PC for `measure_video`: from `at` seconds (a picture: shown still), fitted into the
/// frame with black bars, or filling it (`fill`), as the export draws it.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Sample {
    src: String,
    #[serde(default)]
    at: f64,
    #[serde(default)]
    image: bool,
    #[serde(default)]
    fill: bool,
}

/// Seconds of each sample: long enough to see how the encoder treats the motion in it.
const SAMPLE_SECS: f64 = 1.0;
/// Frames between keyframes in an export (x264's and NVENC's default `-g`): a sample's first frame is a keyframe,
/// which a real export only makes this often.
const KEYFRAME_EVERY: f64 = 250.0;

/// What the export would make for each sample (`Measured`), encoded exactly as the export encodes (this PC's
/// encoder for `quality`, HDR or not) at its size and frame rate. The Export panel weights them by how long each clip
/// lasts, so the size it shows follows Fast and Best and what's in the video. `None` for a sample that couldn't be read.
#[tauri::command]
pub async fn measure_video(app: AppHandle, samples: Vec<Sample>, width: u32, height: u32, fps: u32, quality: Quality, hdr: bool) -> Result<Vec<Option<Measured>>, String> {
    if samples.len() > 8 || !(16..=4096).contains(&width) || !(16..=4096).contains(&height) || !(1..=120).contains(&fps) {
        return Err("Couldn't measure the export's size.".into());
    }
    {
        let opened = app.state::<OpenedFiles>();
        if samples.iter().any(|s| !s.at.is_finite() || s.at < 0.0 || !normalize(Path::new(&s.src)).is_ok_and(|p| opened.contains(&p))) {
            return Err("A file on the timeline isn't open any more. Import it again.".into());
        }
    }
    let encoder = encoders::for_render(&app, quality).await;
    let codec = if hdr { encoder.hdr_args(quality) } else { encoder.args(quality) };
    let mut rates = Vec::with_capacity(samples.len());
    // One after another: each encoder already uses every core (or the graphics card).
    for sample in &samples {
        rates.push(measure_sample(&app, sample, width, height, fps, &codec).await.ok());
    }
    Ok(rates)
}

async fn measure_sample(app: &AppHandle, sample: &Sample, width: u32, height: u32, fps: u32, codec: &[String]) -> Result<Measured, String> {
    let out = std::env::temp_dir().join(format!("craftora-measure-{}.mkv", uuid_like()));
    let place = if sample.fill {
        format!("scale={width}:{height}:force_original_aspect_ratio=increase,crop={width}:{height}")
    } else {
        format!("scale={width}:{height}:force_original_aspect_ratio=decrease,pad={width}:{height}:(ow-iw)/2:(oh-ih)/2")
    };
    let frames = (SAMPLE_SECS * f64::from(fps)).round().max(2.0) as u64;
    let mut args: Vec<String> = vec!["-hide_banner".into(), "-v".into(), "error".into(), "-y".into()];
    if !sample.image {
        args.extend(["-ss".into(), secs(sample.at)]);
    }
    // A photo is read and sized once, as in the export (`draw`).
    let repeat = if sample.image { format!(",loop=loop=-1:size=1:start=0,settb=1/{fps},setpts=N") } else { String::new() };
    args.extend(["-i".into(), sample.src.clone(), "-an".into(), "-sn".into(), "-vf".into(), format!("{place}{repeat},fps={fps},setsar=1")]);
    args.extend(codec.iter().cloned());
    args.extend(["-frames:v".into(), frames.to_string(), "-f".into(), "matroska".into(), out.to_string_lossy().into_owned()]);
    let refs: Vec<&str> = args.iter().map(String::as_str).collect();
    let made = run_to_end(app, FFMPEG, &refs).await;
    let packets = match made {
        Ok(o) if o.status.success() => {
            let file = out.to_string_lossy().into_owned();
            let probe_args = ["-v", "error", "-select_streams", "v:0", "-show_entries", "packet=size,flags", "-of", "csv=p=0", file.as_str()];
            run_to_end(app, crate::local::FFPROBE, &probe_args).await
        }
        Ok(o) => Err(String::from_utf8_lossy(&o.stderr).trim().to_string()),
        Err(e) => Err(e),
    };
    let _ = std::fs::remove_file(&out);
    let packets = packets?;
    sample_bytes(&String::from_utf8_lossy(&packets.stdout), fps).ok_or_else(|| "The sample made no picture.".into())
}

/// A name no other measuring run is using at the same moment.
fn uuid_like() -> String {
    use std::sync::atomic::{AtomicU64, Ordering};
    static NEXT: AtomicU64 = AtomicU64::new(0);
    format!("{}-{}", std::process::id(), NEXT.fetch_add(1, Ordering::Relaxed))
}

/// Frames at the start of a run that the encoder spends more on while it settles (NVENC: about 10 at 30 fps, measured
/// on a busy video: ~94 KB each against 48 KB after).
const SETTLING_FRAMES: usize = 10;

/// From FFprobe's `size,flags` packet lines of a sample: the bytes a second once the encoder has settled (frames after
/// `SETTLING_FRAMES`, plus a keyframe as often as an export makes one) and the extra bytes its first frames cost, which
/// an export pays once at its start.
fn sample_bytes(csv: &str, fps: u32) -> Option<Measured> {
    let packets: Vec<(f64, bool)> = csv
        .lines()
        .filter_map(|line| {
            let mut cells = line.split(',');
            let size = cells.next()?.trim().parse::<f64>().ok()?;
            Some((size, cells.next().is_some_and(|f| f.contains('K'))))
        })
        .collect();
    if packets.is_empty() {
        return None;
    }
    let settling = SETTLING_FRAMES.min(packets.len() / 3);
    let mean = |list: Vec<f64>| (!list.is_empty()).then(|| list.iter().sum::<f64>() / list.len() as f64);
    let key = mean(packets.iter().filter(|p| p.1).map(|p| p.0).collect());
    let frame = mean(packets[settling..].iter().filter(|p| !p.1).map(|p| p.0).collect())
        .or_else(|| mean(packets.iter().filter(|p| !p.1).map(|p| p.0).collect()))
        .or(key)?;
    let key_extra = (key.unwrap_or(frame) - frame).max(0.0);
    let fps = f64::from(fps);
    let first: f64 = packets[..settling].iter().map(|p| p.0).sum();
    Some(Measured {
        rate: frame * fps + key_extra * fps / KEYFRAME_EVERY,
        start: (first - settling as f64 * frame - key_extra).max(0.0),
    })
}

/// What `measure_video` finds for a sample: bytes a second, and the extra bytes an export's first frames cost.
#[derive(serde::Serialize, Debug, PartialEq)]
pub struct Measured {
    rate: f64,
    start: f64,
}

/// Starts rendering a timeline; progress arrives as `job-event` events.
#[tauri::command]
pub async fn start_render(app: AppHandle, spec: RenderSpec) -> Result<(), String> {
    validate(&app, &spec)?;
    if spec.output != Output::Image {
        crate::background::track(&app, &spec.id, &spec.file_name, true);
    }
    let task_app = app.clone();
    spawn_job(app, spec.id.clone(), async move { render(&task_app, &spec).await })
}

fn validate(app: &AppHandle, spec: &RenderSpec) -> Result<(), String> {
    if spec.clips.is_empty() {
        return Err("The timeline is empty.".into());
    }
    let texts = spec.clips.iter().filter(|c| c.role == Role::Text).count();
    if spec.clips.len() - texts > MAX_CLIPS {
        return Err(format!("A timeline can have at most {MAX_CLIPS} video and sound clips."));
    }
    if texts > MAX_TEXT_CLIPS {
        return Err(format!("A timeline can have at most {MAX_TEXT_CLIPS} texts and captions."));
    }
    let fits = match spec.output {
        Output::Video => spec.container.is_video(),
        Output::Audio => !spec.container.is_video() && !spec.container.is_image(),
        Output::Image => spec.container.is_image(),
    };
    if !fits {
        return Err("That file type doesn't match the output.".into());
    }
    // A photo can be bigger than a video frame.
    let most = if spec.output == Output::Image { 8192 } else { 4096 };
    if !(16..=most).contains(&spec.width) || !(16..=most).contains(&spec.height) || !(1..=120).contains(&spec.fps) {
        return Err("The video size is out of range.".into());
    }
    if spec.transparent && spec.container != Container::Png || spec.image_quality.is_some_and(|q| !(1..=100).contains(&q)) {
        return Err("That image setting isn't one Craftora offers.".into());
    }
    if spec.gif_width.is_some_and(|w| ![480, 720, 1080].contains(&w)) || spec.gif_fps.is_some_and(|f| ![10, 15, 24].contains(&f)) {
        return Err("That GIF setting isn't one Craftora offers.".into());
    }
    // It goes into the filter graph.
    let bg = &spec.background;
    if !bg.is_empty() && !(bg.len() == 7 && bg.starts_with('#') && bg[1..].chars().all(|c| c.is_ascii_hexdigit())) {
        return Err("The image's background colour is invalid.".into());
    }
    let opened = app.state::<OpenedFiles>();
    for media in &spec.media {
        let ok = if media.local {
            normalize(Path::new(&media.src)).is_ok_and(|p| opened.contains(&p))
        } else {
            is_web_link(&media.src) && !media.format.is_empty()
        };
        if !ok {
            return Err("A file on the timeline isn't open any more. Import it again.".into());
        }
    }
    let finite = |v: f64| v.is_finite();
    for clip in &spec.clips {
        let bad_keys = clip.keys.as_ref().is_some_and(|k| {
            k.all().into_iter().chain(k.mask()).any(|p| p.len() > 4000 || p.iter().any(|&(t, v)| !t.is_finite() || !v.is_finite() || v.abs() > 3600.0) || p.windows(2).any(|w| w[1].0 <= w[0].0))
        });
        if clip.shape_mask.as_ref().is_some_and(|m| !m.valid()) {
            return Err("A mask on the timeline isn't one Craftora can export.".into());
        }
        if bad_keys || !clip.angle.is_finite() || clip.reference.is_some_and(|(w, h)| !(w.is_finite() && h.is_finite() && w > 0.0 && h > 0.0)) {
            return Err("A keyframe on the timeline isn't one Craftora can export.".into());
        }
        let [l, t, r, b] = clip.crop;
        let numbers = [
            clip.start, clip.in_point, clip.out, clip.speed, clip.volume, clip.fade_in, clip.fade_out, clip.sound_fade_in, clip.sound_fade_out, clip.transition_in,
            clip.transition_out, clip.size, clip.x, clip.y, l, t, r, b,
        ];
        if !numbers.into_iter().all(finite)
            || clip.start < 0.0
            || clip.in_point < 0.0
            || !(0.25..=4.0).contains(&clip.speed)
            || clip.length() < 0.05
            || clip.fade_in < 0.0
            || clip.fade_out < 0.0
            || clip.fade_in + clip.fade_out > clip.length() + 0.01
            || clip.sound_fade_in < 0.0
            || clip.sound_fade_out < 0.0
            || clip.sound_fade_in + clip.sound_fade_out > clip.length() + 0.01
            || !(0.0..=clip.length() / 2.0 + 0.01).contains(&clip.transition_in)
            || !(0.0..=clip.length() / 2.0 + 0.01).contains(&clip.transition_out)
            // At least 5% of the picture kept each way (crop.ts `MIN_KEEP`); the box may sit anywhere.
            || !clip.crop.iter().all(|side| (0.0..=0.95).contains(side))
            || l + r > 0.9501
            || t + b > 0.9501
            || !(0.0..=2.0).contains(&clip.volume)
            || clip.curve.len() == 1
            || clip.curve.len() > MAX_CURVE_POINTS
            || !clip.curve.iter().all(|&(u, s)| (0.0..=1.0).contains(&u) && (0.1..=10.0).contains(&s))
            || clip.curve.first().is_some_and(|&(u, _)| u != 0.0)
            || clip.curve.last().is_some_and(|&(u, _)| u != 1.0)
            || !clip.curve.windows(2).all(|w| w[1].0 > w[0].0)
            || clip.duck.len() > MAX_DUCK_POINTS
            || !clip.duck.iter().all(|&(t, gain)| t.is_finite() && (0.0..=1.0).contains(&gain))
            || !clip.duck.windows(2).all(|w| w[1].0 > w[0].0)
            || !(0.01..=1.0).contains(&clip.size)
            || !(0.0..=1.0).contains(&clip.x)
            || !(0.0..=1.0).contains(&clip.y)
            || ![0, 90, 180, 270].contains(&clip.rotate)
            || !(0.0..=if matches!(clip.effect.as_str(), "blur" | "pixelate") { 8.0 } else { 2.0 }).contains(&clip.effect_strength)
            || !(0.5..=3.0).contains(&clip.effect_speed)
            || clip.look.len() > MAX_LOOK_STEPS
            || !clip.look.iter().all(|(op, amount)| look_filter(op, *amount, 1.0).is_some())
            || clip.key.is_some_and(|k| key_filter(k).is_none())
            || clip.aspect.is_some_and(|a| !a.is_finite() || !(0.05..=8.0).contains(&a))
        {
            return Err("A clip on the timeline has an invalid setting.".into());
        }
        // A style preset's edge: a #rrggbb colour (it goes into the filter graph) and a sane strength.
        let hex = |c: &str| c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|ch| ch.is_ascii_hexdigit());
        if clip.behind.as_ref().is_some_and(|b| !b.valid(&spec.media)) {
            return Err("What's behind a video on the timeline isn't something Craftora can export.".into());
        }
        if clip.edge_color.as_deref().is_some_and(|c| !hex(c))
            || clip.edge_size.is_some_and(|k| !(0.5..=6.0).contains(&k))
            || clip.glow_color.as_deref().is_some_and(|c| !hex(c))
            || clip.glow.is_some_and(|g| !(0.0..=0.5).contains(&g))
            || !(-5.0..=5.0).contains(&clip.rise)
        {
            return Err("A text on the timeline has an invalid style.".into());
        }
        if !(0.0..=1.0).contains(&clip.opacity) {
            return Err("A layer on the timeline has an invalid opacity.".into());
        }
        let typed = clip.motion.as_ref().map_or(0, |m| m.typing.len());
        let bad_steps = !clip.steps.is_empty() && (clip.steps.len() != typed || clip.steps.iter().any(|s| !(s.reference.0.is_finite() && s.reference.1.is_finite() && s.reference.0 > 0.0 && s.reference.1 > 0.0)));
        if bad_steps || clip.motion.as_ref().is_some_and(|m| !m.valid(clip.length(), &clip.text)) {
            return Err("A text on the timeline has an invalid animation.".into());
        }
        if clip.lit.as_ref().is_some_and(|l| !l.valid(clip.length(), hex)) {
            return Err("A caption on the timeline has an invalid look.".into());
        }
        // A library font is downloaded when it's picked (fonts.rs): without its file, the text would come out in another font.
        if clip.role == Role::Text && !["", "arial", "impact", "georgia", "comic"].contains(&clip.font.as_str()) && crate::fonts::installed(&clip.font).is_none() {
            // A PC font (fonts.rs `pc_file`): gone from this PC, or a face FFmpeg can't open on its own.
            if let Some((_, family)) = clip.font.strip_prefix("pc:").and_then(|f| f.split_once(':')) {
                if crate::fonts::pc_file(&clip.font).is_none() {
                    return Err(format!("The font “{family}” can't be used in a video on this PC. Pick another font in the Text tab, then export."));
                }
            } else {
                return Err(format!("The font “{}” isn't on this PC. Pick it again in the Text tab to download it, then export.", clip.font));
            }
        }
        match clip.role {
            Role::Video if !clip.effect.is_empty() && effect_filter(&clip.effect, 0.0, clip.length(), (1920, 1080, 30), (1.0, 1.0), 1.0).is_none() => {
                return Err("An effect on a clip isn't one Craftora knows.".into());
            }
            Role::Shape => {
                if shape_bytes(&clip.picture).is_none() {
                    return Err("A shape on the timeline couldn't be read.".into());
                }
            }
            Role::Text => {
                if clip.text.trim().is_empty() || clip.text.chars().count() > MAX_TEXT {
                    return Err("A text clip is empty or too long.".into());
                }
                let hex = clip.color.strip_prefix('#').unwrap_or("");
                if hex.len() != 6 || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
                    return Err("A text clip has an invalid colour.".into());
                }
            }
            // A filter (colour steps, checked above) or one known effect, never both.
            Role::Effect => {
                if clip.look.is_empty() == clip.effect.is_empty() || (!clip.effect.is_empty() && effect_filter(&clip.effect, clip.start, clip.length(), (1920, 1080, 30), (1.0, 1.0), 1.0).is_none()) {
                    return Err("An effect on the timeline isn't one Craftora knows.".into());
                }
            }
            _ => {
                let known = clip.media_id.as_ref().is_some_and(|id| spec.media.iter().any(|m| &m.id == id));
                if !known {
                    return Err("A clip refers to media that isn't in the project.".into());
                }
            }
        }
    }
    Ok(())
}

/// A media file ready for FFmpeg: a local path and how far its time is shifted.
struct Source {
    path: PathBuf,
    image: bool,
    animated: Option<f64>,
    /// Downloaded sections start at the section's beginning, not at 0.
    offset: f64,
    info: ProbeInfo,
}

/// FFmpeg input flags before and including `-i` for one clip. `lead`: seconds of the file a snapshot leaves out at the
/// start (as the clip plays it). `drawn`: its picture is used, not only its sound.
fn clip_input_args(clip: &ClipSpec, source: &Source, lead: f64, drawn: bool) -> Vec<String> {
    let mut args = if source.animated.is_some() {
        vec!["-ignore_loop".into(), "0".into(), "-t".into(), secs(clip.length())]
    } else if source.image {
        // Read once; `draw` repeats it for as long as the clip lasts.
        Vec::new()
    } else if lead > 0.0 {
        let whole = clip.out - clip.in_point - lead;
        let from = |skipped: f64| format!("{:.6}", (clip.in_point - source.offset + skipped).max(0.0));
        // Finer than `secs`: a thousandth more would let one more frame of the file in.
        let length = |s: f64| format!("{s:.6}");
        if clip.reverse {
            // Played from its end: the second of the file it's in.
            // shortcut: a file whose picture holds still for over a second there comes out empty; read more of it then.
            let before = (whole - 1.0).max(0.0);
            vec!["-ss".into(), from(before), "-t".into(), length(whole - before)]
        } else if clip.smooth {
            // In-between frames are slow to make: only from half a second before (`draw` adds the lead back).
            vec!["-ss".into(), from(lead), "-t".into(), length(whole)]
        } else {
            // From the keyframe before, so there's a picture in time however far apart the file's frames are. No `-t`:
            // it would count from that keyframe (FFmpeg stops at the one picture anyway).
            vec!["-noaccurate_seek".into(), "-ss".into(), from(lead)]
        }
    } else {
        let early = early(clip, source);
        let from = (clip.in_point - source.offset).max(0.0) - early;
        // No jump to 0: it loses the first packet of AAC and Opus sound.
        let jump = if from > 0.0 { vec!["-ss".into(), secs(from)] } else { Vec::new() };
        // A picture from the keyframe before, and no `-t`, as above: its filters stop the reading (`clip_frames`).
        let how = if drawn { vec!["-noaccurate_seek".into()] } else { vec!["-t".into(), secs(early + clip.out - clip.in_point + SOUND_MARGIN)] };
        [how, jump].concat()
    };
    args.extend(["-i".into(), source.path.to_string_lossy().into_owned()]);
    args
}

/// Seconds of its file read before a clip's part and left out again (`SOUND_MARGIN`).
fn early(clip: &ClipSpec, source: &Source) -> f64 {
    if source.image { 0.0 } else { (clip.in_point - source.offset).clamp(0.0, SOUND_MARGIN) }
}

/// A first frame this many seconds or less after a cut counts as the cut's own (`clip_frames`, `first_moment`).
const ON_THE_CUT: f64 = 0.05;

/// The frames between two times, a thousandth early: a cut right on a frame, rounded up, would leave that frame out.
fn between(from: f64, to: f64) -> String {
    format!("trim=start={:.6}:end={:.6}", from - 0.001, to - 0.001)
}

/// The frames of input `k` between two of its times, each at its `time` (a filter), and before them the last one before the
/// cut: it shows until the first comes. `i`: a number for the labels.
fn cut_frames((k, i): (usize, usize), from: f64, to: f64, time: &str) -> String {
    let timed = format!("{},{time}", between(from, to));
    if from <= 0.0 {
        return format!("[{k}:v]{timed}");
    }
    // The last frame before the cut: all of them fall on one frame of a very slow `fps`, which keeps the last. It goes
    // hours before the clip, and again hours after: the stream would end with the clip's last frame, and lose it.
    format!(
        "[{k}:v]split[c{i}h][c{i}f];[c{i}h]trim=end={:.6},setpts=PTS+5000/TB,fps=1/10000:round=down:eof_action=pass,loop=loop=1:size=1:start=0,setpts=2*N-1[c{i}k];[c{i}f]{timed}[c{i}l];[c{i}k][c{i}l]interleave",
        from - 0.001
    )
}

/// The frames of input `k` that clip `i` plays, each at its time in the clip, before any edit. Screen and phone recordings
/// save no frames while nothing moves: cut there, the frame before the cut shows until the next one comes. `late`: how far
/// into the clip its first output frame is. They don't end with the clip: whoever draws them does (`trim=end_frame`).
fn clip_frames(clip: &ClipSpec, source: &Source, (k, i): (usize, usize), fps: u32, late: f64) -> String {
    if source.image {
        return format!("[{k}:v]setpts=PTS-STARTPTS");
    }
    let (from, length) = (early(clip, source), clip.out - clip.in_point);
    if clip.smooth {
        return format!("[{k}:v]{},setpts=PTS-STARTPTS", between(from, from + length));
    }
    // A first frame right after the cut goes on the clip's first; one that comes later keeps its own time.
    let own = from + if clip.reverse { 0.0 } else { clip.played(late) };
    let mut frames = cut_frames((k, i), from, from + length, &format!("setpts='PTS-if(lt(STARTT,{:.6}),STARTPTS,{own:.6}/TB)'", from + ON_THE_CUT));
    if clip.reverse {
        let rate = even_rate(source, fps);
        frames.push_str(&evened(rate, (length * rate).round().max(1.0) as u64));
    }
    if from > 0.0 || clip.reverse {
        // In millionths of a second (a speed change would cut the frames' times down to whole frames), a hair late: a time
        // right between two output frames rounded now up, now down, and 60 fps videos moved unevenly.
        frames.push_str(",settb=AVTB,setpts=PTS+20");
    }
    frames
}

/// Available physical memory in bytes, so Smooth slow-mo doesn't start more FFmpeg processes
/// than RAM can hold.
#[cfg(windows)]
pub(crate) fn free_memory() -> Option<u64> {
    use windows_sys::Win32::System::SystemInformation::{GlobalMemoryStatusEx, MEMORYSTATUSEX};
    // SAFETY: `status` is zeroed with `dwLength` set to its size, as `GlobalMemoryStatusEx` requires.
    unsafe {
        let mut status: MEMORYSTATUSEX = std::mem::zeroed();
        status.dwLength = std::mem::size_of::<MEMORYSTATUSEX>() as u32;
        (GlobalMemoryStatusEx(&raw mut status) != 0).then_some(status.ullAvailPhys)
    }
}

#[cfg(not(windows))]
pub(crate) fn free_memory() -> Option<u64> {
    None
}

/// How many FFmpeg processes to run side by side for a Smooth slow-mo clip (1–4).
fn pieces(len_out: f64, w: u32, h: u32, free_bytes: Option<u64>, threads: usize) -> usize {
    let per_piece = 150_000_000.0 + 300.0 * f64::from(w) * f64::from(h);
    let by_memory = free_bytes.map_or(2, |free| (free as f64 * 0.6 / per_piece).floor() as usize);
    let by_cpu = threads / 2;
    let by_length = (len_out / 2.0).ceil() as usize;
    4.min(by_memory).min(by_cpu).min(by_length).max(1)
}

/// Output `(first_frame, count)` for each of the `n` pieces of a `frames`-frame clip. Every cut is
/// a multiple of `step` (output frames per source frame), so each piece starts on a real frame.
fn piece_frames(frames: u64, n: usize, step: u64) -> Vec<(u64, u64)> {
    let n = n as u64;
    let cut = |j: u64| if j == n { frames } else { j * frames / n / step * step };
    (0..n).map(|j| (cut(j), cut(j + 1) - cut(j))).filter(|&(_, count)| count > 0).collect()
}

/// Output frames per source frame for Smooth slow-mo (2 at half speed from 30 to 30 fps), when it's
/// a whole number. shortcut: other frame rates (24 fps exported at 30) keep the one-pass way;
/// cut on the nearest real frames if those turn out common.
fn frame_step(export_fps: u32, source_fps: Option<f64>, speed: f64) -> Option<u64> {
    let step = f64::from(export_fps) / (source_fps? * speed);
    ((step - step.round()).abs() < 0.01 && step >= 1.0).then(|| step.round() as u64)
}

async fn render(app: &AppHandle, spec: &RenderSpec) -> Result<PathBuf, String> {
    let dir = export_dir(app, spec.dir.as_deref())?;
    let work = work_dir(app, &spec.id)?;
    let ext = spec.container.ext();
    // Rendered inside the working folder; only a finished file reaches the export folder.
    let temp = work.join(format!("output.{ext}"));
    let step = if spec.transparent {
        see_through(app, spec, &work, &temp).await
    } else if spec.container == Container::Gif {
        let mut result = render_in(app, &gif_frames(spec), &work, &work.join("video.mkv"), None).await;
        let total = spec.clips.iter().map(ClipSpec::end).fold(0.0, f64::max);
        for args in gif_args(&temp) {
            if result.is_ok() {
                result = run_ffmpeg(app, &spec.id, args, total, "processing", Some(&work)).await;
            }
        }
        result
    } else {
        render_in(app, spec, &work, &temp, None).await
    };
    let result = match step {
        Ok(()) => match deliver_late(app, &temp, &dir, &safe_stem(&spec.file_name), ext) {
            // Hours of work, maybe: it stays, and the message says where.
            Err(e) => return Err(format!("{e} The finished file is kept in {}.", keep_work(&work).display())),
            saved => saved,
        },
        Err(e) => Err(e),
    };
    let _ = std::fs::remove_dir_all(&work);
    result
}

/// The video a GIF is made from: only the frames it keeps, drawn down to its size (`draw`), without sound.
fn gif_frames(spec: &RenderSpec) -> RenderSpec {
    let mut frames = spec.clone();
    frames.container = Container::Mkv;
    frames.hdr = false;
    frames.gif_width = Some(spec.gif_width.unwrap_or(720).min(spec.width));
    frames.fps = spec.gif_fps.unwrap_or(15).min(spec.fps);
    frames.clips.iter_mut().for_each(|c| c.volume = 0.0);
    frames
}

/// FFmpeg's arguments that turn `gif_frames`' video.mkv into a GIF, run in its folder: first its 256 colours, then the
/// GIF. In one run every frame would wait in memory for the colours (60 MB for each second of a Large one). The
/// colours come from whole frames: from what moves only (`diff`), a scene that stands still got other scenes' colours.
fn gif_args(output: &Path) -> [Vec<String>; 2] {
    let args = |line: &str| -> Vec<String> { format!("-y -hide_banner -nostats -progress pipe:1 -i video.mkv {line}").split(' ').map(String::from).collect() };
    let mut gif = args("-i colours.png -lavfi paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle -loop 0");
    gif.push(output.to_string_lossy().into_owned());
    [args("-vf palettegen=stats_mode=full -frames:v 1 -update 1 colours.png"), gif]
}

/// A see-through PNG: drawtext can't draw onto see-through pixels, so the image is drawn on black and on white, and
/// each pixel's opacity is what those two differ by (1 − (white − black)), its colour the black one divided by it.
async fn see_through(app: &AppHandle, spec: &RenderSpec, work: &Path, output: &Path) -> Result<(), String> {
    let (black, white) = (work.join("on-black.png"), work.join("on-white.png"));
    render_in(app, spec, work, &black, Some("black")).await?;
    render_in(app, spec, work, &white, Some("white")).await?;
    let colour = |c: char| format!("{c}='if(alpha(X\\,Y)\\,min(255\\,{c}(X\\,Y)*255/alpha(X\\,Y))\\,0)'");
    let merge = format!(
        "[0:v]format=gbrp,split[a1][a2];[1:v]format=gbrp[b];[b][a1]blend=all_mode=difference,extractplanes=g,negate[al];[a2][al]alphamerge,format=rgba,geq={}:{}:{}:a='alpha(X\\,Y)',format=rgba",
        colour('r'),
        colour('g'),
        colour('b')
    );
    let mut args: Vec<String> = ["-y", "-hide_banner", "-nostats", "-progress", "pipe:1", "-i"].map(String::from).to_vec();
    args.extend([black.to_string_lossy().into_owned(), "-i".into(), white.to_string_lossy().into_owned(), "-filter_complex".into(), merge]);
    args.extend(["-frames:v", "1", "-update", "1"].map(String::from));
    args.push(output.to_string_lossy().into_owned());
    crate::jobs::run_ffmpeg(app, &spec.id, args, 0.04, "encoding", Some(work)).await
}

/// JPG quality 1–100 as FFmpeg's `-q:v` (2 best … 31 smallest).
fn jpg_q(quality: Option<u32>) -> u32 {
    2 + (100 - quality.unwrap_or(95).clamp(1, 100)) * 29 / 99
}

fn enhancing_event(id: &str, percent: f64, left: f64) -> JobEvent {
    JobEvent::Progress { id: id.to_string(), phase: "enhancing", percent: Some(percent), downloaded_bytes: None, total_bytes: None, speed_bps: None, eta_seconds: (left > 0.0).then_some(left) }
}

/// AI enhance for a photo in an export: the enhanced picture saved as `out`.
async fn enhance_still(app: &AppHandle, id: &str, path: &Path, (factor, level): (u8, u8), out: &Path, report: impl Fn(f64, f64) + Send + 'static) -> Result<PathBuf, String> {
    let (app, id, path, out) = (app.clone(), id.to_string(), path.to_path_buf(), out.to_path_buf());
    tauri::async_runtime::spawn_blocking(move || {
        let begun = std::time::Instant::now();
        let png = crate::enhance::enhanced_picture(&app, &path, factor as usize, level, |share| {
            report(share * 100.0, begun.elapsed().as_secs_f64() / share * (1.0 - share));
            !app.state::<Jobs>().is_cancelled(&id)
        })?;
        std::fs::write(&out, png).map_err(|e| format!("Couldn't save the enhanced photo: {e}"))?;
        Ok(out)
    })
    .await
    .map_err(|e| format!("Couldn't enhance the photo: {e}"))?
}

/// Every media file `spec` uses, as a local path (links: just the part the clips use). `at`: only the ones that show at
/// that many seconds (a snapshot).
async fn open_sources<'a>(app: &AppHandle, spec: &'a RenderSpec, work: &Path, at: Option<f64>) -> Result<HashMap<&'a str, Source>, String> {
    let mut sources: HashMap<&str, Source> = HashMap::new();
    for (n, media) in spec.media.iter().enumerate() {
        let used: Vec<&ClipSpec> = spec.clips.iter().filter(|c| [c.media_id.as_deref(), c.behind_picture()].contains(&Some(media.id.as_str())) && at.is_none_or(|at| c.start <= at && at < c.end())).collect();
        if used.is_empty() {
            continue;
        }
        let mut from = used.iter().map(|c| c.in_point).fold(f64::INFINITY, f64::min);
        let mut to = used.iter().map(|c| c.out).fold(0.0, f64::max);
        if let Some(at) = at.filter(|_| !media.local) {
            // A snapshot downloads the seconds round its moment.
            let there = |c: &&ClipSpec| if c.reverse { c.out - c.played(at - c.start) } else { c.in_point + c.played(at - c.start) };
            from = from.max(used.iter().map(there).fold(f64::INFINITY, f64::min) - 2.0);
            to = to.min(used.iter().map(there).fold(0.0, f64::max) + 2.0);
        }
        let (mut path, mut offset) = if media.local {
            (PathBuf::from(&media.src), 0.0)
        } else {
            let request = Download { url: &media.src, format: &media.format, section: Some((from, to)), precise: true, target: DownloadTarget::Any };
            (download(app, &spec.id, &request, work, &format!("media-{n}")).await?, from)
        };
        if let Some(size) = media.enhance {
            let report = {
                let (app, id) = (app.clone(), spec.id.clone());
                move |percent: f64, left: f64| {
                    let _ = app.emit("job-event", enhancing_event(&id, percent, left));
                }
            };
            // A download's copy goes with it.
            let dir = (!media.local).then_some(work);
            if media.image {
                if media.animated.is_none() {
                    path = enhance_still(app, &spec.id, &path, size, &work.join(format!("enhanced-{n}.png")), report).await?;
                }
            } else if at.is_some() {
                // A snapshot shows what the preview does: the file itself until its copy is made.
                if let Some((copy, holds_from, _)) = crate::enhance::made(app, &path, size.0, size.1, (from - offset, to - offset)).await? {
                    (path, offset) = (copy, offset + holds_from);
                }
            } else {
                let (copy, holds_from, _) = crate::enhance::enhanced(app, Some(&spec.id), dir, &path, size, (from - offset, to - offset), report).await?;
                (path, offset) = (copy, offset + holds_from);
            }
        }
        if media.local && media.steady > 0 {
            // Made now if the preview hasn't made it yet (each steadied clip is an entry of its own: exportPlan.ts).
            let report = |percent| {
                let _ = app.emit("job-event", progress_event(&spec.id, "steadying", Some(percent)));
            };
            let (copy, holds_from, _) = crate::local::steadied(app, Some(&spec.id), &path, media.steady, (from - offset, to - offset), report).await?;
            (path, offset) = (copy, offset + holds_from);
        }
        let info = probe(app, &path, media.image).await?;
        sources.insert(media.id.as_str(), Source { path, offset, info, image: media.image, animated: media.animated });
    }
    Ok(sources)
}

/// The timeline's picture at `at` seconds as a PNG in the save folder, opened for the editor: one picture of the export,
/// drawn by the same filters, so it has everything the saved video has there.
#[tauri::command]
pub async fn snapshot(app: AppHandle, spec: RenderSpec, at: f64, title: String) -> Result<String, String> {
    if !at.is_finite() || at < 0.0 {
        return Err("Couldn't save the snapshot.".into());
    }
    validate(&app, &spec)?;
    let work = work_dir(&app, &spec.id)?;
    app.state::<Jobs>().register(&spec.id);
    let made = snapshot_in(&app, &spec, at, &work).await;
    app.state::<Jobs>().finish(&spec.id);
    let saved = made.and_then(|png| crate::store::keep_snapshot(&app, &png, &title));
    let _ = std::fs::remove_dir_all(&work);
    saved
}

async fn snapshot_in(app: &AppHandle, spec: &RenderSpec, at: f64, work: &Path) -> Result<PathBuf, String> {
    for (op, amount) in spec.clips.iter().flat_map(|c| &c.look) {
        crate::lut::write_for_export(app, op, *amount, work)?;
    }
    let sources = open_sources(app, spec, work, Some(at)).await?;
    let args = snapshot_args(draw(spec, &sources, &HashSet::new(), work, None, None, Some(at))?, work)?;
    run_streaming(app, &spec.id, FFMPEG, args, Some(work), |_| None).await?;
    Ok(work.join("snapshot.png"))
}

/// FFmpeg's arguments for a snapshot, run in `work`: `snapshot.png`.
fn snapshot_args(drawing: Drawing, work: &Path) -> Result<Vec<String>, String> {
    std::fs::write(work.join("graph.txt"), drawing.graph.join(";")).map_err(|e| format!("Couldn't prepare the snapshot: {e}"))?;
    let mut args: Vec<String> = ["-y", "-hide_banner", "-nostats"].map(String::from).to_vec();
    args.extend(drawing.inputs);
    args.extend(["-/filter_complex", "graph.txt", "-map", "[outv]", "-frames:v", "1", "-update", "1", "snapshot.png"].map(String::from));
    Ok(args)
}

/// Makes a clip's frames before the export, with one FFmpeg run for each of `runs` (its arguments), `side` at a time;
/// together they last `seconds`. Whether all worked; Err when the export was cancelled or paused meanwhile.
async fn make_pieces(app: &AppHandle, id: &str, work: &Path, phase: &'static str, runs: Vec<Vec<String>>, side: usize, seconds: f64) -> Result<bool, String> {
    let _ = app.emit("job-event", progress_event(id, phase, Some(0.0)));
    let progress = Arc::new(Mutex::new(vec![0.0_f64; runs.len()]));
    let mut shares: Vec<Vec<(usize, Vec<String>)>> = vec![Vec::new(); side];
    for (j, args) in runs.into_iter().enumerate() {
        shares[j % side].push((j, args));
    }
    let mut handles = Vec::with_capacity(side);
    for share in shares {
        let (app, id, work, progress) = (app.clone(), id.to_string(), work.to_path_buf(), Arc::clone(&progress));
        handles.push(tauri::async_runtime::spawn(async move {
            for (j, args) in share {
                let res = run_streaming(&app, &id, FFMPEG, args, Some(&work), |line| {
                    let micros: f64 = line.strip_prefix("out_time_us=")?.trim().parse().ok()?;
                    let mut done = progress.lock().unwrap();
                    done[j] = (micros / 1_000_000.0).max(0.0);
                    let sum: f64 = done.iter().sum();
                    let percent = (sum / seconds.max(0.1) * 100.0).clamp(0.0, 100.0);
                    Some(progress_event(&id, phase, Some(percent)))
                })
                .await;
                if res.is_err() {
                    let jobs = app.state::<Jobs>();
                    if !jobs.is_cancelled(&id) && !jobs.is_paused(&id) {
                        jobs.kill_children(&id);
                    }
                    return res;
                }
            }
            Ok(())
        }));
    }
    let mut all_ok = true;
    for handle in handles {
        if !handle.await.is_ok_and(|r| r.is_ok()) {
            all_ok = false;
        }
    }
    let jobs = app.state::<Jobs>();
    if jobs.is_cancelled(id) || jobs.is_paused(id) {
        return Err("Cancelled".into());
    }
    Ok(all_ok)
}

/// Reversed clips whose frames would take more than a quarter of the memory `free` (FFmpeg's `reverse` holds all of them:
/// 93 MB a second at 1080p, and it fills for every reversed clip of a run at once). The others are turned around in the
/// export itself: quicker, and no files.
fn too_long_to_turn(spec: &RenderSpec, sources: &HashMap<&str, Source>, free: Option<u64>) -> Vec<usize> {
    let mut room = free.map_or(1e9, |free| free as f64 / 4.0);
    let mut long = Vec::new();
    for (i, clip) in spec.clips.iter().enumerate().filter(|(_, c)| c.role == Role::Video && c.reverse) {
        let Some(source) = clip.media_id.as_deref().and_then(|id| sources.get(id)) else { continue };
        // shortcut: a reversed GIF or smooth slow-mo stays in memory; turn those around in pieces too if people use long ones.
        if source.image || !source.info.has_video || clip.smooth {
            continue;
        }
        let bytes = (clip.out - clip.in_point) * even_rate(source, spec.fps) * frame_bytes(source);
        if bytes > room {
            long.push(i);
        } else {
            room -= bytes;
        }
    }
    long
}

/// What one frame of a video takes in memory, about.
fn frame_bytes(source: &Source) -> f64 {
    let (w, h) = source.info.size.unwrap_or((1920, 1080));
    f64::from(w) * f64::from(h) * if source.info.hdr { 3.0 } else { 1.5 }
}

/// Frames a second a reversed clip is evened out to before it's turned around (`clip_frames`).
fn even_rate(source: &Source, fps: u32) -> f64 {
    source.info.fps.map_or(f64::from(fps), |own| own.max(f64::from(fps)))
}

/// `count` evenly spaced frames: `reverse` turns the frames around, not how long each one shows.
fn evened(rate: f64, count: u64) -> String {
    format!(",fps={rate:.6}:start_time=0,tpad=stop=-1:stop_mode=clone,trim=end_frame={count}")
}

/// FFmpeg's input flags for `path` from the keyframe `SOUND_MARGIN` before `at` or earlier, and where `at` is in what it then
/// reads. A jump goes by whole milliseconds, so every read of the file puts a frame at the same time.
fn read_from(path: &Path, at: f64) -> (Vec<String>, f64) {
    let ss = ((at - SOUND_MARGIN).max(0.0) * 1000.0).floor() / 1000.0;
    let mut args: Vec<String> = vec!["-noaccurate_seek".into()];
    if ss > 0.0 {
        args.extend(["-ss".into(), secs(ss)]);
    }
    args.extend(["-i".into(), path.to_string_lossy().into_owned()]);
    (args, at - ss)
}

/// FFmpeg's arguments that write the time of a clip's first frame, for `first_moment`.
fn first_frame_args(clip: &ClipSpec, source: &Source) -> Vec<String> {
    let (read, from) = read_from(&source.path, (clip.in_point - source.offset).max(0.0));
    let mut args: Vec<String> = ["-hide_banner", "-v", "error"].map(String::from).to_vec();
    args.extend(read);
    args.extend(["-map", "0:v:0", "-vf"].map(String::from));
    args.push(format!("trim=start={:.6},settb=AVTB", from - 0.001));
    args.extend(["-frames:v", "1", "-fps_mode", "passthrough", "-enc_time_base", "1:1000000", "-f", "framecrc", "-"].map(String::from));
    args
}

/// The second of its file a clip starts at as `clip_frames` counts: its first frame's own time when that's right after the
/// cut. `told`: what `first_frame_args` wrote (nothing: the cut itself).
fn first_moment(clip: &ClipSpec, source: &Source, told: &str) -> f64 {
    let cut = (clip.in_point - source.offset).max(0.0);
    let from = read_from(&source.path, cut).1;
    let first = told.lines().find(|l| !l.starts_with('#')).and_then(|l| l.split(',').nth(2)?.trim().parse::<f64>().ok()).map(|us| us / 1e6);
    first.filter(|t| *t < from + ON_THE_CUT).map_or(cut, |t| cut + t - from)
}

/// Memory for the frames of one piece of a reversed clip (3 s of 1080p); a bigger picture's piece is still 2 s, as each
/// is read from the keyframe before it.
const TURN_BYTES: f64 = 300e6;

/// Clip `i` turned around in pieces of about `bytes`, from its end back: the arguments of each one's FFmpeg run, and the
/// list that joins them (`smooth-{i}.txt`). Its frames as they are, without loss: every edit comes in the export (`draw`).
/// `start`: `first_moment`, so the pieces' frames fall where one pass over the whole clip puts them.
fn turned_runs(clip: &ClipSpec, source: &Source, start: f64, i: usize, fps: u32, bytes: f64) -> (Vec<Vec<String>>, String) {
    let rate = even_rate(source, fps);
    let mut left = ((clip.out - clip.in_point) * rate).round().max(1.0) as u64;
    let each = (bytes / frame_bytes(source)).max(2.0 * rate).ceil() as u64;
    let (mut runs, mut list) = (Vec::new(), String::new());
    while left > 0 {
        let first = left.saturating_sub(each);
        let cut = start + first as f64 / rate;
        let end = (clip.out - source.offset).min(start + left as f64 / rate);
        let (read, from) = read_from(&source.path, cut);
        // A hair late: a time right between two frames goes to the later one, as in one pass.
        let frames = cut_frames((0, 0), from, from + end - cut, &format!("settb=AVTB,setpts=PTS-{from:.6}/TB+100"));
        let mut args: Vec<String> = ["-y", "-hide_banner", "-nostats", "-progress", "pipe:1"].map(String::from).to_vec();
        args.extend(read);
        args.extend(["-filter_complex".into(), format!("{frames}{},reverse[v]", evened(rate, left - first))]);
        args.extend(["-map", "[v]", "-c:v", "ffvhuff", "-fps_mode", "passthrough"].map(String::from));
        if source.info.full {
            // Or FFmpeg turns them into the limited range, 2 to 3 levels off.
            args.extend(["-color_range", "pc"].map(String::from));
        }
        let name = format!("smooth-{i}-{}.mkv", runs.len());
        list.push_str(&format!("file '{name}'\nduration {:.6}\n", (left - first) as f64 / rate));
        args.push(name);
        runs.push(args);
        left = first;
    }
    (runs, list)
}

/// `background`: the colour under every layer instead of the spec's (a see-through PNG draws on black and on white).
async fn render_in(app: &AppHandle, spec: &RenderSpec, work: &Path, output: &Path, background: Option<&str>) -> Result<(), String> {
    for (op, amount) in spec.clips.iter().flat_map(|c| &c.look) {
        crate::lut::write_for_export(app, op, *amount, work)?;
    }
    // 1. Every media file used, as a local path.
    let sources = open_sources(app, spec, work, None).await?;

    // Pre-render each Smooth slow-mo video clip in up to 4 pieces side by side.
    let (w, h, fps) = (spec.width, spec.height, spec.fps);
    // A picture is drawn for a video and for an image (its first frame, `still`).
    let still = spec.output == Output::Image;
    let is_video = spec.output != Output::Audio;
    let mut smoothed: HashSet<usize> = HashSet::new();
    if is_video {
        let threads = std::thread::available_parallelism().map(usize::from).unwrap_or(4);
        for (i, clip) in spec.clips.iter().enumerate() {
            if clip.role != Role::Video || !clip.smooth || clip.speed >= 1.0 || !clip.curve.is_empty() {
                continue;
            }
            let Some(source) = clip.media_id.as_deref().and_then(|id| sources.get(id)) else { continue };
            // shortcut: a reversed clip keeps the one-pass way; split it too (`turned_runs` first) if reversed smooth
            // slow-mo turns out common.
            if source.image || !source.info.has_video || clip.reverse {
                continue;
            }
            let Some(step) = frame_step(fps, source.info.fps, clip.speed) else { continue };
            let len_out = clip.length();
            let frames = (len_out * f64::from(fps)).round().max(1.0) as u64;
            let split = piece_frames(frames, pieces(len_out, w, h, free_memory(), threads), step);
            let n = split.len();
            let from = (clip.in_point - source.offset).max(0.0);
            let mut runs = Vec::with_capacity(n);
            for (j, (first_frame, count)) in split.into_iter().enumerate() {
                // Every piece seeks where the one-pass export does and skips whole source frames, so
                // it starts on exactly the frame the one-pass export shows there; the frames after its
                // end are still coming, so minterpolate has the next frame at the cut.
                // At the end of the file minterpolate has no next frame and comes up short: the last
                // frame is held (tpad) so the piece still has all its frames, not black ones.
                let chain = format!("trim=start_frame={},{}{},tpad=stop_mode=clone:stop_duration=2", first_frame / step, as_played(source, hdr_out(spec)), clip.picture_chain(w, h, fps));
                let args: Vec<String> = vec![
                    "-y".into(),
                    "-hide_banner".into(),
                    "-nostats".into(),
                    "-progress".into(),
                    "pipe:1".into(),
                    "-ss".into(),
                    secs(from),
                    "-t".into(),
                    secs(clip.out - clip.in_point),
                    "-i".into(),
                    source.path.to_string_lossy().into_owned(),
                    "-an".into(),
                    "-vf".into(),
                    chain,
                    "-c:v".into(),
                    "libx264".into(),
                    "-preset".into(),
                    "ultrafast".into(),
                    "-crf".into(),
                    "12".into(),
                    "-pix_fmt".into(),
                    // Already PQ for an HDR export: 10 bits keep it from banding.
                    if hdr_out(spec) && source.info.hdr { "yuv420p10le" } else { "yuv420p" }.into(),
                    "-r".into(),
                    fps.to_string(),
                    "-frames:v".into(),
                    count.to_string(),
                    format!("smooth-{i}-{j}.mkv"),
                ];
                runs.push(args);
            }
            if make_pieces(app, &spec.id, work, "smoothing", runs, n, len_out).await? {
                let list: String = (0..n).map(|j| format!("file 'smooth-{i}-{j}.mkv'\n")).collect();
                if std::fs::write(work.join(format!("smooth-{i}.txt")), list).is_ok() {
                    smoothed.insert(i);
                }
            }
        }
        // Reversed clips that would fill the memory are turned around in pieces first.
        for i in too_long_to_turn(spec, &sources, free_memory()) {
            let clip = &spec.clips[i];
            let Some(source) = clip.media_id.as_deref().and_then(|id| sources.get(id)) else { continue };
            let ask = first_frame_args(clip, source);
            let told = run_to_end(app, FFMPEG, &ask.iter().map(String::as_str).collect::<Vec<_>>()).await?;
            let start = first_moment(clip, source, &String::from_utf8_lossy(&told.stdout));
            let (runs, list) = turned_runs(clip, source, start, i, fps, TURN_BYTES);
            let (sw, sh) = source.info.size.unwrap_or((1920, 1080));
            let side = pieces(clip.out - clip.in_point, sw, sh, free_memory(), threads).min(2);
            if make_pieces(app, &spec.id, work, "reversing", runs, side, clip.out - clip.in_point).await? && std::fs::write(work.join(format!("smooth-{i}.txt")), list).is_ok() {
                smoothed.insert(i);
            }
        }
    }

    // 2–3. The inputs and the filter graph, in one run; in parts joined after when that would open too many inputs.
    let total = spec.clips.iter().map(ClipSpec::end).fold(0.0, f64::max);
    let parts = split(spec, &sources, &smoothed, free_memory())?;
    if parts.len() > 1 {
        return render_parts(app, spec, &sources, &smoothed, work, output, background, &parts, total).await;
    }
    let window = parts.first().copied();
    let Drawing { mut inputs, input_at, input_of, graph, sound_from, sound } = draw(spec, &sources, &smoothed, work, background, window, None)?;

    // The cover: a picture stream marked as the file's cover, which players and File Explorer show.
    let cover = if is_video && matches!(spec.container, Container::Mp4 | Container::Mkv) { cover_file(&spec.cover, work)? } else { None };
    let cover_input = cover.map(|path| {
        let index = inputs.iter().filter(|a| *a == "-i").count();
        inputs.extend(["-i".into(), path.to_string_lossy().into_owned()]);
        index
    });

    // 4. Encode, on the graphics card when asked and possible; if that fails, on the processor.
    let encoder = if is_video && !still && spec.gif_width.is_none() { encoders::for_render(app, spec.quality).await } else { Encoder::Software };
    // From a file: hundreds of text clips (captions) would pass Windows' 32,767-character command limit.
    let graph_file = work.join("graph.txt");
    std::fs::write(&graph_file, graph.join(";")).map_err(|e| format!("Couldn't prepare the export: {e}"))?;
    // The same export with its picture drawn on the graphics card too, when it can be (`gpu_picture`).
    let gpu = if encoder == Encoder::Nvenc && smoothed.is_empty() && !hdr_out(spec) { gpu_picture(spec, &input_of, total) } else { None };
    let gpu_file = work.join("graph-gpu.txt");
    if let Some((_, chain)) = &gpu {
        let lines: Vec<&str> = std::iter::once(chain.as_str()).chain(graph[sound_from..].iter().map(String::as_str)).collect();
        std::fs::write(&gpu_file, lines.join(";")).map_err(|e| format!("Couldn't prepare the export: {e}"))?;
    }
    let command = |encoder: Encoder, on_gpu: bool| -> Vec<String> {
        let mut args: Vec<String> = ["-y", "-hide_banner", "-nostats", "-progress", "pipe:1"].map(String::from).to_vec();
        match gpu.as_ref().filter(|_| on_gpu) {
            // The clip's frames stay on the graphics card from decoding to encoding.
            Some((i, _)) => {
                let at = input_at[i];
                args.extend(inputs[..at].iter().cloned());
                args.extend(["-hwaccel", "cuda", "-hwaccel_output_format", "cuda"].map(String::from));
                args.extend(inputs[at..].iter().cloned());
            }
            None => args.extend(inputs.iter().cloned()),
        }
        let graph = if on_gpu { &gpu_file } else { &graph_file };
        args.extend(["-/filter_complex".into(), graph.to_string_lossy().into_owned()]);
        if still {
            // One picture: the first frame; a JPEG at high quality.
            args.extend(["-map".into(), "[outv]".into(), "-frames:v".into(), "1".into(), "-update".into(), "1".into()]);
            if spec.container == Container::Jpg {
                args.extend(["-q:v".into(), jpg_q(spec.image_quality).to_string()]);
            }
        } else if is_video {
            args.extend(["-map".into(), "[outv]".into()]);
            let mut codec = video_codec(spec, encoder);
            // Already that format on the graphics card; asking for it again would add a step on the processor, which fails.
            if on_gpu && let Some(at) = codec.iter().position(|a| a == "-pix_fmt") {
                codec.drain(at..at + 2);
            }
            args.extend(codec);
            args.extend(["-r".into(), fps.to_string()]);
            if let Some(index) = cover_input {
                args.extend(["-map".into(), format!("{index}:v"), "-c:v:1".into(), "copy".into(), "-disposition:v:1".into(), "attached_pic".into()]);
            }
        }
        match &sound {
            Some(label) if !still => {
                args.extend(["-map".into(), format!("[{label}]")]);
                args.extend(sound_codec(spec.container));
            }
            _ => args.push("-an".into()),
        }
        args.extend(["-t".into(), secs(total)]);
        if spec.container == Container::Mp4 {
            args.extend(["-movflags".into(), "+faststart".into()]);
        }
        args.push(output.to_string_lossy().into_owned());
        args
    };
    // All on the graphics card if it can; if that fails, drawn on the processor; if its encoder fails too, all on the processor.
    let attempts = [gpu.is_some().then_some((encoder, true)), Some((encoder, false)), encoder.is_hardware().then_some((Encoder::Software, false))];
    let mut result = Err("Nothing to export.".to_string());
    for (encoder, on_gpu) in attempts.into_iter().flatten() {
        result = run_ffmpeg(app, &spec.id, command(encoder, on_gpu), total, "encoding", Some(work)).await;
        match &result {
            Ok(()) => break,
            Err(e) if e == "Cancelled" => break,
            Err(e) if on_gpu && !app.state::<Jobs>().is_paused(&spec.id) => {
                crate::diag::note(format!("export on the graphics card failed, drawing it on the processor: {e}"));
            }
            Err(_) => {}
        }
    }
    result
}

/// The picture codec: HDR10 HEVC for an HDR export, else the encoder's usual one.
fn video_codec(spec: &RenderSpec, encoder: Encoder) -> Vec<String> {
    // A GIF's frames: small, and only on their way.
    if spec.gif_width.is_some() {
        return ["-c:v", "libx264", "-preset", "ultrafast", "-crf", "10", "-pix_fmt", "yuv444p"].map(String::from).to_vec();
    }
    if hdr_out(spec) { encoder.hdr_args(spec.quality) } else { encoder.args(spec.quality) }
}

/// Sounds that are too loud together are turned down for that moment. Cut off at the top, they crackled. Anything up to
/// full loudness comes through as it is.
const NOT_TOO_LOUD: &str = "alimiter=limit=1:attack=10:release=200:level=0:latency=1";

/// The sound codec for a container's sound.
fn sound_codec(container: Container) -> Vec<String> {
    let codec: &[&str] = match container {
        Container::Mp3 => &["-c:a", "libmp3lame", "-b:a", "320k"],
        Container::Wav => &["-c:a", "pcm_s16le"],
        Container::Flac => &["-c:a", "flac"],
        _ => &["-c:a", "aac", "-b:a", "192k"],
    };
    codec.iter().map(|s| s.to_string()).collect()
}

/// Frames in an export `total` seconds long (what `-t` keeps).
fn export_frames(total: f64, fps: u32) -> u64 {
    (total * f64::from(fps) - 1e-6).ceil().max(1.0) as u64
}

/// The first frame shown at or after `t` (times are rounded to a thousandth). A clip's frames start there: `setpts` alone
/// cuts a time between two frames down to the one before, so the clip ended a frame early and black showed at the cut.
fn frame_at(t: f64, fps: u32) -> f64 {
    ((t - 0.0006) * f64::from(fps)).ceil() + 0.0
}

/// On for the frames from `from` up to `to`: clips that meet share no frame and leave none out.
fn during(from: f64, to: f64, fps: u32) -> String {
    let edge = |t: f64| (frame_at(t, fps) - 0.5) / f64::from(fps);
    format!("enable='between(t,{:.4},{:.4})'", edge(from), edge(to))
}

/// An overlay's place and what it does at its end: to the nearest pixel, or the nearest even one, as 4:2:0 colour needs.
/// overlay itself always rounds up-left, which put a clip up to 2 px off and left a line along a frame it should fill.
/// Halfway between two even ones still goes up-left.
fn placed(x: &str, y: &str, any_pixel: bool) -> String {
    let near = |at: &str| if any_pixel { format!("round({at})") } else { format!("2*ceil(({at})/2-0.5)") };
    format!("x='{}':y='{}':eof_action=pass:repeatlast=0", near(x), near(y))
}

/// Whether something from `start` to `end` seconds shows in export frames `first..last`, with a frame to spare each
/// way (one too many costs a little decoding; one too few would leave a hole).
fn in_part(start: f64, end: f64, (first, last): (u64, u64), fps: u32) -> bool {
    let f = f64::from(fps);
    start * f <= last as f64 + 1.0 && end * f >= first as f64 - 1.0
}

/// The parts an export is drawn in (`parts`); none when one run can open all it needs. With less than about 4.7 GB of
/// memory `free` a video counts as more than one input, so a run opens as many as fit: 24 of 1080p with 3 GB free, not 48.
/// 4K counts in full only where the videos wouldn't fit (under 2 GB, or when those of one part take more than is free): more
/// parts make such an export half as long again.
fn split(spec: &RenderSpec, sources: &HashMap<&str, Source>, smoothed: &HashSet<usize>, free: Option<u64>) -> Result<Vec<(u64, u64)>, String> {
    let still = spec.output == Output::Image;
    let total = spec.clips.iter().map(ClipSpec::end).fold(0.0, f64::max);
    // An image is its first frame only.
    let frames = if still { 1 } else { export_frames(total, spec.fps) };
    // Not all that's free, and about 800 MB goes to the encoder and the frames being drawn.
    let mut room = free.filter(|_| !still).map(|free| (free as f64 * 0.7 - 800e6).max(400e6));
    let mut full = free.is_some_and(|free| free < 2 << 30);
    // What each clip's video takes, in MB: with this much room, one input is 1 MB.
    let sizes = input_spans(spec, sources, smoothed, Some(PART_INPUTS as f64 * 1e6), true);
    let fits = |cut: &[(u64, u64)]| {
        let whole = [(0, frames)];
        let size = |&part: &(u64, u64)| sizes.iter().filter(|s| in_part(s.0, s.1, part, spec.fps)).map(|s| s.2).sum::<usize>();
        let most = if cut.is_empty() { &whole[..] } else { cut }.iter().map(size).max().unwrap_or(0);
        still || free.is_none_or(|free| most as f64 * 1e6 <= free as f64)
    };
    loop {
        let spans = input_spans(spec, sources, smoothed, room, full);
        let cut = if spans.iter().map(|s| s.2).sum::<usize>() <= PART_INPUTS { Ok(Vec::new()) } else { parts(&spans, spec.fps, frames) };
        match (cut, room) {
            // Those that play at one moment have to be opened together: they get more room, no more than they need.
            (Err(_), Some(r)) if r < 1e12 => room = Some(r * 2.0),
            (Ok(cut), _) if !full && !fits(&cut) => full = true,
            (cut, _) => return cut,
        }
    }
}

/// Each clip that opens inputs (`draw`): its start and end in seconds and how many it opens. `room`: bytes of memory for
/// them; a video that takes more than its share of it counts as several, one bigger than 1080p as that unless `full`.
fn input_spans(spec: &RenderSpec, sources: &HashMap<&str, Source>, smoothed: &HashSet<usize>, room: Option<f64>, full: bool) -> Vec<(f64, f64, usize)> {
    let is_video = spec.output != Output::Audio;
    let weight = |c: &ClipSpec, source: &Source| match (room, source.info.size) {
        (Some(room), Some((w, h))) if is_video && c.role == Role::Video && source.info.has_video => {
            // A photo is read once: never more than a 1080p video takes.
            let pixels = (f64::from(w) * f64::from(h)).min(if full && !source.image { f64::MAX } else { 1920.0 * 1080.0 });
            (pixels * INPUT_BYTES * PART_INPUTS as f64 / room).ceil().max(1.0) as usize
        }
        _ => 1,
    };
    let opens = |i: usize, c: &ClipSpec| {
        if is_video && c.role == Role::Shape {
            1
        } else if let Some(source) = c.media_id.as_deref().and_then(|id| sources.get(id)) {
            weight(c, source) + usize::from(smoothed.contains(&i)) + usize::from(is_video && c.behind_picture().is_some())
        } else {
            0
        }
    };
    spec.clips.iter().enumerate().map(|(i, c)| (c.start, c.end(), opens(i, c))).filter(|s| s.2 > 0).collect()
}

/// The export's `frames` cut into parts (`first..last` frames) that each open at most `PART_INPUTS` inputs.
/// `spans`: each clip's start and end in seconds and the inputs it opens. A cut falls just before a clip's first frame,
/// so a clip across a cut is drawn in both parts, each keeping its own frames. Err when more than `PART_INPUTS` play
/// at the same moment.
fn parts(spans: &[(f64, f64, usize)], fps: u32, frames: u64) -> Result<Vec<(u64, u64)>, String> {
    let mut spans = spans.to_vec();
    spans.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut parts = Vec::new();
    let mut first = 0;
    while first < frames {
        let mut open = 0;
        let mut last = frames;
        for &(start, _, opens) in spans.iter().filter(|s| in_part(s.0, s.1, (first, frames), fps)) {
            if open + opens > PART_INPUTS {
                // The latest cut that leaves this clip out (`in_part`).
                last = ((start * f64::from(fps)).ceil() - 2.0).max(0.0) as u64;
                break;
            }
            open += opens;
        }
        if last <= first {
            return Err(format!("More than {PART_INPUTS} videos and sounds play at the same moment. Put some of them one after another."));
        }
        parts.push((first, last));
        first = last;
    }
    Ok(parts)
}

/// What one FFmpeg run reads and draws (`draw`).
struct Drawing<'a> {
    inputs: Vec<String>,
    /// Where each clip's input options start in `inputs` (the graphics-card export adds its own there).
    input_at: HashMap<usize, usize>,
    input_of: HashMap<usize, (usize, &'a Source)>,
    graph: Vec<String>,
    /// Where the sound's filters start in `graph`.
    sound_from: usize,
    /// The sound's label, if there is any.
    sound: Option<String>,
}

/// Motion blur on `clip`: from and until when (its own seconds), how many frames it mixes and their weights. Its own,
/// or that of a block over it, which goes on each picture under it too, as the preview does (lib/trail.ts).
fn trail(spec: &RenderSpec, clip: &ClipSpec) -> Option<(f64, f64, usize, String)> {
    if clip.role != Role::Video {
        return None;
    }
    let length = clip.length();
    let (from, to, strength) = if clip.effect == "motion-blur" {
        (0.0, length, clip.effect_strength)
    } else {
        // shortcut: one block for each clip, the first; mix each one's own time if people stack them.
        let block = spec.clips.iter().find(|b| b.role == Role::Effect && b.effect == "motion-blur" && b.start < clip.end() && b.end() > clip.start)?;
        ((block.start - clip.start).max(0.0), (block.end() - clip.start).min(length), block.effect_strength)
    };
    // What's left of a frame a 30th of a second later (effects.ts `trailKept`), then at the next one, until under 4% is.
    let kept = 1.0 - 1.0 / (1.0 + 2.5 * strength);
    if kept < 0.02 {
        return None;
    }
    let kept = kept.powf(30.0 / f64::from(spec.fps));
    let frames = ((0.04f64.ln() / kept.ln()).ceil() as usize).clamp(2, 36);
    let weights: Vec<String> = (0..frames).rev().map(|k| format!("{:.4}", kept.powi(k as i32))).collect();
    Some((from, to, frames, weights.join(" ")))
}

/// One input per clip, starting at the clip's first frame, and the filter graph: `[outv]` the picture, `sound` the
/// sound. `window`: only export frames `first..last`, from the clips that show in them; the picture and sound then start
/// at its first frame (sound kept on through it, silent where there is none, so parts join without a gap). `at`: a
/// snapshot, just the picture at that many seconds, no sound: each clip starts a frame or two before it, and what counts
/// frames (`in`) is told how many went before.
fn draw<'a>(
    spec: &RenderSpec,
    sources: &'a HashMap<&str, Source>,
    smoothed: &HashSet<usize>,
    work: &Path,
    background: Option<&str>,
    window: Option<(u64, u64)>,
    at: Option<f64>,
) -> Result<Drawing<'a>, String> {
    let (w, h, fps) = (spec.width, spec.height, spec.fps);
    let px = preview_pixel(w, h);
    let still = spec.output == Output::Image;
    let is_video = spec.output != Output::Audio;
    let total = spec.clips.iter().map(ClipSpec::end).fold(0.0, f64::max);
    let shows = |c: &ClipSpec| match at {
        Some(at) => c.role != Role::Audio && c.start <= at && at < c.end(),
        None => window.is_none_or(|part| in_part(c.start, c.end(), part, fps)),
    };
    // shortcut: a GIF is drawn from its start (it can't be jumped into); jump by whole loops if a long one takes too long.
    let skipped = |c: &ClipSpec, source: Option<&Source>| {
        let before = trail(spec, c).map_or(0, |(_, _, frames, _)| frames as u64);
        at.filter(|_| source.is_none_or(|s| s.animated.is_none())).map_or(0, |at| c.skipped(at, fps).saturating_sub(before))
    };
    // Half a second less for Smooth slow-mo, which needs the frames on both sides.
    let lead = |c: &ClipSpec, skip: u64| (c.played(skip as f64 / f64::from(fps)) - if c.smooth { 0.5 } else { 0.0 }).max(0.0);
    // A snapshot's one frame is at the playhead's own time, between two frames: clips keep their own times to the microsecond.
    let starting = |t: f64| if at.is_some() { format!("settb=AVTB,setpts=PTS+{t:.6}/TB") } else { format!("setpts=round(PTS+{:.6}/TB)", frame_at(t, fps) / f64::from(fps)) };
    let on_from = |from: f64, to: f64| if at.is_some() { format!("enable='between(t,{},{})'", secs(from), secs(to)) } else { during(from, to, fps) };
    let counted = |line: String, before: f64| if before > 0.0 { line.replace("(in-1)", &format!("(in-1+{before})")) } else { line };
    let mut inputs: Vec<String> = Vec::new();
    let mut input_of: HashMap<usize, (usize, &Source)> = HashMap::new();
    let mut input_at: HashMap<usize, usize> = HashMap::new();
    let mut smooth_of: HashMap<usize, usize> = HashMap::new();
    let mut behind_of: HashMap<usize, usize> = HashMap::new();
    let mut next_input = 0usize;
    // Many open at once: two decoding threads each, not one per core each (48 clips: 23 s instead of 27 s; one is slower).
    let many = spec.clips.iter().filter(|c| shows(c) && c.media_id.as_deref().is_some_and(|id| sources.contains_key(id))).count() > 4;
    for (i, clip) in spec.clips.iter().enumerate().filter(|(_, c)| shows(c)) {
        let Some(source) = clip.media_id.as_deref().and_then(|id| sources.get(id)) else { continue };
        input_at.insert(i, inputs.len());
        if many {
            inputs.extend(["-threads".into(), "2".into()]);
        }
        inputs.extend(clip_input_args(clip, source, lead(clip, skipped(clip, Some(source))), is_video && clip.role == Role::Video && source.info.has_video));
        input_of.insert(i, (next_input, source));
        next_input += 1;
        if smoothed.contains(&i) {
            inputs.extend(["-f".into(), "concat".into(), "-safe".into(), "0".into(), "-i".into(), format!("smooth-{i}.txt")]);
            smooth_of.insert(i, next_input);
            next_input += 1;
        }
        if let Some(behind) = clip.behind_picture().filter(|_| is_video).and_then(|id| sources.get(id)) {
            inputs.extend(["-i".into(), behind.path.to_string_lossy().into_owned()]);
            behind_of.insert(i, next_input);
            next_input += 1;
        }
    }

    // Shapes: each one's picture, read once (`loop` repeats it in the graph).
    let mut shape_of: HashMap<usize, usize> = HashMap::new();
    for (i, clip) in spec.clips.iter().enumerate().filter(|(_, c)| is_video && c.role == Role::Shape && shows(c)) {
        let write = |name: String, picture: &str| {
            let bytes = shape_bytes(picture).ok_or("A shape couldn't be read. Try the export again.")?;
            std::fs::write(work.join(&name), bytes).map_err(|e| format!("Couldn't prepare a shape: {e}"))?;
            Ok::<String, String>(name)
        };
        let whole = write(format!("shape{i}.png"), &clip.picture)?;
        if clip.steps.is_empty() {
            inputs.extend(["-i".into(), work.join(whole).to_string_lossy().into_owned()]);
        } else {
            // Typewriter: each step's picture for its time, then the whole text till the end (named twice: concat
            // holds the last picture only for the duration of the one before it).
            let mut list = String::from("ffconcat version 1.0\n");
            // Each change on the first frame at or after its time, as `draw_text`'s and `pose`'s `t < until`.
            let frame = |t: f64| (t * f64::from(fps) - 1e-6).ceil().max(0.0) / f64::from(fps);
            let mut from = 0.0;
            for (k, (step, typed)) in clip.steps.iter().zip(clip.motion.iter().flat_map(|m| &m.typing)).enumerate() {
                let until = frame(typed.until);
                if until - from > 0.0005 {
                    list.push_str(&format!("file '{}'\nduration {:.6}\n", write(format!("shape{i}-{k}.png"), &step.picture)?, until - from));
                    from = until;
                }
            }
            list.push_str(&format!("file '{whole}'\nduration {:.4}\nfile '{whole}'\n", (clip.length() - from).max(0.001)));
            std::fs::write(work.join(format!("shape{i}.txt")), list).map_err(|e| format!("Couldn't prepare a shape: {e}"))?;
            inputs.extend(["-f".into(), "concat".into(), "-safe".into(), "0".into(), "-i".into(), format!("shape{i}.txt")]);
        }
        shape_of.insert(i, next_input);
        next_input += 1;
    }

    // 3. The filter graph.
    let mut graph: Vec<String> = Vec::new();
    if is_video {
        let background = match background {
            Some(colour) => colour.to_string(),
            None if spec.background.is_empty() => "black".to_string(),
            None => format!("0x{}", &spec.background[1..]),
        };
        // An image keeps every pixel's colour (4:2:0 video colour blurs coloured edges, e.g. red text on blue).
        let hdr = hdr_out(spec);
        let (pixels, mix) = if still { ("yuv444p", ":format=yuv444") } else if hdr { ("yuv420p10le", ":format=yuv420p10") } else { ("yuv420p", "") };
        // An ordinary video is HD colour from its background up: photos, text and SD videos are converted to it. Unlabelled,
        // they came out in SD's colours, which players show as HD's (red a little orange).
        let (made, tags) = if hdr {
            (format!(",{PQ_TAGS}"), format!(",{PQ_TAGS}"))
        } else if still {
            (String::new(), String::new())
        } else {
            (":color_spaces=bt709:color_ranges=tv".into(), format!(",{HD_TAGS}"))
        };
        let begins = at.map_or(String::new(), |at| format!(",settb=AVTB,setpts=PTS+{at:.6}/TB"));
        graph.push(format!("color={background}:s={w}x{h}:r={fps}:d={},format={pixels}{made}{begins}[base]", secs(if at.is_some() { 1.0 } else { total })));
        let mut picture = String::from("base");
        let whole_frame = format!("format={pixels}{}{made}", if hdr { ":color_spaces=bt2020nc:color_ranges=tv" } else { "" });
        // `steps` on `under` while a block or clip shows, from `from` until `to` seconds (`only_frames`).
        let within = |under: &str, out: &str, id: &str, (from, to): (f64, f64), steps: &str| {
            let (first, last) = (frame_at(from, fps).max(0.0) as u64, frame_at(to, fps).max(0.0) as u64);
            if at.is_some() || (first == 0 && last >= export_frames(total, fps)) {
                format!("[{under}]{whole_frame},{steps},{whole_frame}[{out}]")
            } else {
                only_frames(under, out, id, (first, last), &whole_frame, fps, steps)
            }
        };
        // An ordinary see-through picture raised to HDR: marked premultiplied meanwhile, or zscale makes it brighter the
        // more see-through it is.
        let raise_seen = format!(",format=yuva420p:color_spaces=bt709:color_ranges=tv,setparams=alpha_mode=premultiplied,{SDR_TO_PQ},setparams=alpha_mode=straight");
        // Lays `top` on `under` at `place`. `span`: when, for one laid on the timeline. Blended: placed on a see-through
        // frame, mixed with what's under it by the mode's sums (in RGB, as the preview mixes), then laid over by its own
        // see-through: under × (1 - α) + mixed × α. In an HDR export that last mix, also a plain see-through clip's (`seen`),
        // is made in ordinary numbers.
        let lay = |under: &str, top: &str, out: &str, x: &str, (place, on): (&str, &str), (blend, seen): (Option<Blend>, bool), span: Option<(f64, f64)>| {
            let steps = if hdr && (blend.is_some() || seen) {
                let (wide, to, back) = ("format=gbrp16le", ordinary(false), ordinary(true));
                let colour = match blend {
                    None => format!("[{x}f]{wide},{to}[{x}m];[{x}c]{wide},{to}[{x}w]"),
                    // Add is under + clip × α, kept to white, or to what's brighter under it (CSS plus-lighter).
                    Some(Blend::PlusLighter) => format!("[{x}f]{wide},{to}[{x}k];[{x}c]{wide},{to},split=3[{x}w][{x}h][{x}y];[{x}h][{x}k]blend=all_mode=addition[{x}m]"),
                    Some(blend) => {
                        let sums = blend_sums(blend, true);
                        format!("[{x}f]format=gbrp10le[{x}k];[{x}c]format=gbrp10le,split[{x}h][{x}y];[{x}h][{x}k]lut2=c0='{sums}':c1='{sums}':c2='{sums}',{wide},{to}[{x}m];[{x}y]{wide},{to}[{x}w]")
                    }
                };
                let white = format!("max(val,maxval/{BRIGHTEST})");
                let kept = if blend == Some(Blend::PlusLighter) { format!("[{x}z];[{x}y]lutrgb=r='{white}':g='{white}':b='{white}'[{x}j];[{x}z][{x}j]blend=all_mode=darken") } else { String::new() };
                // The clip's colour is placed on the picture itself and its see-through, as brightness, on black: a see-through
                // 4:4:4 frame to place them on took twice as long. Laid back only where the clip is.
                format!(
                    "split=4[{x}a][{x}b][{x}c][{x}d];[{top}]split[{x}p][{x}q];[{x}q]format=yuv420p10le[{x}r];[{x}b][{x}r]overlay={place}{mix}[{x}f];{colour};\
                     [{x}p]shuffleplanes=3:1:2:3,format=yuv420p10le[{x}e];[{x}d]lutyuv=y=0:u=512:v=512[{x}g];[{x}g][{x}e]overlay={place}{mix},extractplanes=y,split[{x}n][{x}s];\
                     [{x}n]format=gray16le,split=3[{x}1][{x}2][{x}3];[{x}1][{x}2][{x}3]mergeplanes=0x001020:gbrp16le[{x}v];[{x}w][{x}m][{x}v]maskedmerge{kept},{back},{whole_frame}[{x}o];\
                     [{x}s]lut=y='if(val,maxval,0)'[{x}t];[{x}o][{x}t]alphamerge[{x}u];[{x}a][{x}u]overlay=eof_action=pass{mix}:{on}"
                )
            } else if let Some(blend) = blend {
                let sums = blend_sums(blend, false);
                // Add is under + clip × α, kept to white (CSS plus-lighter): placed on black, and laid where it isn't black.
                let (empty, seen) = if blend == Blend::PlusLighter {
                    ("format=yuv444p,lutyuv=y=16:u=128:v=128", "extractplanes=y,lut=y='if(gt(val,0.063*maxval),maxval,0)'")
                } else {
                    ("format=yuva444p,lut=a=0", "alphaextract")
                };
                format!(
                    "split=3[{x}a][{x}b][{x}c];[{x}b]{empty}[{x}d];[{x}d][{top}]overlay={place}:format=yuv444[{x}e];[{x}e]split[{x}f][{x}g];\
                     [{x}c]format=gbrp[{x}h];[{x}f]format=gbrp[{x}k];[{x}h][{x}k]lut2=c0='{sums}':c1='{sums}':c2='{sums}'[{x}m];\
                     [{x}g]{seen}[{x}n];[{x}m][{x}n]alphamerge[{x}o];[{x}a][{x}o]overlay=eof_action=pass{mix}:{on}"
                )
            } else {
                return format!("[{under}][{top}]overlay={place}{mix}:{on}[{out}]");
            };
            match span {
                Some(span) => within(under, out, &format!("{x}_"), span, &steps),
                None => format!("[{under}]{steps}[{out}]"),
            }
        };
        let mut layered: Vec<(usize, &ClipSpec)> = spec.clips.iter().enumerate().filter(|(_, c)| c.role != Role::Audio && shows(c)).collect();
        // Pictures first, then the filter and effect blocks over them, then text and shapes on top by track (as the
        // preview shows them).
        layered.sort_by_key(|(_, c)| (matches!(c.role, Role::Effect) as u8 + 2 * matches!(c.role, Role::Text | Role::Shape) as u8, c.layer));
        let mut layered = layered.into_iter().peekable();
        while let Some((i, clip)) = layered.next() {
            match clip.role {
                Role::Video => {
                    let Some(&(k, source)) = input_of.get(&i) else { continue };
                    if !source.info.has_video {
                        continue;
                    }
                    // With something behind it, it's drawn on that first; its fades and moves then go on the two together.
                    let whole = clip;
                    let bare = whole.behind.as_ref().map(|_| whole.bare());
                    let clip = bare.as_ref().unwrap_or(whole);
                    let blurred = matches!(whole.behind, Some(Behind::Blur { .. }));
                    let skip = skipped(whole, Some(source));
                    // Turned around already (`turned_runs`): the same frames, from its first one.
                    let turned = smooth_of.get(&i).filter(|_| clip.reverse);
                    let edited = {
                        let frames = if skip > 0 {
                            // Its frames keep their own times in the clip; the ones before `skip` go.
                            let from_zero = if clip.reverse || source.image { "PTS-STARTPTS" } else { "PTS" };
                            format!("[{k}:v]setpts={from_zero}+{:.6}/TB", lead(clip, skip))
                        } else {
                            let late = if at.is_some() { 0.0 } else { frame_at(whole.start, fps) / f64::from(fps) - whole.start };
                            match turned {
                                Some(&t) => clip_frames(&ClipSpec { in_point: 0.0, out: clip.out - clip.in_point, ..clip.clone() }, source, (t, i), fps, late),
                                None => clip_frames(clip, source, (k, i), fps, late),
                            }
                        };
                        let (colours, edits) = (as_played(source, hdr), clip.picture_edits());
                        // HDR colours are slow to convert: of a 60 fps video in a 30 fps export, only the frames `fps` keeps below.
                        let plain = at.is_none() && !clip.reverse && !clip.smooth && clip.speed == 1.0 && clip.curve.is_empty();
                        let fewer = if plain && source.info.hdr && source.info.fps.is_some_and(|own| own > f64::from(fps) * 1.01) { format!(",fps={fps}:start_time=0") } else { String::new() };
                        format!("{frames}{fewer}{}{}{}", if colours.is_empty() { "" } else { "," }, colours.trim_end_matches(','), if turned.is_some() { edits.trim_start_matches(",reverse") } else { &edits })
                    };
                    // A photo is read and sized once, then that frame repeats for the clip's time. Read again for every frame,
                    // each one (72 MB for a 24-megapixel PNG) waited in memory several times over.
                    let repeat = if source.image && source.animated.is_none() {
                        format!(",loop=loop={}:size=1:start=0,settb=1/{fps},setpts=N+{skip}", export_frames(clip.length(), fps) - 1)
                    } else {
                        String::new()
                    };
                    let chain = match smooth_of.get(&i).filter(|_| turned.is_none()) {
                        Some(&s) => {
                            if blurred {
                                graph.push(format!("{edited}[c{i}b]"));
                            }
                            format!("[{s}:v]setpts=PTS-STARTPTS")
                        }
                        None if blurred => format!("{edited}{repeat},split[c{i}a][c{i}b];[c{i}a]{}", clip.scaled(w, h, fps)),
                        // In-between frames need more than one to go between.
                        None if clip.smooth => format!("{edited}{repeat},{}", clip.scaled(w, h, fps)),
                        None => format!("{edited},{}{repeat}", clip.scaled(w, h, fps)),
                    };
                    // An HDR video keeps its 10 bits.
                    let chain = if source.info.hdr && hdr { chain.replace(",format=rgba,", ",format=gbrap10le,") } else { chain };
                    // By `fps`'s own frame numbers: a time would be rounded to a frame, now and then the wrong one.
                    let from_there = if skip > 0 { format!(",trim=start_pts={skip}") } else { ":start_time=0".to_string() };
                    // The last frame shows to the clip's end, also where the file's sound goes on without a picture.
                    let held = if skip > 0 {
                        "tpad=stop=1:stop_mode=clone".to_string()
                    } else {
                        // (A snapshot is taken just after a frame's time: one more.)
                        format!("tpad=stop=-1:stop_mode=clone,trim=end_frame={}", (frame_at(whole.end(), fps) - frame_at(whole.start, fps)).max(1.0) + f64::from(u8::from(at.is_some())))
                    };
                    // An HDR export: an ordinary picture raised to HDR after its own edits (they look as in the preview).
                    let (raise, layer) = match hdr {
                        // Mixed in ordinary numbers (`lay`). The soft edges of others are mixed as PQ, too dark: brighter makes up for it.
                        true if !source.info.hdr && (clip.blend.is_some() || clip.seen_through()) => (raise_seen.clone(), "yuva420p10le"),
                        true if !source.info.hdr => (format!(",{SDR_TO_PQ}"), "yuva420p10le"),
                        true => (String::new(), "yuva420p10le"),
                        false => (String::new(), "yuva420p"),
                    };
                    // Over by then, when frames are left out.
                    let mut reveal = if skip > 0 { String::new() } else { whole.reveal_in(i, fps) };
                    if hdr {
                        reveal = reveal.replace(",format=yuva420p[", ",format=yuva420p10le[");
                    }
                    // A filter and an effect dropped on this clip draw on its own picture, timed from its first frame;
                    // a removed colour goes first, from the picture as it comes.
                    let (bw, bh) = clip.own_box(source.info.size, w, h);
                    let look: String = clip.look.iter().filter_map(|(op, amount)| look_filter(op, *amount, px)).collect();
                    let mut own: String = clip
                        .key
                        .and_then(key_filter)
                        .into_iter()
                        .chain([look.clone()])
                        .chain(effect_filter(&clip.effect, 0.0, clip.length(), (bw.round() as u32, bh.round() as u32, fps), (clip.effect_strength, clip.effect_speed), px).map(|f| format!(",{}", f.replace('#', &i.to_string()))))
                        .collect();
                    if let Some((from, to, frames, weights)) = trail(spec, whole) {
                        // A see-through picture is mixed premultiplied, or what's cut away would tint its edges.
                        let mut mix = format!("tmix=frames={frames}:weights='{weights}'");
                        if clip.key.is_some() || source.animated.is_some() {
                            mix = format!("format=gbrap,premultiply=inplace=1,{mix},unpremultiply=inplace=1");
                        }
                        // On for a part only: `tmix`'s own `enable` shows its oldest frame while it's off.
                        own += &if from < 0.001 && to > clip.length() - 0.001 {
                            format!(",{mix}")
                        } else {
                            format!(",split[ta{i}][tb{i}];[tb{i}]{mix}[tc{i}];[ta{i}][tc{i}]blend=all_mode=normal:all_opacity=0:enable='between(t,{},{})'", secs(from), secs(to))
                        };
                    }
                    // Keyframes or a free angle: sized, turned and faded on a frame-sized canvas, then moved by the overlay.
                    let (posing, x, y) = if clip.posed() {
                        clip.pose(i, (w, h, fps), clip.own_box(source.info.size, w, h), work, hdr, at.is_some())?
                    } else {
                        (String::new(), format!("{}*(W-w)", clip.x), format!("{}*(H-h)", clip.y))
                    };
                    // Uncovered before the fades: the circle's sharp edge would cut a fading picture's see-through too.
                    let moves = format!("{}{reveal}{}", whole.transition_moves((w, h, fps)), whole.picture_fades());
                    // An ordinary blend is worked out in 4:4:4.
                    let any_pixel = still || (clip.blend.is_some() && !hdr);
                    let slid = |x: &str, y: &str| placed(&format!("{x}{}", whole.slide('W')), &format!("{y}{}", whole.slide('H')), any_pixel);
                    // The mask after the moves: a transition zooms, turns or squeezes the picture inside it, as the preview does.
                    let line = format!(
                        "{chain},fps={fps}{from_there}{own}{raise},format={layer}{}{}{posing},{held},{}[v{i}]",
                        if bare.is_some() { "" } else { &moves },
                        clip.masking(i),
                        starting(clip.start)
                    );
                    graph.push(counted(line, skip as f64));
                    if let Some(behind) = &whole.behind {
                        let cover = |w: u32, h: u32| format!("scale=w={w}:h={h}:force_original_aspect_ratio=increase,crop={w}:{h},setsar=1");
                        // Black shows through a see-through picture. Marked as an ordinary one after, or FFmpeg undoes it.
                        let flat = ",format=gbrap,premultiply=inplace=1,setparams=alpha_mode=straight";
                        let raised = if hdr { format!(",{SDR_TO_PQ}") } else { String::new() };
                        graph.push(match behind {
                            // Blurred small, in 10 bits so its soft slopes don't band when stretched, and with its edges going
                            // on as far as the blur reaches (gblur's own way there tints the right and bottom ones).
                            Behind::Blur { amount } => {
                                let sigma = BEHIND_BLUR * amount / 100.0 * f64::from(BEHIND_WIDTH);
                                let far = (3.0 * sigma).ceil();
                                let both = 2.0 * far;
                                format!(
                                    "[c{i}b]fps={fps}{from_there},{held},{}{look}{},format=yuv444p10le,pad=iw+{both}:ih+{both}:{far}:{far},fillborders={far}:{far}:{far}:{far},\
                                     gblur=sigma={sigma:.3}:steps=4,crop=iw-{both}:ih-{both}{raise},scale={w}:{h},format={pixels}{made}[b{i}]",
                                    cover(BEHIND_WIDTH, behind_height(w, h)),
                                    if source.image { flat } else { "" }
                                )
                            }
                            Behind::Color { color } => {
                                format!("color=0x{}:s={w}x{h}:r={fps}:d={},setpts=PTS+{skip}{raised},format={pixels}{made}[b{i}]", &color[1..], secs(clip.length()))
                            }
                            // Drawn once and repeated for the clip's time.
                            Behind::Picture { .. } => format!(
                                "[{}:v]trim=end_frame=1,{}{flat}{raised},format={pixels}{made},loop=loop={}:size=1:start=0,settb=1/{fps},setpts=N+{skip}[b{i}]",
                                behind_of.get(&i).ok_or("The picture behind a video couldn't be read. Try the export again.")?,
                                cover(w, h),
                                (clip.length() * f64::from(fps) - 1e-6).ceil() as u64 - 1
                            ),
                        });
                    }
                    let (under, drawn) = if bare.is_some() { (format!("b{i}"), format!("g{i}")) } else { (picture.clone(), format!("p{i}")) };
                    let place = if bare.is_some() { placed(&x, &y, any_pixel) } else { slid(&x, &y) };
                    // On what's behind it: for all of it, the two are timed together after.
                    let on = if bare.is_some() { format!("enable='between(t,{},{})'", secs(clip.start), secs(clip.end())) } else { on_from(clip.start, clip.end()) };
                    let span = bare.is_none().then(|| (clip.start, clip.end()));
                    graph.push(lay(&under, &format!("v{i}"), &drawn, &format!("x{i}"), (&place, &on), (clip.blend, clip.seen_through()), span));
                    if bare.is_some() {
                        let moves = format!("{moves}{}{}", whole.see_through(), whole.keyed_fade(&format!("{i}b"), &Motion::default(), fps, work)?);
                        // It fills the frame: only what fades or moves needs see-through.
                        let layer = if moves.is_empty() { String::new() } else { format!("format={layer}{moves},") };
                        let layer = if hdr { layer.replace(",format=rgba,", ",format=gbrap10le,") } else { layer };
                        // A snapshot is taken just after its frame's time, when the last one would already be over.
                        let held = if at.is_some() { "tpad=stop=1:stop_mode=clone," } else { "" };
                        graph.push(counted(format!("[g{i}]{layer}{held}{}[o{i}]", starting(whole.start)), skip as f64));
                        let (place, on) = (slid("0", "0"), on_from(whole.start, whole.end()));
                        graph.push(lay(&picture, &format!("o{i}"), &format!("p{i}"), &format!("y{i}"), (&place, &on), (None, whole.seen_through()), Some((whole.start, whole.end()))));
                    }
                    picture = format!("p{i}");
                }
                Role::Shape => {
                    let Some(&k) = shape_of.get(&i) else { continue };
                    // One frame repeated for the clip's time, faded like a picture, then moved to where the clip starts.
                    let frames = (clip.length() * f64::from(fps)).ceil() as u64;
                    // Keyframed: the page drew it centred at its largest size, upright (`reference`); posed like a picture.
                    let (posing, x, y) = match clip.reference.filter(|_| clip.posed()) {
                        // Drawn by the page in 8 bits, raised to HDR after: perspective loses nothing.
                        Some(reference) => clip.pose(i, (w, h, fps), reference, work, false, at.is_some())?,
                        None => (String::new(), "0".to_string(), "0".to_string()),
                    };
                    // Typewriter steps come as pictures with their times: one frame each `fps`.
                    let skip = skipped(clip, None);
                    let (n, from_there) = if skip > 0 { (format!("(N+{skip})"), format!(",trim=start_frame={skip}")) } else { ("N".to_string(), String::new()) };
                    // The output's own clock: a picture's (25 a second) held every sixth frame twice, so a turning text stuttered.
                    let repeat = if clip.steps.is_empty() { format!("loop=loop={frames}:size=1:start=0") } else { format!("fps={fps}{from_there}") };
                    let line = format!(
                        "[{k}:v]format=rgba,{repeat},settb=1/{fps},setpts={n}{}{posing}{},{}[s{i}]",
                        clip.picture_fades(),
                        match hdr {
                            true if clip.seen_through() => raise_seen.clone(),
                            true => format!(",{SDR_TO_PQ}"),
                            false => String::new(),
                        },
                        starting(clip.start)
                    );
                    graph.push(counted(line, skip as f64));
                    let (place, on) = (placed(&x, &y, still), on_from(clip.start, clip.end()));
                    graph.push(lay(&picture, &format!("s{i}"), &format!("p{i}"), &format!("x{i}"), (&place, &on), (None, clip.seen_through()), Some((clip.start, clip.end()))));
                    picture = format!("p{i}");
                }
                Role::Text => {
                    let mut run = vec![(i, clip)];
                    while let Some(next) = layered.next_if(|(_, c)| c.role == Role::Text && !glows(c) && !glows(clip)) {
                        run.push(next);
                    }
                    // A lit caption is many pieces: a filter each would make every frame pass through them all.
                    if run.len() >= SHARED_TEXTS || (!glows(clip) && run.iter().any(|(_, c)| c.lit.is_some())) {
                        picture = draw_texts(&mut graph, &run, &picture, work, h, hdr)?;
                        continue;
                    }
                    for (i, clip) in run {
                        picture = draw_text(&mut graph, i, clip, &picture, work, (w, h, fps), mix, hdr, skipped(clip, None) as f64 / f64::from(fps))?;
                    }
                }
                // Already on each picture under it (`trail`).
                Role::Effect if clip.effect == "motion-blur" => {}
                Role::Effect => {
                    let drawn = effect_filter(&clip.effect, clip.start, clip.length(), (w, h, fps), (clip.effect_strength, clip.effect_speed), px);
                    // One with a graph of its own works in RGB: only the block's own frames go through it, so the rest of the
                    // video keeps its colours as they are.
                    if let Some(steps) = drawn.as_ref().filter(|f| f.contains('#')) {
                        let steps = steps.replace('#', &i.to_string());
                        graph.push(within(&picture, &format!("p{i}"), &format!("e{i}_"), (clip.start, clip.end()), &steps));
                        picture = format!("p{i}");
                        continue;
                    }
                    // For the block's time only.
                    let on = format!("enable='between(t,{},{})'", secs(clip.start), secs(clip.end()));
                    let filters: Vec<String> = if clip.effect.is_empty() {
                        clip.look.iter().filter_map(|(op, amount)| look_filter(op, *amount, px)).map(|f| timed(f.trim_start_matches(','), &on)).collect()
                    } else {
                        drawn.map(|f| timed(&f, &on)).into_iter().collect()
                    };
                    if filters.is_empty() {
                        continue;
                    }
                    // Without the thousandth `at` is ahead by (exportPlan.ts `specAt`), or a glitch could start early.
                    graph.push(counted(format!("[{picture}]{}[p{i}]", filters.join(",")), at.map_or(0.0, |at| (at - 0.001) * f64::from(fps))));
                    picture = format!("p{i}");
                }
                Role::Audio => {}
            }
        }
        // A part starts at its first frame; the picture runs from 0 before it, as effects count frames from there.
        let part = window.map_or(String::new(), |(first, last)| format!(",trim=start_frame={first}:end_frame={last},setpts=PTS-STARTPTS"));
        let out = match spec.gif_width.filter(|_| at.is_none() && !still) {
            Some(width) => format!("scale={width}:-2:flags=lanczos,format=yuv444p"),
            None => format!("format={}", if hdr { "yuv420p10le" } else { "yuv420p" }),
        };
        graph.push(format!("[{picture}]{out}{tags}{part}[outv]"));
    }
    let sound_from = graph.len();

    // Every sound, placed at its clip's start.
    let mut sounds: Vec<String> = Vec::new();
    for (i, clip) in spec.clips.iter().enumerate() {
        let Some(&(k, source)) = input_of.get(&i) else { continue };
        if at.is_some() || !source.info.has_audio || clip.volume <= 0.0 {
            continue;
        }
        let delay = (clip.start * 1000.0).round() as u64;
        let both_sides = if source.info.mono { ",pan=stereo|c0=c0|c1=c0" } else { "" };
        let from = early(clip, source);
        // `async`, `first_pts`: silence where the file's sound starts later than its picture, so the two stay together.
        graph.push(format!(
            "[{k}:a]aresample=48000:async=1:min_comp=0:first_pts=0,atrim=start={}:end={},asetpts=PTS-STARTPTS{both_sides}{},aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=delays={delay}:all=1[s{i}]",
            secs(from),
            secs(from + clip.out - clip.in_point),
            clip.sound_edits(i)
        ));
        sounds.push(format!("[s{i}]"));
    }
    let sound = match sounds.len() {
        0 => None,
        1 => Some(sounds[0].trim_matches(['[', ']']).to_string()),
        n => {
            graph.push(format!("{}amix=inputs={n}:duration=longest:normalize=0[mix]", sounds.join("")));
            Some("mix".to_string())
        }
    };
    let heard = |c: &ClipSpec| c.volume > 0.0 && c.media_id.as_deref().and_then(|id| sources.get(id)).is_some_and(|s| s.info.has_audio);
    let sound = match window {
        // Every part has the same sound track, to the sample, so the parts join into one.
        Some((first, last)) if !still && spec.clips.iter().any(heard) => {
            let sample = |frame: u64| frame * 48000 / u64::from(fps);
            let from = sound.map_or("anullsrc=r=48000:cl=stereo".to_string(), |label| format!("[{label}]apad"));
            graph.push(format!("{from},atrim=start_sample={}:end_sample={},asetpts=PTS-STARTPTS[part]", sample(first), sample(last)));
            Some("part".to_string())
        }
        // Parts: once they're joined (`join_args`), or it would start afresh at each.
        None => sound.map(|label| {
            graph.push(format!("[{label}]{NOT_TOO_LOUD}[loud]"));
            "loud".to_string()
        }),
        _ => sound,
    };
    if sound.is_none() && !is_video {
        return Err("There's no sound on the timeline to save.".into());
    }
    Ok(Drawing { inputs, input_at, input_of, graph, sound_from, sound })
}

/// A timeline that would open more than `PART_INPUTS` inputs at once, drawn in `parts`: each part's picture encoded as
/// the export's (its sound kept exact, as 32-bit WAV), then the pictures joined without encoding them again and the
/// sound encoded once, so the joins neither show nor click.
#[allow(clippy::too_many_arguments)]
async fn render_parts(
    app: &AppHandle,
    spec: &RenderSpec,
    sources: &HashMap<&str, Source>,
    smoothed: &HashSet<usize>,
    work: &Path,
    output: &Path,
    background: Option<&str>,
    parts: &[(u64, u64)],
    total: f64,
) -> Result<(), String> {
    let jobs = app.state::<Jobs>();
    let encoder = if spec.output != Output::Audio && spec.gif_width.is_none() { encoders::for_render(app, spec.quality).await } else { Encoder::Software };
    // The same encoder for every part (the pictures are joined as they are): if one fails on the graphics card, all are
    // made again on the processor.
    let mut sound = false;
    let mut result = Err("Nothing to export.".to_string());
    for encoder in [Some(encoder), encoder.is_hardware().then_some(Encoder::Software)].into_iter().flatten() {
        for (j, &part) in parts.iter().enumerate() {
            let args;
            (args, sound) = part_args(spec, draw(spec, sources, smoothed, work, background, Some(part), None)?, work, j, encoder)?;
            let from = part.0 as f64 / f64::from(spec.fps);
            result = run_streaming(app, &spec.id, FFMPEG, args, Some(work), |line| {
                let micros: f64 = line.strip_prefix("out_time_us=")?.trim().parse().ok()?;
                let percent = ((from + micros / 1_000_000.0) / total.max(0.1) * 100.0).clamp(0.0, 100.0);
                Some(progress_event(&spec.id, "encoding", Some(percent)))
            })
            .await;
            if result.is_err() {
                break;
            }
        }
        if result.is_ok() || jobs.is_cancelled(&spec.id) || jobs.is_paused(&spec.id) {
            break;
        }
    }
    result?;
    let args = join_args(spec, parts.len(), sound, work, output, total)?;
    // Quick (only the sound is encoded): the progress stays where the parts left it.
    run_streaming(app, &spec.id, FFMPEG, args, Some(work), |_| None).await
}

/// FFmpeg's arguments for part `j` (`render_parts`), run in `work`: `part-{j}.mp4` the picture (MP4 keeps exact frame
/// times; MKV rounds them to milliseconds, which uneven-times the joined video), `part-{j}.wav` the sound.
/// Also whether it has sound.
fn part_args(spec: &RenderSpec, drawing: Drawing, work: &Path, j: usize, encoder: Encoder) -> Result<(Vec<String>, bool), String> {
    let graph_file = work.join(format!("graph-{j}.txt"));
    std::fs::write(&graph_file, drawing.graph.join(";")).map_err(|e| format!("Couldn't prepare the export: {e}"))?;
    let mut args: Vec<String> = ["-y", "-hide_banner", "-nostats", "-progress", "pipe:1"].map(String::from).to_vec();
    args.extend(drawing.inputs);
    args.extend(["-/filter_complex".into(), graph_file.to_string_lossy().into_owned()]);
    if spec.output != Output::Audio {
        args.extend(["-map".into(), "[outv]".into()]);
        args.extend(video_codec(spec, encoder));
        args.extend(["-r".into(), spec.fps.to_string(), format!("part-{j}.mp4")]);
    }
    let sound = drawing.sound.is_some();
    if let Some(label) = drawing.sound {
        args.extend(["-map".into(), format!("[{label}]"), "-c:a".into(), "pcm_f32le".into(), format!("part-{j}.wav")]);
    }
    Ok((args, sound))
}

/// FFmpeg's arguments that join `count` parts (`part_args`) into `output`: the pictures as they are, the sound encoded
/// once, the cover added.
fn join_args(spec: &RenderSpec, count: usize, sound: bool, work: &Path, output: &Path, total: f64) -> Result<Vec<String>, String> {
    let is_video = spec.output != Output::Audio;
    let mut inputs: Vec<String> = ["-y", "-hide_banner", "-nostats", "-progress", "pipe:1"].map(String::from).to_vec();
    let mut maps: Vec<String> = Vec::new();
    let mut index = 0;
    let mut join = |ext: &str, inputs: &mut Vec<String>| -> Result<usize, String> {
        let list = format!("parts-{ext}.txt");
        let files: String = (0..count).map(|j| format!("file 'part-{j}.{ext}'\n")).collect();
        std::fs::write(work.join(&list), files).map_err(|e| format!("Couldn't prepare the export: {e}"))?;
        inputs.extend(["-f".into(), "concat".into(), "-safe".into(), "0".into(), "-i".into(), list]);
        index += 1;
        Ok(index - 1)
    };
    if is_video {
        let k = join("mp4", &mut inputs)?;
        maps.extend(["-map".into(), format!("{k}:v"), "-c:v".into(), "copy".into()]);
    }
    if sound {
        let k = join("wav", &mut inputs)?;
        maps.extend(["-map".into(), format!("{k}:a"), "-af".into(), NOT_TOO_LOUD.into()]);
        maps.extend(sound_codec(spec.container));
    }
    let cover = if is_video && matches!(spec.container, Container::Mp4 | Container::Mkv) { cover_file(&spec.cover, work)? } else { None };
    if let Some(path) = cover {
        maps.extend(["-map".into(), format!("{index}:v"), "-c:v:1".into(), "copy".into(), "-disposition:v:1".into(), "attached_pic".into()]);
        inputs.extend(["-i".into(), path.to_string_lossy().into_owned()]);
    }
    inputs.extend(maps);
    inputs.extend(["-t".into(), secs(total)]);
    if spec.container == Container::Mp4 {
        inputs.extend(["-movflags".into(), "+faststart".into()]);
    }
    inputs.push(output.to_string_lossy().into_owned());
    Ok(inputs)
}

/// One video clip that fills the whole export, with nothing drawn over it, can be drawn entirely on an NVIDIA
/// graphics card: decoded, mirrored or turned, resized and encoded there. Measured on the owner's laptop with the
/// processor half busy (as while editing): 5.4x → 11x real time, the same picture (46 dB). Returns that clip's
/// index and its filter chain; None for anything else, which is drawn on the processor as before.
fn gpu_picture(spec: &RenderSpec, input_of: &HashMap<usize, (usize, &Source)>, total: f64) -> Option<(usize, String)> {
    let mut pictures = spec.clips.iter().enumerate().filter(|(_, c)| c.role != Role::Audio);
    let (i, clip) = pictures.next()?;
    let &(k, source) = input_of.get(&i)?;
    let plain = clip.role == Role::Video
        && pictures.next().is_none()
        && source.info.has_video
        && !source.image
        // Phone videos marked to be turned: FFmpeg turns them on the processor only (they came out sideways).
        && !source.info.turned
        // Stretched pixels are squared and HDR colours converted on the processor (`as_played`).
        && !source.info.oblong
        && !source.info.hdr
        && !clip.reverse
        && clip.shape_mask.is_none()
        && clip.blend.is_none()
        && clip.behind.is_none()
        && !clip.smooth
        && !clip.posed()
        && clip.curve.is_empty()
        // A filter or effect inside the clip is drawn on the processor.
        && clip.look.is_empty()
        && clip.effect.is_empty()
        && !clip.fill
        && clip.aspect.is_none()
        && clip.size == 1.0
        && clip.crop == [0.0; 4]
        && clip.picture_fades().is_empty()
        // No black before or after it (that's drawn on the processor).
        && clip.start <= 0.001
        && clip.end() >= total - 0.001;
    if !plain {
        return None;
    }
    // As `picture_edits` and `picture_chain` do on the processor: mirror, then turn, then speed, then fit inside the frame.
    let turn = match clip.rotate {
        90 => ",transpose_cuda=dir=clock",
        180 => ",transpose_cuda=dir=reversal",
        270 => ",transpose_cuda=dir=cclock",
        _ => "",
    };
    let (w, h, fps) = (spec.width, spec.height, spec.fps);
    Some((
        i,
        format!(
            "{}{colours}{mirror}{turn}{speed},scale_cuda=w={w}:h={h}:force_original_aspect_ratio=decrease:force_divisible_by=2:format=yuv420p,pad_cuda=w={w}:h={h}:x='{x}*(ow-iw)':y='{y}*(oh-ih)',setsar=1,fps={fps}:start_time=0,trim=end_frame={}[outv]",
            clip_frames(clip, source, (k, i), fps, 0.0),
            export_frames(total, fps),
            // The card can't turn SD's colours into HD's, and players would read them as HD's in the bigger picture (a red 13
            // levels too bright): the processor does, at the file's own size, which is quick.
            colours = if source.info.sd { format!(",hwdownload,format=nv12,format=yuv420p,{SD_TO_HD},hwupload_cuda") } else { String::new() },
            mirror = if clip.mirror { ",transpose_cuda=dir=hflip" } else { "" },
            speed = if clip.speed == 1.0 { String::new() } else { format!(",setpts=PTS/{:.4}", clip.speed) },
            x = clip.x,
            y = clip.y,
        ),
    ))
}

/// Stretched pixels made square (`ProbeInfo.oblong`; the side that's short grows, so nothing is lost), then the colours, all
/// before any edit, so each edit gets the picture the player shows. Nothing for most videos.
/// An HDR video's colours made ordinary first (`HDR_TO_SDR`), or PQ for an HDR export (`HDR_TO_PQ`), before any colour
/// edit; an unlabelled HD-sized one labelled as the player reads it (`ProbeInfo.assumed_hd`); SD's turned into HD's at the
/// file's own size, before the pixels are squared (`ProbeInfo.sd`: `colorspace` needs even sides); nothing for others.
/// shortcut: converts at the source's own size (a 4K HDR clip converts slowly on the processor); scale it down first if
/// 4K HDR exports turn out too slow.
fn as_played(source: &Source, hdr: bool) -> String {
    let square = if source.info.oblong { "scale=w='round(iw*max(1,sar))':h='round(ih*max(1,1/sar))',setsar=1," } else { "" };
    let colours = match (source.info.hdr, hdr) {
        (false, _) if source.info.assumed_hd && !source.image => "setparams=colorspace=bt709,".into(),
        (false, _) if source.info.sd => return format!("{SD_TO_HD},{square}"),
        (false, _) => String::new(),
        // An HDR export keeps its brightness, as PQ.
        (true, true) => format!("{HDR_TO_PQ},"),
        (true, false) => format!("{HDR_TO_SDR},"),
    };
    format!("{square}{colours}")
}

/// How drawtext draws a text clip: its font file, and what shows from when until when (a typewriter's parts, then the
/// whole text; a lit caption's pieces, lit ones after the others).
struct Letters {
    /// The letter height, in pixels.
    size: u32,
    font: String,
    parts: Vec<Part>,
}

/// Words drawn in one go, `from` until `until`, with drawtext's options for the letters and for their glow's mask.
struct Part {
    text: String,
    from: f64,
    until: f64,
    style: String,
    glow_style: String,
}

fn letters(clip: &ClipSpec, h: u32, hdr: bool) -> Letters {
    let paint = |hex: &str| text_paint(hex, hdr);
    let size = ((h as f64) * clip.size).round().max(8.0) as u32;
    let color = clip.color.trim_start_matches('#');
    let font_file = font_path(&clip.text, &clip.font);
    let font = font_file.to_string_lossy().replace('\\', "/").replace(':', "\\:");
    // The preview's lines are 1.15 letter heights apart (Preview.css); drawtext's are the font's own line
    // height (FreeType's, whole pixels), often more.
    // Each file read once: a Chinese font is 16 MB, and a long video has thousands of captions.
    static HEIGHTS: Mutex<BTreeMap<PathBuf, Option<f64>>> = Mutex::new(BTreeMap::new());
    let font_height = || *HEIGHTS.lock().unwrap().entry(font_file.clone()).or_insert_with(|| std::fs::read(&font_file).ok().and_then(|b| line_height(&b)));
    let lines = match clip.text.contains('\n').then(font_height).flatten() {
        Some(lh) => format!(":line_spacing={}", (1.15 * f64::from(size)).round() - (lh * f64::from(size)).round()),
        _ => String::new(),
    };
    // As the preview draws them (Preview.css): an outline about 5% of the letter height, a box, or a shadow 6% of it
    // away; a style preset colours the edge (`validate` checked it) and makes it stronger. `glow`: the glow's
    // mask, white letters and outline only (the preview's glow is round the letters, not the box).
    let k = clip.edge_size.unwrap_or(1.0);
    let tint = clip.edge_color.as_deref().map(|c| paint(c.trim_start_matches('#')));
    let (shade, away) = (tint.as_deref().unwrap_or("black@0.6"), f64::from(size) * 0.06 * k);
    let edge = |glow: bool| match (clip.edge.as_str(), &tint) {
        ("outline", _) => format!("borderw={}:bordercolor={}", (f64::from(size) * 0.05 * k).round().max(1.0), if glow { "white" } else { tint.as_deref().unwrap_or("black") }),
        // shortcut: the glow leaves out the Shadow edge, which the preview's glow also spreads from (a faint
        // offset, the Neon style has an outline); draw the shadow into the mask if a shadowed glow looks off.
        _ if glow => "box=0".into(),
        ("box", _) => format!("box=1:boxcolor={shade}:boxborderw={}", (f64::from(size) * 0.2).round()),
        _ => {
            let off = away.round().max(1.0);
            format!("shadowcolor={shade}:shadowx={off}:shadowy={off}")
        }
    };
    // Its animation (textMotion.ts), at `u` seconds into the clip: opacity times the fades, size about the
    // text's middle (`text_w/s` is its width at full size), and a move down by a share of the frame.
    let still = Motion::default();
    let motion = clip.motion.as_ref().unwrap_or(&still);
    let u = format!("(t-{})", secs(clip.start));
    let looped = |points: fn(&Cycle) -> &[(f64, f64)]| motion.cycle.as_ref().and_then(|c| lerp(points(c), &format!("mod(t-{},{:.4})", secs(clip.start), c.period)));
    let scale = [lerp(&motion.scale, &u), looped(|c| &c.scale)].into_iter().flatten().collect::<Vec<_>>();
    let dx = [lerp(&motion.dx, &u), looped(|c| &c.dx)].into_iter().flatten().collect::<Vec<_>>();
    let dy = [lerp(&motion.dy, &u), looped(|c| &c.dy)].into_iter().flatten().collect::<Vec<_>>();
    let opacity = (clip.opacity < 1.0).then(|| format!("{:.3}", clip.opacity));
    let alpha = [clip.text_alpha(), lerp(&motion.alpha, &u), looped(|c| &c.alpha), opacity].into_iter().flatten().collect::<Vec<_>>();
    let alpha = if alpha.is_empty() { String::new() } else { format!(":alpha='{}'", alpha.join("*")) };
    let (x, y) = (clip.x, clip.y);
    // shortcut: line_spacing is whole pixels and doesn't grow with the size animation, so a growing or
    // shrinking multi-line text (pop) sits a little tighter or looser while it moves; draw each line on its
    // own if that shows.
    // In the preview's box, 1.15 letter heights a line, by its first baseline: `text_h` changes with the letters used.
    // Still ones on whole pixels, as the page draws them: between two, letters come out soft.
    let px = f64::from(size);
    let place = |paint: &str, edge: &str, off: f64, rows: usize, boxed: bool| {
        let tall = 1.15 * px * rows as f64;
        let (align, rise) = if boxed { ("font", 0.0) } else { ("baseline", clip.rise * px) };
        if scale.is_empty() && dx.is_empty() && dy.is_empty() {
            format!("fontsize={size}:fontcolor={paint}:{edge}{lines}:x='(w-text_w)*{x}':y='round((h-{tall:.2})*{y}+{rise:.2})':y_align={align}")
        } else {
            let s = if scale.is_empty() { "1".into() } else { format!("max(0.01,{})", scale.join("*")) };
            let dx = if dx.is_empty() { String::new() } else { format!("+({})*w", dx.join("+")) };
            let dy = if dy.is_empty() { "0".into() } else { dy.join("+") };
            let off = if off > 0.0 { format!("+{off:.2}*{s}") } else { String::new() };
            format!("fontsize='max(1,{size}*{s})':fontcolor={paint}:{edge}{lines}:x='(w-text_w/{s})*{x}+(text_w/{s}-text_w)/2{dx}{off}':y='(h-{tall:.2})*{y}+{:.2}+{s}*({:.2})+({dy})*h{off}':y_align={align}", tall / 2.0, rise - tall / 2.0)
        }
    };
    if let Some(lit) = &clip.lit {
        // The middle of the text's box, where the preview has it, then each piece about it.
        let (bw, bh) = (lit.width * px, lit.height * px);
        let s = if scale.is_empty() { "1".into() } else { format!("max(0.01,{})", scale.join("*")) };
        let moved = |by: &[String], side: char| if by.is_empty() { String::new() } else { format!("+({})*{side}", by.join("+")) };
        let cx = format!("(w-{bw:.2})*{x}+{:.2}{}", bw / 2.0, moved(&dx, 'w'));
        let cy = format!("(h-{bh:.2})*{y}+{:.2}{}", bh / 2.0, moved(&dy, 'h'));
        let mut parts = Vec::new();
        // A box of its own size, its top left `x`, `y` from the text's middle: drawn round a dot that can't be seen.
        // shortcut: its size stays while a size animation runs (boxw takes no expression); fine for captions, which come with none.
        let backing = |x: f64, y: f64, wide: f64, tall: f64, color: &str, from: f64, until: f64| Part {
            text: ".".into(),
            from,
            until,
            style: format!("fontsize={size}:fontcolor=white@0:{color}:boxw={wide:.0}:boxh={tall:.0}:x='{cx}+{s}*({x:.2})':y='{cy}+{s}*({y:.2})'{alpha}"),
            glow_style: "fontcolor=white@0".into(),
        };
        if clip.edge == "box" {
            parts.push(backing(-bw / 2.0, -bh / 2.0, bw, bh, &edge(false), clip.start, clip.end()));
        }
        let mut runs: Vec<&LitRun> = lit.runs.iter().collect();
        runs.sort_by_key(|r| r.lit);
        for r in runs {
            let (from, until) = (clip.start + r.from, (clip.start + r.until).min(clip.end()));
            let grown = if r.lit { lerp(&lit.pop, &format!("(t-{})", secs(from))) } else { None }.unwrap_or_else(|| "1".into());
            let at = {
                let sized = if s == "1" && grown == "1" { size.to_string() } else { format!("'max(1,{size}*{s}*{grown})'") };
                format!("fontsize={sized}:x='{cx}+{s}*({:.2})-text_w/2':y='{cy}+{s}*({:.2}+{:.2}*({grown}-1))':y_align=baseline", r.x * px, r.y * px, lit.rise * px)
            };
            let color = |hex: &str| paint(hex.trim_start_matches('#'));
            let boxed = lit.boxed.as_ref().filter(|_| r.lit);
            if let Some(b) = boxed {
                parts.push(backing((r.x - r.wide / 2.0) * px, (r.y - b.up) * px, r.wide * px, (b.up + b.down) * px, &format!("box=1:boxcolor={}", color(&lit.color)), from, until));
            }
            // The whole text's box is drawn already; on its own box, a word is plain.
            let edges = if boxed.is_some() || clip.edge == "box" { "box=0".to_string() } else { edge(false) };
            let letters = color(boxed.map_or(if r.lit { &lit.color } else { &clip.color }, |b| &b.ink));
            parts.push(Part { text: shaped(&r.text), from, until, style: format!("fontcolor={letters}:{edges}:{at}{alpha}"), glow_style: format!("fontcolor=white:{}:{at}{alpha}", edge(true)) });
        }
        return Letters { size, font, parts };
    }
    // drawtext's own shadow can't come closer while the letters are smaller, so a text whose size is animated has its
    // shadow drawn as a text under it.
    let shadowed = clip.edge.is_empty() && !scale.is_empty();
    // One that grows or shrinks keeps drawtext's own, which grows with it.
    let boxed = clip.edge == "box" && scale.is_empty();
    let own_edge = if shadowed || boxed { "box=0".into() } else { edge(false) };
    let part = |text: &str, from, until| {
        let rows = text.split('\n').count();
        let drawn = |style: String, glow_style: String| Part { text: shaped(text), from, until, style: format!("{style}{alpha}"), glow_style };
        // The box too: drawtext's is as tall as the letters used, so it's drawn round the same words unseen, from its top.
        let under = if shadowed {
            Some(place(shade, "box=0", away, rows, false))
        } else if boxed {
            Some(place("white@0", &format!("{}:boxh={:.0}", edge(false), 1.15 * px * rows as f64), 0.0, rows, true))
        } else {
            None
        };
        let letters = drawn(place(&paint(color), &own_edge, 0.0, rows, false), format!("{}{alpha}", place("white", &edge(true), 0.0, rows, false)));
        under.map(|u| drawn(u, "fontcolor=white@0".into())).into_iter().chain([letters]).collect::<Vec<_>>()
    };
    // Typewriter: each typed part for its time, then the whole text.
    let mut from = clip.start;
    let mut parts = Vec::new();
    for typed in &motion.typing {
        let until = clip.start + typed.until;
        if !typed.text.is_empty() {
            parts.extend(part(&typed.text, from, until));
        }
        from = until;
    }
    parts.extend(part(&clip.text, from, clip.end()));
    Letters { size, font, parts }
}

/// `text` as drawtext is given it. It shapes each line by its first letter's script, so Khmer after Latin words came apart:
/// such a line gets a Khmer letter in front that shows nothing and takes no room (U+17B4).
fn shaped(text: &str) -> String {
    let khmer = |c: char| ('\u{1780}'..='\u{17FF}').contains(&c);
    text.split('\n').map(|line| if line.contains(khmer) && !line.starts_with(khmer) { format!("\u{17B4}{line}") } else { line.into() }).collect::<Vec<_>>().join("\n")
}

fn segoe_rise() -> f64 {
    0.99
}

/// drawtext takes a colour, not a filter: an HDR export's colours are worked out here (`pq_colour`).
fn text_paint(hex: &str, hdr: bool) -> String {
    if hdr { pq_colour(hex) } else { format!("0x{hex}") }
}

fn glows(clip: &ClipSpec) -> bool {
    clip.glow.is_some_and(|g| g > 0.0)
}

/// From this many texts in a row on (captions), they share drawtext steps (`draw_texts`).
const SHARED_TEXTS: usize = 10;

/// Every drawtext option `letters` may set, back at FFmpeg's own value: a shared step keeps the last text's otherwise.
const PLAIN_LETTERS: &str = "box=0:boxcolor=white:boxborderw=0:borderw=0:bordercolor=black:shadowcolor=black:shadowx=0:shadowy=0:line_spacing=0:alpha=1:y_align=text:boxw=0:boxh=0";

/// Many text clips over `picture`, as `draw_text` draws them one by one, by a few drawtext steps told at each text's time
/// what to draw. A step each made every frame pass through all of them: with 1,464 captions an export ran at 1.9× real
/// time, this way at 4.3× (as fast as without captions).
/// shortcut: texts with a glow still get steps of their own; share their sheet too if exports with a glowing caption
/// style turn out slow.
fn draw_texts(graph: &mut Vec<String>, texts: &[(usize, &ClipSpec)], picture: &str, work: &Path, h: u32, hdr: bool) -> Result<String, String> {
    let ms = |t: f64| (t * 1000.0).round() as i64;
    let at = |ms: i64| secs(ms as f64 / 1000.0);
    let id = texts[0].0;
    // Each step's font (it can't change later) and when it's busy. A text goes in a step after every earlier text it
    // shares the screen with, so it's still drawn over them.
    let mut steps: Vec<(String, Vec<(i64, i64)>)> = Vec::new();
    // (when, off before on, what)
    let mut commands: Vec<(i64, bool, String)> = Vec::new();
    for (_, clip) in texts {
        let Letters { font, parts, .. } = letters(clip, h, hdr);
        for Part { text, from, until, style, .. } in parts {
            let (from, until) = (ms(from), ms(until));
            if until <= from {
                continue;
            }
            let after = steps.iter().rposition(|(_, busy)| busy.iter().any(|&(s, e)| s < until && from < e)).map_or(0, |n| n + 1);
            let n = (after..steps.len()).find(|&n| steps[n].0 == font).unwrap_or_else(|| {
                steps.push((font.clone(), Vec::new()));
                steps.len() - 1
            });
            steps[n].1.push((from, until));
            let options = escaped(&format!("{PLAIN_LETTERS}:text={}:{style}", escaped(&text)));
            commands.push((from, true, format!("{} drawtext@t{id}s{n} reinit {options}, drawtext@t{id}s{n} enable 1;", at(from))));
            commands.push((until, false, format!("{} drawtext@t{id}s{n} enable 0;", at(until))));
        }
    }
    commands.sort_by_key(|c| (c.0, c.1));
    let file = format!("texts{id}.cmd");
    let lines: Vec<&str> = commands.iter().map(|c| c.2.as_str()).collect();
    std::fs::write(work.join(&file), lines.join("\n")).map_err(|e| format!("Couldn't prepare text: {e}"))?;
    let steps: String = steps.iter().enumerate().map(|(n, (font, _))| format!(",drawtext@t{id}s{n}=fontfile='{font}':text='':expansion=none:text_align=C:enable=0")).collect();
    graph.push(format!("[{picture}]sendcmd=f={file}{steps}[p{id}]"));
    Ok(format!("p{id}"))
}

/// `s` as FFmpeg reads one value back whole: every sign and space escaped.
fn escaped(s: &str) -> String {
    s.chars().filter(|c| *c != '\0').flat_map(|c| (c.is_ascii() && !c.is_ascii_alphanumeric()).then_some('\\').into_iter().chain([c])).collect()
}

/// Draws text clip `i` over `picture` as the preview does (Preview.css, textMotion.ts): its glow, then its letters.
/// The new picture's label. `skip`: seconds of the glow a snapshot leaves out at the start.
#[allow(clippy::too_many_arguments)]
fn draw_text(graph: &mut Vec<String>, i: usize, clip: &ClipSpec, picture: &str, work: &Path, (w, h, fps): (u32, u32, u32), mix: &str, hdr: bool, skip: f64) -> Result<String, String> {
    let (start, end) = (secs(clip.start), secs(clip.end()));
    let mut picture = picture.to_string();
    let Letters { size, font, parts } = letters(clip, h, hdr);
    // Each goes in a file so no character can break the filter syntax.
    let last = parts.len() - 1;
    let mut shown = Vec::new();
    for (k, part) in parts.iter().enumerate() {
        let from = secs(part.from);
        let file = if k == last { format!("text{i}.txt") } else { format!("text{i}-{k}.txt") };
        let on = if part.until == clip.end() { format!("between(t,{from},{end})") } else { format!("gte(t,{from})*lt(t,{})", secs(part.until)) };
        std::fs::write(work.join(&file), part.text.as_bytes()).map_err(|e| format!("Couldn't prepare text: {e}"))?;
        shown.push((file, on, part));
    }
    let draws = |style: fn(&Part) -> &str| {
        shown
            .iter()
            .map(|(file, on, part)| format!("drawtext=fontfile='{font}':textfile='{file}':expansion=none:text_align=C:{}:enable='{on}'", style(part)))
            .collect::<Vec<_>>()
            .join(",")
    };
    // The glow (as the preview's drop-shadow: blurred by `glow` letter heights): the letters drawn white
    // on black and blurred, as the see-through of a sheet in the glow's colour, laid under the letters.
    // Only for the clip's time; drawtext can't blur, nor draw onto see-through pixels. The preview's blur is three box
    // blurs (Chromium's, ending sooner than a true Gaussian): boxblur three times matched its fall-off within 2%. A wide
    // one is blurred at half size, the same to within 2% and about 4× faster (a whole-frame blur is the slow part).
    if let Some(glow) = clip.glow.filter(|g| *g > 0.0) {
        let glow_color = clip.glow_color.as_deref().unwrap_or("#ffffff").trim_start_matches('#');
        let (from, sheet) = (secs(clip.start + skip), format!("s={w}x{h}:r={fps}:d={}", secs(clip.length() - skip)));
        let radius = 0.94 * glow * f64::from(size);
        let blur = if radius >= 4.0 {
            format!("scale=iw/2:ih/2:flags=area,boxblur={}:3,scale={w}:{h}:flags=bilinear", (radius / 2.0).round().min(f64::from(w.min(h) / 4)))
        } else {
            format!("boxblur={}:3", radius.round().max(1.0))
        };
        graph.push(format!("color=black:{sheet},format=gray,setpts=PTS+{from}/TB,{},{blur}[gm{i}]", draws(|p| &p.glow_style)));
        graph.push(format!("color={}:{sheet},format=rgba,setpts=PTS+{from}/TB[gc{i}]", text_paint(glow_color, hdr)));
        graph.push(format!("[gc{i}][gm{i}]alphamerge[g{i}]"));
        graph.push(format!("[{picture}][g{i}]overlay=0:0:eof_action=pass:repeatlast=0{mix}:enable='between(t,{start},{end})'[q{i}]"));
        picture = format!("q{i}");
    }
    graph.push(format!("[{picture}]{}[p{i}]", draws(|p| &p.style)));
    Ok(format!("p{i}"))
}

/// `rrggbb` as `SDR_TO_PQ` turns it (BT.709 at gamma 2.4, white at 203 nits, BT.2020, PQ), as drawtext's `0xrrggbb`.
fn pq_colour(hex: &str) -> String {
    const TO_2020: [[f64; 3]; 3] = [[0.6274, 0.3293, 0.0433], [0.0691, 0.9195, 0.0114], [0.0164, 0.0880, 0.8956]];
    let linear: Vec<f64> = (0..3).map(|k| f64::from(hex.get(2 * k..2 * k + 2).and_then(|c| u8::from_str_radix(c, 16).ok()).unwrap_or(0)) / 255.0).map(|v| v.powf(2.4)).collect();
    let pq = |nits: f64| {
        let (m1, m2, c1, c2, c3) = (0.159_301_757_812_5, 78.843_75, 0.835_937_5, 18.851_562_5, 18.6875);
        let y = (nits / 10000.0).max(0.0).powf(m1);
        ((c1 + c2 * y) / (1.0 + c3 * y)).powf(m2)
    };
    let rgb: String = TO_2020.iter().map(|row| format!("{:02x}", (pq(203.0 * row.iter().zip(&linear).map(|(m, l)| m * l).sum::<f64>()) * 255.0).round() as u8)).collect();
    format!("0x{rgb}")
}

/// The chosen font (`font`, model.ts `TEXT_FONTS`), or a bold Windows font, that has the text's
/// letters. drawtext shows a missing letter as an empty box and, unlike the preview, never tries
/// another font (textPicture.ts `exportFont` measures with the same ones).
fn font_path(text: &str, font: &str) -> PathBuf {
    let fonts = std::env::var("WINDIR").map(|w| PathBuf::from(w).join("Fonts")).unwrap_or_else(|_| PathBuf::from(r"C:\Windows\Fonts"));
    let has = |from: char, to: char| text.chars().any(|c| (from..=to).contains(&c));
    // Segoe UI has neither Khmer nor music notes and other symbols (♪ ♫ →…).
    let names: &[&str] = if has('\u{1780}', '\u{17FF}') {
        &["KhmerUIb.ttf", "KhmerUI.ttf"]
    } else if has('\u{2190}', '\u{2BFF}') {
        &["arialbd.ttf", "arial.ttf"]
    } else {
        &["segoeuib.ttf", "segoeui.ttf", "arialbd.ttf", "arial.ttf"]
    };
    // Nor has any of those Chinese, Japanese or Korean: the text's own language first, as each of these fonts draws the
    // letters they share its own way.
    let mut cjk = [["msyhbd.ttc", "msyh.ttc"], ["YuGothB.ttc", "msgothic.ttc"], ["malgunbd.ttf", "malgun.ttf"]];
    if has('\u{1100}', '\u{11FF}') || has('\u{3130}', '\u{318F}') || has('\u{AC00}', '\u{D7FF}') {
        cjk.rotate_left(2);
    } else if has('\u{3040}', '\u{30FF}') || has('\u{31F0}', '\u{31FF}') || has('\u{FF66}', '\u{FF9F}') {
        cjk.rotate_left(1);
    }
    // The chosen fonts are taken to have no Khmer or symbols: those keep the fonts above. A PC font may have Khmer.
    let chosen: &[&str] = match font {
        "arial" => &["arialbd.ttf"],
        "impact" => &["impact.ttf"],
        "georgia" => &["georgiab.ttf"],
        "comic" => &["comicbd.ttf"],
        _ => &[],
    };
    let latin = !has('\u{1780}', '\u{17FF}') && !has('\u{2190}', '\u{2BFF}');
    // A font from the library (fonts.rs), downloaded when it was picked, or a PC font: `validate` refuses the export without it.
    let own = crate::fonts::installed(font).filter(|_| latin).or_else(|| crate::fonts::pc_file(font).filter(|_| !has('\u{2190}', '\u{2BFF}')));
    let windows = chosen.iter().filter(|_| latin).chain(names).chain(cjk.as_flattened()).map(|name| fonts.join(name)).filter(|p| p.exists());
    // Every font has the Latin letters and common marks, and invisible signs aren't drawn: only the rest is looked for.
    let rest = text.chars().filter(|c| *c > '\u{FF}' && !c.is_whitespace() && !matches!(c, '\u{2000}'..='\u{206F}' | '\u{FE00}'..='\u{FE0F}' | '\u{FEFF}'));
    let (words, signs): (Vec<char>, Vec<char>) = rest.partition(|c| c.is_alphanumeric());
    // The first font with them all, else the one that lacks the fewest, words before signs (none of these has emoji).
    // shortcut: a text is drawn in one font, so a sign it lacks (♪ beside simplified Chinese) is still an empty box; draw
    // the text in pieces, a font each, as a lit caption's are, if that shows up in videos.
    let mut best: Option<([usize; 2], PathBuf)> = None;
    for file in own.into_iter().chain(windows) {
        let missing = [&words, &signs].map(|letters| lacking(&file, letters));
        if best.as_ref().is_none_or(|(least, _)| missing < *least) {
            best = Some((missing, file));
        }
        if missing == [0, 0] {
            break;
        }
    }
    best.map_or_else(|| fonts.join("arial.ttf"), |(_, file)| file)
}

/// How many of `letters` a font file hasn't got (a collection's first font, the one drawtext draws): all of them when it
/// can't be read.
fn lacking(file: &Path, letters: &[char]) -> usize {
    #[cfg(windows)]
    let ask = || unsafe {
        use windows::Win32::Graphics::DirectWrite::*;
        let factory: IDWriteFactory = DWriteCreateFactory(DWRITE_FACTORY_TYPE_SHARED)?;
        let file = factory.CreateFontFileReference(&windows::core::HSTRING::from(file), None)?;
        let (mut known, mut kind, mut face, mut count) = Default::default();
        file.Analyze(&mut known, &mut kind, Some(&mut face), &mut count)?;
        let face = factory.CreateFontFace(face, &[Some(file)], 0, DWRITE_FONT_SIMULATIONS_NONE)?;
        let mut glyphs = vec![0u16; letters.len()];
        face.GetGlyphIndices(letters.as_ptr().cast(), letters.len() as u32, glyphs.as_mut_ptr())?;
        windows::core::Result::Ok(glyphs.iter().filter(|g| **g == 0).count())
    };
    #[cfg(not(windows))]
    let ask = || Err::<usize, &Path>(file);
    if letters.is_empty() { 0 } else { ask().unwrap_or(letters.len()) }
}

/// A TrueType/OpenType font file's line height over its size, as FreeType (so drawtext) spaces lines: the `hhea`
/// table's ascender − descender + line gap, over the `head` table's units per em; a collection's (.ttc) first font's,
/// the one drawtext draws. None if it can't be read.
fn line_height(font: &[u8]) -> Option<f64> {
    let int = |at: usize, n: usize| font.get(at..at + n).map(|b| b.iter().fold(0u32, |v, &x| v << 8 | u32::from(x)));
    let start = if font.starts_with(b"ttcf") { int(12, 4)? as usize } else { 0 };
    let table = |tag: &[u8]| (0..int(start + 4, 2)? as usize).map(|t| start + 12 + 16 * t).find(|&at| font.get(at..at + 4) == Some(tag)).and_then(|at| int(at + 8, 4)).map(|o| o as usize);
    let (head, hhea) = (table(b"head")?, table(b"hhea")?);
    let signed = |at: usize| int(at, 2).map(|v| f64::from(v as u16 as i16));
    let em = int(head + 18, 2)?;
    let height = signed(hhea + 4)? - signed(hhea + 6)? + signed(hhea + 8)?;
    (em > 0 && height > 0.0).then(|| height / f64::from(em))
}

/// Writes the editor's cover (a JPEG data URL) into the working folder; None without one.
fn cover_file(data_url: &str, work: &Path) -> Result<Option<PathBuf>, String> {
    if data_url.is_empty() {
        return Ok(None);
    }
    let bytes = cover_bytes(data_url).ok_or("The cover picture can't be read. Pick it again.")?;
    let path = work.join("cover.jpg");
    std::fs::write(&path, bytes).map_err(|e| format!("Couldn't prepare the cover: {e}"))?;
    Ok(Some(path))
}

/// A PNG data URL's picture, if it really is a PNG and not too big for a whole frame with a shape on it.
fn shape_bytes(data_url: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data_url.strip_prefix("data:image/png;base64,")?).ok()?;
    (bytes.starts_with(&[0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]) && bytes.len() <= 16_000_000).then_some(bytes)
}

/// A JPEG data URL's picture, if it really is a JPEG and not too big for a cover.
fn cover_bytes(data_url: &str) -> Option<Vec<u8>> {
    use base64::Engine;
    let bytes = base64::engine::general_purpose::STANDARD.decode(data_url.strip_prefix("data:image/jpeg;base64,")?).ok()?;
    (bytes.starts_with(&[0xFF, 0xD8, 0xFF]) && bytes.len() <= 8_000_000).then_some(bytes)
}

/// More than any look in effects.ts has, plus every Adjust slider and Enhance's steps.
const MAX_LOOK_STEPS: usize = 24;
/// Lower while someone talks: 4 points per talk stretch, so hours of talk (an hour of sound with this many exported in
/// 2.5 s; the expression is ~3.5 MB).
const MAX_DUCK_POINTS: usize = 100_000;
/// A speed curve's points: the ready-made ones have up to 5; one drawn by hand a few more.
const MAX_CURVE_POINTS: usize = 16;

/// Blur's strength: its standard deviation as a share of the frame width (effects.ts `BLUR_SHARE`).
/// RGB split at strength 1: red and blue moved this share of the width (effects.ts `RGB_SHARE`).
/// Pixelate at strength 1: block radius as a share of the frame width (effects.ts `PIXEL_SHARE`).
const RGB_SHARE: f64 = 0.008;
const BLUR_SHARE: f64 = 0.006;
const PIXEL_SHARE: f64 = 0.005;

/// Wind's jagged edge: how far behind it is (a share of the width) at each eighth of the height (model.ts `transitionMix`).
const WIND: [(f64, f64); 9] = [(0.0, 0.0), (0.125, 0.22), (0.25, 0.08), (0.375, 0.3), (0.5, 0.04), (0.625, 0.26), (0.75, 0.12), (0.875, 0.35), (1.0, 0.06)];

/// "tear"'s strips: how high each one is and how far it's pulled at most, as shares of the picture (effects.ts `STRIPS`).
const STRIPS: [(f64, f64); 5] = [(0.05, 0.10), (0.025, 0.22), (0.09, 0.06), (0.035, 0.16), (0.015, 0.30)];

/// Light over the picture (mixed as Screen): `geq`'s red, green and blue for a small picture, stretched over it, `T`
/// counting from the effect's start. Soft light needs no more, and each pixel of it is worked out every frame.
fn light([r, g, b]: [String; 3], start: &str, length: &str, fps: u32) -> String {
    format!(
        "format=gbrap,split[la#][lr#];color=black:s=64x36:r={fps}:d={length},format=gbrp,geq=r='{r}':g='{g}':b='{b}',setpts=PTS+{start}/TB[lb#];\
         [lb#][lr#]scale=w=rw:h=rh:flags=bilinear[lc#];[la#][lc#]blend=c0_mode=screen:c1_mode=screen:c2_mode=screen:c3_mode=normal"
    )
}

/// How many of a `w` × `h` export's pixels one of the preview's covers: it's about 800 × 540 on screen, and sharpens, finds
/// edges and draws grain by its own pixels.
fn preview_pixel(w: u32, h: u32) -> f64 {
    (f64::from(w) / 800.0).max(f64::from(h) / 540.0).max(1.0)
}

/// Makes `eq` look its values up in a table: without any gamma it rounds down, which leaves everything darker and greener.
const EXACT_EQ: &str = "gamma_g=1.0001";

/// Film grain on the brightness only, new every frame, as strong at the size the preview is seen (finer grain fades more
/// when the picture is shown smaller); the preview tiles a noise texture (a look-alike, not the same dots).
fn grain(strength: f64, px: f64) -> String {
    format!("format=yuv420p|yuva420p,noise=c0s={}:c0f=t+u", (strength * px.powf(0.8)).round().min(100.0))
}

/// Darker towards the corners of a `w` × `h` picture by FFmpeg's `vignette` falloff, laid over it as the preview does
/// (effects.ts `vignetteGradient`), worked out once, small. Not `vignette` itself: it takes black below black, and makes
/// a cut-out picture solid.
fn shade(strength: f64, w: u32, h: u32) -> String {
    let angle = (std::f64::consts::PI / 5.0 * strength).min(std::f64::consts::FRAC_PI_2);
    let half = f64::from(w).hypot(f64::from(h)) / 2.0;
    let far = format!("hypot(((X+0.5)/W-0.5)*{:.5},((Y+0.5)/H-0.5)*{:.5})", f64::from(w) / half, f64::from(h) / half);
    // 2 px over: the picture can be a pixel bigger than asked (even sides).
    format!(
        "null[sa#];color=black:s=64x36:r=1:d=1,format=yuva420p,geq=lum=16:cb=128:cr=128:a='255*(1-pow(cos({angle:.5}*{far}),4))',scale={}:{}:flags=bilinear[sb#];\
         [sa#][sb#]overlay=format=auto",
        w + 2,
        h + 2
    )
}

/// An effect block from `start` for `length` seconds, as the preview draws it (effects.ts
/// `blocksStyle`); without its time range (the caller adds it). None for an effect the catalog
/// doesn't have. `size`: the width and height of the picture it's drawn on and the export's frame rate; `px`: the whole
/// frame's `preview_pixel`. `#` in a label stands for the clip's number (the caller fills it in).
fn effect_filter(effect: &str, start: f64, length: f64, (w, h, fps): (u32, u32, u32), (s, v): (f64, f64), px: f64) -> Option<String> {
    let (st, d) = (secs(start), secs(length));
    // The caller times only the last filter; earlier steps in a multi-filter effect take this window too.
    let on = format!("between(t,{st},{})", secs(start + length));
    let ease = |x: &str| format!("(0.5-0.5*cos(PI*{x}))");
    // Seconds into the block, from the frame count: perspective has no clock, counts frames from 1, and the picture runs
    // at `fps` from 0.
    let u = format!("((in-1)/{fps}-{st})");
    let through = ease(&format!("clip({u}/{d},0,1)"));
    Some(match effect {
        "fade-in" => format!("fade=t=in:st={st}:d={d}:color=black"),
        "fade-out" => format!("fade=t=out:st={st}:d={d}:color=black"),
        "flash" => format!("fade=t=in:st={st}:d={d}:color=white"),
        // Drawn on each picture instead (`trail`).
        "motion-blur" => "null".into(),
        // Three passes, or details stay visible through it that the preview's blur hides.
        "blur" => format!("gblur=sigma={:.2}:steps=3", (BLUR_SHARE * f64::from(w) * s).max(0.01)),
        "mirror" => "hflip".into(),
        "zoom-in" => warp(&format!("(1+{:.4}*{through})", 0.3 * s), "0", "0"),
        "zoom-out" => warp(&format!("(1+{:.4}-{:.4}*{through})", 0.3 * s, 0.3 * s), "0", "0"),
        "punch" => {
            // A hit every 1/speed seconds (quicker hits when they come faster than 0.5 s apart), as effects.ts.
            let period = 1.0 / v;
            let (rise, fall) = (0.1 * (period / 0.5).min(1.0), 0.4 * (period / 0.5).min(1.0));
            let at = format!("mod({u},{period:.4})");
            let hit = format!("if(lt({at},{rise:.4}),{},1-{})", ease(&format!("clip({at}/{rise:.4},0,1)")), ease(&format!("clip(({at}-{rise:.4})/{fall:.4},0,1)")));
            warp(&format!("(1+{:.4}*{hit})", 0.2 * s), "0", "0")
        }
        "shake" => {
            // Steady for the whole block.
            let dx = format!("(0.02*W*{s:.4}*(sin(2*PI*{:.4}*{u})+0.5*sin(2*PI*{:.4}*{u}))/1.5)", 7.3 * v, 13.1 * v);
            let dy = format!("(0.02*H*{s:.4}*(sin(2*PI*{:.4}*{u}+1)+0.5*sin(2*PI*{:.4}*{u}+2))/1.5)", 9.1 * v, 5.7 * v);
            warp(&format!("(1+{:.4})", 0.06 * s), &dx, &dy)
        }
        "zoom-blur" => format!(
            "gblur=sigma={:.2}:steps=3:enable='{on}',{}",
            (0.6 * BLUR_SHARE * f64::from(w) * s).max(0.01),
            warp(&format!("(1+{:.4}*{through})", 0.3 * s), "0", "0")
        ),
        "heartbeat" => {
            // Two quick beats ("lub-dub") and a rest every 1/speed seconds (effects.ts `blocksStyle`).
            let p = format!("mod({u}*{v:.4},1)");
            let beat = format!("if(lt({p},0.2),sin(PI*{p}/0.2),if(gte({p},0.25)*lt({p},0.45),0.7*sin(PI*({p}-0.25)/0.2),0))");
            warp(&format!("(1+{:.4}*{beat})", 0.18 * s), "0", "0")
        }
        "swing" => format!(
            "rotate=a='{:.4}*PI/180*sin(2*PI*{:.4}*(t-{st}))':c=black@0:enable='{on}',{}",
            4.0 * s,
            0.6 * v,
            warp(&format!("(1+{:.4})", 0.12 * s), "0", "0")
        ),
        "spin-in" => {
            let span = length.min(0.6 / v).max(0.001);
            let left_t = format!("(1-{})", ease(&format!("clip((t-{st})/{span:.4},0,1)")));
            let left_u = format!("(1-{})", ease(&format!("clip({u}/{span:.4},0,1)")));
            format!(
                "rotate=a='-{:.4}*PI/2*{left_t}':c=black@0:enable='{on}',{}",
                s,
                warp(&format!("(1+{:.4}*{left_u})", 0.35 * s), "0", "0")
            )
        }
        "slide-in" => {
            let span = length.min(0.6 / v).max(0.001);
            let left = format!("(1-{})", ease(&format!("clip({u}/{span:.4},0,1)")));
            let dx = format!("(-{:.4}*W*{left})", 0.12 * s);
            warp(&format!("(1+{:.4}*{left})", 0.24 * s), &dx, "0")
        }
        "bounce" => {
            let dy = format!("(-{:.4}*H*(0.5-0.5*cos(2*PI*{:.4}*{u})))", 0.06 * s, 1.5 * v);
            warp(&format!("(1+{:.4})", 0.12 * s), "0", &dy)
        }
        "lens-distort" => {
            let n = (0.6 * RGB_SHARE * f64::from(w) * s).round() as i64;
            format!(
                "lenscorrection=k1={:.4}:k2={:.4}:enable='{on}',rgbashift=rh={}:rv={}:bh={n}:bv={n}:edge=smear:enable='{on}',{}:enable='{on}',{}",
                0.15 * s,
                0.05 * s,
                -n,
                -n,
                // Just enough to hide what's bent in past the corners, and the split's edge.
                warp(&format!("(1+{:.4})", 0.22 * s - 0.04 * s * s), "0", "0"),
                shade(0.55 * s, w, h)
            )
        }
        "vignette" => shade(s, w, h),
        "strobe" => {
            // A white flash every 0.5/speed seconds: mixing toward white (video white is 235: brightness 107/256) is eq's
            // contrast 1-p, brightness 0.418p and saturation 1-p, the preview's white layer at opacity p (within 5/255).
            let period = 0.5 / v;
            let p = format!("({:.4}*pow(max(0,1-mod(t-{st},{period:.4})/{:.4}),2))", (0.6 * s).min(1.0), 0.6 * period);
            format!("eq=contrast='1-{p}':brightness='0.418*{p}':saturation='1-{p}':eval=frame")
        }
        "rgb-split" => {
            let n = (RGB_SHARE * f64::from(w) * s).round() as i64;
            format!("rgbashift=rh={}:bh={n}:edge=smear", -n)
        }
        "grain" => grain(10.3 * s, px),
        "pixelate" => {
            let r = (PIXEL_SHARE * f64::from(w) * s).round().clamp(1.0, 160.0) as i64;
            let b = 2 * r + 1;
            format!("pixelize=w={b}:h={b}")
        }
        "kaleidoscope" => {
            // As far as rgbashift goes: 4K at full strength would be 269.
            let [n, m] = [w, h].map(|side| (0.035 * f64::from(side) * s).round().min(255.0) as i64);
            format!(
                "rgbashift=rh={}:rv={}:bh={n}:bv={}:gv={m}:edge=smear:enable='{on}',rotate=a='{:.4}*PI/180*sin(2*PI*{:.4}*(t-{st}))':c=black@0:enable='{on}',{}:enable='{on}',hue=h='{:.4}*(t-{st})':s={:.4}",
                -n,
                -m,
                -m,
                12.0 * s,
                0.4 * v,
                warp(&format!("(1+{:.4})", 0.2 * s), "0", "0"),
                180.0 * v,
                1.0 + 0.35 * s
            )
        }
        "glitch" => {
            let wave = format!("(sin(2*PI*{:.4}*{u})*sin(2*PI*{:.4}*{u}))", 3.7 * v, 8.3 * v);
            let burst = format!("if(gt({wave},0.45),1,if(lt({wave},-0.45),-1,0))");
            let dx = format!("({:.4}*W*({burst}))", 0.035 * s);
            let dy = format!("({:.4}*H*sin(2*PI*{:.4}*{u})*gt(abs({wave}),0.45))", 0.008 * s, 13.1 * v);
            // The colours pull further apart in a burst, by the frame's own time: a snapshot's clock is a little past it.
            let split = |share: f64, when: &str| {
                let n = (share * RGB_SHARE * f64::from(w) * s).round() as i64;
                format!("rgbashift=rh={}:bh={n}:edge=smear:enable='{on}*{when}(abs({}),0.45)'", -n, wave.replace(&u, &format!("(floor(t*{fps}+0.01)/{fps}-{st})")))
            };
            format!("{},{},{}", split(1.0, "gt"), split(0.4, "lte"), warp(&format!("(1+{:.4})", 0.08 * s), &dx, &dy))
        }
        "vhs" => {
            let n = (0.75 * RGB_SHARE * f64::from(w) * s).round() as i64;
            format!(
                "rgbashift=rh={}:bh={n}:edge=smear:enable='{on}',eq=contrast={:.4}:saturation={:.4}:{EXACT_EQ}:enable='{on}',{}",
                -n,
                1.0 - 0.1 * s,
                1.0 - 0.15 * s,
                grain(7.3 * s, px)
            )
        }
        "light-leak" => {
            let w_amt = (0.8 * s).clamp(0.0, 1.0);
            let warmth = look_filter("warmth", w_amt, px).unwrap_or_default();
            let p = format!("({:.4}*(0.4+0.6*(0.5-0.5*cos(2*PI*{:.4}*(t-{st})))))", (0.35 * s).min(1.0), 0.4 * v);
            // The glow in its corner (effects.ts: a circle at 18%, 22% that reaches the farthest corner), at `p` too.
            let (fw, fh) = (f64::from(w), f64::from(h));
            let far = (0.82 * fw).hypot(0.78 * fh);
            let at = format!("hypot(((X+0.5)/W-0.18)*{:.5},((Y+0.5)/H-0.22)*{:.5})", fw / far, fh / far);
            let now = p.replace(&format!("(t-{st})"), "T");
            // Less contrast, then everything 1+0.32p times as bright (CSS multiplies; eq adds, which greyed the blacks).
            let k = format!("((1-0.2*{p})*(1+0.32*{p}))");
            let glow = |near: f64, half: f64| format!("255*{now}*if(lt({at},0.5),{near:.4}+({:.4})*{at}/0.5,{half:.4}*max(0,1-({at}-0.5)/0.28))", half - near);
            format!(
                "{}:enable='{on}',eq=contrast='{k}':brightness='0.16*{p}':saturation='{k}*(1+0.2*{p})':eval=frame:enable='{on}',{}",
                warmth.trim_start_matches(','),
                light([glow(0.85, 0.35), glow(0.85 * 160.0 / 255.0, 0.35 * 90.0 / 255.0), glow(0.85 * 60.0 / 255.0, 0.35 * 30.0 / 255.0)], &st, &d, fps)
            )
        }
        "film-burn" => {
            // Three soft patches of heat that drift in from the sides and from below, flaring at their own pace, with a
            // flicker; red first, then orange, then yellow-white where it's hottest (effects.ts `filmBurn`, the same sums).
            let wave = |f: f64, p: f64| format!("(0.5+0.5*sin({:.5}*T+{p}))", 2.0 * std::f64::consts::PI * f * v);
            let turn = |f: f64, p: f64| format!("sin({:.5}*T+{p})", 2.0 * std::f64::consts::PI * f * v);
            let patch = |x: String, y: String, rx: f64, ry: f64| format!("exp(-(pow(((X+0.5)/W-({x}))/{rx},2)+pow(((Y+0.5)/H-({y}))/{ry},2)))");
            let heat = format!(
                "({s:.4}*(0.9+0.1*{}*{})*(1.5*pow({},2)*{}+1.3*pow({},3)*{}+0.9*pow({},4)*{}))",
                turn(11.0, 0.0),
                turn(7.3, 1.0),
                wave(0.31, -0.4),
                patch(format!("-0.1+0.55*{}", wave(0.23, -1.0)), format!("0.35+0.2*{}", turn(0.17, 0.0)), 0.38, 0.75),
                wave(0.27, 1.9),
                patch(format!("1.08-0.4*{}", wave(0.19, 0.4)), format!("0.7-0.25*{}", turn(0.13, 1.0)), 0.3, 0.6),
                wave(0.41, 3.4),
                patch(format!("0.5+0.5*{}", turn(0.11, 2.0)), "1.1".into(), 0.5, 0.35)
            );
            light(
                [format!("255*(1-exp(-2.6*{heat}))"), format!("255*pow(1-exp(-1.5*{heat}),2.2)"), format!("255*pow(1-exp(-0.9*{heat}),4.5)")],
                &st,
                &d,
                fps,
            )
        }
        "tear" => {
            // Strips of the picture pulled sideways, new ones 12 times a second, with an RGB split; it stops now and then
            // (effects.ts `tornStrips`, the same sums).
            let n = format!("floor((t-{st})*{:.4}+0.001)", 12.0 * v);
            let random = |a: &str, k: f64| format!("mod(abs(sin(({a})*12.9898+{:.3})*43758.5453),1)", k * 78.233);
            let live = format!("{on}*lt({},0.65)", random(&format!("floor({n}/4)"), 6.0));
            let far = (RGB_SHARE * f64::from(w) * s).round() as i64;
            let strips = STRIPS.len();
            let copies: String = (0..strips).map(|k| format!("[tc{k}_#]")).collect();
            let mut graph = format!("rgbashift=rh={}:bh={far}:edge=smear:enable='{live}',split={}[tm0_#]{copies}", -far, strips + 1);
            for (k, (high, reach)) in STRIPS.iter().enumerate() {
                let y = format!("{:.4}*{}", 1.0 - high, random(&n, k as f64 + 1.0));
                let x = format!("{:.4}*({}-0.5)", 2.0 * reach * s, random(&n, k as f64 + 21.0));
                graph += &format!(";[tc{k}_#]crop=w=iw:h='max(2,ih*{high})':x=0:y='ih*{y}'[ts{k}_#];[tm{k}_#][ts{k}_#]overlay=x='if({live},W*{x},W)':y='H*{y}':format=auto");
                if k + 1 < strips {
                    graph += &format!("[tm{}_#]", k + 1);
                }
            }
            graph
        }
        "rainbow" => format!("hue=h='{:.4}*(t-{st})'", 360.0 * v),
        "old-film" => {
            let sepia = look_filter("sepia", (0.65 * s).min(1.0), px).unwrap_or_default();
            // How bright it is now, times the contrast: CSS multiplies, eq adds.
            let f = format!("(1-{:.4}*(0.5+0.5*sin(2*PI*{:.4}*(t-{st}))*cos(2*PI*{:.4}*(t-{st}))))", 0.12 * s, 6.0 * v, 9.5 * v);
            let k = format!("{:.4}*{f}", 1.0 + 0.15 * s);
            format!(
                "{}:enable='{on}',eq=contrast='{k}':brightness='0.4375*({f}-1)':saturation='{k}':eval=frame:{EXACT_EQ}:enable='{on}',{},{}",
                sepia.trim_start_matches(','),
                shade(0.8 * s, w, h),
                grain(7.4 * s, px)
            )
        }
        "bokeh" => {
            let warmth = look_filter("warmth", (0.5 * s).clamp(0.0, 1.0), px).unwrap_or_default();
            let p = format!("({:.4}*(0.5+0.5*(0.5-0.5*cos(2*PI*{:.4}*(t-{st})))))", 0.25 * s, 0.5 * v);
            // 1+p times as bright (CSS multiplies; eq adds, which greyed the blacks).
            format!(
                "{}:enable='{on}',eq=contrast='1+{p}':brightness='0.4375*{p}':saturation='{:.4}*(1+{p})':eval=frame:{EXACT_EQ}:enable='{on}',gblur=sigma={:.2}:steps=3",
                warmth.trim_start_matches(','),
                1.0 + 0.2 * s,
                (0.35 * BLUR_SHARE * f64::from(w) * s).max(0.01)
            )
        }
        "neon" => {
            // Its lines are found at the preview's size, then stretched back, as thick as they are there.
            let lines = |k: f64, bias: &str| {
                let (a, c) = ((1000.0 * k).round() as i64, (8000.0 * k).round() as i64);
                let m = format!("'-{a} -{a} -{a} -{a} {c} -{a} -{a} -{a} -{a}'");
                format!("scale=w=round(iw/{px:.4}):h=round(ih/{px:.4}):flags=area,format=gbrp|gbrap,convolution=0m={m}:1m={m}:2m={m}:0rdiv=0.001:1rdiv=0.001:2rdiv=0.001{bias}")
            };
            let sat = look_filter("saturate", (1.0 + 0.8 * s).min(2.0), px).unwrap_or_default();
            if s >= 1.0 {
                format!("split[na#][nb#];[na#]{}[nc#];[nc#][nb#]scale=w=rw:h=rh:flags=bicubic{sat}", lines(s, ""))
            } else {
                // Part of the picture stays, sharp: the lines at half strength round mid grey (they darken too), put on twice.
                let left = format!("val*{:.4}", 1.0 - s);
                format!(
                    "format=gbrp|gbrap,split=3[na#][nb#][nc#];[na#]{}[nd#];[nd#][nb#]scale=w=rw:h=rh:flags=bicubic,split[ne#][nf#];[nc#]lutrgb=r={left}:g={left}:b={left}[ng#];\
                     [ng#][ne#]blend=all_mode=grainmerge:c3_mode=normal[nh#];[nh#][nf#]blend=all_mode=grainmerge:c3_mode=normal{sat}",
                    lines(0.5 * s, ":0bias=128:1bias=128:2bias=128")
                )
            }
        }
        "bw-flash" => {
            let p = format!("({:.4}*(0.5+0.5*cos(2*PI*{v:.4}*(t-{st}))))", s.min(1.0));
            format!("eq=saturation='1-{p}':contrast='1+0.35*{p}':eval=frame")
        }
        "blink" => {
            // A black blink every 0.5/speed seconds, gone halfway to the next (effects.ts `blocksStyle`).
            let period = 0.5 / v;
            let p = format!("({:.4}*pow(max(0,1-mod(t-{st},{period:.4})/{:.4}),2))", (0.85 * s).min(1.0), 0.5 * period);
            format!("eq=contrast='1-{p}':brightness='-0.438*{p}':saturation='1-{p}':eval=frame")
        }
        "soft-glow" => {
            let steps: String = [("brightness", 1.0 + 0.12 * s), ("contrast", 1.0 - 0.08 * s), ("saturate", 1.0 + 0.15 * s)]
                .iter()
                .filter_map(|(op, amount)| look_filter(op, *amount, px))
                .map(|f| format!("{}:enable='{on}',", &f[1..]))
                .collect();
            // Blurred in YUV: half the work.
            format!("{steps}format=yuv420p|yuva420p,gblur=sigma={:.2}:steps=3", (0.25 * BLUR_SHARE * f64::from(w) * s).max(0.01))
        }
        "duotone" => {
            // Same magenta-and-teal matrix as effects.ts `duotoneMatrix`.
            let k = (0.75 * s).clamp(0.0, 1.0);
            format!(
                "colorchannelmixer=rr={:.4}:rg={:.4}:rb={:.4}:gr={:.4}:gg={:.4}:gb={:.4}:br={:.4}:bg={:.4}:bb={:.4}",
                1.0 - 0.65 * k,
                0.85 * k,
                0.15 * k,
                0.1 * k,
                1.0 - 0.55 * k,
                0.35 * k,
                0.45 * k,
                0.25 * k,
                1.0 - 0.3 * k
            )
        }
        "bars" => {
            // 2.39:1 on a landscape frame; a tenth of the height each on a tall one. On for the whole block: drawbox has
            // no clock (its `t` is the line thickness), so they can't slide.
            let share = if w > h { (1.0 - f64::from(w) / f64::from(h) / 2.39).max(0.0) / 2.0 } else { 0.1 };
            let bar = format!("max(1,ih*{share:.4})");
            format!("drawbox=x=0:y=0:w=iw:h='{bar}':color=black:t=fill:enable='{on}',drawbox=x=0:y='ih-{bar}':w=iw:h='{bar}':color=black:t=fill")
        }
        _ => return None,
    })
}

/// The picture scaled by `z` about its centre, then moved by (`dx`, `dy`) pixels (FFmpeg expressions), as the preview's
/// CSS `translate(…) scale(z)`: each output corner shows the source point the inverse of that lands on.
fn warp(z: &str, dx: &str, dy: &str) -> String {
    let (left, right) = (format!("W/2-(W/2+{dx})/{z}"), format!("W/2+(W/2-{dx})/{z}"));
    let (top, bottom) = (format!("H/2-(H/2+{dy})/{z}"), format!("H/2+(H/2-{dy})/{z}"));
    format!("perspective=x0='{left}':y0='{top}':x1='{right}':y1='{top}':x2='{left}':y2='{bottom}':x3='{right}':y3='{bottom}':eval=frame")
}

/// A filter limited to `on` (its time range). A filter without options (hflip) takes it after
/// `=`; FFmpeg refuses `hflip:enable=…`.
fn timed(filter: &str, on: &str) -> String {
    format!("{filter}{}{on}", if filter.contains('=') { ':' } else { '=' })
}

/// Remove a colour as effects.ts `keyLine` draws it: the pixel's lean towards the key colour, 0.5 + r·R + g·G + b·B,
/// goes into alpha (colorchannelmixer, `aa` × the opaque alpha as the 0.5), then alpha = (edge − that) / width, within
/// 0–1 (lutrgb); starts with a comma. None for numbers effects.ts never sends.
fn key_filter([r, g, b, edge, width]: [f64; 5]) -> Option<String> {
    let ok = [r, g, b].iter().all(|w| (-1.0..=1.0).contains(w)) && (0.5..=1.5).contains(&edge) && (0.005..=1.0).contains(&width);
    ok.then(|| format!(",format=rgba,colorchannelmixer=ar={r:.4}:ag={g:.4}:ab={b:.4}:aa=0.5,lutrgb=a='clip(({edge:.4}-val/maxval)/{width:.4},0,1)*maxval'"))
}

/// One colour step of a look as FFmpeg draws it, with the same maths as the CSS filter function
/// the preview uses (Filter Effects spec matrices, on the picture's RGB values); starts with a comma.
/// None for a name or amount the catalog never sends. `px`: the frame's `preview_pixel`.
fn look_filter(op: &str, amount: f64, px: f64) -> Option<String> {
    let mixer = |m: [f64; 9]| {
        let names = ["rr", "rg", "rb", "gr", "gg", "gb", "br", "bg", "bb"];
        let options: Vec<String> = names.iter().zip(m).map(|(name, v)| format!("{name}={v:.5}")).collect();
        format!(",colorchannelmixer={}", options.join(":"))
    };
    let within = |lo: f64, hi: f64| amount.is_finite() && (lo..=hi).contains(&amount);
    // A tone curve of x = val/maxval on red, green and blue.
    let curve = |y: String| {
        let channel = format!("'maxval*({})'", y.replace('X', "(val/maxval)"));
        Some(format!(",lutrgb=r={channel}:g={channel}:b={channel}"))
    };
    match op {
        // A LUT's table is written with this strength in it before FFmpeg starts (`write_for_export`).
        _ if op.starts_with("lut:") && within(0.0, 1.0) => crate::lut::named(op).map(|(id, _)| format!(",lut3d=file={}:interp=tetrahedral", crate::lut::work_file(id, amount))),
        "grayscale" if within(0.0, 1.0) => {
            let k = 1.0 - amount;
            Some(mixer([
                0.2126 + 0.7874 * k, 0.7152 - 0.7152 * k, 0.0722 - 0.0722 * k,
                0.2126 - 0.2126 * k, 0.7152 + 0.2848 * k, 0.0722 - 0.0722 * k,
                0.2126 - 0.2126 * k, 0.7152 - 0.7152 * k, 0.0722 + 0.9278 * k,
            ]))
        }
        "sepia" if within(0.0, 1.0) => {
            let k = 1.0 - amount;
            Some(mixer([
                0.393 + 0.607 * k, 0.769 - 0.769 * k, 0.189 - 0.189 * k,
                0.349 - 0.349 * k, 0.686 + 0.314 * k, 0.168 - 0.168 * k,
                0.272 - 0.272 * k, 0.534 - 0.534 * k, 0.131 + 0.869 * k,
            ]))
        }
        // Up to 2: colorchannelmixer takes factors from -2 to 2.
        "saturate" if within(0.0, 2.0) => {
            let s = amount;
            Some(mixer([
                0.213 + 0.787 * s, 0.715 - 0.715 * s, 0.072 - 0.072 * s,
                0.213 - 0.213 * s, 0.715 + 0.285 * s, 0.072 - 0.072 * s,
                0.213 - 0.213 * s, 0.715 - 0.715 * s, 0.072 + 0.928 * s,
            ]))
        }
        "hue-rotate" if within(-180.0, 180.0) => {
            let (sin, cos) = amount.to_radians().sin_cos();
            Some(mixer([
                0.213 + cos * 0.787 - sin * 0.213, 0.715 - cos * 0.715 - sin * 0.715, 0.072 - cos * 0.072 + sin * 0.928,
                0.213 - cos * 0.213 + sin * 0.143, 0.715 + cos * 0.285 + sin * 0.140, 0.072 - cos * 0.072 - sin * 0.283,
                0.213 - cos * 0.213 - sin * 0.787, 0.715 - cos * 0.715 + sin * 0.715, 0.072 + cos * 0.928 + sin * 0.072,
            ]))
        }
        "brightness" if within(0.0, 2.0) => Some(mixer([amount, 0.0, 0.0, 0.0, amount, 0.0, 0.0, 0.0, amount])),
        // Edit → Adjust → Warmth: red up and blue down by 0.2 at 1 (effects.ts `warmthMatrix`).
        "warmth" if within(-1.0, 1.0) => Some(mixer([1.0 + 0.2 * amount, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0 - 0.2 * amount])),
        // lutrgb keeps each result within 0..maxval, as the CSS functions do.
        "contrast" if within(0.0, 3.0) => {
            let channel = format!("'(val-maxval/2)*{amount:.4}+maxval/2'");
            Some(format!(",lutrgb=r={channel}:g={channel}:b={channel}"))
        }
        "invert" if within(0.0, 1.0) => {
            let channel = format!("'val*{:.4}+maxval*{amount:.4}'", 1.0 - 2.0 * amount);
            Some(format!(",lutrgb=r={channel}:g={channel}:b={channel}"))
        }
        // Edit → Adjust → Exposure, Highlights, Shadows: the same curves as effects.ts `toneCurve`.
        "exposure" if within(-1.0, 1.0) => {
            let g = 2f64.powf(1.5 * amount);
            curve(format!("{g:.5}*X/(1{:+.5}*X)", g - 1.0))
        }
        "highlights" if within(-1.0, 1.0) => curve(format!("X{amount:+.4}*X*X*(1-X)")),
        "shadows" if within(-1.0, 1.0) => curve(format!("X{amount:+.4}*X*(1-X)*(1-X)")),
        // Edit → Adjust → Posterize: 8 down to 2 flat steps a colour (effects.ts `posterLevels`), as SVG's discrete
        // transfer draws them in the preview.
        "posterize" if within(0.0, 1.0) => {
            let n = (8.0 - 6.0 * amount).round();
            let channel = format!("'maxval*min(floor(val/maxval*{n}),{})/{}'", n - 1.0, n - 1.0);
            Some(format!(",lutrgb=r={channel}:g={channel}:b={channel}"))
        }
        // Edit → Adjust → Sharpen: each neighbour's weight 0.5 × amount taken away (effects.ts `sharpenWeight`), a little
        // more for what stretching loses, in thousandths, as convolution takes whole numbers. Only the detail that adds is
        // drawn, at the preview's size round mid grey, then stretched and put on the picture (grainmerge); alpha left alone.
        // The same labels each time: FFmpeg joins each to the next of its name.
        "sharpen" if within(0.0, 1.0) => {
            let a = (550.0 * amount).round() as i64;
            let m = format!("'0 -{a} 0 -{a} {} -{a} 0 -{a} 0'", 4 * a);
            Some(format!(
                ",format=yuv420p|yuva420p|yuv420p10le|yuva420p10le,split=3[ha][hb][hc];[ha]scale=w=round(iw/{px:.4}):h=round(ih/{px:.4}):flags=area,format=yuv420p,\
                 convolution=0m={m}:1m={m}:2m={m}:0rdiv=0.001:1rdiv=0.001:2rdiv=0.001:0bias=128:1bias=128:2bias=128[hd];\
                 [hd][hb]scale=w=rw:h=rh:flags=bicubic[he];[hc][he]blend=all_mode=grainmerge:c3_mode=normal"
            ))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::{
        clip_input_args, cover_bytes, curve_from, draw, during, effect_filter, export_frames, first_frame_args, first_moment, frame_at, frame_step, frame_tree, gif_args, gpu_picture, in_part, input_spans, join_args, jpg_q, key_filter, lerp,
        look_filter, mask_expr, part_args, parts, piece_frames, pieces, pq_colour, preview_pixel, sample_bytes, secs, snapshot_args, split, step_tree, timed, too_long_to_turn, turned_runs, video_codec, ClipSpec, Encoder, KeyPoints, Motion, RenderSpec, Source, TURN_BYTES, Step, TransitionKind,
        PART_INPUTS, ShapeMask,
    };
    use crate::local::{ProbeInfo, HDR_TO_SDR, SDR_TO_PQ};
    use std::collections::{HashMap, HashSet};
    use std::path::Path;

    #[test]
    fn clips_that_meet_between_two_frames_leave_no_frame_black() {
        for fps in [24, 30, 60] {
            // Cuts at odd times, as the playhead makes them, and some right on a frame.
            let cuts: Vec<f64> = (0..60).map(|k| if k % 7 == 0 { f64::from(k) / 2.0 } else { (f64::from(k) * 500.0 + f64::from(k * 7919 % 487)).round() / 1000.0 }).collect();
            let windows: Vec<(f64, f64)> = cuts
                .windows(2)
                .map(|c| {
                    let on = during(c[0], c[1], fps);
                    let (from, to) = on.trim_start_matches("enable='between(t,").trim_end_matches(")'").split_once(',').unwrap();
                    (from.parse().unwrap(), to.parse().unwrap())
                })
                .collect();
            for n in 0..(cuts[59] * f64::from(fps)) as u32 {
                let t = f64::from(n) / f64::from(fps);
                let on: Vec<usize> = (0..windows.len()).filter(|&i| (windows[i].0..=windows[i].1).contains(&t)).collect();
                assert_eq!(on.len(), 1, "frame {n} at {fps} fps is in clips {on:?}");
                // The clip has a frame for it: `fps` gives its length in whole frames, and the last one is held once.
                let (start, length) = (cuts[on[0]], cuts[on[0] + 1] - cuts[on[0]]);
                let nth = f64::from(n) - frame_at(start, fps);
                assert!(nth >= 0.0 && nth <= (length * f64::from(fps)).round(), "frame {n} at {fps} fps is the clip's {nth}");
            }
        }
        assert_eq!(frame_at(0.0, 30).to_string(), "0");
        assert_eq!([frame_at(1.0, 30), frame_at(0.883, 30), frame_at(0.9, 30), frame_at(0.033, 30)], [30.0, 27.0, 27.0, 1.0]);
    }

    #[test]
    fn animated_gif_loops_with_ignore_loop_and_plain_photo_is_read_once() {
        let clip: ClipSpec = serde_json::from_str(r#"{"role":"video","start":0,"in":0,"out":4.5}"#).unwrap();
        let info = || ProbeInfo { has_video: true, has_audio: false, fps: Some(10.0), turned: false, hdr: false, assumed_hd: false, oblong: false, sd: false, size: None, mono: false, full: false };
        let gif = Source { path: "cat.gif".into(), image: true, animated: Some(1.5), offset: 0.0, info: info() };
        let gif_args = clip_input_args(&clip, &gif, 0.0, true);
        assert_eq!(gif_args, ["-ignore_loop", "0", "-t", "4.500", "-i", "cat.gif"]);
        assert!(!gif_args.contains(&"-loop".to_string()));

        let photo = Source { path: "cat.png".into(), image: true, animated: None, offset: 0.0, info: info() };
        assert_eq!(clip_input_args(&clip, &photo, 0.0, true), ["-i", "cat.png"]);
        // Sized once, then repeated: 135 frames of it.
        let mut spec: super::RenderSpec = serde_json::from_str(r#"{"id":"x","media":[],"clips":[],"width":640,"height":360,"fps":30,"output":"video","container":"mp4","fileName":"x"}"#).unwrap();
        spec.clips = vec![super::ClipSpec { media_id: Some("a".into()), ..clip }];
        let sources = HashMap::from([("a", photo)]);
        let graph = draw(&spec, &sources, &HashSet::new(), Path::new("."), None, None, None).unwrap().graph.join(";");
        assert!(graph.contains(",setsar=1,loop=loop=134:size=1:start=0,settb=1/30,setpts=N+0,fps=30"), "{graph}");
    }

    #[test]
    fn hdr_frames_the_export_leaves_out_are_not_converted() {
        let graph = |fps: f64, hdr: bool, more: &str| {
            let spec: RenderSpec = serde_json::from_str(&format!(
                r#"{{"id":"x","media":[],"clips":[{{"role":"video","mediaId":"a","start":0,"in":1,"out":3{more}}}],"width":1920,"height":1080,"fps":30,"output":"video","container":"mp4","fileName":"x"}}"#
            ))
            .unwrap();
            let info = ProbeInfo { has_video: true, has_audio: false, fps: Some(fps), turned: false, hdr, assumed_hd: false, oblong: false, sd: false, size: Some((3840, 2160)), mono: false, full: false };
            let sources = HashMap::from([("a", Source { path: "a.mp4".into(), image: false, animated: None, offset: 0.0, info })]);
            draw(&spec, &sources, &HashSet::new(), Path::new("."), None, None, None).unwrap().graph.join(";")
        };
        let early = ",fps=30:start_time=0,zscale=";
        assert!(graph(60.0, true, "").contains(early));
        // Every frame is used, or which ones are is known only later.
        assert!(!graph(30.0, true, "").contains(early) && !graph(60.0, false, "").contains(early));
        assert!(!graph(60.0, true, r#","speed":0.5"#).contains(early) && !graph(60.0, true, r#","reverse":true"#).contains(early));
    }

    #[test]
    fn a_samples_settling_frames_count_once_and_its_keyframe_as_often_as_an_export_makes_one() {
        // 30 fps: a 9000-byte keyframe, 9 settling frames of 3000, then 20 of 1000.
        let csv = format!("9000,K__\n{}{}", "3000,___\n".repeat(9), "1000,___\n".repeat(20));
        let m = sample_bytes(&csv, 30).unwrap();
        assert!((m.rate - (30_000.0 + 8000.0 * 30.0 / 250.0)).abs() < 1e-6, "{m:?}");
        // 36000 bytes in the first 10 frames: 10 steady frames (10000) and the keyframe's extra (8000) are counted already.
        assert!((m.start - 18_000.0).abs() < 1e-6, "{m:?}");
        assert_eq!(sample_bytes("", 30), None);
    }

    #[test]
    fn jpg_quality_maps_onto_ffmpeg_q() {
        assert_eq!([jpg_q(Some(100)), jpg_q(Some(1)), jpg_q(None), jpg_q(Some(500))], [2, 31, 3, 2]);
    }

    #[test]
    fn text_animation_points_become_one_expression_and_bad_ones_are_refused() {
        assert_eq!(lerp(&[], "u"), None);
        assert_eq!(lerp(&[(0.0, 0.5)], "u").unwrap(), "0.5000");
        assert_eq!(
            lerp(&[(0.0, 0.0), (0.5, 1.0), (1.0, 0.0)], "u").unwrap(),
            "if(lt(u,0.5000),if(lt(u,0.5000),0.0000+(1.0000)*clip((u-0.0000)/0.5000,0,1),1.0000),if(lt(u,1.0000),1.0000+(-1.0000)*clip((u-0.5000)/0.5000,0,1),0.0000))"
        );
        // A thousand points stay far from the 96 brackets deep FFmpeg gives up at.
        let many: Vec<(f64, f64)> = (0..1000).map(|i| (f64::from(i) * 0.1, f64::from(i % 7))).collect();
        let deepest = lerp(&many, "u").unwrap().chars().scan(0, |deep, c| { *deep += i32::from(c == '(') - i32::from(c == ')'); Some(*deep) }).max();
        assert!(deepest.unwrap() < 16, "{deepest:?}");
        let motion = |json: &str| serde_json::from_str::<Motion>(json).unwrap();
        assert!(motion(r#"{"alpha":[[0,0],[0.5,1]],"loop":{"period":1,"dy":[[0,0],[1,-0.04]]},"typing":[{"text":"H","until":0.5}]}"#).valid(3.0, "Hi"));
        // Out of order, past the clip, too big, a typed text longer than the text.
        assert!(!motion(r#"{"alpha":[[0.5,0],[0.2,1]]}"#).valid(3.0, "Hi"));
        assert!(!motion(r#"{"scale":[[0,1],[9,1]]}"#).valid(3.0, "Hi"));
        assert!(!motion(r#"{"scale":[[0,50]]}"#).valid(3.0, "Hi"));
        assert!(!motion(r#"{"loop":{"period":0,"scale":[]}}"#).valid(3.0, "Hi"));
        assert!(!motion(r#"{"typing":[{"text":"Hello","until":0.5}]}"#).valid(3.0, "Hi"));
    }

    #[test]
    fn draws_only_a_plain_full_clip_on_the_graphics_card() {
        let spec = |clips: &str| -> RenderSpec {
            serde_json::from_str(&format!(r#"{{"id":"t","media":[],"clips":[{clips}],"width":1920,"height":1080,"fps":30,"output":"video","container":"mp4","fileName":"x"}}"#)).unwrap()
        };
        let source = |turned| Source { path: "a.mp4".into(), image: false, animated: None, offset: 0.0, info: ProbeInfo { has_video: true, has_audio: true, fps: Some(25.0), turned, hdr: false, assumed_hd: false, oblong: false, sd: false, size: None, mono: false, full: false } };
        let (plain, phone) = (source(false), source(true));
        let video = r#"{"role":"video","layer":0,"mediaId":"a","start":0,"in":0,"out":10,"mirror":true}"#;
        let one = HashMap::from([(0, (0, &plain))]);
        let (i, chain) = gpu_picture(&spec(video), &one, 10.0).unwrap();
        assert_eq!(i, 0);
        assert!(chain.starts_with("[0:v]trim=start=-0.001000:end=9.999000,setpts='PTS-if(lt(STARTT,0.050000),STARTPTS,0.000000/TB)',transpose_cuda=dir=hflip,scale_cuda=w=1920:h=1080:"));
        assert!(chain.ends_with(",fps=30:start_time=0,trim=end_frame=300[outv]"));
        // Turned phone video, black after it, or text over it: drawn on the processor.
        assert!(gpu_picture(&spec(video), &HashMap::from([(0, (0, &phone))]), 10.0).is_none());
        // HDR: its colours converted first, on the processor.
        let hdr = Source { info: ProbeInfo { hdr: true, ..source(false).info }, ..source(false) };
        assert!(gpu_picture(&spec(video), &HashMap::from([(0, (0, &hdr))]), 10.0).is_none());
        assert!(super::as_played(&hdr, false).starts_with("zscale=t=linear:npl=203,") && super::as_played(&plain, false).is_empty());
        // An HDR export keeps it HDR, as PQ; ordinary videos are raised later, after their own edits.
        // Stretched pixels: squared first, on the processor.
        let stretched = Source { info: ProbeInfo { oblong: true, ..source(false).info }, ..source(false) };
        assert!(gpu_picture(&spec(video), &HashMap::from([(0, (0, &stretched))]), 10.0).is_none());
        let small = Source { info: ProbeInfo { sd: true, ..source(false).info }, ..source(false) };
        let (_, chain) = gpu_picture(&spec(video), &HashMap::from([(0, (0, &small))]), 10.0).unwrap();
        assert!(chain.contains(",hwdownload,format=nv12,format=yuv420p,colorspace=space=bt709:ispace=smpte170m:") && chain.contains(",hwupload_cuda,transpose_cuda=dir=hflip,"), "{chain}");
        assert!(super::as_played(&stretched, false).starts_with("scale=w='round(iw*max(1,sar))'"));
        // SD's colours: turned into HD's first, at the file's own size.
        let sd = Source { info: ProbeInfo { sd: true, oblong: true, ..source(false).info }, ..source(false) };
        assert!(super::as_played(&sd, false).starts_with("colorspace=space=bt709:ispace=smpte170m:") && super::as_played(&sd, false).contains(",scale=w='round(iw*max(1,sar))'"));
        assert!(super::as_played(&hdr, true).contains("t=smpte2084") && super::as_played(&plain, true).is_empty());
        // A video that doesn't say its colours, 720 or taller: labelled HD, as the player reads it; a photo never is.
        let unlabelled = |image| Source { image, info: ProbeInfo { assumed_hd: true, ..source(false).info }, ..source(false) };
        assert_eq!((super::as_played(&unlabelled(false), false).as_str(), super::as_played(&unlabelled(true), false).as_str()), ("setparams=colorspace=bt709,", ""));
        assert!(gpu_picture(&spec(video), &one, 12.0).is_none());
        let text = r#"{"role":"text","layer":1,"start":0,"in":0,"out":2,"text":"hi"}"#;
        assert!(gpu_picture(&spec(&format!("{video},{text}")), &one, 10.0).is_none());
        let stretched = r#"{"role":"video","layer":0,"mediaId":"a","start":0,"in":0,"out":10,"aspect":0.5}"#;
        assert!(gpu_picture(&spec(stretched), &one, 10.0).is_none());
    }

    #[test]
    fn scales_to_stretched_box_only_when_aspect_is_set() {
        let clip = |json: &str| -> ClipSpec { serde_json::from_str(&format!(r#"{{"role":"video","start":0,"in":0,"out":2,{json}}}"#)).unwrap() };
        // Absent aspect: inside size × the frame, or covering it, to the nearest even sides.
        assert_eq!(
            clip(r#""size":0.5"#).picture_chain(1920, 1080, 30),
            "setpts=PTS-STARTPTS,scale=w='max(2,2*round(min(960.00,540.00*iw/ih)/2))':h='max(2,2*round(min(540.00,960.00*ih/iw)/2))',setsar=1"
        );
        assert_eq!(
            clip(r#""size":0.5,"fill":true"#).picture_chain(1920, 1080, 30),
            "setpts=PTS-STARTPTS,scale=w='max(2,2*round(max(960.00,540.00*iw/ih)/2))':h='max(2,2*round(max(540.00,960.00*ih/iw)/2))',setsar=1"
        );
        // Set aspect: exact stretched box.
        assert_eq!(clip(r#""size":0.5,"aspect":0.5"#).picture_chain(1920, 1080, 30), "setpts=PTS-STARTPTS,scale=w=960:h=480,setsar=1");
        assert_eq!(clip(r#""size":0.5,"aspect":1.5"#).picture_chain(1920, 1080, 30), "setpts=PTS-STARTPTS,scale=w=360:h=540,setsar=1");
        assert_eq!(clip(r#""size":0.5,"aspect":0.5,"fill":true"#).picture_chain(1920, 1080, 30), "setpts=PTS-STARTPTS,scale=w=1080:h=540,setsar=1");
    }

    #[test]
    fn a_posed_clip_turning_gets_a_canvas_its_diagonal_wide() {
        let clip = |json: &str| -> ClipSpec { serde_json::from_str(&format!(r#"{{"role":"video","start":0,"in":0,"out":2,{json}}}"#)).unwrap() };
        let work = std::env::temp_dir();
        let pad = |c: ClipSpec| c.pose(0, (1920, 1080, 30), (1920.0, 1080.0), &work, false, false).unwrap().0.split(",perspective").next().unwrap().to_string();
        // At least this big, with an even number of pixels each side of the layer.
        let canvas = |w: u32, h: u32| format!("pad=w='iw+4*ceil(({w}-iw)/4)':h='ih+4*ceil(({h}-ih)/4)':x=(ow-iw)/2:y=(oh-ih)/2:color=black@0");
        // Only sized: frame-sized, as before.
        assert!(pad(clip(r#""keys":{"size":[[0,1],[2,0.5]]}"#)).ends_with(&canvas(1928, 1088)));
        // A drawn picture, cropped to what's on it, as far to both sides of the middle (a 40 × 20 mark, 100 right of it): the
        // same place on the frame as a whole one.
        let mark = image::RgbaImage::from_fn(1920, 1080, |x, y| image::Rgba([255, 0, 0, if (1040..1080).contains(&x) && (530..550).contains(&y) { 255 } else { 0 }]));
        let mut png = std::io::Cursor::new(Vec::new());
        mark.write_to(&mut png, image::ImageFormat::Png).unwrap();
        let png = { use base64::Engine; base64::engine::general_purpose::STANDARD.encode(png.into_inner()) };
        let shape = |picture: &str| clip(&format!(r#""reference":[240,20],"x":0.2,"y":0.5,"picture":"data:image/png;base64,{picture}","keys":{{"angle":[[0,0],[2,90]],"x":[[0,0.2],[2,0.4]]}}"#));
        assert_eq!((shape(&png).drawn_part(1920, 1080), shape("iVBORw0KGgo=").drawn_part(1920, 1080)), (Some((240, 20)), None));
        let place = |picture: &str| {
            let (filters, x, y) = shape(picture).pose(0, (1920, 1080, 30), (240.0, 20.0), &work, false, false).unwrap();
            (filters, x.trim_end_matches(')').rsplit(',').next().unwrap().parse::<f64>().unwrap(), y.parse::<f64>().unwrap())
        };
        let ((small, sx, sy), (whole, wx, wy)) = (place(&png), place("iVBORw0KGgo="));
        // hypot(240, 20) = 240.8 → 242, plus the margin; from the frame's middle, half of each layer's own size.
        assert!(small.starts_with(",crop=240:20,") && small.contains(&canvas(250, 250)) && whole.contains(&canvas(1928, 1088)), "{small} {whole}");
        assert_eq!((sx + 252.0 / 2.0, sy + 252.0 / 2.0), (wx + 1928.0 / 2.0, wy + 1088.0 / 2.0));
        // Turned (a key or a free angle): hypot(1920, 1080) = 2202.9 → 2204, plus the margin.
        assert!(pad(clip(r#""keys":{"angle":[[0,0],[2,30]]}"#)).ends_with(&canvas(2212, 2212)));
        assert!(pad(clip(r#""angle":10"#)).ends_with(&canvas(2212, 2212)));
        // A shape bigger than the frame (its size keys go past 1): room for all of it, or for what the frame shows of it.
        let grows = |x: f64| clip(&format!(r#""reference":[240,20],"x":{x},"y":0.5,"picture":"data:image/png;base64,{png}","keys":{{"size":[[0,1],[2,12]]}}"#)).pose(0, (1920, 1080, 30), (240.0, 20.0), &work, false, false).unwrap().0;
        assert!(grows(0.0).contains(&canvas(2888, 248)) && grows(0.5).contains(&canvas(1928, 248)), "{} {}", grows(0.0), grows(0.5));
        // Only moved: no canvas. By even pixels, from an even one to an even one, and the rest by commands while it moves.
        let moved = clip(r#""keys":{"x":[[0,0],[1,0],[2,0.11]]}"#);
        let (filters, x, _) = moved.pose(0, (1920, 1080, 30), (960.0, 540.0), &work, false, false).unwrap();
        assert!(filters.contains("pad=w=iw+4") && filters.contains("convolution@v0=enable='between(t,1.0167,1.9833)'") && !filters.contains("perspective"), "{filters}");
        // From -2 (its margin) at rest to 0.11 × (1920 - 960) = 105.6, less the margin.
        assert!(x.starts_with("if(lt((round(t*30)-0),") && x.contains(",-2,") && x.trim_end_matches(')').ends_with(",104"), "{x}");
        // As big as the frame, it has nowhere to go.
        assert_eq!(moved.pose(0, (1920, 1080, 30), (1920.0, 1080.0), &work, false, false).unwrap().0, "");
    }

    /// A smooth way's many points go as a few curves: as points they were 1.3 MB for three clips, which perspective read
    /// again for every frame (an 8 second export took a minute).
    #[test]
    fn a_smooth_way_is_written_as_curves() {
        // Four keyframes eased as keyframes.ts samples them, 60 points each, then one held.
        let ends = [0.2, 1.0, 0.45, 0.8];
        let mut points: Vec<(f64, f64)> = (0..=180_u32)
            .map(|n| {
                let (k, p) = ((n / 60).min(2) as usize, f64::from(n) / 60.0);
                let p = p - k as f64;
                (f64::from(n) / 30.0, ends[k] + (ends[k + 1] - ends[k]) * p * p * (3.0 - 2.0 * p))
            })
            .collect();
        points.extend([(8.0, 0.8), (8.0, 0.1)]);
        let (mut from, mut curves) = (0, 0);
        while let Some((to, [a, b, c, d])) = curve_from(&points, from) {
            for &(t, v) in &points[from..=to] {
                let p = (t - points[from].0) / (points[to].0 - points[from].0);
                assert!((a + p * (b + p * (c + d * p)) - v).abs() < 0.0002, "{t}");
            }
            (from, curves) = (to, curves + 1);
        }
        // The three curves meet at the keyframes; the hold and its jump stay as they are.
        assert!((3..=6).contains(&curves) && (180..=181).contains(&from), "{curves} {from}");
        let way = lerp(&points, "u").unwrap();
        assert!(way.len() < 1200 && way.trim_end_matches(')').ends_with(",0.1000"), "{} {way}", way.len());
        // A turn too: degrees, their times rounded as the page rounds them. The one held after it still jumps.
        let round = |v: f64| (v * 10_000.0).round() / 10_000.0;
        let mut turn: Vec<(f64, f64)> = (0..=180_u32)
            .map(|n| {
                let (k, p) = ((n / 60).min(2) as usize, f64::from(n) / 60.0);
                let (p, ends) = (p - k as f64, [0.0, 90.0, 360.0, 200.0]);
                (round(f64::from(n) / 30.0), round(ends[k] + (ends[k + 1] - ends[k]) * p * p * (3.0 - 2.0 * p)))
            })
            .collect();
        turn.extend([(7.9999, 200.0), (8.0, 20.0)]);
        let way = lerp(&turn, "u").unwrap();
        // Two curves a way; its points are over 10,000 letters.
        assert!(way.len() < 2000 && way.trim_end_matches(')').ends_with(",20.0000"), "{} {way}", way.len());
        let (mut from, mut last) = (0, 0);
        while let Some((to, _)) = curve_from(&turn, from) {
            (from, last) = (to, to);
        }
        assert!((180..=181).contains(&last), "{last}");
        // Corners stay corners.
        assert!(curve_from(&[(0.0, 0.0), (1.0, 1.0), (2.0, 0.0)], 0).is_none());
        // Every frame's own value, however many there are.
        assert_eq!(frame_tree(&[(0, -2.0), (4, 0.0), (9, 2.0)], "n"), "if(lt(n,4),-2,if(lt(n,9),0,2))");
    }

    #[test]
    fn an_animated_video_moves_turns_and_fades_with_its_loop() {
        let clip = |motion: &str| -> ClipSpec { serde_json::from_str(&format!(r#"{{"role":"video","start":1,"in":0,"out":3,"x":0.5,"y":0.5,"motion":{{{motion}}}}}"#)).unwrap() };
        let work = std::env::temp_dir().join("craftora-motion-test");
        std::fs::create_dir_all(&work).unwrap();
        let pose = |i: usize, c: &ClipSpec| c.pose(i, (1920, 1080, 30), (300.0, 100.0), &work, false, false).unwrap();
        // Slid in from the right: no canvas, and shifted only while it slides.
        let slid = clip(r#""dx":[[0,0.33],[0.5,0]]"#);
        assert!(slid.posed() && slid.motion.as_ref().unwrap().valid(3.0, ""));
        let (filters, x, _) = pose(1, &slid);
        assert!(filters.contains("pad=w=iw+4") && filters.contains("convolution@v1=enable='between(t,0.0000,0.4833)'"), "{filters}");
        // From (1920 - 300) / 2 + 0.33 × 1920, less the margin, to its place.
        assert!(x.starts_with("if(lt((round(t*30)-30),") && x.contains(",1442,") && x.trim_end_matches(')').ends_with(",808"), "{x}");
        // Turned as it comes in and while it plays: both on a canvas its corners can't leave (hypot(300, 100) = 316.2).
        let (filters, _, _) = pose(2, &clip(r#""turn":[[0,-90],[0.5,0]],"loop":{"period":1,"turn":[[0,0],[1,360]]}"#));
        assert!(filters.contains("ceil((326-iw)/4)':h='ih+4*ceil((326-ih)/4)") && filters.contains("((0.0000+if(lt(((in-1)/30),0.5000)") && filters.contains("+if(lt(mod(((in-1)/30),1.0000),1.0000)"), "{filters}");
        // Fades over and over: the third round as the first, each frame's half a frame before it.
        pose(3, &clip(r#""loop":{"period":1,"alpha":[[0,1],[0.5,0.4],[1,1]]}"#));
        let cmd = std::fs::read_to_string(work.join("alpha3.cmd")).unwrap();
        assert!(cmd.contains("0.4833 colorchannelmixer@a3 aa 0.400;") && cmd.contains("2.4833 colorchannelmixer@a3 aa 0.400;"), "{cmd}");
        assert!(!clip(r#""turn":[[0,5000]]"#).motion.unwrap().valid(3.0, "") && !clip(r#""loop":{"period":1,"dx":[[0,9]]}"#).motion.unwrap().valid(3.0, ""));
    }

    #[test]
    fn a_posed_text_keeps_its_place_and_its_own_animation() {
        let clip = |json: &str| -> ClipSpec { serde_json::from_str(&format!(r#"{{"role":"shape","start":0,"in":0,"out":2,"x":0.2,"y":0.9,"reference":[300,100],{json}}}"#)).unwrap() };
        // Drawn centred, so it's always put in its place, also when nothing about it moves.
        assert!(clip(r#""opacity":1"#).posed());
        let work = std::env::temp_dir().join("craftora-pose-test");
        std::fs::create_dir_all(&work).unwrap();
        // Only faded: no canvas, but the frame-sized picture is moved so the box sits at its x and y (it stayed centred).
        let (_, x, y) = clip(r#""keys":{"opacity":[[0,1],[2,0]]}"#).pose(7, (1920, 1080, 30), (300.0, 100.0), &work, false, false).unwrap();
        assert_eq!((x.as_str(), y.as_str()), ("(0.2000)*(W-300.00)+(300.00)/2-w/2", "(0.9000)*(H-100.00)+(100.00)/2-h/2"));
        // Pop (size × about the middle) and a fade in: sized on a canvas, placed by the keyed size only, faded with the keys.
        let motion = r#""motion":{"alpha":[[0,0],[0.5,1]],"scale":[[0,0.5],[0.5,1]],"dy":[[0,0.1],[0.5,0]]}"#;
        let (filters, x, y) = clip(&format!(r#""keys":{{"opacity":[[0,1],[2,0.5]]}},{motion}"#)).pose(7, (1920, 1080, 30), (300.0, 100.0), &work, false, false).unwrap();
        assert!(filters.contains(",perspective=") && filters.contains("max(0.001,1*if(lt(((in-1)/30),0.5000)"), "{filters}");
        // Where it's put when only faded: 0.2 × (1920 - 300) + 150 - 960.
        assert_eq!(x, "-490", "less the canvas's 4 pixels a side");
        // 0.9 × (1080 - 100) + 50 - 540, less those 4, and 0.1 × 1080 lower as it comes in.
        assert!(y.contains(",496,") && y.trim_end_matches(')').ends_with(",388"), "{y}");
        let cmd = std::fs::read_to_string(work.join("alpha7.cmd")).unwrap();
        // The frame at 0.2333 s: faded in 0.4667 × keys 0.9417; at 1 s: all in × keys 0.75. Each half a frame before it.
        assert!(cmd.contains("0.2167 colorchannelmixer@a7 aa 0.439;") && cmd.contains("0.9833 colorchannelmixer@a7 aa 0.750;"), "{cmd}");
    }

    #[test]
    fn a_deep_posed_clip_keeps_its_bits() {
        let clip = |json: &str| -> ClipSpec { serde_json::from_str(&format!(r#"{{"role":"video","start":0,"in":0,"out":2,{json}}}"#)).unwrap() };
        let work = std::env::temp_dir();
        // Turned and sized in an HDR export: rotate and scale (10-bit), no perspective (8-bit), centred by its size now.
        let (filters, x, y) = clip(r#""keys":{"size":[[0,1],[2,0.5]],"angle":[[0,0],[2,30]]}"#).pose(0, (1920, 1080, 30), (1920.0, 1080.0), &work, true, false).unwrap();
        assert!(!filters.contains("perspective"), "{filters}");
        assert!(filters.contains(",rotate=a='((if(lt(t,2.0000)") && filters.contains("ceil((2212-iw)/4)") && filters.contains(":fillcolor=none,scale=w='max(2,trunc(iw*"), "{filters}");
        // Faded too: sized after the fade, whose RGB format change would scale it back.
        let (filters, _, _) = clip(r#""keys":{"size":[[0,1],[2,0.5]],"opacity":[[0,1],[2,0]]}"#).pose(0, (1920, 1080, 30), (1920.0, 1080.0), &work, true, false).unwrap();
        assert!(filters.find("colorchannelmixer").unwrap() < filters.find(",scale=").unwrap() && filters.ends_with(":eval=frame"), "{filters}");
        assert!(filters.ends_with(":eval=frame") && x.ends_with("-w/2") && y.ends_with("-h/2"), "{filters} {x} {y}");
        // Only turned: no sizing.
        let (filters, _, _) = clip(r#""angle":10"#).pose(0, (1920, 1080, 30), (1920.0, 1080.0), &work, true, false).unwrap();
        assert!(filters.contains(",rotate=") && !filters.contains("scale="), "{filters}");
    }

    #[test]
    fn masks_a_clip_once_or_every_frame() {
        let clip = |json: &str| -> ClipSpec { serde_json::from_str(&format!(r#"{{"role":"video","start":0,"in":0,"out":2,{json}}}"#)).unwrap() };
        let mask = r#""shapeMask":{"kind":"circle","x":0.5,"y":0.5,"w":0.6,"h":0.6,"angle":0,"soft":0.1,"round":0,"invert":false}"#;
        assert_eq!(clip("\"x\":0.5").masking(3), "");
        // Still: worked out on the first frame only, at full size; blend repeats it.
        let still = clip(mask).masking(3);
        assert!(still.starts_with(",split=2[q3a][q3b];[q3b]alphaextract,split=2[q3c][q3d];[q3d]trim=end_frame=1,format=gray,geq=lum='if(eq(X,0),st(0,(0.500000)*W-0.5)"), "{still}");
        assert!(still.ends_with("[q3g];[q3c][q3g]blend=all_mode=multiply:repeatlast=1[q3h];[q3a][q3h]alphamerge"), "{still}");
        // Keyframed: every frame at half size, stretched back to the layer's.
        let moving = clip(&format!(r#"{mask},"keys":{{"maskX":[[0,0.2],[2,0.8]]}}"#)).masking(3);
        assert!(moving.contains("split=3[q3c][q3d][q3e]") && moving.contains("geq=lum='if(eq(X,0),st(0,(if(lt(T,2.0000)") && moving.contains("[q3f][q3e]scale=w=rw:h=rh[q3g]"), "{moving}");
    }

    #[test]
    fn picks_a_typewriter_steps_box_by_time() {
        let step = |w: f64| Step { picture: String::new(), reference: (w, 1.0) };
        let (a, b, c) = (step(10.0), step(20.0), step(30.0));
        let steps = [(0.1, &a), (0.2, &b), (0.3, &c)];
        assert_eq!(step_tree(&steps, 40.0, |s| s.reference.0, "u"), "if(lt(u,0.2000),if(lt(u,0.1000),10.00,20.00),if(lt(u,0.3000),30.00,40.00))");
        assert_eq!(step_tree(&[], 40.0, |s| s.reference.0, "u"), "40.00");
    }

    #[test]
    fn picks_how_many_smooth_pieces_fit() {
        assert_eq!(pieces(20.0, 1920, 1080, Some(32_000_000_000), 16), 4);
        assert_eq!(pieces(20.0, 1920, 1080, Some(8_000_000_000), 16), 4);
        assert_eq!(pieces(20.0, 1920, 1080, Some(1_000_000_000), 16), 1);
        assert_eq!(pieces(3.0, 1920, 1080, Some(32_000_000_000), 16), 2);
        assert_eq!(pieces(0.5, 1920, 1080, Some(32_000_000_000), 16), 1);
        assert_eq!(pieces(20.0, 1920, 1080, Some(32_000_000_000), 2), 1);
        assert_eq!(pieces(20.0, 1920, 1080, None, 16), 2);
    }

    #[test]
    fn splits_smooth_frames_without_gaps_or_drift() {
        let split = piece_frames(655, 4, 2);
        assert_eq!(split.len(), 4);
        assert_eq!(split.iter().map(|(_, count)| count).sum::<u64>(), 655);
        assert!(split.windows(2).all(|w| w[0].0 < w[1].0 && w[0].0 + w[0].1 == w[1].0));
        // At half speed every 2nd output frame is a real one: each piece starts on one.
        assert!(split.iter().all(|(first, _)| first % 2 == 0));
        assert_eq!(frame_step(30, Some(30.0), 0.5), Some(2));
        assert_eq!(frame_step(30, Some(60.0), 0.5), Some(1));
        assert_eq!(frame_step(30, Some(24.0), 0.5), None);
        assert_eq!(frame_step(30, None, 0.5), None);
    }

    #[test]
    fn cuts_a_long_timeline_into_parts_that_each_open_few_inputs() {
        // 600 half-second clips one after another, and a sound under every 50 of them.
        let mut spans: Vec<(f64, f64, usize)> = (0..600).map(|i| (f64::from(i) * 0.5, f64::from(i + 1) * 0.5, 1)).collect();
        spans.extend((0..6).map(|i| (f64::from(i) * 50.0, f64::from(i + 1) * 50.0, 1)));
        let frames = export_frames(300.0, 30);
        assert_eq!(frames, 9000);
        let cut = parts(&spans, 30, frames).unwrap();
        assert_eq!(cut.first().unwrap().0, 0);
        assert_eq!(cut.last().unwrap().1, frames);
        assert!(cut.windows(2).all(|w| w[0].1 == w[1].0 && w[0].0 < w[0].1));
        for &part in &cut {
            let open: usize = spans.iter().filter(|s| in_part(s.0, s.1, part, 30)).map(|s| s.2).sum();
            assert!(open <= PART_INPUTS, "{part:?} opens {open}");
        }
        assert!(cut.len() < 60, "{} parts", cut.len());
        // A clip that shows at a frame is in the part with that frame.
        assert!(in_part(1.0, 1.5, (30, 31), 30) && in_part(1.0, 1.5, (44, 45), 30));
        assert!(!in_part(1.0, 1.5, (60, 90), 30) && !in_part(1.0, 1.5, (0, 20), 30));
        // More at one moment than a part can open.
        let stacked = vec![(0.0, 2.0, 1); PART_INPUTS + 1];
        assert!(parts(&stacked, 30, 60).is_err());
    }

    #[test]
    fn opens_fewer_videos_at_once_when_little_memory_is_free() {
        let most_open = |n: usize, apart: f64, size: (u32, u32), free: Option<u64>| {
            let clips: Vec<String> = (0..n).map(|i| format!(r#"{{"role":"video","mediaId":"v","start":{},"in":0,"out":1}}"#, i as f64 * apart)).collect();
            let spec: RenderSpec = serde_json::from_str(&format!(
                r#"{{"id":"t","media":[],"clips":[{}],"width":1920,"height":1080,"fps":30,"output":"video","container":"mp4","fileName":"x"}}"#,
                clips.join(",")
            ))
            .unwrap();
            let info = ProbeInfo { has_video: true, has_audio: true, fps: Some(30.0), turned: false, hdr: false, assumed_hd: false, oblong: false, sd: false, size: Some(size), mono: false, full: false };
            let sources = HashMap::from([("v", Source { path: "v.mp4".into(), image: false, animated: None, offset: 0.0, info })]);
            let cut = split(&spec, &sources, &HashSet::new(), free).unwrap();
            // Every frame is in one part.
            assert!(cut.windows(2).all(|w| w[0].1 == w[1].0) && cut.last().is_none_or(|last| last.1 == export_frames((n - 1) as f64 * apart + 1.0, 30)));
            let open = |&part: &(u64, u64)| spec.clips.iter().filter(|c| in_part(c.start, c.end(), part, 30)).count();
            cut.iter().map(open).max().unwrap_or(n)
        };
        let (hd, uhd) = ((1920, 1080), (3840, 2160));
        // As before with enough, or when it can't be told.
        assert_eq!([None, Some(6 << 30)].map(|free| most_open(200, 1.0, hd, free)), [48, 48]);
        assert_eq!([3 << 30, 2 << 30].map(|free| most_open(200, 1.0, hd, Some(free))), [24, 12]);
        // 4K takes about 200 MB each: 48 of them asked for more than 7 GB with 6 free.
        assert_eq!([12 << 30, 6 << 30, 3 << 30, 2 << 30, 1 << 30].map(|free| most_open(200, 1.0, uhd, Some(free))), [48, 16, 6, 3, 3]);
        // They fit: in one go, which is quicker.
        assert_eq!(most_open(13, 1.0, uhd, Some(3 << 30)), 13);
        // Five at the same moment: not all 40 for that.
        assert!((5..=8).contains(&most_open(40, 0.25, uhd, Some(1 << 30))), "{}", most_open(40, 0.25, uhd, Some(1 << 30)));
        // All at the same moment: together, as before, not refused.
        assert_eq!(most_open(40, 0.0, hd, Some(1 << 30)), 40);
        assert_eq!(most_open(1, 0.0, (7680, 4320), Some(1 << 30)), 1);
    }

    /// Runs the bundled FFmpeg (or FFprobe) in `dir`; its output.
    fn run_bundled(program: &str, args: &[String], dir: &Path) -> String {
        let exe = Path::new(env!("CARGO_MANIFEST_DIR")).join(format!("bin/ffmpeg/{program}.exe"));
        let out = std::process::Command::new(exe).args(args).current_dir(dir).output().unwrap();
        let text = String::from_utf8_lossy(&out.stdout).into_owned() + &String::from_utf8_lossy(&out.stderr);
        assert!(out.status.success(), "{text}");
        text
    }

    /// Each mask kind, worked out by FFmpeg's geq from `mask_expr`, gives the pixels maskShapes.ts gives the preview
    /// (tests/maskShapes.test.ts, `MASK_SAMPLES=1 bun test maskShapes`).
    /// `cargo test --lib mask_draws -- --ignored --nocapture`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn mask_draws_like_the_preview() {
        #[derive(serde::Deserialize)]
        struct Sample {
            mask: ShapeMask,
            px: Vec<(usize, usize)>,
            values: Vec<f64>,
        }
        let samples: Vec<Sample> = serde_json::from_str(r#"[{"mask":{"kind":"circle","x":0.45,"y":0.55,"w":0.7,"h":0.5,"angle":20,"soft":0.1,"round":0,"invert":false},"px":[[72,49],[100,49],[72,70],[110,30],[5,5]],"values":[255,171,213,0,0]},{"mask":{"kind":"rect","x":0.5,"y":0.5,"w":0.9,"h":0.6,"angle":-15,"soft":0.05,"round":0.4,"invert":false},"px":[[80,45],[120,45],[80,20],[40,70],[150,80]],"values":[255,237,255,0,0]},{"mask":{"kind":"split","x":0.5,"y":0.4,"w":1,"h":1,"angle":30,"soft":0.08,"round":0,"invert":false},"px":[[80,36],[80,60],[20,20],[140,30]],"values":[137,255,255,0]},{"mask":{"kind":"band","x":0.5,"y":0.5,"w":1,"h":0.3,"angle":70,"soft":0.02,"round":0,"invert":true},"px":[[80,45],[60,45],[100,45],[80,10]],"values":[0,255,255,0]},{"mask":{"kind":"heart","x":0.5,"y":0.5,"w":0.8,"h":0.7,"angle":0,"soft":0.03,"round":0,"invert":false},"px":[[80,45],[80,76],[60,25],[80,18],[110,30],[5,5]],"values":[255,81,255,81,255,0]},{"mask":{"kind":"star","x":0.5,"y":0.5,"w":0.8,"h":0.8,"angle":10,"soft":0.02,"round":0,"invert":false},"px":[[80,45],[82,12],[110,40],[100,70],[60,30]],"values":[255,0,88,0,85]}]"#).unwrap();
        let dir = std::env::temp_dir().join(format!("craftora-mask-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for s in samples {
            // Still, and keyframed so that it's just there after a second.
            let there = |v: f64| vec![(0.0, v - 0.3), (0.5, v + 0.2), (2.0, v - 0.4)];
            let m = &s.mask;
            let keys = KeyPoints { mask_x: there(m.x), mask_y: there(m.y), mask_w: there(m.w), mask_h: there(m.h), mask_angle: there(m.angle), mask_soft: there(m.soft), ..Default::default() };
            for expr in [mask_expr(m, &KeyPoints::default()), mask_expr(m, &keys)] {
                let args: Vec<String> = ["-y", "-v", "error", "-f", "lavfi", "-i", "color=black:s=160x90:d=0.04,format=gray", "-vf", &format!("setpts=PTS+1/TB,geq=lum='{expr}'"), "-frames:v", "1", "-f", "rawvideo", "mask.gray"]
                    .iter()
                    .map(|a| a.to_string())
                    .collect();
                run_bundled("ffmpeg", &args, &dir);
                let pixels = std::fs::read(dir.join("mask.gray")).unwrap();
                let got: Vec<f64> = s.px.iter().map(|&(x, y)| f64::from(pixels[y * 160 + x])).collect();
                eprintln!("{:?}: preview {:?}, export {got:?}", s.mask.kind, s.values);
                assert!(got.iter().zip(&s.values).all(|(a, b)| (a - b).abs() <= 2.0), "{:?}: preview {:?}, export {got:?}", s.mask.kind, s.values);
            }
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Reduce noise with the shipped RNNoise model (fetch-sidecars puts it in bin/models; this folder's path has commas
    /// and spaces), run as the export runs it on a 44.1 kHz sound: as long, no broken samples, the noise mostly gone.
    /// `cargo test --lib reduces_noise -- --ignored --nocapture`.
    #[test]
    #[ignore = "runs FFmpeg with the RNNoise model from bin/models"]
    fn reduces_noise_with_rnnoise() {
        let dir = std::env::temp_dir().join(format!("craftora-noise-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let model = Path::new(env!("CARGO_MANIFEST_DIR")).join("bin/models/rnnoise.rnnn");
        assert!(model.is_file(), "run scripts/fetch-sidecars.ps1 first");
        let samples = |filter: &str| -> Vec<f32> {
            let graph = format!("[0:a]asetpts=PTS-STARTPTS{filter},aresample=48000[a]");
            let source = "anoisesrc=color=pink:amplitude=0.06:duration=3:sample_rate=44100:seed=7";
            let args = ["-y", "-v", "error", "-f", "lavfi", "-i", source, "-filter_complex", &graph, "-map", "[a]", "-ac", "1", "-f", "f32le", "out.raw"];
            run_bundled("ffmpeg", &args.map(String::from), &dir);
            std::fs::read(dir.join("out.raw")).unwrap().chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect()
        };
        let noisy = samples("");
        let cleaned = samples(&super::denoise_filter(Some(&model)));
        let db = |s: &[f32]| 10.0 * (s.iter().map(|v| f64::from(*v).powi(2)).sum::<f64>() / s.len() as f64).log10();
        println!("noise {:.1} dB -> {:.1} dB; {} -> {} samples", db(&noisy), db(&cleaned), noisy.len(), cleaned.len());
        assert!(cleaned.iter().all(|s| s.is_finite()), "broken samples");
        assert!(cleaned.len().abs_diff(noisy.len()) <= 480, "longer or shorter by more than 10 ms");
        assert!(db(&noisy) - db(&cleaned) > 15.0, "too little noise taken out");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The voices as FFmpeg runs them: nothing but silence comes out of silence (Alien's vibrato played leftover memory,
    /// which failed most exports), and none is much quieter than the sound itself.
    /// `cargo test --lib voices_ -- --ignored --nocapture`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn voices_start_clean_and_are_as_loud() {
        let dir = std::env::temp_dir().join(format!("craftora-voices-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let samples = |volume: f64, voice: &str| -> Vec<f32> {
            // Something like a voice: a buzz that comes and goes.
            let source = format!("aevalsrc='{volume}*(2*mod(t*140,1)-1)*pow(sin(PI*3*t),2)':d=4:s=48000,lowpass=f=1500,aformat=channel_layouts=stereo");
            let filter = format!("anull{}", super::voice_filter(voice, 0.0, false));
            let args = ["-y", "-v", "error", "-f", "lavfi", "-i", &source, "-af", &filter, "-f", "f32le", "out.raw"];
            run_bundled("ffmpeg", &args.map(String::from), &dir);
            std::fs::read(dir.join("out.raw")).unwrap().chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect()
        };
        let db = |s: &[f32]| 10.0 * (s.iter().map(|v| f64::from(*v).powi(2)).sum::<f64>() / s.len() as f64).log10();
        let plain = db(&samples(0.6, ""));
        for voice in ["chipmunk", "deep", "monster", "robot", "alien", "echo", "radio", "megaphone"] {
            for _ in 0..5 {
                assert!(samples(0.0, voice).iter().all(|s| s.abs() < 1e-4), "{voice}: noise out of silence");
            }
            let heard = samples(0.6, voice);
            let peak = heard.iter().fold(0f32, |top, s| top.max(s.abs()));
            println!("{voice}: {:+.1} dB, loudest sample {peak:.2}", db(&heard) - plain);
            assert!(db(&heard) - plain > -9.0 && peak < 1.0, "{voice}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// One file's sound cut into pieces that follow each other is the uncut sound, sample by sample, from compressed files
    /// too; a sound that starts later than its picture stays late. `cargo test --lib pieces_of_a_sound -- --ignored --nocapture`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn pieces_of_a_sound_join_without_a_gap() {
        let dir = std::env::temp_dir().join(format!("craftora-joins-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let run = |line: &str| run_bundled("ffmpeg", &line.split(' ').map(String::from).collect::<Vec<_>>(), &dir);
        let noise = "-y -v error -f lavfi -i anoisesrc=color=pink:amplitude=0.4:duration=8:sample_rate=48000:seed=3";
        // (AAC's own made-up noise is another one each time it's read.)
        run(&format!("{noise} -ac 2 -b:a 192k -aac_pns 0 s.m4a"));
        run(&format!("{noise} -ac 2 -b:a 96k s.mp3"));
        run(&format!("-y -v error -f lavfi -i testsrc2=s=160x90:r=30:d=8 {} -filter_complex [1:a]asetpts=PTS+0.4/TB,aformat=channel_layouts=stereo[a] -map 0:v -map [a] -c:a aac late.mp4", &noise[12..]));
        // The timeline's sound as an audio export (or a video's) makes it.
        let heard = |file: &str, output: &str, cuts: &[f64]| -> Vec<f32> {
            let clips: Vec<String> = cuts.windows(2).map(|c| format!(r#"{{"role":"video","mediaId":"a","start":{},"in":{},"out":{}}}"#, c[0] - cuts[0], c[0], c[1])).collect();
            let spec: RenderSpec = serde_json::from_str(&format!(
                r#"{{"id":"t","media":[],"clips":[{}],"width":160,"height":90,"fps":30,"output":"{output}","container":"wav","fileName":"x"}}"#,
                clips.join(",")
            ))
            .unwrap();
            let info = ProbeInfo { has_video: file.ends_with("mp4"), has_audio: true, fps: Some(30.0), turned: false, hdr: false, assumed_hd: false, oblong: false, sd: false, size: None, mono: false, full: false };
            let sources = HashMap::from([("a", Source { path: dir.join(file), image: false, animated: None, offset: 0.0, info })]);
            let drawn = draw(&spec, &sources, &HashSet::new(), &dir, None, None, None).unwrap();
            std::fs::write(dir.join("graph.txt"), drawn.graph.join(";")).unwrap();
            let mut args: Vec<String> = ["-y", "-v", "error"].map(String::from).to_vec();
            args.extend(drawn.inputs);
            args.extend(["-/filter_complex", "graph.txt"].map(String::from));
            if output == "video" {
                args.extend(["-map", "[outv]", "-f", "null", "-"].map(String::from));
            }
            args.extend(["-map".into(), format!("[{}]", drawn.sound.unwrap()), "-ac".into(), "1".into(), "-f".into(), "f32le".into(), "out.raw".into()]);
            run_bundled("ffmpeg", &args, &dir);
            std::fs::read(dir.join("out.raw")).unwrap().chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect()
        };
        for file in ["s.m4a", "s.mp3"] {
            let whole = heard(file, "audio", &[0.0, 7.0]);
            let cut = heard(file, "audio", &[0.0, 0.31, 1.5, 2.333, 5.001, 7.0]);
            let off = whole.iter().zip(&cut).fold(0f32, |most, (a, b)| most.max((a - b).abs()));
            println!("{file}: {} samples, cut {}; most off {off}", whole.len(), cut.len());
            assert!(whole.len() == 7 * 48000 && cut.len() == whole.len() && off < 0.001, "{file}: {off}");
        }
        for output in ["audio", "video"] {
            let late = heard("late.mp4", output, &[0.0, 3.0]);
            let begins = late.iter().position(|s| s.abs() > 0.01).unwrap() as f64 / 48000.0;
            println!("late sound, {output}: begins at {begins:.3} s, lasts {:.3} s", late.len() as f64 / 48000.0);
            assert!((begins - 0.4).abs() < 0.03 && late.len() == 3 * 48000, "{output}: {begins}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A recording that saves no frames while nothing moves, cut in such a stretch: the frame before the cut shows until the
    /// next one comes, forwards and backwards, right to the clip's end, and the sound stays where it was.
    /// `cargo test --lib cut_where_a_recording -- --ignored --nocapture`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn a_cut_where_a_recording_holds_still_keeps_picture_and_sound_together() {
        let dir = std::env::temp_dir().join(format!("craftora-still-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let args = |line: &str| -> Vec<String> { line.split(' ').map(String::from).collect() };
        // Ten frames a second, each a little brighter, none between 2 and 4.5 s; a tone from 5 s on.
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i color=black:s=64x36:r=10:d=8,format=yuv420p,geq=lum='40+2*N':cb=128:cr=128,select='not(between(t,2.05,4.45))' -f lavfi -i sine=f=440:sample_rate=48000:d=8,volume=0:enable='lt(t,5)' -fps_mode passthrough -pix_fmt yuv420p -c:v libx264 -qp 1 -c:a aac still.mp4"), &dir);
        // The file's frame (tenths of a second) showing `u` seconds into the clip.
        let shows = |file: f64| if (2.0..4.5).contains(&file) { 20.0 } else { (file * 10.0 + 1e-6).floor() };
        let info = ProbeInfo { has_video: true, has_audio: true, fps: Some(7.0), turned: false, hdr: false, assumed_hd: false, oblong: false, sd: false, size: Some((64, 36)), mono: true, full: false };
        let sources = HashMap::from([("a", Source { path: dir.join("still.mp4"), image: false, animated: None, offset: 0.0, info })]);
        // Into the stretch, all in it, out of it, backwards, sped up.
        for (from, to, how, speed) in [(3.0, 6.0, "", 1.0), (2.6, 4.1, "", 1.0), (1.0, 3.5, "", 1.0), (0.0, 3.5, "", 1.0), (3.0, 6.0, r#","reverse":true"#, 1.0), (3.0, 7.0, r#","speed":2"#, 2.0)] {
            let spec: RenderSpec = serde_json::from_str(&format!(
                r#"{{"id":"t","media":[],"clips":[{{"role":"video","mediaId":"a","start":0,"in":{from},"out":{to}{how}}}],"width":64,"height":36,"fps":30,"output":"video","container":"mp4","fileName":"x"}}"#
            ))
            .unwrap();
            let drawn = draw(&spec, &sources, &HashSet::new(), &dir, None, None, None).unwrap();
            std::fs::write(dir.join("graph.txt"), drawn.graph.join(";")).unwrap();
            let mut pass = args("-y -v error");
            pass.extend(drawn.inputs);
            pass.extend(args(&format!("-/filter_complex graph.txt -map [outv] -f rawvideo out.yuv -map [{}] -ac 1 -f f32le out.raw", drawn.sound.unwrap())));
            run_bundled("ffmpeg", &pass, &dir);
            let picture = std::fs::read(dir.join("out.yuv")).unwrap();
            let frames: Vec<f64> = picture.chunks_exact(64 * 36 * 3 / 2).map(|f| (f[..64 * 36].iter().map(|&v| f64::from(v)).sum::<f64>() / 2304.0 - 40.0) / 2.0).collect();
            let seconds = (to - from) / speed;
            assert_eq!(frames.len(), (seconds * 30.0f64).round() as usize, "{from}-{to}{how}");
            for (n, frame) in frames.iter().enumerate() {
                let u = n as f64 / 30.0 * speed;
                // Within an output frame either way (backwards, a frame shows until the one before it in the file).
                let near = [-0.034, 0.0, 0.034].map(|d| shows((if how.contains("reverse") { to - u - 0.001 } else { from + u } + d).clamp(from, to - 0.001)));
                assert!(near.iter().any(|w| (w - frame).abs() < 0.6), "{from}-{to}{how} frame {n}: {frame:.1}, not {near:?}");
            }
            if from < 5.0 && to > 5.0 {
                let sound: Vec<f32> = std::fs::read(dir.join("out.raw")).unwrap().chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
                let loud = |s: &f32| s.abs() > 0.02;
                let (heard, wanted) = if how.contains("reverse") { (sound.iter().rposition(loud).unwrap(), to - 5.0) } else { (sound.iter().position(loud).unwrap(), (5.0 - from) / speed) };
                eprintln!("{from}-{to}{how}: the tone {:.1} ms from its place", (heard as f64 / 48000.0 - wanted) * 1000.0);
                assert!((heard as f64 / 48000.0 - wanted).abs() < 0.02, "{from}-{to}{how}");
            }
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn turns_only_long_reversed_clips_around_in_pieces() {
        let info = ProbeInfo { has_video: true, has_audio: true, fps: Some(30.0), turned: false, hdr: false, assumed_hd: false, oblong: false, sd: false, size: Some((1920, 1080)), mono: false, full: false };
        let sources = HashMap::from([("a", Source { path: "a.mp4".into(), image: false, animated: None, offset: 0.0, info })]);
        let clip = |start: f64, out: f64, how: &str| format!(r#"{{"role":"video","mediaId":"a","start":{start},"in":0,"out":{out},{how}}}"#);
        let spec: RenderSpec = serde_json::from_str(&format!(
            r#"{{"id":"t","media":[],"clips":[{},{},{},{}],"width":1920,"height":1080,"fps":30,"output":"video","container":"mp4","fileName":"x"}}"#,
            clip(0.0, 60.0, r#""reverse":false"#), clip(60.0, 5.0, r#""reverse":true"#), clip(65.0, 5.0, r#""reverse":true"#), clip(70.0, 60.0, r#""reverse":true"#)
        ))
        .unwrap();
        // 5 s take 467 MB: both short ones fit in a quarter of 8 GB, one in a quarter of 3 GB.
        assert_eq!(too_long_to_turn(&spec, &sources, Some(8_000_000_000)), [3]);
        assert_eq!(too_long_to_turn(&spec, &sources, Some(3_000_000_000)), [2, 3]);
        // 60 s in pieces of 97 frames, the end first, none left out.
        let (runs, list) = turned_runs(&spec.clips[3], &sources["a"], 0.0, 3, 30, TURN_BYTES);
        assert_eq!(runs.len(), 19);
        let seconds: f64 = list.lines().filter_map(|l| l.strip_prefix("duration ")?.parse::<f64>().ok()).sum();
        assert!((seconds - 60.0).abs() < 1e-3);
    }

    /// A reversed clip turned around in pieces first (`turned_runs`) shows the very frames of one turned around in the
    /// export, of any kind of file. `cargo test --lib reversed_in_pieces -- --ignored --nocapture`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn reversed_in_pieces_as_in_one_go() {
        let dir = std::env::temp_dir().join(format!("craftora-turned-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let args = |line: &str| -> Vec<String> { line.split(' ').map(String::from).collect() };
        let make = |file: &str, rate: &str, how: &str| run_bundled("ffmpeg", &args(&format!("-y -v error -f lavfi -i testsrc2=s=320x180:r={rate}:d=9 {how} {file}")), &dir);
        let x264 = "-c:v libx264 -preset veryfast -pix_fmt yuv420p";
        make("plain.mp4", "30", x264);
        make("ntsc.mkv", "30000/1001", x264);
        make("sixty.mkv", "60", x264);
        make("full.mp4", "25", "-vf scale=out_range=full,format=yuvj420p -c:v libx264 -color_range pc");
        make("skips.mp4", "30", &format!("-vf select='not(between(t,2.05,4.45))+eq(n,90)' -fps_mode passthrough {x264}"));
        make("oblong.mp4", "25", &format!("-vf setsar=16/11 {x264}"));
        make("sd.mp4", "25", &format!("-vf setparams=colorspace=smpte170m:color_primaries=smpte170m:color_trc=smpte170m {x264}"));
        make("hdr.mp4", "30", "-vf setparams=colorspace=bt2020nc:color_primaries=bt2020:color_trc=arib-std-b67,format=yuv420p10le -c:v libx265 -x265-params log-level=none");
        make("rgb.mkv", "30", "-c:v libx264rgb -preset veryfast");
        run_bundled("ffmpeg", &args("-y -v error -display_rotation 90 -i plain.mp4 -c copy side.mp4"), &dir);
        let mut wrong = Vec::new();
        for (file, fps, info) in [
            ("plain.mp4", 30.0, ""), ("ntsc.mkv", 29.97, ""), ("sixty.mkv", 60.0, ""), ("full.mp4", 25.0, "full"), ("rgb.mkv", 30.0, ""), ("skips.mp4", 22.0, ""),
            ("oblong.mp4", 25.0, "oblong"), ("sd.mp4", 25.0, "sd"), ("hdr.mp4", 30.0, "hdr"), ("side.mp4", 30.0, "turned"),
        ] {
            let info = ProbeInfo { has_video: true, has_audio: false, fps: Some(fps), turned: info == "turned", hdr: info == "hdr", assumed_hd: false, oblong: info == "oblong", sd: info == "sd", size: Some((320, 180)), mono: false, full: info == "full" };
            let sources = HashMap::from([("a", Source { path: dir.join(file), image: false, animated: None, offset: 0.0, info })]);
            for (from, to, how) in [(0.0, 9.0, ""), (1.234, 7.77, r#","speed":1.5,"crop":[0.1,0,0,0.2],"mirror":true"#), (2.6, 8.9, r#","speed":0.7,"effect":"motion-blur""#)] {
                let spec: RenderSpec = serde_json::from_str(&format!(
                    r#"{{"id":"t","media":[],"clips":[{{"role":"video","mediaId":"a","reverse":true,"start":0.5,"in":{from},"out":{to}{how}}}],"width":320,"height":180,"fps":30,"output":"video","container":"mp4","fileName":"x"}}"#
                ))
                .unwrap();
                let told = run_bundled("ffmpeg", &first_frame_args(&spec.clips[0], &sources["a"]), &dir);
                let start = first_moment(&spec.clips[0], &sources["a"], &told);
                let (runs, list) = turned_runs(&spec.clips[0], &sources["a"], start, 0, 30, 1.0);
                assert!(runs.len() > 2, "{file}");
                for run in &runs {
                    run_bundled("ffmpeg", run, &dir);
                }
                std::fs::write(dir.join("smooth-0.txt"), list).unwrap();
                let [one, pieces] = [HashSet::new(), HashSet::from([0])].map(|ready| {
                    let drawn = draw(&spec, &sources, &ready, &dir, None, None, None).unwrap();
                    std::fs::write(dir.join("graph.txt"), drawn.graph.join(";")).unwrap();
                    let mut pass = args("-y -v error");
                    pass.extend(drawn.inputs);
                    pass.extend(args("-/filter_complex graph.txt -map [outv] -f rawvideo out.yuv"));
                    run_bundled("ffmpeg", &pass, &dir);
                    std::fs::read(dir.join("out.yuv")).unwrap()
                });
                let frame = 320 * 180 * 3 / 2;
                let other: Vec<(usize, u8)> = one.chunks(frame).zip(pieces.chunks(frame)).enumerate().filter(|(_, (a, b))| a != b)
                    .map(|(n, (a, b))| (n, a.iter().zip(b.iter()).map(|(a, b)| a.abs_diff(*b)).max().unwrap_or(0))).collect();
                eprintln!("{file} {from}-{to}{how}: {} runs, {} and {} frames, other: {other:?}", runs.len(), one.len() / frame, pieces.len() / frame);
                if one.len() != pieces.len() || !other.is_empty() {
                    wrong.push(format!("{file} {from}-{to}{how}"));
                }
            }
        }
        assert!(wrong.is_empty(), "{wrong:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A speed curve as FFmpeg runs it: the picture and the sound both last exactly the curve's length (model.ts
    /// `clipLength`), the sound keeping its pitch. `cargo test --lib follows_a_speed_curve -- --ignored --nocapture`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn follows_a_speed_curve() {
        let dir = std::env::temp_dir().join(format!("craftora-curve-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // 4 s of the file: steady 1x for the first half, then up to 2x; then Bullet's fast-slow-fast.
        for curve in ["[[0,1],[0.5,1],[1,2]]", "[[0,3],[0.42,0.2],[0.58,0.2],[1,3]]"] {
            let clip: ClipSpec = serde_json::from_str(&format!(r#"{{"role":"video","start":0,"in":0,"out":4,"curve":{curve}}}"#)).unwrap();
            let graph = format!("[0:v]setpts=PTS-STARTPTS{},fps=30[v];[1:a]asetpts=PTS-STARTPTS{}[a]", clip.retime(), clip.tempo(0));
            #[rustfmt::skip]
            let args = ["-y", "-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x240:r=30:d=4", "-f", "lavfi", "-i", "sine=frequency=440:duration=4:sample_rate=48000",
                "-filter_complex", &graph, "-map", "[v]", "-map", "[a]", "-c:v", "libx264", "-c:a", "pcm_s16le", "out.mkv"];
            run_bundled("ffmpeg", &args.map(String::from), &dir);
            let probe = |stream: &str| -> f64 {
                let args = ["-v", "error", "-select_streams", stream, "-show_entries", "packet=pts_time,duration_time", "-of", "csv=p=0", "out.mkv"];
                let text = run_bundled("ffprobe", &args.map(String::from), &dir);
                text.lines().filter_map(|l| { let mut f = l.split(','); Some(f.next()?.parse::<f64>().ok()? + f.next()?.parse::<f64>().unwrap_or(0.0)) }).fold(0.0, f64::max)
            };
            let (picture, sound) = (probe("v:0"), probe("a:0"));
            println!("{curve}: length {:.3} s, picture {picture:.3} s, sound {sound:.3} s", clip.length());
            assert!((picture - clip.length()).abs() < 0.05 && (sound - clip.length()).abs() < 0.05, "{curve}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// The sound of a speed curve stays within a frame (33 ms) of its picture (19 of 20 moments), also where it's slow: the sound is a tone
    /// that rises 300 Hz each second of the file, so its pitch tells which moment of the file is heard.
    /// `cargo test --lib a_curves_sound -- --ignored --nocapture`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn a_curves_sound_stays_with_its_picture() {
        let dir = std::env::temp_dir().join(format!("craftora-curve-sound-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        for curve in ["[[0,1],[0.35,1],[0.5,0.25],[0.65,1],[1,1]]", "[[0,3],[0.42,0.2],[0.58,0.2],[1,3]]", "[[0,0.3],[0.3,0.3],[0.6,8],[1,1]]", "[[0,0.2],[0.4,0.5],[1,6]]"] {
            let clip: ClipSpec = serde_json::from_str(&format!(r#"{{"role":"video","start":0,"in":0,"out":6,"curve":{curve}}}"#)).unwrap();
            let args = ["-y", "-v", "error", "-f", "lavfi", "-i", "aevalsrc='0.5*sin(2*PI*(400*t+150*t*t))':d=6:s=48000", "-af", &clip.tempo(0)[1..], "-f", "f32le", "out.raw"];
            run_bundled("ffmpeg", &args.map(String::from), &dir);
            let s: Vec<f64> = std::fs::read(dir.join("out.raw")).unwrap().chunks_exact(4).map(|b| f64::from(f32::from_le_bytes(b.try_into().unwrap()))).collect();
            assert!((s.len() as f64 / 48000.0 - clip.length()).abs() < 0.1, "{curve}: {} s", s.len() as f64 / 48000.0);
            // When each pitch is heard (20 rises through zero give one) against when its moment of the file is due; the
            // middle one of each tenth of a second, as the pitch wavers where two stretched pieces meet.
            let rises: Vec<f64> = (1..s.len()).filter(|&n| s[n - 1] < 0.0 && s[n] >= 0.0).map(|n| (n as f64 - s[n] / (s[n] - s[n - 1])) / 48000.0).collect();
            let due = |file: f64| -> f64 { clip.curve_pieces().map(|(a, b, s0, s1)| if file <= a { 0.0 } else { super::curve_seconds(a, b, s0, s1, file.min(b)) }).sum() };
            let mut tenths = vec![Vec::new(); s.len() / 4800 + 1];
            for w in rises.windows(21) {
                let heard = (w[0] + w[20]) / 2.0;
                tenths[(heard * 10.0) as usize].push(heard - due((20.0 / (w[20] - w[0]) - 400.0) / 300.0));
            }
            tenths.retain(|t| !t.is_empty());
            let off: Vec<f64> = tenths.iter_mut().map(|t| { t.sort_by(f64::total_cmp); t[t.len() / 2] }).collect();
            let far = off.iter().filter(|o| o.abs() > 0.034).count();
            println!("{curve}: the sound is off by {:.0} to {:.0} ms, over a frame in {far} of {} tenths of a second", off.iter().copied().fold(f64::MAX, f64::min) * 1000.0, off.iter().copied().fold(f64::MIN, f64::max) * 1000.0, off.len());
            assert!(far * 20 < off.len(), "{curve}: {off:.3?}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Lower while someone talks as FFmpeg runs it: a steady tone at full, lowered and halfway-back gain where the
    /// points say (model.ts `duckGain`), also under a long talk. `cargo test --lib lowers_the_sound -- --ignored --nocapture`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn lowers_the_sound_while_someone_talks() {
        let dir = std::env::temp_dir().join(format!("craftora-duck-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // A steady tone `seconds` long lowered as the export does it; its loudness between two times.
        let lowered = |clip: &str, seconds: u32| {
            let clip: ClipSpec = serde_json::from_str(clip).unwrap();
            let graph = format!("[0:a]asetpts=PTS-STARTPTS{}[a]", clip.sound_edits(0));
            let tone = format!("sine=frequency=440:duration={seconds}:sample_rate=48000");
            let args = ["-y", "-v", "error", "-f", "lavfi", "-i", &tone, "-filter_complex", &graph, "-map", "[a]", "-f", "f32le", "out.raw"];
            run_bundled("ffmpeg", &args.map(String::from), &dir);
            let s: Vec<f32> = std::fs::read(dir.join("out.raw")).unwrap().chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
            move |from: f64, to: f64| (s[(from * 48000.0) as usize..(to * 48000.0) as usize].iter().map(|v| f64::from(*v).powi(2)).sum::<f64>() / ((to - from) * 48000.0)).sqrt()
        };
        let rms = lowered(r#"{"role":"audio","start":0,"in":0,"out":3,"duck":[[0.75,1],[1,0.25],[2,0.25],[2.6,1]]}"#, 3);
        let full = rms(0.1, 0.6);
        let gains = [rms(1.2, 1.8) / full, rms(2.28, 2.32) / full, rms(2.7, 2.95) / full];
        println!("gains {gains:?}");
        assert!((gains[0] - 0.25).abs() < 0.01 && (gains[1] - 0.625).abs() < 0.05 && (gains[2] - 1.0).abs() < 0.01, "{gains:?}");
        // 60 talk stretches (240 points): more than FFmpeg takes as one long sum (it gives up past ~96 parts).
        let points: Vec<String> = (0..60)
            .flat_map(|i| {
                let a = 1.0 + 2.0 * f64::from(i);
                [(a - 0.25, 1.0), (a, 0.25), (a + 0.7, 0.25), (a + 1.3, 1.0)]
            })
            .map(|(t, gain)| format!("[{t},{gain}]"))
            .collect();
        let rms = lowered(&format!(r#"{{"role":"audio","start":0,"in":0,"out":121,"duck":[{}]}}"#, points.join(",")), 121);
        let full = rms(0.1, 0.6);
        let gains = [rms(119.1, 119.6) / full, rms(119.98, 120.02) / full, rms(120.35, 120.7) / full];
        println!("long talk gains {gains:?}");
        assert!((gains[0] - 0.25).abs() < 0.01 && (gains[1] - 0.625).abs() < 0.05 && (gains[2] - 1.0).abs() < 0.01, "{gains:?}");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A timeline too long for one run, exported in parts, matches the one-pass export: as many frames and the same
    /// picture. `cargo test --lib long_timeline -- --ignored --nocapture`; `CRAFTORA_CLIPS=600` for a long one (parts
    /// only: one pass can't open that many).
    #[test]
    #[ignore = "exports with FFmpeg for a minute or more"]
    fn exports_a_long_timeline_in_parts_like_one_pass() {
        parts_like_one_pass(std::env::var("CRAFTORA_CLIPS").ok().and_then(|v| v.parse().ok()).unwrap_or(96), false);
    }

    /// The same in HDR (60 clips: 2 parts): the joined parts keep HDR10's tags (`hvc1`, PQ, BT.2020).
    /// `cargo test --lib hdr_in_parts -- --ignored --nocapture`.
    #[test]
    #[ignore = "exports with FFmpeg for a minute or more"]
    fn exports_hdr_in_parts_like_one_pass() {
        parts_like_one_pass(60, true);
    }

    fn parts_like_one_pass(n: usize, hdr: bool) {
        let dir = std::env::temp_dir().join(format!("craftora-parts-{}-{hdr}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let args = |line: &str| -> Vec<String> { line.split(' ').map(String::from).collect() };
        if hdr {
            // An HLG video, as a phone films it (exports_hdr_videos_as_hdr10's recipe).
            run_bundled("ffmpeg", &args("-y -v error -f lavfi -i testsrc2=s=1920x1080:r=30:d=20 -f lavfi -i sine=f=440:d=20 -vf format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709,zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt2020,zscale=t=arib-std-b67:m=bt2020nc:r=tv:npl=203,format=yuv420p10le -c:v libx265 -preset ultrafast -x265-params log-level=error -color_primaries bt2020 -color_trc arib-std-b67 -colorspace bt2020nc -c:a aac -shortest clip.mp4"), &dir);
        } else {
            run_bundled("ffmpeg", &args("-y -v error -f lavfi -i testsrc2=s=1920x1080:r=30:d=20 -f lavfi -i sine=f=440:d=20 -c:v libx264 -preset veryfast -pix_fmt yuv420p -c:a aac -shortest clip.mp4"), &dir);
        }
        // Half-second clips from all over the file, a crossfade into every 4th, and a caption over every 3 clips.
        let mut clips: Vec<String> = (0..n)
            .map(|i| {
                let (start, from) = (i as f64 * 0.5, (i as f64 * 1.37) % 18.0);
                let fade = if i % 4 == 1 { r#","transitionIn":0.2"# } else { "" };
                format!(r#"{{"role":"video","layer":{},"mediaId":"a","start":{start},"in":{from},"out":{}{fade}}}"#, i % 2, from + 0.5)
            })
            .collect();
        clips.extend((0..n / 3).map(|i| format!(r##"{{"role":"text","layer":5,"start":{},"in":0,"out":1.5,"text":"Line {i}","color":"#ffffff"}}"##, i as f64 * 1.5)));
        let spec: RenderSpec = serde_json::from_str(&format!(
            r#"{{"id":"t","media":[],"clips":[{}],"width":1920,"height":1080,"fps":30,"output":"video","container":"mp4","fileName":"x","hdr":{hdr}}}"#,
            clips.join(",")
        ))
        .unwrap();
        let source = Source { path: dir.join("clip.mp4"), image: false, animated: None, offset: 0.0, info: ProbeInfo { has_video: true, has_audio: true, fps: Some(30.0), turned: false, hdr, assumed_hd: false, oblong: false, sd: false, size: None, mono: false, full: false } };
        let sources = HashMap::from([("a", source)]);
        let none = HashSet::new();
        let total = spec.clips.iter().map(ClipSpec::end).fold(0.0, f64::max);

        let clock = std::time::Instant::now();
        let cut = parts(&input_spans(&spec, &sources, &none, None, false), 30, export_frames(total, 30)).unwrap();
        let mut sound = false;
        for (j, &part) in cut.iter().enumerate() {
            let (part_args, has_sound) = part_args(&spec, draw(&spec, &sources, &none, &dir, None, Some(part), None).unwrap(), &dir, j, Encoder::Software).unwrap();
            sound = has_sound;
            run_bundled("ffmpeg", &part_args, &dir);
        }
        run_bundled("ffmpeg", &join_args(&spec, cut.len(), sound, &dir, &dir.join("parts.mp4"), total).unwrap(), &dir);
        eprintln!("{n} clips in {} parts: {:.1} s", cut.len(), clock.elapsed().as_secs_f64());
        let count = |file: &str| run_bundled("ffprobe", &args(&format!("-v error -count_frames -show_entries stream=codec_type,nb_read_frames,duration -of csv=p=0 {file}")), &dir);
        let counted = count("parts.mp4");
        eprintln!("parts: {counted}");
        assert!(counted.contains(&format!("video,{total:.6},{}", export_frames(total, 30))) || counted.contains(&format!(",{}", export_frames(total, 30))), "{counted}");
        if hdr {
            let tags = run_bundled("ffprobe", &args("-v error -select_streams v:0 -show_entries stream=codec_name,codec_tag_string,profile,pix_fmt,color_transfer,color_primaries,color_space -of csv=p=0 parts.mp4"), &dir);
            eprintln!("joined HDR parts: {}", tags.trim());
            assert_eq!(tags.trim(), "hevc,Main 10,hvc1,yuv420p10le,bt2020nc,smpte2084,bt2020");
        }

        if n <= 96 {
            let clock = std::time::Instant::now();
            let one = draw(&spec, &sources, &none, &dir, None, None, None).unwrap();
            std::fs::write(dir.join("graph.txt"), one.graph.join(";")).unwrap();
            let mut pass: Vec<String> = args("-y -v error");
            pass.extend(one.inputs);
            pass.extend(args("-/filter_complex graph.txt -map [outv]"));
            pass.extend(if hdr { video_codec(&spec, Encoder::Software) } else { Encoder::Software.args(super::Quality::Fast) });
            pass.extend(args(&format!("-r 30 -map [{}] -c:a aac -b:a 192k -t {} one.mp4", one.sound.unwrap(), secs(total))));
            run_bundled("ffmpeg", &pass, &dir);
            eprintln!("one pass: {:.1} s; {}", clock.elapsed().as_secs_f64(), count("one.mp4"));
            // Frame by frame: one frame out of place (testsrc2 moves every frame) would be far below the rest.
            run_bundled("ffmpeg", &args("-i one.mp4 -i parts.mp4 -lavfi [0:v][1:v]psnr=stats_file=psnr.txt -f null -"), &dir);
            let db: Vec<f64> = std::fs::read_to_string(dir.join("psnr.txt"))
                .unwrap()
                .lines()
                .filter_map(|l| l.split("psnr_avg:").nth(1)?.split_whitespace().next()?.parse().ok())
                .collect();
            let (low, at) = db.iter().enumerate().map(|(k, &v)| (v, k)).fold((f64::INFINITY, 0), |a, b| if b.0 < a.0 { b } else { a });
            eprintln!("parts against one pass: {} frames, lowest {low:.1} dB at frame {at}; cuts {cut:?}", db.len());
            assert!(db.len() == 720.max(export_frames(total, 30) as usize) && low > 30.0);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn works_out_text_colours_as_ffmpeg_raises_pictures_to_hdr() {
        // FFmpeg's own answers (SDR_TO_PQ's zscale steps on a plain colour, 16-bit): white 37992, red 34838 21383 14381.
        assert_eq!(pq_colour("ffffff"), "0x949494");
        assert_eq!(pq_colour("ff0000"), "0x885338");
        assert_eq!(pq_colour("000000"), "0x000000");
    }

    /// An HDR export keeps an HDR video HDR: HDR10 HEVC, marked PQ and BT.2020, and with an ordinary video, a wipe,
    /// see-through and a glowing text on it, it looks like the ordinary export once turned back (`HDR_TO_SDR`).
    /// `cargo test --lib hdr_videos -- --ignored --nocapture`.
    #[test]
    #[ignore = "exports with FFmpeg for about half a minute"]
    fn exports_hdr_videos_as_hdr10() {
        let dir = std::env::temp_dir().join(format!("craftora-hdr-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let args = |line: &str| -> Vec<String> { line.split(' ').map(String::from).collect() };
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i testsrc2=s=1920x1080:r=30:d=4 -vf format=yuv420p,setparams=color_primaries=bt709:color_trc=bt709:colorspace=bt709,zscale=t=linear:npl=203,format=gbrpf32le,zscale=p=bt2020,zscale=t=arib-std-b67:m=bt2020nc:r=tv:npl=203,format=yuv420p10le -c:v libx265 -x265-params log-level=error -color_primaries bt2020 -color_trc arib-std-b67 -colorspace bt2020nc hlg.mp4"), &dir);
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i testsrc2=s=1920x1080:r=30:d=4 -c:v libx264 -pix_fmt yuv420p sdr.mp4"), &dir);
        let clips = [
            r#"{"role":"video","layer":0,"mediaId":"h","start":0,"in":0,"out":3}"#,
            r#"{"role":"video","layer":1,"mediaId":"s","start":1.5,"in":0,"out":2,"opacity":0.8,"transitionIn":0.5,"transitionInKind":"wipe-up"}"#,
            r##"{"role":"text","layer":5,"start":0,"in":0,"out":3.5,"text":"Hello","size":0.12,"x":0.5,"y":0.8,"color":"#ff2d78","edge":"outline","glow":0.3,"glowColor":"#00e5ff"}"##,
        ];
        let spec = |hdr: bool| -> RenderSpec {
            serde_json::from_str(&format!(
                r#"{{"id":"t","media":[],"clips":[{}],"width":1920,"height":1080,"fps":30,"output":"video","container":"mp4","fileName":"x","hdr":{hdr}}}"#,
                clips.join(",")
            ))
            .unwrap()
        };
        let source = |file: &str, hdr: bool| Source { path: dir.join(file), image: false, animated: None, offset: 0.0, info: ProbeInfo { has_video: true, has_audio: false, fps: Some(30.0), turned: false, hdr, assumed_hd: false, oblong: false, sd: false, size: None, mono: false, full: false } };
        let sources = HashMap::from([("h", source("hlg.mp4", true)), ("s", source("sdr.mp4", false))]);
        for (hdr, file) in [(true, "hdr.mp4"), (false, "plain.mp4")] {
            let spec = spec(hdr);
            let drawing = draw(&spec, &sources, &HashSet::new(), &dir, None, None, None).unwrap();
            std::fs::write(dir.join("graph.txt"), drawing.graph.join(";")).unwrap();
            let mut pass: Vec<String> = args("-y -v error");
            pass.extend(drawing.inputs);
            pass.extend(args("-/filter_complex graph.txt -map [outv]"));
            pass.extend(video_codec(&spec, Encoder::Software));
            pass.extend(args(&format!("-r 30 -t 3.5 {file}")));
            run_bundled("ffmpeg", &pass, &dir);
        }
        let tags = run_bundled("ffprobe", &args("-v error -show_entries stream=codec_name,codec_tag_string,profile,pix_fmt,color_transfer,color_primaries,color_space -of csv=p=0 hdr.mp4"), &dir);
        assert_eq!(tags.trim(), "hevc,Main 10,hvc1,yuv420p10le,bt2020nc,smpte2084,bt2020");
        let compare = format!("-i plain.mp4 -i hdr.mp4 -lavfi [1:v]{HDR_TO_SDR},format=yuv420p[h];[0:v][h]psnr=stats_file=psnr.txt -f null -");
        run_bundled("ffmpeg", &args(&compare), &dir);
        let db: Vec<f64> = std::fs::read_to_string(dir.join("psnr.txt"))
            .unwrap()
            .lines()
            .filter_map(|l| l.split("psnr_avg:").nth(1)?.split_whitespace().next()?.parse().ok())
            .collect();
        let low = |frames: &[f64]| frames.iter().copied().fold(f64::INFINITY, f64::min);
        eprintln!("HDR turned back against the ordinary export: {} frames, HDR video {:.1} dB, all {:.1} dB", db.len(), low(&db[..45]), low(&db));
        // As closely as the encoding and the way back allow (measured 36.0 dB, and 30.5 with the see-through clip, from 1.5 s).
        assert!(db.len() == 105 && low(&db[..45]) > 34.0 && low(&db) > 29.0);
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Colours come through an export as they are: an SD video's greys exactly, and in an HDR export (turned back) an ordinary
    /// clip laid or blended over an HDR one as in the ordinary export, at 50% as at 100%.
    /// `cargo test --lib colours_come_through -- --ignored --nocapture`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn colours_come_through_as_they_are() {
        let dir = std::env::temp_dir().join(format!("craftora-colours-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let args = |line: &str| -> Vec<String> { line.split(' ').map(String::from).collect() };
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i color=black:s=320x240:r=30:d=1,format=yuv420p,lutyuv=y=222:u=128:v=128 -c:v libx264 -qp 1 -colorspace smpte170m sd.mp4"), &dir);
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i color=black:s=320x240:r=30:d=1,format=yuv420p,lutyuv=y=181:u=116:v=138 -c:v libx264 -qp 1 -colorspace bt709 light.mp4"), &dir);
        run_bundled("ffmpeg", &args(&format!("-y -v error -f lavfi -i color=black:s=320x240:r=30:d=1,format=yuv420p,lutyuv=y=71:u=138:v=122,{SDR_TO_PQ},format=yuv420p10le -c:v ffv1 -color_primaries bt2020 -color_trc smpte2084 -colorspace bt2020nc dark.mkv")), &dir);
        let source = |file: &str, hdr: bool, sd: bool| Source { path: dir.join(file), image: false, animated: None, offset: 0.0, info: ProbeInfo { has_video: true, has_audio: false, fps: Some(30.0), turned: false, hdr, assumed_hd: false, oblong: false, sd, size: Some((320, 240)), mono: false, full: false } };
        let sources = HashMap::from([("sd", source("sd.mp4", false, true)), ("light", source("light.mp4", false, false)), ("dark", source("dark.mkv", true, false))]);
        // The colour (0-255) in the middle of frame 8, in a folder of its own: these run side by side.
        let colour = |name: &str, clips: &str, hdr: bool| -> [i32; 3] {
            let dir = dir.join(format!("{name}-{hdr}"));
            std::fs::create_dir_all(&dir).unwrap();
            let spec: RenderSpec = serde_json::from_str(&format!(r#"{{"id":"t","media":[],"clips":[{clips}],"width":640,"height":480,"fps":30,"output":"video","container":"mp4","fileName":"x","hdr":{hdr}}}"#)).unwrap();
            let drawing = draw(&spec, &sources, &HashSet::new(), &dir, None, None, None).unwrap();
            let back = if hdr { format!("{HDR_TO_SDR},") } else { String::new() };
            std::fs::write(dir.join("graph.txt"), format!("{};[outv]{back}trim=start_frame=8:end_frame=9,scale=in_color_matrix=bt709:in_range=tv,format=rgb24[out]", drawing.graph.join(";"))).unwrap();
            let pass = [args("-y -v error"), drawing.inputs, args("-/filter_complex graph.txt -map [out] -f rawvideo out.raw")].concat();
            run_bundled("ffmpeg", &pass, &dir);
            let at = 3 * (240 * 640 + 320);
            let raw = std::fs::read(dir.join("out.raw")).unwrap();
            [0, 1, 2].map(|k| i32::from(raw[at + k]))
        };
        let clip = |id: &str, layer: u32, more: &str| format!(r#"{{"role":"video","layer":{layer},"mediaId":"{id}","start":0,"in":0,"out":0.5{more}}}"#);
        assert!(colour("sd", &clip("sd", 0, ""), false).iter().all(|v| (v - 240).abs() <= 1));
        let modes = ["", "darken", "multiply", "color-burn", "lighten", "screen", "color-dodge", "plus-lighter", "overlay", "soft-light", "hard-light", "difference", "exclusion"];
        let mut cases: Vec<(String, String)> = Vec::new();
        for mode in modes {
            let blend = if mode.is_empty() { String::new() } else { format!(r#","blend":"{mode}""#) };
            for more in [r#","opacity":0.5"#, ""] {
                cases.push((format!("{mode}{}", if more.is_empty() { " 100%" } else { " 50%" }).trim().to_string(), format!("{},{}", clip("dark", 0, ""), clip("light", 1, &format!("{blend}{more}")))));
            }
        }
        // Keyframed, half of it gone by frame 8; over something of its own; an HDR clip over an ordinary one; a circle.
        cases.push(("keys".into(), format!("{},{}", clip("dark", 0, ""), clip("light", 1, r#","keys":{"opacity":[[0,1],[0.5333,0]]}"#))));
        cases.push(("behind".into(), format!("{},{}", clip("dark", 0, ""), clip("light", 1, r##","opacity":0.5,"behind":{"kind":"color","color":"#3366cc"}"##))));
        cases.push(("hdr on top".into(), format!("{},{}", clip("light", 0, ""), clip("dark", 1, r#","opacity":0.5"#))));
        let off = std::sync::Mutex::new(Vec::new());
        // Four at a time.
        std::thread::scope(|on| {
            for part in 0..4 {
                let (cases, colour, off) = (&cases, &colour, &off);
                on.spawn(move || {
                    for (name, clips) in cases.iter().skip(part).step_by(4) {
                        let (plain, hdr) = (colour(name, clips, false), colour(name, clips, true));
                        // Not exact: the sums are made in HDR's wider colours (BT.2020), which a dodge makes the most of
                        // (9 off), and `HDR_TO_SDR` rolls off what's near white. Mixed as PQ, half of these were 7-52 off.
                        let near = (0..3).all(|k| (plain[k] - hdr[k]).abs() <= if plain[k] >= 225 { 16 } else { 10 });
                        eprintln!("{name}: ordinary {plain:?}, HDR {hdr:?}{}", if near { "" } else { "  <- off" });
                        if !near {
                            off.lock().unwrap().push(name.clone());
                        }
                    }
                });
            }
        });
        let _ = std::fs::remove_dir_all(&dir);
        let off = off.into_inner().unwrap();
        assert!(off.is_empty(), "off: {off:?}");
    }

    /// An effect (or a see-through or blended clip) late in a long video: the frames before it aren't kept in memory till it
    /// comes, every frame is there once and in order, and only the block's own frames change.
    /// `cargo test --lib late_blocks -- --ignored --nocapture`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn late_blocks_keep_no_frames_waiting() {
        let dir = std::env::temp_dir().join(format!("craftora-late-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let args = |line: &str| -> Vec<String> { line.split(' ').map(String::from).collect() };
        // Grey, a little brighter each frame, so each frame can be told apart; the top one is plain.
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i color=black:s=1280x720:r=30:d=6,format=yuv420p,geq=lum='40+N':cb=128:cr=128 -c:v libx264 -preset ultrafast -qp 1 -colorspace bt709 under.mp4"), &dir);
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i color=black:s=1280x720:r=30:d=6,format=yuv420p,lutyuv=y=200 -c:v libx264 -preset ultrafast -qp 1 -colorspace bt709 top.mp4"), &dir);
        let source = |file: &str| Source { path: dir.join(file), image: false, animated: None, offset: 0.0, info: ProbeInfo { has_video: true, has_audio: false, fps: Some(30.0), turned: false, hdr: false, assumed_hd: false, oblong: false, sd: false, size: Some((1280, 720)), mono: false, full: false } };
        let sources = HashMap::from([("u", source("under.mp4")), ("t", source("top.mp4"))]);
        // Each frame's average brightness, and the most memory taken (KB).
        let export = |more: &str| -> (Vec<u8>, u64) {
            let spec: RenderSpec = serde_json::from_str(&format!(r#"{{"id":"t","media":[],"clips":[{{"role":"video","layer":0,"mediaId":"u","start":0,"in":0,"out":6}}{more}],"width":1280,"height":720,"fps":30,"output":"video","container":"mp4","fileName":"x"}}"#)).unwrap();
            let drawing = draw(&spec, &sources, &HashSet::new(), &dir, None, None, None).unwrap();
            std::fs::write(dir.join("graph.txt"), format!("{};[outv]extractplanes=y,scale=1:1:flags=area[out]", drawing.graph.join(";"))).unwrap();
            let pass = [args("-y -v info -nostats -benchmark"), drawing.inputs, args("-/filter_complex graph.txt -map [out] -fps_mode passthrough -f rawvideo out.raw")].concat();
            let said = run_bundled("ffmpeg", &pass, &dir);
            let kb = said.split("maxrss=").nth(1).and_then(|s| s.split("KiB").next()).unwrap().parse().unwrap();
            (std::fs::read(dir.join("out.raw")).unwrap(), kb)
        };
        let (plain, rest) = export("");
        assert_eq!(plain.len(), 180);
        for (name, from, to, block) in [
            ("vignette", 5.0, 5.5, r#","effect":"vignette""#),
            ("vignette from the start", 0.0, 0.5, r#","effect":"vignette""#),
            ("vignette to the end", 5.5, 6.0, r#","effect":"vignette""#),
            ("vignette all along", 0.0, 6.0, r#","effect":"vignette""#),
            ("tear", 5.0, 5.5, r#","effect":"tear""#),
            ("multiply", 5.0, 5.5, r#","blend":"multiply","mediaId":"t""#),
        ] {
            let role = if block.contains("mediaId") { "video" } else { "effect" };
            let one = |block: &str| export(&format!(r#",{{"role":"{role}","layer":3,"start":{from},"in":0,"out":{}{block}}}"#, to - from));
            let (frames, kb) = one(block);
            // Another video takes memory of its own: against the same one laid as it is.
            let rest = if role == "video" { one(r#","mediaId":"t""#).1 } else { rest };
            eprintln!("{name}: {} MB more than without it", kb.saturating_sub(rest) / 1024);
            assert_eq!(frames.len(), 180, "{name}");
            let (first, last) = ((from * 30.0) as usize, (to * 30.0) as usize);
            for (n, (now, was)) in frames.iter().zip(&plain).enumerate() {
                assert!((now != was) == (first..last).contains(&n) || name == "tear", "{name}, frame {n}: {was} -> {now}");
            }
            assert!(kb < rest + 150 * 1024, "{name}: {} MB more", (kb - rest) / 1024);
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// Two loud sounds at once stay under full loudness, in a whole export and in one joined from parts; one alone comes
    /// through as it is. `cargo test --lib loud_sounds -- --ignored`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn loud_sounds_together_are_turned_down() {
        let dir = std::env::temp_dir().join(format!("craftora-loud-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let args = |line: &str| -> Vec<String> { line.split(' ').map(String::from).collect() };
        for (name, hz) in [("a", 220), ("b", 331)] {
            run_bundled("ffmpeg", &args(&format!("-y -v error -f lavfi -i aevalsrc=0.9*sin(2*PI*{hz}*t)|0.9*sin(2*PI*{hz}*t):s=48000:d=3 -c:a pcm_f32le {name}.wav")), &dir);
        }
        let source = |file: &str| Source { path: dir.join(file), image: false, animated: None, offset: 0.0, info: ProbeInfo { has_video: false, has_audio: true, fps: None, turned: false, hdr: false, assumed_hd: false, oblong: false, sd: false, size: None, mono: false, full: false } };
        let sources = HashMap::from([("a", source("a.wav")), ("b", source("b.wav"))]);
        let one = |id: &str| format!(r#"{{"role":"audio","mediaId":"{id}","start":0,"in":0,"out":3}}"#);
        let loudest = |clips: String, in_parts: bool| -> f32 {
            let spec: RenderSpec = serde_json::from_str(&format!(r#"{{"id":"t","media":[],"clips":[{clips}],"width":640,"height":360,"fps":30,"output":"audio","container":"wav","fileName":"x"}}"#)).unwrap();
            let sound = |part| draw(&spec, &sources, &HashSet::new(), &dir, None, part, None).unwrap();
            if in_parts {
                for (j, part) in [(0, 45), (45, 90)].into_iter().enumerate() {
                    run_bundled("ffmpeg", &part_args(&spec, sound(Some(part)), &dir, j, Encoder::Software).unwrap().0, &dir);
                }
                run_bundled("ffmpeg", &join_args(&spec, 2, true, &dir, &dir.join("out.wav"), 3.0).unwrap(), &dir);
                run_bundled("ffmpeg", &args("-y -v error -i out.wav -f f32le out.raw"), &dir);
            } else {
                let drawn = sound(None);
                std::fs::write(dir.join("graph.txt"), drawn.graph.join(";")).unwrap();
                run_bundled("ffmpeg", &[args("-y -v error"), drawn.inputs, args(&format!("-/filter_complex graph.txt -map [{}] -f f32le out.raw", drawn.sound.unwrap()))].concat(), &dir);
            }
            let heard: Vec<f32> = std::fs::read(dir.join("out.raw")).unwrap().chunks_exact(4).map(|b| f32::from_le_bytes(b.try_into().unwrap())).collect();
            assert_eq!(heard.len(), 3 * 48000 * 2);
            // Cut off at the top, many samples in a row are at the very top.
            let flat = heard.chunks_exact(2).map(|s| s[0]).collect::<Vec<_>>().windows(4).filter(|w| w.iter().all(|v| v.abs() > 0.9999)).count();
            assert_eq!(flat, 0, "cut off");
            heard.iter().fold(0.0, |most, v| most.max(v.abs()))
        };
        for in_parts in [false, true] {
            let (both, alone) = (loudest(format!("{},{}", one("a"), one("b")), in_parts), loudest(one("a"), in_parts));
            eprintln!("in parts {in_parts}: both {both:.4}, one alone {alone:.4}");
            assert!(both <= 1.0 && both > 0.9, "{both}");
            assert!((alone - 0.9).abs() < 0.001, "{alone}");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// A GIF's own few frames a second (`gif_frames`) show every effect and transition as the video has it at that moment,
    /// and the finished GIF looks like them. `cargo test --lib gifs_look -- --ignored --nocapture`.
    #[test]
    #[ignore = "exports with FFmpeg for about 30 seconds"]
    fn gifs_look_like_the_video() {
        let dir = std::env::temp_dir().join(format!("craftora-gif-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let args = |line: &str| -> Vec<String> { line.split(' ').map(String::from).collect() };
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i testsrc2=s=480x270:r=30:d=45,format=yuv420p,hue=s=0.7,gblur=sigma=2 -c:v libx264 -preset ultrafast -crf 12 -colorspace bt709 a.mp4"), &dir);
        let source = Source { path: dir.join("a.mp4"), image: false, animated: None, offset: 0.0, info: ProbeInfo { has_video: true, has_audio: false, fps: Some(30.0), turned: false, hdr: false, assumed_hd: false, oblong: false, sd: false, size: Some((480, 270)), mono: false, full: false } };
        let sources = HashMap::from([("a", source)]);
        let effects = "flash blur mirror zoom-in zoom-out punch shake zoom-blur heartbeat swing spin-in slide-in bounce lens-distort motion-blur bars vignette strobe rgb-split grain pixelate kaleidoscope glitch tear vhs light-leak film-burn rainbow old-film bokeh neon bw-flash blink soft-glow duotone halftone";
        let transitions = "crossfade dip flash fade-white dissolve blur squeeze slide slide-right slide-up slide-down zoom wipe spin";
        // One a second: the effects as blocks, the transitions between clips.
        let blocks: Vec<(String, String)> = effects
            .split(' ')
            .enumerate()
            .map(|(n, id)| (id.to_string(), format!(r#"{{"role":"effect","layer":1,"start":{n},"in":0,"out":1,"effect":"{id}"}}"#)))
            .collect();
        let cuts: Vec<(String, String)> = transitions
            .split(' ')
            .enumerate()
            .map(|(n, id)| (id.to_string(), format!(r#"{{"role":"video","layer":{n},"mediaId":"a","start":{n},"in":{},"out":{},"transitionIn":0.6,"transitionInKind":"{id}"}}"#, 40 - 2 * n, 42 - 2 * n)))
            .collect();
        std::thread::scope(|threads| {
            for (what, under, all) in [("effects", r#"{"role":"video","layer":0,"mediaId":"a","start":0,"in":0,"out":36},"#, &blocks), ("transitions", "", &cuts)] {
                let (dir, sources) = (dir.join(what), &sources);
                threads.spawn(move || {
                    std::fs::create_dir_all(&dir).unwrap();
                    let clips: Vec<&str> = all.iter().map(|c| c.1.as_str()).collect();
                    let video: RenderSpec = serde_json::from_str(&format!(
                        r#"{{"id":"t","media":[],"clips":[{under}{}],"width":480,"height":270,"fps":30,"output":"video","container":"gif","fileName":"x","gifWidth":720}}"#,
                        clips.join(",")
                    ))
                    .unwrap();
                    let small = super::gif_frames(&video);
                    let plain = RenderSpec { gif_width: None, ..video };
                    for (name, spec) in [("plain", &plain), ("video", &small)] {
                        let drawing = draw(spec, sources, &HashSet::new(), &dir, None, None, None).unwrap();
                        std::fs::write(dir.join("graph.txt"), drawing.graph.join(";")).unwrap();
                        let pass = [args("-y -v error"), drawing.inputs, args("-/filter_complex graph.txt -map [outv]"), video_codec(&small, Encoder::Software), args(&format!("-r {} {name}.mkv", spec.fps))].concat();
                        run_bundled("ffmpeg", &pass, &dir);
                    }
                    for pass in gif_args(&dir.join("out.gif")) {
                        run_bundled("ffmpeg", &pass, &dir);
                    }
                    let soft = "format=gbrp,gblur=1.5";
                    let compare = format!("-i plain.mkv -i video.mkv -i out.gif -lavfi [0:v]select='not(mod(n,2))',settb=1/15,setpts=N,{soft}[a];[1:v]settb=1/15,setpts=N,{soft},split[b][c];[2:v]settb=1/15,setpts=N,{soft}[d];[a][b]psnr=stats_file=frames.txt;[c][d]psnr=stats_file=gif.txt -f null -");
                    run_bundled("ffmpeg", &args(&compare), &dir);
                    let db = |file: &str| -> Vec<f64> {
                        let lines = std::fs::read_to_string(dir.join(file)).unwrap();
                        lines.lines().map(|l| l.split("psnr_avg:").nth(1).unwrap().split(' ').next().unwrap().parse::<f64>().unwrap().min(99.0)).collect()
                    };
                    let (frames, gif) = (db("frames.txt"), db("gif.txt"));
                    assert!(gif.len() >= all.len() * 15, "{} frames", gif.len());
                    for (n, (id, _)) in all.iter().enumerate() {
                        let worst = |db: &[f64]| db[n * 15..(n + 1) * 15].iter().copied().fold(99.0, f64::min);
                        let (drawn, as_gif) = (worst(&frames), worst(&gif));
                        eprintln!("{what} {id}: drawn {drawn:.1} dB, as a GIF {as_gif:.1} dB");
                        // FFmpeg starts a fade on a whole frame, up to one of the GIF's late; a trail is only as even as its frames.
                        let least = match id.as_str() {
                            "dip" | "flash" | "fade-white" => 0.0,
                            "motion-blur" | "bars" => 36.0,
                            _ => 42.0,
                        };
                        assert!(drawn > least, "{id}: {drawn:.1} dB");
                    }
                    // 36 effects share 256 colours here.
                    let usual = gif.iter().sum::<f64>() / gif.len() as f64;
                    eprintln!("{what}: usually {usual:.1} dB");
                    assert!(usual > 28.0, "{usual:.1} dB");
                });
            }
        });
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_snapshot_starts_where_the_clip_has_played_to() {
        let clip = |json: &str| serde_json::from_str::<ClipSpec>(&format!(r#"{{"role":"video","start":2,"in":1,"out":9,{json}}}"#)).unwrap();
        // The whole clip plays the whole of its part, whatever its speed does on the way.
        for c in [clip(r#""speed":2"#), clip(r#""curve":[[0,1],[0.4,4],[0.6,0.5],[1,0.5]]"#)] {
            assert!((c.played(c.length()) - 8.0).abs() < 1e-6 && c.played(0.0).abs() < 1e-9);
            // `played` undoes `curve_seconds`: halfway through the timeline and back.
            let half = c.played(c.length() / 2.0);
            let back: f64 = if c.curve.is_empty() { half / c.speed } else { c.curve_pieces().map(|(a, b, s0, s1)| if half <= a { 0.0 } else { super::curve_seconds(a, b, s0, s1, half.min(b)) }).sum() };
            assert!((back - c.length() / 2.0).abs() < 1e-6);
        }
        // Two frames before the moment; from the start while its transition in still runs.
        let c = clip(r#""transitionIn":1"#);
        assert_eq!((c.skipped(2.5, 30), c.skipped(3.05, 30), c.skipped(5.0, 30)), (0, 0, 88));
    }

    /// Snapshots all over a busy timeline (speeds, a curve, reverse, slow motion, keyframes, a mask, a blend, transitions,
    /// effects, animated and glowing text) are the pictures the export has there, and take about as long late as early.
    /// `cargo test --lib snapshots_match -- --ignored --nocapture`.
    #[test]
    #[ignore = "exports with FFmpeg for about 20 seconds"]
    fn snapshots_match_the_exported_frames() {
        let dir = std::env::temp_dir().join(format!("craftora-snap-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let args = |line: &str| -> Vec<String> { line.split(' ').map(String::from).collect() };
        // Keyframes 8 s apart, as x264 leaves them; moving bars with a clock, so a frame out of place shows.
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i testsrc2=s=640x360:r=30:d=40 -c:v libx264 -preset veryfast -pix_fmt yuv420p clip.mp4"), &dir);
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i testsrc2=s=300x400:r=1:d=1 -frames:v 1 photo.png"), &dir);
        let clips = [
            r#"{"role":"video","layer":0,"mediaId":"a","start":0,"in":2,"out":26,"speed":1.5}"#,
            r#"{"role":"video","layer":1,"mediaId":"a","start":0,"in":5,"out":17,"curve":[[0,1],[0.4,4],[0.6,0.5],[1,2]],"size":0.3,"x":0.02,"y":0.05,"effect":"shake","look":[["saturate",0.3]],"transitionOut":0.6,"transitionOutKind":"zoom"}"#,
            r#"{"role":"video","layer":2,"mediaId":"a","start":0,"in":3,"out":15,"reverse":true,"size":0.3,"x":0.5,"y":0.05,"rotate":90,"effect":"motion-blur"}"#,
            r#"{"role":"video","layer":3,"mediaId":"p","start":1,"in":0,"out":14,"size":0.4,"x":0.98,"y":0.1,"keys":{"angle":[[0,0],[12,300]],"size":[[0,0.5],[6,1],[13,0.4]],"opacity":[[0,1],[10,0.2]],"x":[[2,1],[9,0.3]]}}"#,
            r#"{"role":"video","layer":4,"mediaId":"a","start":2,"in":20,"out":32,"size":0.35,"x":0.02,"y":0.95,"mirror":true,"effect":"tear","shapeMask":{"kind":"heart","x":0.5,"y":0.5,"w":0.8,"h":0.8,"angle":10,"soft":0.05,"round":0,"invert":false},"transitionIn":0.8,"transitionInKind":"wipe"}"#,
            r#"{"role":"video","layer":5,"mediaId":"a","start":4,"in":1,"out":11,"size":0.35,"x":0.98,"y":0.95,"blend":"screen","effect":"light-leak","crop":[0.1,0,0.1,0],"fadeIn":1,"fadeOut":2,"angle":12}"#,
            r##"{"role":"text","layer":6,"start":1,"in":0,"out":14,"text":"Hello there","size":0.1,"x":0.5,"y":0.5,"color":"#ffee00","edge":"outline","glow":0.3,"glowColor":"#00e5ff","motion":{"scale":[[0,0.2],[0.5,1]],"dy":[],"alpha":[[0,0],[0.5,1],[12,1],[13,0.3]],"typing":[]}}"##,
            r#"{"role":"effect","layer":7,"start":3,"in":0,"out":5,"effect":"zoom-in"}"#,
            r#"{"role":"effect","layer":7,"start":9,"in":0,"out":5,"effect":"glitch"}"#,
            r#"{"role":"effect","layer":7,"start":6,"in":0,"out":3,"look":[["saturate",0.2]]}"#,
            r#"{"role":"effect","layer":8,"start":11,"in":0,"out":4,"effect":"film-burn"}"#,
            r#"{"role":"effect","layer":8,"start":5,"in":0,"out":2,"effect":"motion-blur"}"#,
            r#"{"role":"effect","layer":8,"start":7,"in":0,"out":2,"effect":"tear"}"#,
        ];
        let spec: RenderSpec = serde_json::from_str(&format!(
            r#"{{"id":"t","media":[],"clips":[{}],"width":640,"height":360,"fps":30,"output":"video","container":"mp4","fileName":"x"}}"#,
            clips.join(",")
        ))
        .unwrap();
        let source = |file: &str, image: bool| Source { path: dir.join(file), image, animated: None, offset: 0.0, info: ProbeInfo { has_video: true, has_audio: false, fps: Some(30.0), turned: false, hdr: false, assumed_hd: false, oblong: false, sd: false, size: Some(if image { (300, 400) } else { (640, 360) }), mono: false, full: false } };
        let sources = HashMap::from([("a", source("clip.mp4", false)), ("p", source("photo.png", true))]);
        let whole = draw(&spec, &sources, &HashSet::new(), &dir, None, None, None).unwrap();
        std::fs::write(dir.join("whole.txt"), whole.graph.join(";")).unwrap();
        let mut pass = args("-y -v error");
        pass.extend(whole.inputs);
        pass.extend(args("-/filter_complex whole.txt -map [outv] -c:v ffv1 -r 30 -t 16 whole.mkv"));
        let clock = std::time::Instant::now();
        run_bundled("ffmpeg", &pass, &dir);
        eprintln!("the export: {:.1} s", clock.elapsed().as_secs_f64());
        let mut worst = f64::INFINITY;
        for frame in [0u64, 7, 31, 44, 65, 100, 128, 170, 201, 239, 260, 299, 333, 371, 402, 415, 455, 479] {
            let clock = std::time::Instant::now();
            let drawing = draw(&spec, &sources, &HashSet::new(), &dir, None, None, Some(frame as f64 / 30.0 + 0.001)).unwrap();
            run_bundled("ffmpeg", &snapshot_args(drawing, &dir).unwrap(), &dir);
            let took = clock.elapsed().as_secs_f64();
            let compare = format!("-i whole.mkv -i snapshot.png -lavfi [0:v]trim=start_frame={frame}:end_frame={},setpts=PTS-STARTPTS,format=gbrp[a];[1:v]format=gbrp[b];[a][b]psnr=stats_file=psnr.txt -f null -", frame + 1);
            run_bundled("ffmpeg", &args(&compare), &dir);
            let db = std::fs::read_to_string(dir.join("psnr.txt")).unwrap().split("psnr_avg:").nth(1).unwrap().split_whitespace().next().unwrap().parse::<f64>().unwrap_or(f64::INFINITY);
            eprintln!("frame {frame}: {db:.1} dB, {took:.2} s");
            let _ = std::fs::copy(dir.join("snapshot.png"), dir.join(format!("snapshot-{frame}.png")));
            worst = worst.min(db);
        }
        assert!(worst > 34.0, "{worst:.1} dB");
        let _ = std::fs::remove_dir_all(&dir);
    }

    /// On its own 25 a second, a turning text showed every sixth frame twice.
    #[test]
    fn a_drawn_picture_runs_at_the_outputs_frame_rate() {
        let dir = std::env::temp_dir().join(format!("craftora-shape-clock-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let spec: RenderSpec = serde_json::from_str(
            r#"{"id":"t","media":[],"clips":[{"role":"shape","layer":0,"start":1,"in":0,"out":2,"picture":"data:image/png;base64,iVBORw0KGgo=","reference":[300,100],"motion":{"loop":{"period":1,"turn":[[0,0],[1,360]]}}}],"width":640,"height":360,"fps":30,"output":"video","container":"mp4","fileName":"x"}"#,
        )
        .unwrap();
        let (sources, none) = (HashMap::new(), HashSet::new());
        let drawing = draw(&spec, &sources, &none, &dir, None, None, None).unwrap();
        std::fs::remove_dir_all(&dir).unwrap();
        let graph = drawing.graph.join(";");
        assert!(graph.contains("loop=loop=60:size=1:start=0,settb=1/30,setpts=N,"), "{graph}");
    }

    #[test]
    fn draws_what_is_behind_a_clip_and_fades_the_two_together() {
        let work = std::env::temp_dir();
        let spec = |clip: &str| -> RenderSpec {
            serde_json::from_str(&format!(r#"{{"id":"t","media":[{{"id":"p","local":true,"src":"p.png","image":true}},{{"id":"v","local":true,"src":"v.mp4"}}],"clips":[{{"role":"video","mediaId":"v","start":1,"in":0,"out":2{clip}}}],"width":1080,"height":1920,"fps":30,"output":"video","container":"mp4","fileName":"x"}}"#)).unwrap()
        };
        let source = |image: bool| Source { path: "x".into(), image, animated: None, offset: 0.0, info: ProbeInfo { has_video: true, has_audio: false, fps: Some(30.0), turned: false, hdr: false, assumed_hd: false, oblong: false, sd: false, size: Some((640, 360)), mono: false, full: false } };
        let sources = HashMap::from([("v", source(false)), ("p", source(true))]);
        let graph = |clip: &str| {
            let spec = spec(clip);
            let drawing = draw(&spec, &sources, &HashSet::new(), &work, None, None, None).unwrap();
            // The parts of a long timeline are cut by how many files each clip opens.
            assert_eq!(drawing.inputs.iter().filter(|a| *a == "-i").count(), input_spans(&spec, &sources, &HashSet::new(), None, false)[0].2);
            assert!(gpu_picture(&spec, &drawing.input_of, 3.0).is_none());
            drawing.graph
        };
        // Nothing behind: one overlay, as before.
        assert_eq!(graph("").len(), 4);
        // Masked: a transition moves the picture inside the mask, not the mask with it.
        let masked = graph(r#","transitionIn":0.5,"transitionInKind":"zoom","shapeMask":{"kind":"circle","x":0.5,"y":0.5,"w":0.6,"h":0.6,"angle":0,"soft":0,"round":0,"invert":false}"#);
        assert!(masked[1].find("perspective=").unwrap() < masked[1].find("alphaextract").unwrap(), "{}", masked[1]);
        // Blurred: 5% of 240 px at 100, from the clip's own picture before it's sized; the fade is on the two together.
        let blur = graph(r#","size":0.5,"fadeIn":0.5,"opacity":0.5,"look":[["saturate",0.3]],"behind":{"kind":"blur","amount":50}"#);
        assert!(blur[1].contains(",split[c0a][c0b];[c0a]scale=w='max(2,2*round(min(540.00,960.00*iw/ih)/2))':") && !blur[1].contains("fade=") && !blur[1].contains("aa=0.500"), "{}", blur[1]);
        assert!(blur[2].starts_with("[c0b]fps=30:start_time=0,tpad=stop=-1:stop_mode=clone,trim=end_frame=60,scale=w=240:h=426:force_original_aspect_ratio=increase,crop=240:426,setsar=1,colorchannelmixer="), "{}", blur[2]);
        assert!(blur[2].contains(",pad=iw+36:ih+36:18:18,fillborders=18:18:18:18,gblur=sigma=6.000:steps=4,crop=iw-36:ih-36,scale=1080:1920,"), "{}", blur[2]);
        assert!(blur[3].starts_with("[b0][v0]overlay=") && blur[3].ends_with("enable='between(t,0.000,2.000)'[g0]"));
        assert_eq!(blur[4], "[g0]format=yuva420p,fade=t=in:st=0.000:d=0.500:alpha=1,format=rgba,colorchannelmixer=aa=0.500,setpts=round(PTS+1.000000/TB)[o0]");
        assert_eq!(blur[5], "[base][o0]overlay=x='2*ceil((0)/2-0.5)':y='2*ceil((0)/2-0.5)':eof_action=pass:repeatlast=0:enable='between(t,0.9833,2.9833)'[p0]");
        // An animation's own fade stays on the clip, keyframed opacity goes on the two: each its own commands.
        let both = graph(r##","behind":{"kind":"color","color":"#3366cc"},"motion":{"alpha":[[0,0],[1,1]]},"keys":{"opacity":[[0,1],[2,0]]}"##).join(";");
        assert!(both.contains("sendcmd=f=alpha0.cmd,colorchannelmixer@a0=aa=0.000") && both.contains("sendcmd=f=alpha0b.cmd,colorchannelmixer@a0b=aa=1.000"), "{both}");
        assert!(graph(r##","behind":{"kind":"color","color":"#3366cc"}"##)[2].starts_with("color=0x3366cc:s=1080x1920:r=30:d=2.000,"));
        assert!(graph(r#","behind":{"kind":"picture","mediaId":"p"}"#)[2].starts_with("[1:v]trim=end_frame=1,scale=w=1080:h=1920:force_original_aspect_ratio=increase,"));
        // Smooth slow-mo's in-between frames are made at the clip's size: what's behind comes from the file itself.
        let smooth = draw(&spec(r#","speed":0.5,"smooth":true,"behind":{"kind":"blur","amount":100}"#), &sources, &HashSet::from([0]), &work, None, None, None).unwrap().graph;
        assert_eq!(smooth[1], "[0:v]trim=start=-0.001000:end=1.999000,setpts=PTS-STARTPTS,setpts=PTS/0.5000[c0b]");
        assert!(smooth[2].starts_with("[1:v]setpts=PTS-STARTPTS,fps=30:start_time=0,") && smooth[3].contains("[c0b]fps=30:start_time=0,"));
        // They go into the filter graph.
        let valid = |clip: &str| {
            let spec = spec(clip);
            spec.clips[0].behind.as_ref().unwrap().valid(&spec.media)
        };
        assert!(valid(r#","behind":{"kind":"blur","amount":100}"#) && valid(r##","behind":{"kind":"color","color":"#3366cc"}"##) && valid(r#","behind":{"kind":"picture","mediaId":"p"}"#));
        assert!(!valid(r#","behind":{"kind":"blur","amount":101}"#) && !valid(r##","behind":{"kind":"color","color":"#3366c;"}"##));
        // A video can't be the picture, nor can media the spec doesn't have.
        assert!(!valid(r#","behind":{"kind":"picture","mediaId":"v"}"#) && !valid(r#","behind":{"kind":"picture","mediaId":"q"}"#));
    }

    /// Pictures land where the preview puts them: an 854 × 480 one fills a 1080p frame, a crop shows nothing of what it cut
    /// off, a see-through one, blurred behind itself, fades into black, and stretched pixels come out square. `cargo test --lib pictures_land -- --ignored`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn pictures_land_where_the_preview_puts_them() {
        let dir = std::env::temp_dir().join(format!("craftora-land-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let args = |line: &str| -> Vec<String> { line.split(' ').map(String::from).collect() };
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i color=white:s=854x480:r=30:d=1 -c:v libx264 -pix_fmt yuv420p wide.mp4"), &dir);
        // White with a black band 145 px high on top, to be cut off.
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i color=white:s=1280x720:r=30:d=1,drawbox=h=145:c=black:t=fill -c:v libx264 -qp 1 -pix_fmt yuv420p band.mp4"), &dir);
        // White, seen through more and more towards the left.
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i color=white:s=320x180,format=rgba,geq=r=255:g=255:b=255:a=255*X/W -frames:v 1 fades.png"), &dir);
        let grey = |file: &str, size: (u32, u32), clip: &str| -> Vec<u8> {
            let image = file.ends_with("png");
            let info = ProbeInfo { has_video: true, has_audio: false, fps: Some(30.0), turned: false, hdr: false, assumed_hd: false, oblong: file.starts_with("tv"), sd: false, size: Some(size), mono: false, full: false };
            let sources = HashMap::from([("a", Source { path: dir.join(file), image, animated: None, offset: 0.0, info })]);
            let spec: RenderSpec = serde_json::from_str(&format!(
                r#"{{"id":"t","media":[],"clips":[{{"role":"video","mediaId":"a","x":0.5,"y":0.5,"start":0,"in":0,"out":0.5{clip}}}],"width":1920,"height":1080,"fps":30,"output":"video","container":"mp4","fileName":"x"}}"#
            ))
            .unwrap();
            let drawing = draw(&spec, &sources, &HashSet::new(), &dir, None, None, None).unwrap();
            std::fs::write(dir.join("graph.txt"), drawing.graph.join(";")).unwrap();
            let pass = [args("-y -v error"), drawing.inputs, args("-/filter_complex graph.txt -map [outv] -frames:v 1 -pix_fmt gray -f rawvideo out.raw")].concat();
            run_bundled("ffmpeg", &pass, &dir);
            std::fs::read(dir.join("out.raw")).unwrap()
        };
        let at = |raw: &[u8], x: usize, y: usize| raw[y * 1920 + x];
        let wide = grey("wide.mp4", (854, 480), "");
        assert!(at(&wide, 960, 0) > 200 && at(&wide, 960, 1079) > 200, "a line along the frame: {} {}", at(&wide, 960, 0), at(&wide, 960, 1079));
        let band = grey("band.mp4", (1280, 720), &format!(r#","fill":true,"crop":[0,{:.6},0,0]"#, 145.0 / 720.0));
        assert!(at(&band, 960, 0) > 200, "what was cut off shows: {}", at(&band, 960, 0));
        // The clip itself is small, in the middle: the blurred one is as see-through as it is.
        let fades = grey("fades.png", (320, 180), r#","size":0.1,"behind":{"kind":"blur","amount":10}"#);
        assert!((90..150).contains(&at(&fades, 960, 60)) && at(&fades, 200, 60) < 60, "{} {}", at(&fades, 960, 60), at(&fades, 200, 60));
        // TV pictures, with a black square in the middle as they're shown: stored too narrow (Europe), or too low (America).
        for (file, make, size, side) in [
            ("tv576.mp4", "color=white:s=720x576:r=30:d=1,drawbox=x=315:y=224:w=90:h=128:c=black:t=fill,setsar=64/45", (1024, 576), 240),
            ("tv480.mp4", "color=white:s=720x480:r=30:d=1,drawbox=x=306:y=192:w=108:h=96:c=black:t=fill,setsar=8/9", (720, 540), 216),
        ] {
            run_bundled("ffmpeg", &args(&format!("-y -v error -f lavfi -i {make} -c:v libx264 -qp 1 -pix_fmt yuv420p {file}")), &dir);
            for (clip, scale) in [
                ("", 1.0),
                (r#","size":0.5,"behind":{"kind":"blur","amount":0}"#, 0.5),
                (r#","crop":[0.2,0,0.2,0],"size":0.5"#, 0.5),
                (r#","rotate":180,"mirror":true"#, 1.0),
                (r#","angle":90,"size":0.5"#, 0.5),
            ] {
                let picture = grey(file, size, clip);
                let dark = |line: Vec<u8>| line.iter().filter(|&&v| v < 100).count() as i32;
                // From the middle of the frame, as far as the square may reach.
                let wide = dark((760..1160).map(|x| at(&picture, x, 540)).collect());
                let high = dark((340..740).map(|y| at(&picture, 960, y)).collect());
                let side = (f64::from(side) * scale) as i32;
                assert!((wide - side).abs() <= 4 && (high - side).abs() <= 4, "{file} {clip}: {wide} x {high}, not {side}");
            }
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A clip, and a shape the page drew, moving about a pixel a frame, really exported, frame by frame where the preview has it, and sharp before and
    /// after. `cargo test --lib a_slow_move -- --ignored --nocapture`.
    #[test]
    #[ignore = "exports with FFmpeg for about 30 seconds"]
    fn a_slow_move_goes_by_parts_of_a_pixel() {
        let dir = std::env::temp_dir().join(format!("craftora-move-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let args = |line: &str| -> Vec<String> { line.split(' ').map(String::from).collect() };
        // A white square in the middle of a dark clip, and a light one (labelled: an unlabelled SD clip comes out 2 levels darker).
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i color=0x303030:s=640x360:r=30:d=4,drawbox=x=270:y=130:w=100:h=100:c=white:t=fill,format=yuv420p,setparams=colorspace=bt709:range=tv -c:v libx264 -qp 1 box.mp4"), &dir);
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i color=white:s=640x360:r=30:d=4,format=yuv420p,setparams=colorspace=bt709:range=tv -c:v libx264 -qp 1 light.mp4"), &dir);
        // The same square as the page draws a shape: in the middle of a frame that's see-through round it.
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i color=black@0:s=1920x1080,format=rgba,drawbox=x=640:y=360:w=640:h=360:c=0x303030@1:t=fill:replace=1,drawbox=x=910:y=490:w=100:h=100:c=white@1:t=fill:replace=1 -frames:v 1 box.png"), &dir);
        let png = { use base64::Engine; base64::engine::general_purpose::STANDARD.encode(std::fs::read(dir.join("box.png")).unwrap()) };
        let info = || ProbeInfo { has_video: true, has_audio: false, fps: Some(30.0), turned: false, hdr: false, assumed_hd: false, oblong: false, sd: false, size: Some((640, 360)), mono: false, full: false };
        let source = |file: &str| Source { path: dir.join(file), image: false, animated: None, offset: 0.0, info: info() };
        let sources = HashMap::from([("a", source("box.mp4")), ("l", source("light.mp4"))]);
        let frames = |clip: &str, part: Option<(u64, u64)>| -> Vec<u8> {
            let spec: RenderSpec = serde_json::from_str(&format!(r#"{{"id":"t","media":[],"clips":[{clip}],"width":1920,"height":1080,"fps":30,"output":"video","container":"mp4","fileName":"x"}}"#)).unwrap();
            let drawing = draw(&spec, &sources, &HashSet::new(), &dir, None, part, None).unwrap();
            std::fs::write(dir.join("graph.txt"), drawing.graph.join(";")).unwrap();
            run_bundled("ffmpeg", &[args("-y -v error"), drawing.inputs, args("-/filter_complex graph.txt -map [outv] -pix_fmt gray -f rawvideo out.raw")].concat(), &dir);
            std::fs::read(dir.join("out.raw")).unwrap()
        };
        // Where the square's middle is, by its brightness.
        let middle = |frame: &[u8]| {
            let (mut sum, mut across, mut down) = (0.0, 0.0, 0.0);
            for (i, v) in frame.iter().enumerate().filter(|(_, v)| **v > 60) {
                let v = f64::from(*v) - 48.0;
                (sum, across, down) = (sum + v, across + v * (i % 1920) as f64, down + v * (i / 1920) as f64);
            }
            (across / sum + 0.5, down / sum + 0.5)
        };
        const FRAME: usize = 1920 * 1080;
        // Resting for half a second, then on its way for two, slowly across and slower down. Starting between two frames.
        let keys = r#""x":[[0,0.3],[0.5,0.3],[2.5,0.35]],"y":[[0,0.4],[0.5,0.4],[2.5,0.42]]"#;
        let plain = format!(r#"{{"role":"video","mediaId":"a","layer":1,"x":0.3,"y":0.4,"size":0.3333,"start":0.517,"in":0,"out":3,"keys":{{{keys}}}}}"#);
        let sized = plain.replace("\"y\":[[0,0.4]", "\"size\":[[0,1],[3,0.98]],\"y\":[[0,0.4]");
        let turned = plain.replace("\"size\"", "\"angle\":20,\"size\"");
        let drawn = |clip: &str| clip.replace(r#""role":"video","mediaId":"a""#, &format!(r#""role":"shape","reference":[640,360],"picture":"data:image/png;base64,{png}""#));
        let shapes = [("a drawn one moved", drawn(&plain)), ("a drawn one sized too", drawn(&sized)), ("a drawn one turned", drawn(&turned))];
        for (name, clip) in [("moved", plain.clone()), ("sized too", sized), ("turned", turned)].into_iter().chain(shapes) {
            let out = frames(&clip, None);
            let first = frame_at(0.517, 30) as usize;
            let (mut worst, mut before): (f64, Option<(f64, f64)>) = (0.0, None);
            let mut steps = Vec::new();
            for n in 0..88 {
                let u = n as f64 / 30.0;
                let z = if name.ends_with("sized too") { 1.0 - 0.02 * u / 3.0 } else { 1.0 };
                let along = ((u - 0.5) / 2.0).clamp(0.0, 1.0);
                let want = ((0.3 + 0.05 * along) * (1920.0 - 640.0 * z) + 320.0 * z, (0.4 + 0.02 * along) * (1080.0 - 360.0 * z) + 180.0 * z);
                let is = middle(&out[(first + n) * FRAME..][..FRAME]);
                worst = worst.max((is.0 - want.0).abs()).max((is.1 - want.1).abs());
                if let Some(b) = before.filter(|_| (17..74).contains(&n)) {
                    steps.push((is.0 - b.0, is.1 - b.1));
                }
                before = Some(is);
            }
            let spread = |of: fn(&(f64, f64)) -> f64| steps.iter().map(of).fold(f64::MIN, f64::max) - steps.iter().map(of).fold(f64::MAX, f64::min);
            eprintln!("{name}: at most {worst:.2} px off, its steps differ by {:.2} px across and {:.2} down", spread(|s| s.0), spread(|s| s.1));
            // Resting it's on an even pixel, up to one from where it should be.
            assert!(worst < 1.2 && spread(|s| s.0) < 0.35 && spread(|s| s.1) < 0.35, "{name}");
        }
        // Before and after its move as sharp as a clip that never moves, and an export in parts draws the same.
        let whole = frames(&plain, None);
        let first = frame_at(0.517, 30) as usize;
        for (n, x, y) in [(3, 0.3, 0.4), (80, 0.35, 0.42)] {
            let still = frames(&format!(r#"{{"role":"video","mediaId":"a","layer":1,"x":{x},"y":{y},"size":0.3333,"start":0.517,"in":0,"out":3}}"#), None);
            let at = (first + n) * FRAME;
            let off: Vec<_> = whole[at..][..FRAME].iter().zip(&still[at..][..FRAME]).enumerate().filter(|(_, (a, b))| a.abs_diff(**b) >= 2).map(|(i, (a, b))| (i % 1920, i / 1920, *a, *b)).collect();
            assert!(off.is_empty(), "not sharp at {n}: {} {:?} {:?}", off.len(), &off[..3], &off[off.len() - 3..]);
        }
        let part = frames(&plain, Some((40, 70)));
        assert!(part[..FRAME * 30].iter().zip(&whole[FRAME * 40..]).all(|(a, b)| a.abs_diff(*b) < 2), "the part differs");
        // A light clip over a light one: no dark line along its edges.
        let light = plain.replace("\"a\"", "\"l\"");
        let both = frames(&format!(r#"{{"role":"video","mediaId":"l","layer":0,"x":0.5,"y":0.5,"start":0,"in":0,"out":4}},{light}"#), None);
        let darkest = both[FRAME * 32..][..FRAME * 40].iter().min().unwrap();
        assert!(*darkest > 225, "a line along the edges: {darkest}");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// A shape growing past the frame shows whole, frame by frame where the preview has it: the page draws it as large as it
    /// fits, its size keys do the rest. `cargo test --lib a_shape_grows -- --ignored --nocapture`.
    #[test]
    #[ignore = "exports with FFmpeg for a few seconds"]
    fn a_shape_grows_past_the_frame() {
        let dir = std::env::temp_dir().join(format!("craftora-grow-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        const W: usize = 320;
        const H: usize = 180;
        // A white bar as the page draws one too big for the frame: in the middle, as wide as it fits.
        let bar = image::RgbaImage::from_fn(W as u32, H as u32, |_, y| image::Rgba([255, 255, 255, if (70..110).contains(&y) { 255 } else { 0 }]));
        let mut png = std::io::Cursor::new(Vec::new());
        bar.write_to(&mut png, image::ImageFormat::Png).unwrap();
        let png = { use base64::Engine; base64::engine::general_purpose::STANDARD.encode(png.into_inner()) };
        let sources = HashMap::new();
        for (name, x, y, size, angle, own) in [
            ("grows", (0.5, 0.5), 0.5, (0.5, 3.0), (0.0, 0.0), (1.0, 0.0)),
            ("grows out of a corner", (0.0, 0.0), 1.0, (0.3, 2.0), (0.0, 0.0), (1.0, 0.0)),
            ("grows as it moves", (0.0, 1.0), 0.2, (0.5, 2.0), (0.0, 0.0), (1.0, 0.0)),
            ("grows as it turns", (0.5, 0.5), 0.5, (0.5, 3.0), (0.0, 90.0), (1.0, 0.0)),
            ("grows out of a side as it turns", (1.0, 1.0), 0.3, (0.5, 2.0), (30.0, 200.0), (1.0, 0.0)),
            ("shrinks", (0.9, 0.9), 0.5, (3.0, 0.2), (0.0, 0.0), (1.0, 0.0)),
            ("shrinks as it turns", (0.2, 0.6), 0.5, (3.0, 0.2), (0.0, 120.0), (1.0, 0.0)),
            ("grows with an animation's own size", (0.3, 0.3), 0.5, (0.5, 2.0), (0.0, 0.0), (1.5, 0.0)),
            ("grows slid aside", (0.5, 0.5), 0.5, (0.5, 3.0), (0.0, 0.0), (1.0, 0.7)),
            ("stays inside", (0.2, 0.7), 0.5, (0.3, 1.0), (0.0, 0.0), (1.0, 0.0)),
        ] {
            // Its animation's own size and slide, the same all along.
            let (grown, slid) = own;
            let motion = if own == (1.0, 0.0) { String::new() } else { format!(r#","motion":{{"scale":[[0,{grown}]],"dx":[[0,{slid}]]}}"#) };
            let turn = if angle == (0.0, 0.0) { String::new() } else { format!(r#","angle":[[0,{}],[1,{}]]"#, angle.0, angle.1) };
            let key = |(from, to): (f64, f64)| format!("[[0,{from}],[1,{to}]]");
            let clip = format!(
                r#"{{"role":"shape","start":0,"in":0,"out":1,"x":{},"y":{y},"reference":[{W},40],"picture":"data:image/png;base64,{png}","keys":{{"x":{},"size":{}{turn}}}{motion}}}"#,
                x.0, key(x), key(size)
            );
            let spec: RenderSpec = serde_json::from_str(&format!(r#"{{"id":"t","media":[],"clips":[{clip}],"width":{W},"height":{H},"fps":30,"output":"video","container":"mp4","fileName":"x"}}"#)).unwrap();
            let drawing = draw(&spec, &sources, &HashSet::new(), &dir, None, None, None).unwrap();
            std::fs::write(dir.join("graph.txt"), drawing.graph.join(";")).unwrap();
            let args = |line: &str| -> Vec<String> { line.split(' ').map(String::from).collect() };
            run_bundled("ffmpeg", &[args("-y -v error"), drawing.inputs, args("-/filter_complex graph.txt -map [outv] -pix_fmt gray -f rawvideo out.raw")].concat(), &dir);
            let raw = std::fs::read(dir.join("out.raw")).unwrap();
            assert!(raw.len() >= 30 * W * H, "{name}: {} frames", raw.len() / (W * H));
            // Pixels inside the preview's box that aren't white, and outside it that aren't black: past the soft edge a picture
            // drawn three times as big has.
            let (mut cut, mut over) = (0, 0);
            for (i, v) in raw[..30 * W * H].iter().enumerate() {
                let u = (i / (W * H)) as f64 / 30.0;
                let at = |(from, to): (f64, f64)| from + (to - from) * u;
                let (w, h) = (W as f64 * at(size), 40.0 * at(size));
                let (dx, dy) = ((i % W) as f64 + 0.5 - at(x) * (W as f64 - w) - w / 2.0 - slid * W as f64, (i % (W * H) / W) as f64 + 0.5 - y * (H as f64 - h) - h / 2.0);
                let (sin, cos) = at(angle).to_radians().sin_cos();
                let past = ((dx * cos + dy * sin).abs() - w * grown / 2.0).max((dy * cos - dx * sin).abs() - h * grown / 2.0);
                cut += i32::from(past < -4.0 && *v < 200);
                over += i32::from(past > 4.0 && *v > 50);
            }
            eprintln!("{name}: {cut} pixels cut off, {over} where it shouldn't be");
            assert!(cut + over == 0, "{name}: {cut} pixels cut off, {over} where it shouldn't be");
        }
        std::fs::remove_dir_all(&dir).unwrap();
    }

    /// What's behind a clip, really exported: as long as the clip, in step with it, full to the frame's edges, faded with
    /// it, and the same in a snapshot. `cargo test --lib fills_the_bars -- --ignored --nocapture`.
    #[test]
    #[ignore = "exports with FFmpeg for about 20 seconds"]
    fn fills_the_bars_behind_a_clip() {
        let dir = std::env::temp_dir().join(format!("craftora-bars-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let args = |line: &str| -> Vec<String> { line.split(' ').map(String::from).collect() };
        // One grey a frame, so a frame out of step shows (labelled: an unlabelled SD clip itself comes out 2 levels
        // darker); bars with a clock; plain green on the track below.
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i color=black:s=64x36:r=30:d=8,format=gray,geq=lum='60+5*mod(N,30)',scale=640:360,format=yuv420p,setparams=colorspace=bt709:range=tv -c:v libx264 -qp 4 steps.mp4"), &dir);
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i testsrc2=s=640x360:r=30:d=8 -c:v libx264 -qp 10 -pix_fmt yuv420p clip.mp4"), &dir);
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i color=0x00c000:s=360x640:r=30:d=16,format=yuv420p -c:v libx264 below.mp4"), &dir);
        run_bundled("ffmpeg", &args("-y -v error -f lavfi -i color=0xcc8844:s=300x200,drawbox=w=100:c=0x4488cc:t=fill -frames:v 1 photo.png"), &dir);
        let clips = [
            r#"{"role":"video","layer":0,"mediaId":"g","start":0,"in":0,"out":16}"#,
            // Starts between two frames, sped up, then the same backwards.
            r#"{"role":"video","layer":1,"x":0.5,"y":0.5,"mediaId":"s","start":0.517,"in":1,"out":4,"speed":1.5,"behind":{"kind":"blur","amount":10}}"#,
            r#"{"role":"video","layer":1,"x":0.5,"y":0.5,"mediaId":"s","start":3,"in":1,"out":3,"reverse":true,"size":0.6,"behind":{"kind":"blur","amount":100}}"#,
            r##"{"role":"video","layer":1,"x":0.5,"y":0.5,"mediaId":"v","start":6,"in":1,"out":3,"size":0.6,"angle":20,"behind":{"kind":"color","color":"#3366cc"}}"##,
            // A crossfade between two that have something behind them, then a slide.
            r#"{"role":"video","layer":1,"x":0.5,"y":0.5,"mediaId":"v","start":8,"in":1,"out":3.6,"transitionOut":0.6,"transitionOutKind":"crossfade","behind":{"kind":"picture","mediaId":"p"}}"#,
            r#"{"role":"video","layer":1,"x":0.5,"y":0.5,"mediaId":"v","start":10,"in":3,"out":5.6,"look":[["saturate",0.2]],"transitionIn":0.6,"transitionInKind":"crossfade","transitionOut":0.6,"transitionOutKind":"slide","behind":{"kind":"blur","amount":50}}"#,
            r#"{"role":"video","layer":1,"x":0.5,"y":0.5,"mediaId":"p","start":12,"in":0,"out":3,"transitionIn":0.6,"transitionInKind":"slide","fadeOut":1,"keys":{"size":[[0,0.3],[2,1]],"opacity":[[0,1],[1,1],[2,0.5]]},"behind":{"kind":"blur","amount":50}}"#,
        ];
        let spec: RenderSpec = serde_json::from_str(&format!(
            r#"{{"id":"t","media":[],"clips":[{}],"width":360,"height":640,"fps":30,"output":"video","container":"mp4","fileName":"x"}}"#,
            clips.join(",")
        ))
        .unwrap();
        let source = |file: &str, image: bool, size: (u32, u32)| Source { path: dir.join(file), image, animated: None, offset: 0.0, info: ProbeInfo { has_video: true, has_audio: false, fps: Some(30.0), turned: false, hdr: false, assumed_hd: false, oblong: false, sd: false, size: Some(size), mono: false, full: false } };
        let sources = HashMap::from([
            ("s", source("steps.mp4", false, (640, 360))),
            ("v", source("clip.mp4", false, (640, 360))),
            ("g", source("below.mp4", false, (360, 640))),
            ("p", source("photo.png", true, (300, 200))),
        ]);
        let whole = draw(&spec, &sources, &HashSet::new(), &dir, None, None, None).unwrap();
        std::fs::write(dir.join("whole.txt"), whole.graph.join(";")).unwrap();
        let mut pass = args("-y -v error");
        pass.extend(whole.inputs);
        pass.extend(args("-/filter_complex whole.txt -map [outv] -c:v ffv1 -r 30 -t 16 whole.mkv"));
        run_bundled("ffmpeg", &pass, &dir);
        run_bundled("ffmpeg", &args("-y -v error -i whole.mkv -vf scale=out_range=pc,format=rgb24 -f rawvideo whole.raw"), &dir);
        let raw = std::fs::read(dir.join("whole.raw")).unwrap();
        let at = |frame: usize, x: usize, y: usize| -> [i32; 3] { std::array::from_fn(|c| i32::from(raw[(frame * 640 * 360 + y * 360 + x) * 3 + c])) };
        let near = |a: [i32; 3], b: [i32; 3], off: i32| a.iter().zip(b).all(|(a, b)| (a - b).abs() <= off);
        let corners = [(0, 0), (359, 0), (0, 639), (359, 639), (180, 5)];
        let green = at(0, 180, 5);
        // Before, between and after them the track below shows, all of it.
        for frame in [14, 77, 85, 152, 175, 451, 470] {
            assert!(corners.into_iter().all(|(x, y)| near(at(frame, x, y), green, 3)), "frame {frame}: {:?}", at(frame, 0, 0));
        }
        // In step with the clip, to the frame, and as bright at the edges (a blur that fades out there would be darker).
        for frame in (16..75).chain(90..150) {
            let clip = at(frame, 180, 320);
            assert!(corners.into_iter().all(|(x, y)| near(at(frame, x, y), clip, 2)), "frame {frame}: {clip:?} {:?}", corners.map(|(x, y)| at(frame, x, y)));
        }
        assert!(near(at(200, 0, 0), [0x33, 0x66, 0xcc], 3), "{:?}", at(200, 0, 0));
        // The picture covers the frame: its middle, just left of where its two colours meet.
        assert!(near(at(260, 5, 5), [0x44, 0x88, 0xcc], 4) && near(at(260, 350, 5), [0xcc, 0x88, 0x44], 4), "{:?} {:?}", at(260, 5, 5), at(260, 350, 5));
        for frame in [0u64, 15, 16, 40, 74, 95, 149, 180, 239, 240, 270, 300, 309, 317, 340, 369, 380, 400, 425, 449] {
            let drawing = draw(&spec, &sources, &HashSet::new(), &dir, None, None, Some(frame as f64 / 30.0 + 0.001)).unwrap();
            run_bundled("ffmpeg", &snapshot_args(drawing, &dir).unwrap(), &dir);
            let compare = format!("-i whole.mkv -i snapshot.png -lavfi [0:v]trim=start_frame={frame}:end_frame={},setpts=PTS-STARTPTS,format=gbrp[a];[1:v]format=gbrp[b];[a][b]psnr=stats_file=psnr.txt -f null -", frame + 1);
            run_bundled("ffmpeg", &args(&compare), &dir);
            let db = std::fs::read_to_string(dir.join("psnr.txt")).unwrap().split("psnr_avg:").nth(1).unwrap().split_whitespace().next().unwrap().parse::<f64>().unwrap_or(f64::INFINITY);
            eprintln!("frame {frame}: {db:.1} dB");
            let _ = std::fs::copy(dir.join("snapshot.png"), dir.join(format!("snapshot-{frame}.png")));
            assert!(db > 34.0, "frame {frame}: {db:.1} dB");
        }
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn takes_only_a_jpeg_as_the_cover() {
        assert_eq!(cover_bytes("data:image/jpeg;base64,/9j/4AAQ").unwrap()[..3], [0xFF, 0xD8, 0xFF]);
        assert!(cover_bytes("data:image/png;base64,iVBORw0KGgo=").is_none());
        assert!(cover_bytes("data:image/jpeg;base64,aGVsbG8=").is_none());
        assert!(cover_bytes("not a picture").is_none());
    }

    #[test]
    fn reads_a_fonts_line_height_from_its_tables() {
        // A font file with just a table list (head, hhea) and the numbers read: 2048 units per em, ascender 2210,
        // descender −514, line gap 0 (Segoe UI Bold's).
        let mut font = vec![0u8; 12 + 2 * 16];
        font[4..6].copy_from_slice(&2u16.to_be_bytes());
        for (t, (tag, offset)) in [(b"head", 44u32), (b"hhea", 100)].into_iter().enumerate() {
            font[12 + 16 * t..16 + 16 * t].copy_from_slice(tag);
            font[20 + 16 * t..24 + 16 * t].copy_from_slice(&offset.to_be_bytes());
        }
        font.resize(140, 0);
        font[44 + 18..44 + 20].copy_from_slice(&2048u16.to_be_bytes());
        font[104..106].copy_from_slice(&2210i16.to_be_bytes());
        font[106..108].copy_from_slice(&(-514i16).to_be_bytes());
        assert!((super::line_height(&font).unwrap() - 2724.0 / 2048.0).abs() < 1e-9);
        assert!(super::line_height(&font[..60]).is_none());
        assert!(super::line_height(b"not a font").is_none());
    }

    #[test]
    fn draws_a_glow_under_the_letters_and_lines_as_far_apart_as_the_preview() {
        let work = std::env::temp_dir().join("craftora-draw-text-test");
        std::fs::create_dir_all(&work).unwrap();
        let clip = |json: &str| serde_json::from_str::<ClipSpec>(&format!(r##"{{"role":"text","layer":1,"start":1,"in":0,"out":2,"color":"#ffffff","size":0.1,{json}}}"##)).unwrap();
        let mut graph = Vec::new();
        let neon = clip(r##""text":"Hi\nthere","x":0.5,"y":0.5,"edge":"outline","glow":0.1,"glowColor":"#ff2d78""##);
        assert_eq!(super::draw_text(&mut graph, 3, &neon, "p2", &work, (1280, 720, 30), "", false, 0.0).unwrap(), "p3");
        std::fs::write(work.join("graph.txt"), format!("color=0x203040:s=1280x720:r=30:d=4[p2];{}", graph.join(";"))).unwrap();
        // A sheet in the glow's colour for the clip's 2 s from 1 s, seen through the letters blurred by 0.1 × 72 px.
        assert!(graph[0].starts_with("color=black:s=1280x720:r=30:d=2.000,format=gray,setpts=PTS+1.000/TB,drawtext="));
        assert!(graph[0].contains("fontcolor=white:borderw=4:bordercolor=white") && graph[0].ends_with(",scale=iw/2:ih/2:flags=area,boxblur=3:3,scale=1280:720:flags=bilinear[gm3]"));
        assert_eq!(graph[1], "color=0xff2d78:s=1280x720:r=30:d=2.000,format=rgba,setpts=PTS+1.000/TB[gc3]");
        assert_eq!(graph[3], "[p2][g3]overlay=0:0:eof_action=pass:repeatlast=0:enable='between(t,1.000,3.000)'[q3]");
        assert!(graph[4].starts_with("[q3]drawtext=") && graph[4].contains("fontcolor=0xffffff:borderw=4:bordercolor=black"));
        // Lines 1.15 × 72 = 83 px apart: Segoe UI Bold's own are 1.33 × 72 = 96.
        if std::path::Path::new(r"C:\Windows\Fonts\segoeuib.ttf").exists() {
            assert!(graph[4].contains(":line_spacing=-13:"));
        }
        // One line, no glow: just the letters, as before.
        graph.clear();
        super::draw_text(&mut graph, 0, &clip(r#""text":"Hi""#), "base", &work, (1280, 720, 30), "", false, 0.0).unwrap();
        assert_eq!(graph.len(), 1);
        assert!(!graph[0].contains("line_spacing") && graph[0].contains("shadowcolor=black@0.6:shadowx=4:shadowy=4"));
    }

    #[test]
    fn a_shadow_is_as_far_as_the_previews_at_any_size() {
        let parts = |h: u32, more: &str| super::letters(&serde_json::from_str::<ClipSpec>(&format!(r##"{{"role":"text","layer":1,"start":1,"in":0,"out":2,"color":"#ffffff","size":0.1,"text":"Hi","x":0.5,"y":0.5{more}}}"##)).unwrap(), h, false).parts;
        // 6% of the letter height (Preview.css `.preview__text`), in whole pixels, at least one.
        for (h, off) in [(100, 1), (480, 3), (1080, 6), (2160, 13)] {
            let drawn = parts(h, "");
            assert!(drawn.len() == 1 && drawn[0].style.contains(&format!("shadowcolor=black@0.6:shadowx={off}:shadowy={off}:")), "{h}: {}", drawn[0].style);
        }
        // Growing: the shadow is a text of its own, under the letters, as far from them as they're big; not in the glow.
        let grown = parts(1080, r#","motion":{"scale":[[0,0.2],[0.5,1]]}"#);
        assert!(grown.len() == 2 && !grown[1].style.contains("shadow") && grown[0].glow_style == "fontcolor=white@0");
        assert!(grown[0].style.contains("fontcolor=black@0.6:box=0:") && grown[0].style.matches("+6.48*max(0.01,").count() == 2, "{}", grown[0].style);
        assert!(!grown[1].style.contains("+6.48") && grown[1].style.contains("fontcolor=0xffffff:"));
        // An outline and a box have no shadow to draw.
        assert_eq!(parts(1080, r#","edge":"outline","motion":{"scale":[[0,0.2],[0.5,1]]}"#).len(), 1);
    }

    #[test]
    fn a_line_and_its_box_stay_where_they_are_whatever_the_letters() {
        let parts = |text: &str, more: &str| super::letters(&serde_json::from_str::<ClipSpec>(&format!(r##"{{"role":"text","layer":1,"start":1,"in":0,"out":2,"color":"#ffffff","size":0.05,"text":"{text}","x":0.5,"y":0.9,"rise":1{more}}}"##)).unwrap(), 1080, false).parts;
        // 1.15 × 54 px a line; the baseline 54 px under the box's top.
        for text in ["we saw", "HELLO", "July (Big)", "កាលពីមុន"] {
            assert!(parts(text, "")[0].style.ends_with(":y='round((h-62.10)*0.9+54.00)':y_align=baseline"), "{}", parts(text, "")[0].style);
        }
        let boxed = parts(r"one\nyou", r#","edge":"box","fadeIn":0.5"#);
        assert_eq!(boxed.len(), 2);
        let growing = parts("one", r#","edge":"box","motion":{"scale":[[0,0.2],[0.5,1]]}"#);
        assert!(growing.len() == 1 && growing[0].style.contains(":box=1:") && !growing[0].style.contains("boxh"), "{}", growing[0].style);
        assert!(boxed[0].style.contains("fontcolor=white@0:box=1:boxcolor=black@0.6:boxborderw=11:boxh=124:") && boxed[0].style.contains(":y='round((h-124.20)*0.9+0.00)':y_align=font:alpha="), "{}", boxed[0].style);
        assert!(boxed[1].style.contains(":box=0:") && boxed[1].style.contains(":y='round((h-124.20)*0.9+54.00)':y_align=baseline:alpha="), "{}", boxed[1].style);
    }

    /// Only the fonts this PC has are asked for.
    #[cfg(windows)]
    #[test]
    fn letters_the_chosen_font_lacks_come_from_a_font_that_has_them() {
        let fonts = std::path::PathBuf::from(std::env::var("WINDIR").unwrap()).join("Fonts");
        for (text, font, file) in [
            ("Hello", "", "segoeuib.ttf"),
            ("Hello", "impact", "impact.ttf"),
            ("សួស្តី Hello", "impact", "KhmerUIb.ttf"),
            ("♪ Hello", "", "arialbd.ttf"),
            ("Hello 你好世界", "", "msyhbd.ttc"),
            ("歡迎 Hello", "impact", "msyhbd.ttc"),
            ("♪ 你好 ♪", "", "YuGothB.ttc"),
            // No bold font has both ♪ and 欢: the words come first.
            ("♪ 欢 ♪", "", "msyhbd.ttc"),
            ("Hello 日本語です", "", "YuGothB.ttc"),
            ("Hello 안녕하세요", "georgia", "malgunbd.ttf"),
            // Both in one line: the one font with all of them.
            ("안녕 です", "", "malgunbd.ttf"),
            ("こんにちは 欢迎", "", "msyhbd.ttc"),
            // An emoji none of them has doesn't keep the rest from its font, or change a Latin text's.
            ("你好 😀", "", "msyhbd.ttc"),
            ("Hi 😀", "impact", "impact.ttf"),
            // A PC font that has the letters stays.
            ("你好", "pc:700:Yu Gothic", "YuGothB.ttc"),
            ("សួស្តី Hello", "pc:700:Leelawadee UI", "LeelaUIb.ttf"),
            ("សួស្តី", "pc:700:Verdana", "KhmerUIb.ttf"),
        ] {
            let path = super::font_path(text, font);
            assert!(!fonts.join(file).exists() || path.as_os_str().eq_ignore_ascii_case(fonts.join(file)), "{text}: {}", path.display());
        }
        // A collection's lines too: 1.15 letter heights apart, not Microsoft YaHei's own 1.32.
        if let Ok(yahei) = std::fs::read(fonts.join("msyhbd.ttc")) {
            assert!((1.2..1.5).contains(&super::line_height(&yahei).unwrap()));
        }
    }

    /// Fourteen texts: fonts, edges, fades, growing, typed out, two on screen at once, and signs FFmpeg's own syntax uses.
    fn many_texts() -> Vec<ClipSpec> {
        let texts = [
            r##""text":"Plain line""##,
            r##""text":"Two rows\nof it","edge":"box""##,
            r##""text":"  100% \\ odd: a,b;c [d] {e} "##.to_owned().leak(),
            r##""text":"#1 = 'quoted' \"twice\"","font":"georgia","edge":"outline""##,
        ];
        let mut texts: Vec<String> = texts.iter().map(|t| t.to_string()).collect();
        texts[2].push('"');
        texts.extend((0..8).map(|n| format!(r##""text":"Line {n}","edge":"{}","fadeIn":{}"##, ["outline", "box", ""][n % 3], 0.1 * (n % 2) as f64)));
        texts.push(r##""text":"Typed","motion":{"typing":[{"text":"","until":0.05},{"text":"Ty","until":0.15}]}"##.into());
        texts.push(r##""text":"Last","font":"impact","motion":{"scale":[[0,0.2],[0.2,1]]}"##.into());
        let clip = |(n, t): (usize, &String)| {
            // Each 0.333 s after the one before; every fourth stays on under the next.
            let (start, out) = (n as f64 * 0.333 + 0.01, if n % 4 == 1 { 0.5 } else { 0.3 });
            serde_json::from_str(&format!(r##"{{"role":"text","layer":1,"start":{start},"in":0,"out":{out},"color":"#ffe0{n:02}","size":0.09,"x":0.5,"y":{},{t}}}"##, 0.3 + 0.04 * (n % 5) as f64)).unwrap()
        };
        texts.iter().enumerate().map(clip).collect()
    }

    #[test]
    fn many_texts_share_a_few_steps() {
        let work = std::env::temp_dir().join(format!("craftora-texts-{}", std::process::id()));
        std::fs::create_dir_all(&work).unwrap();
        let line = |start: f64, out: f64, more: &str| -> ClipSpec {
            serde_json::from_str(&format!(r##"{{"role":"text","layer":1,"start":{start},"in":0,"out":{out},"color":"#ffffff","size":0.05,"text":"Hi: you","x":0.5,"y":0.9{more}}}"##)).unwrap()
        };
        // A thousand one after another: one step, told 2,000 times. One over the others' time: a second step, after it.
        let mut clips: Vec<ClipSpec> = (0..1000).map(|n| line(f64::from(n) * 2.0, 2.0, "")).collect();
        clips.push(line(10.0, 5.0, ""));
        let numbered: Vec<(usize, &ClipSpec)> = clips.iter().enumerate().collect();
        let mut graph = Vec::new();
        assert_eq!(super::draw_texts(&mut graph, &numbered, "p", &work, 1080, false).unwrap(), "p0");
        assert_eq!((graph.len(), graph[0].matches("drawtext@").count()), (1, 2), "{}", graph[0]);
        let commands = std::fs::read_to_string(work.join("texts0.cmd")).unwrap();
        std::fs::remove_dir_all(&work).unwrap();
        assert_eq!(commands.lines().count(), 2002);
        // Off before the next comes on at the same time.
        let at_2: Vec<&str> = commands.lines().filter(|l| l.starts_with("2.000 ")).collect();
        assert!(at_2.len() == 2 && at_2[0].ends_with("s0 enable 0;") && at_2[1].ends_with("s0 enable 1;"), "{at_2:?}");
        assert!(at_2[1].contains(r"text\=Hi\\\:\\\ you\:"), "{}", at_2[1]);
    }

    #[test]
    fn a_lit_caption_draws_its_line_in_pieces_and_bad_ones_are_refused() {
        let hex = |c: &str| c.len() == 7 && c.starts_with('#');
        let clip = |more: &str, lit: &str| -> ClipSpec {
            serde_json::from_str(&format!(
                r##"{{"role":"text","layer":1,"start":10,"in":0,"out":2,"color":"#ffffff","size":0.1,"text":"We flew","x":0.5,"y":0.9{more},"lit":{{"width":4,"height":1.15,"rise":0.4,"color":"#ffd60a"{lit},"runs":[
                {{"text":"We flew","x":0,"y":0.4,"from":0,"until":0.5,"lit":false,"wide":0}},{{"text":"We","x":-1.2,"y":0.4,"from":0.5,"until":1,"lit":true,"wide":1.6}},{{"text":"flew","x":0.8,"y":0.4,"from":0.5,"until":1,"lit":false,"wide":0}}]}}}}"##
            ))
            .unwrap()
        };
        let coloured = clip("", r#","pop":[]"#);
        let parts = super::letters(&coloured, 1000, false).parts;
        // The lit word last, over the others; each about the text's middle, its baseline 0.4 letter heights under it.
        assert_eq!(parts.iter().map(|p| (p.text.as_str(), p.from, p.until)).collect::<Vec<_>>(), [("We flew", 10.0, 10.5), ("flew", 10.5, 11.0), ("We", 10.5, 11.0)]);
        assert!(parts[1].style.starts_with("fontcolor=0xffffff:shadowcolor=black@0.6") && parts[2].style.starts_with("fontcolor=0xffd60a:shadowcolor=black@0.6"), "{}", parts[2].style);
        assert!(parts[2].style.contains("fontsize=100:x='(w-400.00)*0.5+200.00+1*(-120.00)-text_w/2':y='(h-115.00)*0.9+57.50+1*(40.00+40.00*(1-1))':y_align=baseline"), "{}", parts[2].style);
        // On a box: the box, then the word, plain; growing from when it's said. The whole text's own box is drawn first.
        let boxed = clip(r#","edge":"box""#, r##","pop":[[0,1],[0.1,1.1]],"box":{"ink":"#111111","up":0.8,"down":0.3}"##);
        let parts = super::letters(&boxed, 1000, false).parts;
        assert_eq!(parts.iter().map(|p| p.text.as_str()).collect::<Vec<_>>(), [".", "We flew", "flew", ".", "We"]);
        assert!(parts[0].style.contains("boxcolor=black@0.6:boxborderw=20:boxw=400:boxh=115") && parts[3].style.contains("boxcolor=0xffd60a:boxw=160:boxh=110"), "{} {}", parts[0].style, parts[3].style);
        assert!(parts[4].style.starts_with("fontcolor=0x111111:box=0:") && parts[4].style.contains("fontsize='max(1,100*1*if(lt((t-10.500),0.1000)"), "{}", parts[4].style);
        assert!(boxed.lit.as_ref().unwrap().valid(2.0, hex) && !boxed.lit.as_ref().unwrap().valid(0.9, hex));
        let mut bad = coloured.lit.unwrap();
        bad.color = "red:x=1".into();
        assert!(!bad.valid(2.0, hex));
    }

    /// The same frames as a step for each text, to the last bit.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn texts_in_shared_steps_look_the_same() {
        let work = std::env::temp_dir().join(format!("craftora-same-texts-{}", std::process::id()));
        std::fs::create_dir_all(&work).unwrap();
        let clips = many_texts();
        let numbered: Vec<(usize, &ClipSpec)> = clips.iter().enumerate().collect();
        let frames = |mut graph: Vec<String>, last: &str| {
            graph.insert(0, "testsrc2=s=960x540:r=30:d=5,format=yuv420p[base]".into());
            std::fs::write(work.join("graph.txt"), graph.join(";")).unwrap();
            let out = std::process::Command::new(Path::new(env!("CARGO_MANIFEST_DIR")).join("bin/ffmpeg/ffmpeg.exe")).args(["-v", "error", "-/filter_complex", "graph.txt", "-map", &format!("[{last}]"), "-f", "framemd5", "-"]).current_dir(&work).output().unwrap();
            assert!(out.stderr.is_empty(), "{}", String::from_utf8_lossy(&out.stderr));
            String::from_utf8_lossy(&out.stdout).lines().filter(|l| !l.starts_with('#')).map(|l| l.rsplit(',').next().unwrap().trim().to_string()).collect::<Vec<_>>()
        };
        let mut one_by_one = Vec::new();
        let mut picture = "base".to_string();
        for (i, clip) in &numbered {
            picture = super::draw_text(&mut one_by_one, *i, clip, &picture, &work, (960, 540, 30), "", false, 0.0).unwrap();
        }
        let mut shared = Vec::new();
        let last = super::draw_texts(&mut shared, &numbered, "base", &work, 540, false).unwrap();
        let (before, after, plain) = (frames(one_by_one, &picture), frames(shared, &last), frames(vec!["[base]null[p]".into()], "p"));
        std::fs::remove_dir_all(&work).unwrap();
        assert_eq!(before.len(), 150);
        assert!(before.iter().zip(&plain).filter(|(a, b)| a != b).count() > 120);
        let differ: Vec<usize> = (0..before.len()).filter(|&n| before[n] != after[n]).collect();
        assert!(differ.is_empty(), "frames {differ:?}");
    }

    /// Khmer after Latin words is as wide as before them: its letters stay together. `cargo test --lib khmer_after -- --ignored`.
    #[test]
    #[ignore = "runs FFmpeg"]
    fn khmer_after_latin_words_stays_together() {
        let work = std::env::temp_dir().join(format!("craftora-khmer-{}", std::process::id()));
        std::fs::create_dir_all(&work).unwrap();
        let wide = |text: &str| {
            let clip: ClipSpec = serde_json::from_str(&format!(r##"{{"role":"text","start":0,"in":0,"out":1,"x":0.5,"y":0.5,"size":0.2,"color":"#ffffff","edge":"outline","text":"{text}"}}"##)).unwrap();
            let mut graph = vec!["color=black:s=960x540:r=30:d=0.04[base]".to_string()];
            let last = super::draw_text(&mut graph, 0, &clip, "base", &work, (960, 540, 30), "", false, 0.0).unwrap();
            std::fs::write(work.join("graph.txt"), graph.join(";")).unwrap();
            run_bundled("ffmpeg", &format!("-y -v error -/filter_complex graph.txt -map [{last}] -pix_fmt gray -f rawvideo out.raw").split(' ').map(String::from).collect::<Vec<_>>(), &work);
            let lit: Vec<usize> = std::fs::read(work.join("out.raw")).unwrap().iter().enumerate().filter(|(_, v)| **v > 128).map(|(i, _)| i % 960).collect();
            lit.iter().max().unwrap() - lit.iter().min().unwrap()
        };
        let (after, before, lines) = (wide("Hello សួស្តី"), wide("សួស្តី Hello"), wide("One\\nHello សួស្តី"));
        std::fs::remove_dir_all(&work).unwrap();
        assert!(after.abs_diff(before) <= 8 && lines == after, "{after} {before} {lines}");
    }

    #[test]
    fn tells_drawtext_a_lines_khmer_from_its_first_letter() {
        assert_eq!(super::shaped("Hello សួស្តី\nសួស្តី Hello\nHello"), "\u{17B4}Hello សួស្តី\nសួស្តី Hello\nHello");
    }

    #[test]
    fn turns_a_picture_after_its_crop() {
        let clip: ClipSpec = serde_json::from_str(r#"{"role":"video","layer":0,"start":0,"in":0,"out":1,"crop":[0.1,0,0,0],"rotate":90}"#).unwrap();
        let edits = clip.picture_edits();
        assert!(edits.find("crop=").unwrap() < edits.find("transpose=clock").unwrap(), "{edits}");
        let upside: ClipSpec = serde_json::from_str(r#"{"role":"video","layer":0,"start":0,"in":0,"out":1,"rotate":180}"#).unwrap();
        assert_eq!(upside.picture_edits(), ",hflip,vflip");
    }

    #[test]
    fn moves_zooms_and_wipes_for_transitions() {
        // A 3 s clip at 2 s on the timeline.
        let clip = |json: &str| -> ClipSpec { serde_json::from_str(&format!(r#"{{"role":"video","start":2,"in":0,"out":3,{json}}}"#)).unwrap() };
        // Slide: in from the right, out to the left; only the sound fades.
        let slide_in = clip(r#""transitionIn":1,"transitionInKind":"slide""#);
        assert_eq!(slide_in.slide('W'), "+W*(1-(0.5-0.5*cos(PI*clip((t-2.000)/1.000,0,1))))");
        assert_eq!(slide_in.slide('H'), "");
        assert_eq!(slide_in.picture_fades(), "");
        // In short blocks while the volume moves: it changes once a block.
        assert_eq!(slide_in.sound_edits(0), ",asetnsamples=n=128:p=0,volume=1.00,volume='sin(PI/2*clip(t/1.000,0,1))*(1-0.000*sin(PI*clip(t/1.000,0,1)))':eval=frame,asetnsamples=n=1024:p=0");
        // Out, at 30%: falls from 2 s of the 3 s clip and dips to 30% in the middle (the preview's `transitionGain`).
        let quiet_out = clip(r#""transitionOut":1,"transitionOutKind":"dip","transitionOutVolume":0.3"#).sound_edits(0);
        assert!(quiet_out.ends_with(",volume='cos(PI/2*clip((t-2.000)/1.000,0,1))*(1-0.700*sin(PI*clip((t-2.000)/1.000,0,1)))':eval=frame,asetnsamples=n=1024:p=0"), "{quiet_out}");
        assert!(!quiet_out.contains("afade"), "{quiet_out}");
        let slide_out = clip(r#""transitionOut":1,"transitionOutKind":"slide""#);
        assert_eq!(slide_out.slide('W'), "-W*(0.5-0.5*cos(PI*clip((t-4.000)/1.000,0,1)))");
        assert_eq!(slide_out.picture_fades(), "");
        // Slide up: in from below, out over the top.
        let up = clip(r#""transitionIn":1,"transitionInKind":"slide-up","transitionOut":1,"transitionOutKind":"slide-up""#);
        assert_eq!(up.slide('W'), "");
        assert_eq!(up.slide('H'), "+H*(1-(0.5-0.5*cos(PI*clip((t-2.000)/1.000,0,1))))-H*(0.5-0.5*cos(PI*clip((t-4.000)/1.000,0,1)))");
        assert!(clip(r#""transitionIn":1,"transitionInKind":"slide-right""#).slide('W').starts_with("-W*(1-"));
        // Zoom: the incoming clip fades in as it settles; each zoom only while its transition lasts.
        let zoom_in = clip(r#""transitionIn":1,"transitionInKind":"zoom""#);
        assert_eq!(zoom_in.picture_fades(), ",fade=t=in:st=0.000:d=1.000:alpha=1");
        let zooms = zoom_in.transition_moves((1920, 1080, 30));
        assert!(zooms.starts_with(",perspective=x0='W/2-(W/2+0)/(1.5-0.5*(0.5-0.5*cos(PI*clip(((in-1)/30-0.000)/1.000,0,1))))'"), "{zooms}");
        assert!(zooms.ends_with(":eval=frame:enable='between(t,0.000,1.000)'"), "{zooms}");
        let zooms = clip(r#""transitionOut":1,"transitionOutKind":"zoom""#).transition_moves((1920, 1080, 30));
        assert!(zooms.contains("/(1+0.5*(0.5-0.5*cos(PI*clip(((in-1)/30-2.000)/1.000,0,1))))'") && zooms.ends_with("enable='between(t,2.000,3.000)'"), "{zooms}");
        // Spin: turned, then zoomed; the incoming clip fades in.
        let spin = clip(r#""transitionIn":1,"transitionInKind":"spin","transitionOut":1,"transitionOutKind":"spin""#);
        let moves = spin.transition_moves((1920, 1080, 30));
        assert!(moves.starts_with(",rotate=a='-PI/2*(1-(0.5-0.5*cos(PI*clip((t-0.000)/1.000,0,1))))':c=black@0:enable='between(t,0.000,1.000)',perspective="), "{moves}");
        assert!(moves.contains(",rotate=a='PI/2*(0.5-0.5*cos(PI*clip((t-2.000)/1.000,0,1)))':c=black@0:enable='between(t,2.000,3.000)',perspective="), "{moves}");
        assert_eq!(spin.picture_fades(), ",fade=t=in:st=0.000:d=1.000:alpha=1");
        // Wipe: the first 30 frames uncovered by xfade from a see-through copy, the rest joined back; no fade.
        let wipe = clip(r#""transitionIn":1,"transitionInKind":"wipe""#);
        assert_eq!(
            wipe.reveal_in(4, 30),
            ",split[h4a][h4b];[h4a]trim=end_frame=30,split[w4a][w4b];[w4a]lut=a=0[w4c];[w4c][w4b]xfade=transition=wiperight:duration=1.000:offset=0,format=yuva420p[h4h];[h4b]trim=start_frame=30,setpts=PTS-STARTPTS[h4r];[h4h][h4r]concat=n=2:v=1:a=0"
        );
        assert_eq!(wipe.picture_fades(), "");
        assert!(clip(r#""transitionIn":1,"transitionInKind":"wipe-up""#).reveal_in(4, 30).contains("transition=wipeup:"));
        // A 0.75 s circle at 30 fps: 23 frames (0.733 s is the last before 0.75), the middle third of a 69-frame circleopen.
        let circle = clip(r#""transitionIn":0.75,"transitionInKind":"circle""#).reveal_in(4, 30);
        assert!(circle.contains("trim=end_frame=23,tpad=start=23:stop=23:") && circle.contains("circleopen:duration=2.300:offset=0,trim=start_frame=23:end_frame=46,"), "{circle}");
        assert_eq!(clip(r#""transitionIn":1,"transitionInKind":"circle""#).picture_fades(), "");
        // A sound fade changes the sound only.
        let quiet = clip(r#""soundFadeIn":0.5,"soundFadeOut":2"#);
        assert_eq!(quiet.picture_fades(), "");
        let sound = quiet.sound_edits(0);
        assert!(!sound.contains("asetnsamples"), "{sound}");
        assert!(sound.contains(",afade=t=in:st=0.000:d=0.500") && sound.contains(",afade=t=out:st=1.000:d=2.000"), "{sound}");
        // A voice goes after the speed and before the volume; the Pitch slider adds to the voice's own shift.
        let chipmunk = clip(r#""voice":"chipmunk","pitch":5,"speed":2"#).sound_edits(0);
        assert!(chipmunk.starts_with(",atempo=2.0000,rubberband=pitch=2.00000,volume="), "{chipmunk}");
        assert_eq!(clip(r#""voice":"robot""#).sound_edits(0).matches("afftfilt").count(), 1);
        assert!(!clip(r#""voice":"nonsense","pitch":0"#).sound_edits(0).contains("rubberband"));
        assert!(clip(r#""pitch":99"#).sound_edits(0).contains("rubberband=pitch=2.00000"));
        // Reduce noise comes first, before the voice; without the model (tests) FFmpeg's FFT denoiser, in sync too.
        let cleaned = clip(r#""denoise":true,"voice":"deep""#).sound_edits(0);
        assert!(cleaned.starts_with(",apad=pad_dur=0.025,afftdn=nr=20:nf=-30:tn=1,atrim=start=0.025,asetpts=PTS-STARTPTS,rubberband"), "{cleaned}");
        assert!(!clip(r#""voice":"deep""#).sound_edits(0).contains("afftdn"));
        // A speed curve: the picture's time is the curve's logarithm per piece; the sound's tempo is set every 0.1 s.
        let curved = clip(r#""curve":[[0,1],[0.5,1],[1,2]]"#);
        // (3 s of the file: 1.5 s at 1x, then 1x up to 2x.)
        assert_eq!(curved.retime(), ",setpts='((clip(T,0.0000,1.5000)-0.0000)/1.0000+log(1+0.666667*(clip(T,1.5000,3.0000)-1.5000))/0.666667)/TB'");
        assert!((curved.length() - 1.5 * (1.0 + 2f64.ln())).abs() < 1e-9);
        let tempo = curved.sound_edits(3);
        // Each tempo is told 0.06 s late, after 0.196 s of silence at 1x that's cut off again (`tempo`).
        assert!(tempo.starts_with(",aresample=48000,adelay=9408S:all=1,asetnsamples=n=128:p=0,asendcmd=c='0.260 rubberband@c3 tempo 1.00000;0.356 rubberband@c3 tempo"), "{tempo}");
        assert!(tempo.contains("',rubberband@c3=tempo=1,atrim=start_sample=9408,asetpts=N/SR/TB,volume="), "{tempo}");
        assert_eq!(tempo.matches(';').count(), 29);
        // Lower while someone talks: one volume filter, last; halves of ifs down to the line (or flat gain) at t.
        let ducked = clip(r#""duck":[[-0.25,1],[0,0.25],[1.5,0.25],[2.1,1]]"#).sound_edits(0);
        assert!(
            ducked.ends_with(",volume='if(lt(t,0.000),if(lt(t,-0.250),1.000,1.000-0.750*(t+0.250)/0.250),if(lt(t,1.500),0.250,if(lt(t,2.100),0.250+0.750*(t-1.500)/0.600,1.000)))':eval=frame,asetnsamples=n=1024:p=0"),
            "{ducked}"
        );
        assert!(!clip(r#""duck":[]"#).sound_edits(0).contains("clip("));
        // A crossfade moves, zooms and wipes nothing.
        let fade = clip(r#""transitionIn":1,"transitionOut":1"#);
        assert_eq!(fade.slide('W') + &fade.slide('H') + &fade.transition_moves((1920, 1080, 30)) +&fade.reveal_in(4, 30), "");
    }

    fn transition_clip(json: &str) -> ClipSpec {
        serde_json::from_str(&format!(r#"{{"role":"video","start":2,"in":0,"out":3,{json}}}"#)).unwrap()
    }

    #[test]
    fn deserializes_every_transition_kind_from_model_ts() {
        let kinds = [
            ("crossfade", TransitionKind::Crossfade),
            ("dip", TransitionKind::Dip),
            ("flash", TransitionKind::Flash),
            ("fade-white", TransitionKind::FadeWhite),
            ("dissolve", TransitionKind::Dissolve),
            ("blur", TransitionKind::Blur),
            ("squeeze", TransitionKind::Squeeze),
            ("slide", TransitionKind::Slide),
            ("slide-right", TransitionKind::SlideRight),
            ("slide-up", TransitionKind::SlideUp),
            ("slide-down", TransitionKind::SlideDown),
            ("cover-left", TransitionKind::CoverLeft),
            ("cover-right", TransitionKind::CoverRight),
            ("reveal-left", TransitionKind::RevealLeft),
            ("reveal-right", TransitionKind::RevealRight),
            ("zoom", TransitionKind::Zoom),
            ("zoom-in-blur", TransitionKind::ZoomInBlur),
            ("wipe", TransitionKind::Wipe),
            ("wipe-left", TransitionKind::WipeLeft),
            ("wipe-up", TransitionKind::WipeUp),
            ("wipe-down", TransitionKind::WipeDown),
            ("wipe-diag", TransitionKind::WipeDiag),
            ("smooth-left", TransitionKind::SmoothLeft),
            ("smooth-right", TransitionKind::SmoothRight),
            ("circle", TransitionKind::Circle),
            ("circle-close", TransitionKind::CircleClose),
            ("radial", TransitionKind::Radial),
            ("wind", TransitionKind::Wind),
            ("spin", TransitionKind::Spin),
        ];
        assert_eq!(kinds.len(), 29);
        for (id, expected) in kinds {
            let parsed: TransitionKind = serde_json::from_str(&format!(r#""{id}""#)).unwrap();
            assert_eq!(parsed, expected, "{id}");
        }
    }

    #[test]
    fn transition_fade_white_filter() {
        let c = transition_clip(r#""transitionIn":1,"transitionInKind":"fade-white","transitionOut":1,"transitionOutKind":"fade-white""#);
        assert_eq!(
            c.picture_fades(),
            ",fade=t=in:st=0.500:d=0.500:color=white,fade=t=in:st=0.500:d=0.001:alpha=1,fade=t=out:st=2.000:d=0.500:color=white"
        );
    }

    #[test]
    fn transition_dissolve_filter() {
        let c = transition_clip(r#""transitionIn":1,"transitionInKind":"dissolve""#);
        assert!(c.reveal_in(4, 30).contains("xfade=transition=dissolve:duration=1.000:offset=0"));
        assert_eq!(c.picture_fades(), "");
    }

    #[test]
    fn transition_blur_filter() {
        let c = transition_clip(r#""transitionIn":1,"transitionInKind":"blur","transitionOut":1,"transitionOutKind":"blur""#);
        assert_eq!(c.picture_fades(), ",fade=t=in:st=0.000:d=1.000:alpha=1");
        let moves = c.transition_moves((1920, 1080, 30));
        assert!(moves.starts_with(",gblur=sigma=33.3:enable='gte(t,0.000)*lt(t,0.125)'"), "{moves}");
        assert!(moves.contains(",gblur=sigma=0.3:enable='gte(t,0.875)*lt(t,1.000)'"), "{moves}");
        assert!(moves.contains(",gblur=sigma=0.3:enable='gte(t,2.000)*lt(t,2.125)'"), "{moves}");
        assert!(moves.ends_with(",gblur=sigma=33.3:enable='gte(t,2.875)*lt(t,3.000)'"), "{moves}");
        // A share of the longer side: as strong on a tall video, twice the pixels in 4K.
        assert_eq!(c.transition_moves((1080, 1920, 30)), moves);
        assert!(c.transition_moves((3840, 2160, 30)).starts_with(",gblur=sigma=66.6:"));
    }

    #[test]
    fn transition_squeeze_filter() {
        let c = transition_clip(r#""transitionIn":1,"transitionInKind":"squeeze""#);
        let moves = c.transition_moves((1920, 1080, 30));
        // See-through edges first, or perspective smears them over the rest of the frame.
        assert!(moves.starts_with(",drawbox=x=0:y=0:w=2:h=ih:color=black@0:t=fill:replace=1:enable='gte(t,0.000)*lt(t,1.000)',drawbox=x=iw-2:"), "{moves}");
        assert!(
            moves.contains(",perspective=x0='W/2-W/2/max(0.001,(0.5-0.5*cos(PI*clip(((in-1)/30-0.000)/1.000,0,1))))':y0='0':x1='W/2+W/2/max(0.001,"),
            "{moves}"
        );
        assert_eq!(c.reveal_in(4, 30), "");
        assert_eq!(c.picture_fades(), "");
    }

    #[test]
    fn transition_cover_left_filter() {
        let c = transition_clip(r#""transitionIn":1,"transitionInKind":"cover-left","transitionOut":1,"transitionOutKind":"cover-left""#);
        assert_eq!(c.slide('W'), "+W*(1-(0.5-0.5*cos(PI*clip((t-2.000)/1.000,0,1))))");
        assert_eq!(c.slide('H'), "");
        assert_eq!(c.picture_fades(), "");
    }

    #[test]
    fn transition_cover_right_filter() {
        let c = transition_clip(r#""transitionIn":1,"transitionInKind":"cover-right","transitionOut":1,"transitionOutKind":"cover-right""#);
        assert_eq!(c.slide('W'), "-W*(1-(0.5-0.5*cos(PI*clip((t-2.000)/1.000,0,1))))");
        assert_eq!(c.slide('H'), "");
        assert_eq!(c.picture_fades(), "");
    }

    #[test]
    fn transition_reveal_left_filter() {
        let c = transition_clip(r#""transitionIn":1,"transitionInKind":"reveal-left","transitionOut":1,"transitionOutKind":"reveal-left""#);
        assert!(c.reveal_in(4, 30).contains("xfade=transition=wipeleft:duration=1.000:offset=0"));
        assert_eq!(c.slide('W'), "-W*clip((t-4.000)/1.000,0,1)");
        assert_eq!(c.picture_fades(), "");
    }

    #[test]
    fn transition_reveal_right_filter() {
        let c = transition_clip(r#""transitionIn":1,"transitionInKind":"reveal-right","transitionOut":1,"transitionOutKind":"reveal-right""#);
        assert!(c.reveal_in(4, 30).contains("xfade=transition=wiperight:duration=1.000:offset=0"));
        assert_eq!(c.slide('W'), "+W*clip((t-4.000)/1.000,0,1)");
        assert_eq!(c.picture_fades(), "");
    }

    #[test]
    fn transition_zoom_in_blur_filter() {
        let c = transition_clip(r#""transitionIn":1,"transitionInKind":"zoom-in-blur","transitionOut":1,"transitionOutKind":"zoom-in-blur""#);
        assert_eq!(c.picture_fades(), ",fade=t=in:st=0.000:d=1.000:alpha=1");
        let moves = c.transition_moves((1920, 1080, 30));
        assert!(moves.starts_with(",perspective=x0='W/2-(W/2+0)/(1.5-0.5*(0.5-0.5*cos(PI*clip(((in-1)/30-0.000)/1.000,0,1))))'"), "{moves}");
        assert!(moves.contains(",gblur=sigma=28.5:enable='gte(t,0.000)*lt(t,0.125)'"), "{moves}");
        assert!(moves.contains("/(1+0.5*(0.5-0.5*cos(PI*clip(((in-1)/30-2.000)/1.000,0,1))))'"), "{moves}");
        assert!(moves.ends_with(",gblur=sigma=28.5:enable='gte(t,2.875)*lt(t,3.000)'"), "{moves}");
    }

    #[test]
    fn transition_wipe_diag_filter() {
        let c = transition_clip(r#""transitionIn":1,"transitionInKind":"wipe-diag""#);
        let reveal = c.reveal_in(4, 30);
        assert!(reveal.contains("scale=480:270,geq=lum='if(eq(X,0),st(0,2*T/1.000-(Y+0.5)/H));255*clip(") && !reveal.contains("xfade"), "{reveal}");
        assert_eq!(c.picture_fades(), "");
    }

    #[test]
    fn transition_smooth_left_filter() {
        let c = transition_clip(r#""transitionIn":1,"transitionInKind":"smooth-left""#);
        assert!(c.reveal_in(4, 30).contains("xfade=transition=smoothleft:duration=1.000:offset=0"));
        assert_eq!(c.picture_fades(), "");
    }

    #[test]
    fn transition_smooth_right_filter() {
        let c = transition_clip(r#""transitionIn":1,"transitionInKind":"smooth-right""#);
        assert!(c.reveal_in(4, 30).contains("xfade=transition=smoothright:duration=1.000:offset=0"));
        assert_eq!(c.picture_fades(), "");
    }

    #[test]
    fn transition_circle_close_filter() {
        let c = transition_clip(r#""transitionIn":0.75,"transitionInKind":"circle-close""#);
        let reveal = c.reveal_in(4, 30);
        assert!(reveal.contains("trim=end_frame=23,tpad=start=23:stop=23:") && reveal.contains("circleclose:duration=2.300:offset=0,trim=start_frame=23:end_frame=46,"), "{reveal}");
        assert_eq!(c.picture_fades(), "");
    }

    #[test]
    fn transition_radial_filter() {
        let c = transition_clip(r#""transitionIn":1,"transitionInKind":"radial""#);
        assert!(c.reveal_in(4, 30).contains("xfade=transition=radial:duration=1.000:offset=0"));
        assert_eq!(c.picture_fades(), "");
    }

    #[test]
    fn transition_wind_filter() {
        let c = transition_clip(r#""transitionIn":1,"transitionInKind":"wind""#);
        let reveal = c.reveal_in(4, 30);
        assert!(reveal.contains("st(0,1.35*T/1.000-if(lt(((Y+0.5)/H),0.5000)") && !reveal.contains("xfade"), "{reveal}");
        assert_eq!(c.picture_fades(), "");
    }

    #[test]
    fn makes_in_between_frames_only_for_smooth_slow_motion() {
        let smooth: ClipSpec = serde_json::from_str(r#"{"role":"video","start":0,"in":0,"out":2,"speed":0.5,"smooth":true}"#).unwrap();
        assert!(smooth.smooth_frames(30).starts_with(",minterpolate=fps=30:"));
        let plain: ClipSpec = serde_json::from_str(r#"{"role":"video","start":0,"in":0,"out":2,"speed":0.5}"#).unwrap();
        assert_eq!(plain.smooth_frames(30), "");
        let fast: ClipSpec = serde_json::from_str(r#"{"role":"video","start":0,"in":0,"out":2,"speed":2,"smooth":true}"#).unwrap();
        assert_eq!(fast.smooth_frames(30), "");
    }

    #[test]
    fn motion_blur_leaves_as_long_a_trail_at_any_frame_rate() {
        let trail = |fps: u32| {
            let spec: RenderSpec = serde_json::from_str(&format!(
                r#"{{"id":"t","media":[],"clips":[{{"role":"video","mediaId":"a","start":0,"in":0,"out":2,"effect":"motion-blur"}}],"width":1920,"height":1080,"fps":{fps},"output":"video","container":"mp4","fileName":"x"}}"#
            ))
            .unwrap();
            super::trail(&spec, &spec.clips[0]).unwrap()
        };
        let ((_, _, frames, weights), (_, _, twice, halves)) = (trail(30), trail(60));
        assert_eq!((frames, twice), (10, 20));
        // What's left a 30th of a second later: one frame back at 30, two at 60.
        let back = |weights: &str, k: usize| weights.split(' ').rev().nth(k).unwrap().to_string();
        assert_eq!((back(&weights, 1), back(&halves, 2)), ("0.7143".to_string(), "0.7143".to_string()));
    }

    #[test]
    fn draws_each_effect_block() {
        assert_eq!(effect_filter("fade-in", 2.0, 3.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap(), "fade=t=in:st=2.000:d=3.000:color=black");
        assert_eq!(effect_filter("flash", 0.0, 1.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap(), "fade=t=in:st=0.000:d=1.000:color=white");
        assert_eq!(effect_filter("blur", 0.0, 1.0, (1000, 562, 30), (1.0, 1.0), 2.4).unwrap(), "gblur=sigma=6.00:steps=3");
        assert_eq!(effect_filter("mirror", 0.0, 1.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap(), "hflip");
        assert!(effect_filter("explode", 0.0, 1.0, (1920, 1080, 30), (1.0, 1.0), 2.4).is_none());
        // Zoom: 1 to 1.3 eased over the block, timed by frame count at the export's rate.
        let zoom = effect_filter("zoom-in", 2.0, 3.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap();
        assert!(zoom.starts_with("perspective=x0='W/2-(W/2+0)/(1+0.3000*(0.5-0.5*cos(PI*clip(((in-1)/30-2.000)/3.000,0,1))))'"), "{zoom}");
        assert!(zoom.ends_with(":eval=frame"));
        // Strength and speed: twice the blur; a punch every half second; shake steady (no fall-off) at twice the speed.
        assert_eq!(effect_filter("blur", 0.0, 1.0, (1000, 562, 30), (2.0, 1.0), 2.4).unwrap(), "gblur=sigma=12.00:steps=3");
        assert!(effect_filter("punch", 0.0, 5.0, (1920, 1080, 30), (1.0, 2.0), 2.4).unwrap().contains("mod(((in-1)/30-0.000),0.5000)"));
        let shake = effect_filter("shake", 0.0, 5.0, (1920, 1080, 30), (1.0, 2.0), 2.4).unwrap();
        assert!(shake.contains("sin(2*PI*14.6000*((in-1)/30-0.000))") && !shake.contains("pow(1-"), "{shake}");
        // The new ones.
        assert!(effect_filter("vignette", 0.0, 1.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap().contains("a='255*(1-pow(cos(0.62832*hypot("));
        assert!(effect_filter("vignette", 0.0, 1.0, (1920, 1080, 30), (2.0, 1.0), 2.4).unwrap().contains("a='255*(1-pow(cos(1.25664*hypot("));
        assert_eq!(effect_filter("rgb-split", 0.0, 1.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap(), "rgbashift=rh=-15:bh=15:edge=smear");
        assert_eq!(effect_filter("grain", 0.0, 1.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap(), "format=yuv420p|yuva420p,noise=c0s=21:c0f=t+u");
        // Fine detail by the preview's pixels: 800 across a wide video, 540 down a tall one; FFmpeg's noise stops at 100.
        assert_eq!([(1920, 1080), (1080, 1920), (640, 360)].map(|(w, h)| (preview_pixel(w, h) * 100.0).round()), [240.0, 356.0, 100.0]);
        assert!(effect_filter("grain", 0.0, 1.0, (7680, 4320, 30), (2.0, 1.0), 9.6).unwrap().contains("c0s=100:"));
        // Kaleidoscope: across by the width, down by the height, no further than rgbashift takes.
        assert!(effect_filter("kaleidoscope", 0.0, 1.0, (3840, 2160, 30), (2.0, 1.0), 4.8).unwrap().starts_with("rgbashift=rh=-255:rv=-151:bh=255:bv=-151:gv=151:"));
        // Neon edges keep the picture that stays sharp under full strength.
        assert!(effect_filter("neon", 0.0, 1.0, (1920, 1080, 30), (0.4, 1.0), 2.4).unwrap().contains("lutrgb=r=val*0.6000:"));
        let strobe = effect_filter("strobe", 2.0, 1.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap();
        assert_eq!(strobe, "eq=contrast='1-(0.6000*pow(max(0,1-mod(t-2.000,0.5000)/0.3000),2))':brightness='0.418*(0.6000*pow(max(0,1-mod(t-2.000,0.5000)/0.3000),2))':saturation='1-(0.6000*pow(max(0,1-mod(t-2.000,0.5000)/0.3000),2))':eval=frame");
        // Bars: 2.39:1 on 16:9 (12.81% each), both boxes timed.
        let bars = effect_filter("bars", 1.0, 2.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap();
        assert!(bars.contains("ih*0.1281)") && bars.contains(":enable='between(t,1.000,3.000)',drawbox"), "{bars}");
        assert!(effect_filter("bars", 1.0, 2.0, (1080, 1920, 30), (1.0, 1.0), 2.4).unwrap().contains("ih*0.1000)"));
        let on = "enable='between(t,1.000,2.000)'";
        assert_eq!(timed("hflip", on), "hflip=enable='between(t,1.000,2.000)'");
        assert_eq!(timed("gblur=sigma=6.00:steps=3", on), "gblur=sigma=6.00:steps=3:enable='between(t,1.000,2.000)'");
    }

    #[test]
    fn every_new_picture_effect_yields_a_non_empty_filter() {
        let new_ids = [
            "zoom-blur",
            "heartbeat",
            "swing",
            "spin-in",
            "slide-in",
            "bounce",
            "lens-distort",
            "pixelate",
            "kaleidoscope",
            "glitch",
            "vhs",
            "light-leak",
            "rainbow",
            "old-film",
            "bokeh",
            "neon",
            "bw-flash",
            "blink",
            "soft-glow",
            "duotone",
            "film-burn",
            "tear",
            "motion-blur",
        ];
        assert_eq!(new_ids.len(), 23);
        for id in new_ids {
            let filter = effect_filter(id, 1.0, 2.0, (1920, 1080, 30), (1.0, 1.0), 2.4);
            assert!(filter.as_ref().is_some_and(|f| !f.is_empty()), "{id} returned {filter:?}");
        }
        assert!(effect_filter("zoom-blur", 0.0, 2.0, (1000, 562, 30), (1.0, 1.0), 2.4).unwrap().starts_with("gblur=sigma=3.60:steps=3:enable='between(t,0.000,2.000)',perspective="));
        assert!(effect_filter("heartbeat", 0.0, 2.0, (1920, 1080, 30), (1.0, 2.0), 2.4).unwrap().contains("mod(((in-1)/30-0.000)*2.0000,1)"));
        assert!(effect_filter("swing", 0.0, 2.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap().starts_with("rotate=a='4.0000*PI/180*sin(2*PI*0.6000*(t-0.000))':c=black@0:"));
        assert!(effect_filter("spin-in", 0.0, 2.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap().starts_with("rotate=a='-1.0000*PI/2*(1-(0.5-0.5*cos(PI*clip((t-0.000)/0.6000,0,1))))':c=black@0:"));
        assert!(effect_filter("slide-in", 0.0, 2.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap().contains("(-0.1200*W*(1-(0.5-0.5*cos(PI*clip(((in-1)/30-0.000)/0.6000,0,1)))))"));
        assert!(effect_filter("bounce", 0.0, 2.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap().contains("(-0.0600*H*(0.5-0.5*cos(2*PI*1.5000*((in-1)/30-0.000))))"));
        assert_eq!(effect_filter("pixelate", 0.0, 2.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap(), "pixelize=w=21:h=21");
        assert_eq!(effect_filter("rainbow", 1.0, 2.0, (1920, 1080, 30), (1.0, 1.5), 2.4).unwrap(), "hue=h='540.0000*(t-1.000)'");
        assert_eq!(
            effect_filter("duotone", 0.0, 2.0, (1920, 1080, 30), (1.0, 1.0), 2.4).unwrap(),
            "colorchannelmixer=rr=0.5125:rg=0.6375:rb=0.1125:gr=0.0750:gg=0.5875:gb=0.2625:br=0.3375:bg=0.1875:bb=0.7750"
        );
    }

    #[test]
    fn draws_each_look_step_and_refuses_anything_else() {
        // No change at all for "none" amounts: the identity matrix.
        assert_eq!(look_filter("grayscale", 0.0, 2.4).unwrap(), ",colorchannelmixer=rr=1.00000:rg=0.00000:rb=0.00000:gr=0.00000:gg=1.00000:gb=0.00000:br=0.00000:bg=0.00000:bb=1.00000");
        assert!(look_filter("saturate", 1.0, 2.4).unwrap().contains("rr=1.00000:rg=0.00000"));
        assert!(look_filter("hue-rotate", 0.0, 2.4).unwrap().contains("rr=1.00000:rg=0.00000"));
        assert!(look_filter("grayscale", 1.0, 2.4).unwrap().contains("rr=0.21260:rg=0.71520:rb=0.07220"));
        assert_eq!(look_filter("contrast", 1.5, 2.4).unwrap(), ",lutrgb=r='(val-maxval/2)*1.5000+maxval/2':g='(val-maxval/2)*1.5000+maxval/2':b='(val-maxval/2)*1.5000+maxval/2'");
        assert!(look_filter("invert", 1.0, 2.4).unwrap().contains("r='val*-1.0000+maxval*1.0000'"));
        assert!(look_filter("warmth", 0.5, 2.4).unwrap().ends_with("rr=1.10000:rg=0.00000:rb=0.00000:gr=0.00000:gg=1.00000:gb=0.00000:br=0.00000:bg=0.00000:bb=0.90000"));
        assert!(look_filter("warmth", 1.5, 2.4).is_none());
        assert_eq!(
            look_filter("exposure", -1.0, 2.4).unwrap(),
            ",lutrgb=r='maxval*(0.35355*(val/maxval)/(1-0.64645*(val/maxval)))':g='maxval*(0.35355*(val/maxval)/(1-0.64645*(val/maxval)))':b='maxval*(0.35355*(val/maxval)/(1-0.64645*(val/maxval)))'"
        );
        assert!(look_filter("highlights", 0.5, 2.4).unwrap().starts_with(",lutrgb=r='maxval*((val/maxval)+0.5000*(val/maxval)*(val/maxval)*(1-(val/maxval)))'"));
        assert!(look_filter("shadows", -0.25, 2.4).unwrap().starts_with(",lutrgb=r='maxval*((val/maxval)-0.2500*(val/maxval)*(1-(val/maxval))*(1-(val/maxval)))'"));
        let sharp = look_filter("sharpen", 0.5, 2.4).unwrap();
        assert!(sharp.contains("scale=w=round(iw/2.4000):") && sharp.contains("0m='0 -275 0 -275 1100 -275 0 -275 0':") && sharp.ends_with("blend=all_mode=grainmerge:c3_mode=normal"), "{sharp}");
        assert!(look_filter("sharpen", -0.5, 2.4).is_none());
        assert!(look_filter("posterize", 1.0, 2.4).unwrap().starts_with(",lutrgb=r='maxval*min(floor(val/maxval*2),1)/1'"));
        assert!(look_filter("posterize", 2.0, 2.4).is_none());
        assert!(look_filter("exposure", 1.5, 2.4).is_none());
        // Remove a colour: effects.ts `keyLine` for #00b140 at 50 / 20; numbers it never sends are refused.
        assert_eq!(
            key_filter([-0.4203, 0.5024, -0.0821, 0.6887, 0.0492]).unwrap(),
            ",format=rgba,colorchannelmixer=ar=-0.4203:ag=0.5024:ab=-0.0821:aa=0.5,lutrgb=a='clip((0.6887-val/maxval)/0.0492,0,1)*maxval'"
        );
        assert!(key_filter([0.0, 0.0, 0.0, 0.6887, 0.0]).is_none());
        assert!(key_filter([f64::NAN, 0.5, 0.0, 0.6887, 0.05]).is_none());
        // Only the catalog's names and amounts reach FFmpeg.
        assert!(look_filter("saturate", 2.5, 2.4).is_none());
        assert!(look_filter("blur", 1.0, 2.4).is_none());
        assert_eq!(look_filter("lut:0123456789abcdef:Made up: 1", 0.35, 2.4).unwrap(), ",lut3d=file=lut-0123456789abcdef-350.cube:interp=tetrahedral");
        assert!(look_filter("lut:0123456789abcdef:x", 1.5, 2.4).is_none());
        assert!(look_filter("lut:x';drawtext:x", 1.0, 2.4).is_none());
        assert!(look_filter("brightness", f64::NAN, 2.4).is_none());
        assert!(look_filter("grayscale';drawtext", 1.0, 2.4).is_none());
    }

    #[test]
    fn a_gif_is_drawn_at_its_own_size_and_pace() {
        let spec = |more: &str| -> RenderSpec {
            serde_json::from_str(&format!(r#"{{"id":"t","media":[],"clips":[{{"role":"video","start":0,"in":0,"out":2}}],"width":640,"height":360,"fps":30,"output":"video","container":"gif","fileName":"t"{more}}}"#)).unwrap()
        };
        let frames = super::gif_frames(&spec(r#","gifWidth":1080,"gifFps":24"#));
        // Never wider than the project; no sound is mixed for it.
        assert_eq!((frames.gif_width, frames.fps, frames.clips[0].volume), (Some(640), 24, 0.0));
        let frames = super::gif_frames(&spec(r#","gifWidth":480"#));
        assert_eq!((frames.gif_width, frames.fps), (Some(480), 15));
        let [colours, gif] = gif_args(Path::new("output.gif"));
        assert!(colours.ends_with(&["-update".into(), "1".into(), "colours.png".into()]));
        assert!(gif.ends_with(&["-loop".into(), "0".into(), "output.gif".into()]));
    }
}
