//! Beat markers: where the beats of a clip's sound fall, for the timeline to mark and snap to. The usual way of finding
//! them (Ellis, "Beat Tracking by Dynamic Programming", 2007): how strongly the sound starts something new at each
//! moment, the beat length that fits those starts best, then the run of beats that sits on the most of them.

use std::path::Path;

use realfft::RealFftPlanner;
use serde::Serialize;
use tauri::{AppHandle, State};

use crate::engine::{run_to_end, FFMPEG};
use crate::local::{normalize, OpenedFiles};

/// The sound is read at this rate: drums and bass are all well under half of it.
const RATE: usize = 11_025;
/// Samples from one moment to the next: 100 moments a second.
const HOP: usize = 110;
/// Samples looked at round each moment (46 ms).
const WINDOW: usize = 512;
/// Loudness is compared in this many bands, low to high.
const BANDS: usize = 24;
/// How firmly the beats keep their pace: higher ignores off-beat hits more, lower follows a drifting tempo more.
const STEADY: f32 = 100.0;
/// shortcut: only the first hour of a clip gets beats (80 MB of sound in memory); read it in parts if anyone needs more.
const MAX_SECONDS: f64 = 3600.0;

/// The beats' times in the file (seconds), and which of the first four starts a bar.
#[derive(Debug, Serialize)]
pub struct Beats {
    times: Vec<f64>,
    first: usize,
}

/// The beats of the part `start` to `end` (seconds) of an opened file's sound; none where nothing beats.
#[tauri::command]
pub async fn find_beats(app: AppHandle, opened: State<'_, OpenedFiles>, path: String, start: f64, end: f64) -> Result<Beats, String> {
    let path = normalize(Path::new(&path))?;
    if !opened.contains(&path) {
        return Err("Open the file first.".into());
    }
    let (from, length) = (format!("{:.3}", start.max(0.0)), format!("{:.3}", (end - start).clamp(0.0, MAX_SECONDS)));
    let rate = RATE.to_string();
    // `first_pts=0`: a sound that starts later than its video keeps its place.
    let args = ["-hide_banner", "-v", "error", "-ss", &from, "-t", &length, "-i", &path.to_string_lossy(), "-vn", "-ac", "1", "-af", "aresample=async=1:first_pts=0", "-ar", &rate, "-f", "s16le", "pipe:1"];
    let output = run_to_end(&app, FFMPEG, &args).await?;
    if !output.status.success() {
        return Err("Couldn't read this clip's sound.".into());
    }
    let samples: Vec<f32> = output.stdout.as_chunks::<2>().0.iter().map(|&s| f32::from(i16::from_le_bytes(s)) / 32768.0).collect();
    let mut beats = tauri::async_runtime::spawn_blocking(move || beats_in(&samples)).await.map_err(|e| format!("Couldn't find the beats: {e}"))?;
    for t in &mut beats.times {
        *t = ((*t + start.max(0.0)) * 1000.0).round() / 1000.0;
    }
    Ok(beats)
}

fn beats_in(samples: &[f32]) -> Beats {
    let none = Beats { times: Vec::new(), first: 0 };
    let (all, low) = starts(samples);
    // Nothing starts anywhere (silence, or one held note).
    if all.len() < 200 || all.iter().all(|&v| v <= 0.0) {
        return none;
    }
    let beats = track(&all, beat_length(&all, &low));
    // The run goes on through a silent start or end: only the beats from the first to the last that hit something.
    let near = |list: &[f32], b: usize| list[b.saturating_sub(3)..(b + 4).min(list.len())].iter().copied().fold(0.0, f32::max);
    let hits: Vec<f32> = beats.iter().map(|&b| near(&all, b)).collect();
    let enough = 0.5 * (hits.iter().map(|h| h * h).sum::<f32>() / hits.len().max(1) as f32).sqrt();
    let (Some(a), Some(b)) = (hits.iter().position(|&h| h > enough), hits.iter().rposition(|&h| h > enough)) else { return none };
    let beats = &beats[a..=b];
    // A bar starts on the beat of four with the most bass.
    let bass = |k: usize| beats.iter().skip(k).step_by(4).map(|&b| near(&low, b)).sum::<f32>() / beats.len().saturating_sub(k).div_ceil(4).max(1) as f32;
    let first = (0..4).max_by(|&a, &b| bass(a).total_cmp(&bass(b))).unwrap_or(0);
    // The window hears a start just before its middle gets there: one moment later is the start itself.
    Beats { times: beats.iter().map(|&b| ((b + 1) * HOP) as f64 / RATE as f64).collect(), first }
}

