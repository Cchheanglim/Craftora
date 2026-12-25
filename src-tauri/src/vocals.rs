//! The voice alone from a song, so whisper hears the words over the music ("Make lyrics" in the Transcript):
//! UVR-MDX-NET-Voc_FT from Ultimate Vocal Remover (its developers let other apps use their models with credit, MIT),
//! run through ONNX Runtime (`cutout.rs` loads it) on DirectML, else the processor. Measured on two songs, words wrong:
//! Large v3 Turbo 41% -> 39% and 14% -> 12%, Medium 50% -> 36% and 13% -> 11%.

use std::io::{Read, Seek, SeekFrom, Write};
use std::path::Path;

use ort::ep::{directml::PerformancePreference, DirectML, CPU};
use ort::session::Session;
use ort::value::Tensor;
use realfft::num_complex::Complex;
use realfft::RealFftPlanner;

/// The model's spectrogram: 7680-sample frames 1024 apart at 44.1 kHz, its lowest 3072 bands, 256 frames at a time.
const N_FFT: usize = 7680;
const HOP: usize = 1024;
const DIM_F: usize = 3072;
const DIM_T: usize = 256;
const CHUNK: usize = HOP * (DIM_T - 1);
/// Each piece's edges are heard again by the next one: only its middle is kept.
const TRIM: usize = N_FFT / 2;
const KEPT: usize = CHUNK - 2 * TRIM;

/// Puts the voice of the song in `song` (44.1 kHz stereo, interleaved f32) in its place; `progress` hears 0–100 and says
/// whether to go on.
pub(crate) fn voice_only(model: &Path, song: &Path, progress: impl Fn(f64) -> bool) -> Result<(), String> {
    let env = crate::cutout::ORT_ENV.get().ok_or("Couldn't load the voice model: ONNX Runtime isn't loaded.")?;
    let mut session = session(env, model)?;
    let mut spectra = Spectra::new();
    let file = std::fs::File::options().read(true).write(true).open(song).map_err(|e| format!("Couldn't read the song: {e}"))?;
    in_pieces(file, progress, |channels| {
        let mut input = vec![0.0_f32; 4 * DIM_F * DIM_T];
        for (c, channel) in channels.iter().enumerate() {
            let frames = spectra.forward(channel);
            for (t, frame) in frames.iter().enumerate() {
                for (f, bin) in frame[..DIM_F].iter().enumerate() {
                    input[((2 * c) * DIM_F + f) * DIM_T + t] = bin.re;
                    input[((2 * c + 1) * DIM_F + f) * DIM_T + t] = bin.im;
                }
            }
        }
        let tensor = Tensor::from_array(([1usize, 4, DIM_F, DIM_T], input)).map_err(|e| format!("Couldn't hear the voice: {e}"))?;
        let outputs = session.run(ort::inputs![tensor]).map_err(|e| format!("Couldn't hear the voice: {e}"))?;
        let (_, out) = outputs[0].try_extract_tensor::<f32>().map_err(|e| format!("Couldn't hear the voice: {e}"))?;
        Ok([0, 1].map(|c| {
            let frames: Vec<Vec<Complex<f32>>> = (0..DIM_T)
                .map(|t| {
                    let mut frame = vec![Complex::new(0.0, 0.0); N_FFT / 2 + 1];
                    for (f, bin) in frame[..DIM_F].iter_mut().enumerate() {
                        *bin = Complex::new(out[((2 * c) * DIM_F + f) * DIM_T + t], out[((2 * c + 1) * DIM_F + f) * DIM_T + t]);
                    }
                    frame
                })
                .collect();
            spectra.inverse(frames)
        }))
    })
}

