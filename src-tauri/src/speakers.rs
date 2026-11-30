//! Who is speaking, for captions made from the sound: a speaker model (3D-Speaker CAM++, 28 MB, downloaded with the
//! speech model) turns 1.5 s of a voice into a fingerprint, and lines whose fingerprints are alike get the same
//! speaker number (1 for the first voice heard, 2 for the next…). Measured on two voices taking turns: 49 of 50
//! windows right; on a 30-minute anime episode, 5 main voices and a few small ones, in 19 s.

use std::io::{Read, Seek, SeekFrom};
use std::path::Path;

use ort::session::Session;
use ort::value::Tensor;
use tauri::AppHandle;

const RATE: f64 = 16_000.0;
/// Each fingerprint hears this much; a line is heard in windows this far apart.
const WINDOW: f64 = 1.5;
const HOP: f64 = 0.5;
/// Fingerprints at least this alike are one voice. Two voices scored 0.10–0.27, one voice 0.58–0.89; shouting and
/// calm lines of one anime character often under 0.4 (26 "voices" in one episode at 0.4, 12 at 0.25).
const SAME_VOICE: f32 = 0.25;

pub(crate) struct Speakers {
    session: Session,
    /// Each voice's fingerprints added up, in the order they were first heard.
    voices: Vec<Vec<f32>>,
}

impl Speakers {
    pub(crate) fn new(app: &AppHandle, model: &Path) -> Result<Self, String> {
        crate::cutout::ensure_ort_loaded(app)?;
        let env = crate::cutout::ORT_ENV.get().ok_or("Couldn't load the speaker model.")?;
        Ok(Self { session: crate::cutout::build_cpu_session(env, model)?, voices: Vec::new() })
    }

    /// Each line's speaker number (1, 2…), the same voice keeping its number across a long video's pieces. `wav` is
    /// whisper's 16 kHz mono sound; `lines` are seconds in it.
    pub(crate) fn label(&mut self, wav: &Path, lines: &[(f64, f64)]) -> Result<Vec<u32>, String> {
        let Some(from) = lines.iter().map(|l| l.0).reduce(f64::min) else { return Ok(Vec::new()) };
        let to = lines.iter().map(|l| l.1).fold(from, f64::max) + WINDOW;
        let from = (from - WINDOW).max(0.0);
        let sound = read_samples(wav, from, to)?;
        let mut heard: Vec<(usize, Vec<f32>)> = Vec::new();
        for (i, &(start, end)) in lines.iter().enumerate() {
            for (a, b) in windows(start, end) {
                let piece = &sound[((a - from) * RATE) as usize..(((b - from) * RATE) as usize).min(sound.len())];
                if piece.len() >= 400 {
                    heard.push((i, self.fingerprint(piece)?));
                }
            }
        }
        for (_, print) in &heard {
            match self.closest(print).filter(|&(_, alike)| alike >= SAME_VOICE) {
                Some((voice, _)) => self.voices[voice].iter_mut().zip(print).for_each(|(sum, x)| *sum += x),
                None => self.voices.push(print.clone()),
            }
        }
        // Again against the voices as they ended up: a line heard before its voice was well known moves to it.
        let mut votes = vec![std::collections::BTreeMap::<usize, u32>::new(); lines.len()];
        for (i, print) in &heard {
            if let Some((voice, _)) = self.closest(print) {
                *votes[*i].entry(voice).or_default() += 1;
            }
        }
        Ok(votes.iter().map(|v| v.iter().max_by_key(|(_, n)| **n).map_or(0, |(voice, _)| *voice as u32 + 1)).collect())
    }

    fn closest(&self, print: &[f32]) -> Option<(usize, f32)> {
        self.voices
            .iter()
            .map(|sum| {
                let norm = sum.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-6);
                sum.iter().zip(print).map(|(a, b)| a * b).sum::<f32>() / norm
            })
            .enumerate()
            .max_by(|a, b| a.1.total_cmp(&b.1))
    }

    /// The voice's fingerprint (192 numbers, length 1).
    fn fingerprint(&mut self, samples: &[f32]) -> Result<Vec<f32>, String> {
        let mut feats = fbank(samples);
        let frames = feats.len() / BANDS;
        // The model wants each band's mean taken off (3D-Speaker's "global-mean").
        for band in 0..BANDS {
            let mean = (0..frames).map(|f| feats[f * BANDS + band]).sum::<f32>() / frames as f32;
            (0..frames).for_each(|f| feats[f * BANDS + band] -= mean);
        }
        let input = Tensor::from_array(([1usize, frames, BANDS], feats)).map_err(|e| format!("Couldn't hear the speakers: {e}"))?;
        let outputs = self.session.run(ort::inputs![input]).map_err(|e| format!("Couldn't hear the speakers: {e}"))?;
        let (_, out) = outputs[0].try_extract_tensor::<f32>().map_err(|e| format!("Couldn't hear the speakers: {e}"))?;
        let norm = out.iter().map(|x| x * x).sum::<f32>().sqrt().max(1e-6);
        Ok(out.iter().map(|x| x / norm).collect())
    }
}