/// How strongly something new starts at each moment, over all the sound and in the bass alone: each band's rise in
/// loudness since the moment before, less what's usual round there.
fn starts(samples: &[f32]) -> (Vec<f32>, Vec<f32>) {
    let peak = samples.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    if peak < 0.001 {
        return (Vec::new(), Vec::new());
    }
    let fft = RealFftPlanner::<f32>::new().plan_fft_forward(WINDOW);
    let (mut input, mut output) = (fft.make_input_vec(), fft.make_output_vec());
    let hann: Vec<f32> = (0..WINDOW).map(|i| 0.5 - 0.5 * (std::f32::consts::TAU * i as f32 / WINDOW as f32).cos()).collect();
    // Bands evenly spread by pitch from 40 Hz to the top; each at least one step of the FFT wide.
    let edge = |b: usize| 40.0 * (RATE as f32 / 2.0 / 40.0).powf(b as f32 / BANDS as f32) * WINDOW as f32 / RATE as f32;
    let bands: Vec<(usize, usize)> = (0..BANDS).map(|b| (edge(b) as usize, (edge(b + 1) as usize).max(edge(b) as usize + 1).min(WINDOW / 2 + 1))).collect();
    let bass = bands.iter().filter(|b| b.1 * RATE / WINDOW <= 200).count().max(1);
    let mut before = vec![0.0f32; BANDS];
    let (mut all, mut low) = (Vec::new(), Vec::new());
    for k in 0..samples.len() / HOP {
        // The window sits round its moment.
        for (i, v) in input.iter_mut().enumerate() {
            let at = (k * HOP + i).checked_sub(WINDOW / 2);
            *v = at.and_then(|at| samples.get(at)).map_or(0.0, |s| s / peak * hann[i]);
        }
        if fft.process(&mut input, &mut output).is_err() {
            break;
        }
        let (mut rise, mut bass_rise) = (0.0, 0.0);
        for (b, &(from, to)) in bands.iter().enumerate() {
            let loud = (1.0 + output[from..to].iter().map(|c| c.norm()).sum::<f32>()).ln();
            let up = (loud - before[b]).max(0.0);
            before[b] = loud;
            rise += up;
            if b < bass {
                bass_rise += up;
            }
        }
        all.push(rise);
        low.push(bass_rise);
    }
    (above_usual(&all), above_usual(&low))
}

/// Each value less the average of the second round it, never below 0, in shares of their usual size.
fn above_usual(values: &[f32]) -> Vec<f32> {
    let mut sums = vec![0.0f64];
    for v in values {
        sums.push(sums[sums.len() - 1] + f64::from(*v));
    }
    let half = RATE / HOP / 2;
    let out: Vec<f32> = values
        .iter()
        .enumerate()
        .map(|(i, v)| {
            let (a, b) = (i.saturating_sub(half), (i + half + 1).min(values.len()));
            (v - ((sums[b] - sums[a]) / (b - a) as f64) as f32).max(0.0)
        })
        .collect();
    let size = (out.iter().map(|v| v * v).sum::<f32>() / out.len().max(1) as f32).sqrt();
    if size <= 1e-6 { vec![0.0; out.len()] } else { out.iter().map(|v| v / size).collect() }
}

/// The beat length (in moments) whose repeats line up best, leaning to about 120 a minute (50 to 200 are tried). The bass
/// counts on its own too: a hi-hat between the beats looks like a beat to the whole sound, never to the bass.
fn beat_length(all: &[f32], low: &[f32]) -> f32 {
    let a_minute = 60.0 * RATE as f32 / HOP as f32;
    let (short, long) = ((a_minute / 200.0) as usize, ((a_minute / 50.0) as usize).min(all.len() / 2));
    let together = |starts: &[f32], lag: usize| starts.iter().zip(&starts[lag..]).map(|(a, b)| a * b).sum::<f32>() / (starts.len() - lag) as f32;
    let score = |lag: usize| (together(all, lag) + together(low, lag)) * (-0.5 * ((lag as f32 * 120.0 / a_minute).log2() / 0.9).powi(2)).exp();
    let best = (short..=long).max_by(|&a, &b| score(a).total_cmp(&score(b))).unwrap_or(short);
    // Between two whole moments: the top of the curve through the best and its neighbours.
    let (l, m, r) = (score(best - 1), score(best), score(best + 1));
    let bend = l - 2.0 * m + r;
    best as f32 + if bend < 0.0 { (0.5 * (l - r) / bend).clamp(-0.5, 0.5) } else { 0.0 }
}