/// Runs `voice` on each `CHUNK` samples of the song's two channels and writes its middle over the song, one piece in memory
/// at a time (whole, a 2-hour song took about 10 GB). Before the song and after it is silence.
fn in_pieces(mut song: impl Read + Write + Seek, progress: impl Fn(f64) -> bool, mut voice: impl FnMut(&[Vec<f32>; 2]) -> Result<[Vec<f32>; 2], String>) -> Result<(), String> {
    /// Two channels of f32.
    const FRAME: usize = 8;
    let failed = |e: std::io::Error| format!("Couldn't take the music out of the song: {e}");
    let n = song.seek(SeekFrom::End(0)).map_err(failed)? as usize / FRAME;
    let pieces = n.div_ceil(KEPT);
    let mut channels = [vec![0.0_f32; TRIM], vec![0.0_f32; TRIM]];
    let mut read = 0;
    for k in 0..pieces {
        // What the piece before didn't have: this one starts with its last 2 × TRIM samples.
        let more = (CHUNK - channels[0].len()).min(n - read);
        let mut bytes = vec![0u8; more * FRAME];
        song.seek(SeekFrom::Start((read * FRAME) as u64)).and_then(|_| song.read_exact(&mut bytes)).map_err(failed)?;
        read += more;
        let samples: Vec<f32> = bytes.as_chunks::<4>().0.iter().map(|&b| f32::from_le_bytes(b)).collect();
        for (c, channel) in channels.iter_mut().enumerate() {
            channel.extend(samples.iter().skip(c).step_by(2));
            channel.resize(CHUNK, 0.0);
        }
        let [left, right] = voice(&channels)?;
        let kept = TRIM..TRIM + KEPT.min(n - k * KEPT);
        let bytes: Vec<u8> = left[kept.clone()].iter().zip(&right[kept]).flat_map(|(l, r)| [l.to_le_bytes(), r.to_le_bytes()]).flatten().collect();
        // Already read this far, and TRIM further.
        song.seek(SeekFrom::Start((k * KEPT * FRAME) as u64)).and_then(|_| song.write_all(&bytes)).map_err(failed)?;
        channels.iter_mut().for_each(|channel| drop(channel.drain(..KEPT)));
        if !progress((k + 1) as f64 / pieces as f64 * 100.0) {
            return Err("Cancelled".into());
        }
    }
    song.flush().map_err(failed)
}

/// On DirectML when it loads (the model is plain convolutions), else the processor.
fn session(env: &ort::environment::Environment, model: &Path) -> Result<Session, String> {
    let directml = Session::builder(env)
        .map_err(|e| e.to_string())
        .and_then(|b| {
            b.with_execution_providers([DirectML::default().with_performance_preference(PerformancePreference::HighPerformance).build().error_on_failure(), CPU::default().build()])
                .map_err(|e| e.to_string())
        })
        .and_then(|mut b| b.commit_from_file(model).map_err(|e| e.to_string()));
    match directml {
        Ok(session) => Ok(session),
        Err(e) => {
            crate::diag::note(format!("vocals: DirectML unavailable ({e}), using the processor"));
            crate::cutout::build_cpu_session(env, model)
        }
    }
}

/// Short-time Fourier transforms as PyTorch's `stft`/`istft` make them (periodic Hann window, centred frames with the
/// ends mirrored), which the model was trained on.
struct Spectra {
    window: Vec<f32>,
    forward: std::sync::Arc<dyn realfft::RealToComplex<f32>>,
    inverse: std::sync::Arc<dyn realfft::ComplexToReal<f32>>,
}

impl Spectra {
    fn new() -> Self {
        let mut planner = RealFftPlanner::<f32>::new();
        let window = (0..N_FFT).map(|i| 0.5 - 0.5 * (2.0 * std::f32::consts::PI * i as f32 / N_FFT as f32).cos()).collect();
        Spectra { window, forward: planner.plan_fft_forward(N_FFT), inverse: planner.plan_fft_inverse(N_FFT) }
    }

    /// `DIM_T` frames of `piece` (`CHUNK` samples).
    fn forward(&mut self, piece: &[f32]) -> Vec<Vec<Complex<f32>>> {
        let half = N_FFT / 2;
        let mut padded = Vec::with_capacity(piece.len() + N_FFT);
        padded.extend((1..=half).rev().map(|i| piece[i]));
        padded.extend_from_slice(piece);
        padded.extend((1..=half).map(|i| piece[piece.len() - 1 - i]));
        (0..DIM_T)
            .map(|t| {
                let mut frame: Vec<f32> = padded[t * HOP..t * HOP + N_FFT].iter().zip(&self.window).map(|(x, w)| x * w).collect();
                let mut bins = self.forward.make_output_vec();
                // Only fails on wrong lengths, which these aren't.
                let _ = self.forward.process(&mut frame, &mut bins);
                bins
            })
            .collect()
    }