/// The windows a line is heard in: 1.5 s every 0.5 s, or 1.5 s around the middle of a shorter line.
fn windows(start: f64, end: f64) -> Vec<(f64, f64)> {
    if end - start < WINDOW {
        let middle = (start + end) / 2.0;
        return vec![((middle - WINDOW / 2.0).max(0.0), middle + WINDOW / 2.0)];
    }
    let mut out = Vec::new();
    let mut at = start;
    while at + WINDOW <= end + 0.25 {
        out.push((at, at + WINDOW));
        at += HOP;
    }
    out
}

/// `from`–`to` seconds of a 16-bit mono WAV as samples from -1 to 1.
pub(crate) fn read_samples(wav: &Path, from: f64, to: f64) -> Result<Vec<f32>, String> {
    let mut file = std::fs::File::open(wav).map_err(|e| format!("Couldn't read the sound: {e}"))?;
    // FFmpeg may put a LIST chunk before the samples: find "data".
    let mut head = vec![0u8; 4096];
    let n = file.read(&mut head).map_err(|e| e.to_string())?;
    let data = head[..n].windows(4).position(|w| w == b"data").ok_or("Couldn't read the sound.")? + 8;
    let first = data as u64 + (from * RATE) as u64 * 2;
    file.seek(SeekFrom::Start(first)).map_err(|e| e.to_string())?;
    let mut bytes = Vec::new();
    file.take(((to - from) * RATE) as u64 * 2).read_to_end(&mut bytes).map_err(|e| e.to_string())?;
    Ok(bytes.as_chunks::<2>().0.iter().map(|&b| f32::from(i16::from_le_bytes(b)) / 32768.0).collect())
}

const BANDS: usize = 80;
const FRAME: usize = 400;
const SHIFT: usize = 160;
const FFT: usize = 512;

/// Kaldi-style log mel filterbank, as the model was trained on: 25 ms frames every 10 ms, DC removed, pre-emphasis
/// 0.97, Povey window, 512-point power spectrum, 80 bands from 20 Hz. Frames × 80, row by row.
fn fbank(samples: &[f32]) -> Vec<f32> {
    static BANKS: std::sync::OnceLock<Vec<[f32; FFT / 2 + 1]>> = std::sync::OnceLock::new();
    let banks = BANKS.get_or_init(mel_banks);
    let window: Vec<f64> = (0..FRAME).map(|i| (0.5 - 0.5 * (2.0 * std::f64::consts::PI * i as f64 / (FRAME - 1) as f64).cos()).powf(0.85)).collect();
    let frames = if samples.len() < FRAME { 0 } else { 1 + (samples.len() - FRAME) / SHIFT };
    let mut out = Vec::with_capacity(frames * BANDS);
    for f in 0..frames {
        let x = &samples[f * SHIFT..f * SHIFT + FRAME];
        let mean = x.iter().map(|&v| f64::from(v)).sum::<f64>() / FRAME as f64;
        let mut re = [0f64; FFT];
        let mut im = [0f64; FFT];
        for i in 0..FRAME {
            let here = f64::from(x[i]) - mean;
            let before = if i == 0 { here } else { f64::from(x[i - 1]) - mean };
            re[i] = (here - 0.97 * before) * window[i];
        }
        fft(&mut re, &mut im);
        let power: Vec<f64> = (0..=FFT / 2).map(|k| re[k] * re[k] + im[k] * im[k]).collect();
        for bank in banks {
            let energy: f64 = bank.iter().zip(&power).map(|(w, p)| f64::from(*w) * p).sum();
            out.push(energy.max(f64::from(f32::EPSILON)).ln() as f32);
        }
    }
    out
}