/// The run of moments about `length` apart that sits on the strongest starts.
fn track(starts: &[f32], length: f32) -> Vec<usize> {
    let (near, far) = ((length / 2.0).round().max(1.0) as usize, (length * 2.0).round() as usize);
    // Each step's cost for not being `length`, worked out once.
    let cost: Vec<f32> = (near..=far).map(|step| STEADY * (step as f32 / length).ln().powi(2)).collect();
    let mut total = vec![0.0f32; starts.len()];
    let mut from: Vec<Option<usize>> = vec![None; starts.len()];
    for t in 0..starts.len() {
        let best = (near..=far.min(t)).map(|step| (total[t - step] - cost[step - near], t - step)).max_by(|a, b| a.0.total_cmp(&b.0));
        total[t] = starts[t];
        if let Some((score, at)) = best.filter(|b| b.0 > 0.0) {
            total[t] += score;
            from[t] = Some(at);
        }
    }
    let mut at = (starts.len().saturating_sub(far)..starts.len()).max_by(|&a, &b| total[a].total_cmp(&total[b]));
    let mut beats = Vec::new();
    while let Some(b) = at {
        beats.push(b);
        at = from[b];
    }
    beats.reverse();
    beats
}

#[cfg(test)]
mod tests {
    use super::{beats_in, RATE};

    /// A made-up song: a bass drum on every beat (louder on each bar's first), a hiss between them, a held note under it.
    fn song(bpm: f64, start: f64, seconds: f64, bar: usize) -> Vec<f32> {
        let step = 60.0 / bpm;
        let mut noise = 1u32;
        (0..(seconds * RATE as f64) as usize)
            .map(|i| {
                let t = i as f64 / RATE as f64;
                noise = noise.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                if t < start {
                    return 0.0;
                }
                let into = (t - start) % step;
                let beat = ((t - start) / step) as usize;
                let loud = if beat % 4 == bar { 0.9 } else { 0.45 };
                let drum = loud * (std::f64::consts::TAU * 60.0 * into).sin() * (-14.0 * into).exp();
                let off = (into - step / 2.0).max(0.0);
                let hiss = if into >= step / 2.0 { 0.08 * (f64::from(noise >> 16) / 32768.0 - 1.0) * (-60.0 * off).exp() } else { 0.0 };
                (drum + hiss + 0.03 * (std::f64::consts::TAU * 330.0 * t).sin()) as f32
            })
            .collect()
    }

    #[test]
    fn finds_the_beats_and_the_bars() {
        // The very fast one is counted at half its pace, as people count it: every other beat.
        for (bpm, start, bar, every) in [(120.0, 0.7, 0, 1.0), (93.0, 0.25, 2, 1.0), (140.0, 1.4, 1, 1.0), (174.0, 0.0, 0, 2.0)] {
            let found = beats_in(&song(bpm, start, 24.0, bar));
            let step = 60.0 / bpm;
            let expected = (24.0 - start) / step / every;
            assert!((found.times.len() as f64 - expected).abs() <= 3.0, "{bpm}: {} beats", found.times.len());
            for t in &found.times {
                let beat = ((t - start) / step).round();
                assert!((t - start - beat * step).abs() < 0.02, "{bpm}: a beat at {t}");
            }
            let first = ((found.times[found.first] - start) / step).round() as i64;
            assert_eq!(first.rem_euclid(4), bar as i64, "{bpm}: bars");
        }
    }

    #[test]
    fn nothing_beats_in_silence() {
        assert!(beats_in(&vec![0.0; RATE * 10]).times.is_empty() && beats_in(&[]).times.is_empty());
    }
}