    /// `CHUNK` samples back from `DIM_T` frames.
    fn inverse(&mut self, frames: Vec<Vec<Complex<f32>>>) -> Vec<f32> {
        let mut sum = vec![0.0_f32; CHUNK + N_FFT];
        let mut weight = vec![0.0_f32; CHUNK + N_FFT];
        for (t, mut bins) in frames.into_iter().enumerate() {
            // A real signal's lowest and highest bands have no imaginary part.
            bins[0].im = 0.0;
            bins[N_FFT / 2].im = 0.0;
            let mut frame = self.inverse.make_output_vec();
            let _ = self.inverse.process(&mut bins, &mut frame);
            for (i, (x, w)) in frame.iter().zip(&self.window).enumerate() {
                sum[t * HOP + i] += x / N_FFT as f32 * w;
                weight[t * HOP + i] += w * w;
            }
        }
        (N_FFT / 2..N_FFT / 2 + CHUNK).map(|i| sum[i] / weight[i].max(1e-8)).collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The song piece by piece from its file, against the whole song in memory as it was done before: the same samples. In
    /// place of the model, something that depends on each sample's neighbours as far as TRIM away.
    #[test]
    fn a_song_in_pieces_is_the_whole_song() {
        let echo = |channel: &[f32]| -> Vec<f32> { (0..CHUNK).map(|i| channel[i] + 0.5 * if i >= TRIM { channel[i - TRIM] } else { 9.0 } - 0.25 * channel.get(i + TRIM).unwrap_or(&9.0)).collect() };
        for n in [0, 1, TRIM, KEPT - 1, KEPT, KEPT + 1, CHUNK, 2 * KEPT - TRIM, 3 * KEPT + 12_345] {
            let mix: Vec<f32> = (0..2 * n).map(|i| (i as f32 * 0.013).sin() + if i % 2 == 0 { 0.1 } else { -0.2 }).collect();
            let pad = KEPT - n % KEPT;
            let whole: Vec<Vec<f32>> = (0..2)
                .map(|c| {
                    let mut padded = vec![0.0; TRIM];
                    padded.extend(mix.iter().skip(c).step_by(2));
                    padded.resize(TRIM + n + pad + TRIM, 0.0);
                    (0..n + pad).step_by(KEPT).flat_map(|at| echo(&padded[at..at + CHUNK])[TRIM..CHUNK - TRIM].to_vec()).collect()
                })
                .collect();
            let expected: Vec<u8> = (0..n).flat_map(|i| [whole[0][i], whole[1][i]]).flat_map(f32::to_le_bytes).collect();
            let mut song: Vec<u8> = mix.iter().flat_map(|x| x.to_le_bytes()).collect();
            let shown = std::cell::RefCell::new(Vec::new());
            let progress = |p| {
                shown.borrow_mut().push(p);
                true
            };
            in_pieces(std::io::Cursor::new(&mut song), progress, |channels| Ok([echo(&channels[0]), echo(&channels[1])])).unwrap();
            assert!(song == expected, "{n} samples");
            assert_eq!(shown.borrow().last().copied(), (n > 0).then_some(100.0));
        }
        // Cancelled: it stops after the piece it's at.
        let heard = std::cell::Cell::new(0);
        let stopped = in_pieces(std::io::Cursor::new(vec![0u8; 5 * KEPT * 8]), |_| heard.get() < 2, |channels| {
            heard.set(heard.get() + 1);
            Ok(channels.clone())
        });
        assert_eq!((stopped, heard.get()), (Err("Cancelled".into()), 2));
    }

    #[test]
    fn spectra_give_the_sound_back() {
        let piece: Vec<f32> = (0..CHUNK).map(|i| (i as f32 * 0.01).sin() * 0.5 + (i as f32 * 0.37).cos() * 0.2).collect();
        let mut spectra = Spectra::new();
        let frames = spectra.forward(&piece);
        assert_eq!((frames.len(), frames[0].len()), (DIM_T, N_FFT / 2 + 1));
        let back = spectra.inverse(frames);
        let worst = piece.iter().zip(&back).map(|(a, b)| (a - b).abs()).fold(0.0, f32::max);
        assert!(worst < 1e-3, "{worst}");
    }
}