fn mel_banks() -> Vec<[f32; FFT / 2 + 1]> {
    let mel = |hz: f64| 1127.0 * (1.0 + hz / 700.0).ln();
    let (low, high) = (mel(20.0), mel(RATE / 2.0));
    let edge = |i: usize| low + (high - low) * i as f64 / (BANDS + 1) as f64;
    (0..BANDS)
        .map(|b| {
            let (left, centre, right) = (edge(b), edge(b + 1), edge(b + 2));
            let mut bank = [0f32; FFT / 2 + 1];
            for (k, w) in bank.iter_mut().enumerate() {
                let m = mel(k as f64 * RATE / FFT as f64);
                *w = ((m - left) / (centre - left)).min((right - m) / (right - centre)).max(0.0) as f32;
            }
            bank
        })
        .collect()
}

/// In-place radix-2 FFT.
fn fft(re: &mut [f64; FFT], im: &mut [f64; FFT]) {
    let mut j = 0;
    for i in 1..FFT {
        let mut bit = FFT >> 1;
        while j & bit != 0 {
            j ^= bit;
            bit >>= 1;
        }
        j |= bit;
        if i < j {
            re.swap(i, j);
            im.swap(i, j);
        }
    }
    let mut len = 2;
    while len <= FFT {
        let angle = -2.0 * std::f64::consts::PI / len as f64;
        for start in (0..FFT).step_by(len) {
            for k in 0..len / 2 {
                let (wr, wi) = ((angle * k as f64).cos(), (angle * k as f64).sin());
                let (a, b) = (start + k, start + k + len / 2);
                let (xr, xi) = (re[b] * wr - im[b] * wi, re[b] * wi + im[b] * wr);
                re[b] = re[a] - xr;
                im[b] = im[a] - xi;
                re[a] += xr;
                im[a] += xi;
            }
        }
        len <<= 1;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fft_finds_a_tone() {
        // 1 kHz at 16 kHz in 512 points: all its power in bin 32.
        let mut re = [0f64; FFT];
        let mut im = [0f64; FFT];
        re.iter_mut().enumerate().for_each(|(i, v)| *v = (2.0 * std::f64::consts::PI * 32.0 * i as f64 / FFT as f64).sin());
        fft(&mut re, &mut im);
        let power: Vec<f64> = (0..=FFT / 2).map(|k| re[k] * re[k] + im[k] * im[k]).collect();
        let loudest = power.iter().enumerate().max_by(|a, b| a.1.total_cmp(b.1)).unwrap().0;
        assert_eq!(loudest, 32);
        assert!(power[32] > 1000.0 * power[40]);
    }

    #[test]
    fn hears_a_line_in_windows() {
        let rounded = |w: Vec<(f64, f64)>| w.into_iter().map(|(a, b)| ((a * 100.0).round() / 100.0, (b * 100.0).round() / 100.0)).collect::<Vec<_>>();
        assert_eq!(rounded(windows(10.0, 10.6)), [(9.55, 11.05)]);
        assert_eq!(rounded(windows(0.0, 2.6)), [(0.0, 1.5), (0.5, 2.0), (1.0, 2.5)]);
        // A short line at the very start doesn't reach before the sound.
        assert_eq!(windows(0.0, 0.4)[0].0, 0.0);
    }

    #[test]
    fn makes_an_fbank_like_kaldi() {
        // One second of a 440 Hz tone, against the NumPy version the model was checked with (49 of 50 windows right).
        let tone: Vec<f32> = (0..16_000).map(|i| (2.0 * std::f32::consts::PI * 440.0 * i as f32 / 16_000.0).sin() * 0.5).collect();
        let feats = fbank(&tone);
        assert_eq!(feats.len(), 98 * BANDS);
        let loudest = feats[..BANDS].iter().enumerate().max_by(|a, b| a.1.total_cmp(b.1)).unwrap().0;
        assert_eq!(loudest, 14);
        let frame = &feats[5 * BANDS..6 * BANDS];
        let expected = [(0, -11.5712), (1, -10.9645), (2, -11.5497), (3, -12.6067), (4, -10.4289), (5, -9.1064), (40, -15.9424)];
        for (band, value) in expected {
            assert!((frame[band] - value).abs() < 0.01, "band {band}: {} not {value}", frame[band]);
        }
    }
}
