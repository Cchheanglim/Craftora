//! The Image editor's Remove brush: an AI eraser (LaMa, by Samsung Research, Apache 2.0) that paints what could be behind
//! a thing in a photo. Downloaded once (208 MB), only after the person says yes, and run here. The page shrinks the part
//! of the photo round the hole to 512 × 512, all the network takes, and brings the answer back to full size (lib/erase.ts).

use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::Duration;

use ort::ep::CPU;
use ort::session::Session;
use ort::value::Tensor;
use tauri::ipc::{InvokeBody, Request, Response};
use tauri::AppHandle;

use crate::speech::{self, SpeechModel};

const SIDE: usize = 512;
const PIXELS: usize = SIDE * SIDE;
const ERASER: SpeechModel = SpeechModel {
    id: "eraser",
    repo: "Carve/LaMa-ONNX",
    file: "lama_fp32.onnx",
    bytes: 208_044_816,
    sha256: "1faef5301d78db7dda502fe59966957ec4b79dd64e16f03ed96913c7a4eb68d6",
    dtw: "",
};

/// Kept for the next stroke (it takes 5 s to load and 800 MB), and let go a minute after the last one.
static LOADED: Mutex<Option<Session>> = Mutex::new(None);
static USES: AtomicU64 = AtomicU64::new(0);

fn let_go() {
    *LOADED.lock().unwrap_or_else(PoisonError::into_inner) = None;
}

/// Whether the AI eraser is on this PC.
#[tauri::command]
pub fn eraser_ready(app: AppHandle) -> bool {
    speech::on_disk(&app, &ERASER).is_ok_and(|(_, there)| there)
}

/// Downloads the AI eraser; `speech-progress` "model" and `cancel_captions` go by the id "eraser".
#[tauri::command]
pub async fn get_eraser(app: AppHandle) -> Result<(), String> {
    speech::cancellable(ERASER.id, async move { speech::model(&app, ERASER.id, &ERASER).await.map(|_| ()) }).await
}

#[tauri::command]
pub fn delete_eraser(app: AppHandle) -> Result<(), String> {
    let_go();
    match std::fs::remove_file(speech::on_disk(&app, &ERASER)?.0) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("Couldn't delete the AI eraser: {e}")),
        _ => Ok(()),
    }
}

/// The request's body is a 512 × 512 picture (RGBA, see-through = missing); the answer is the same with those pixels made
/// up from the others, all solid.
#[tauri::command]
pub async fn erase_fill(app: AppHandle, request: Request<'_>) -> Result<Response, String> {
    let InvokeBody::Raw(rgba) = request.body() else {
        return Err("The picture didn't arrive.".into());
    };
    if rgba.len() != PIXELS * 4 {
        return Err("The picture isn't the size the AI eraser takes.".into());
    }
    let rgba = rgba.clone();
    // The stroke before's minute doesn't end it halfway.
    USES.fetch_add(1, Ordering::Relaxed);
    let filled = tauri::async_runtime::spawn_blocking(move || fill(&app, rgba)).await.map_err(|e| e.to_string())?;
    let mine = USES.fetch_add(1, Ordering::Relaxed) + 1;
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(Duration::from_secs(60)).await;
        if USES.load(Ordering::Relaxed) == mine {
            let_go();
            // Its answer was sharpened too (erase.ts).
            crate::upscale::let_go();
        }
    });
    filled.map(Response::new)
}

fn fill(app: &AppHandle, mut rgba: Vec<u8>) -> Result<Vec<u8>, String> {
    let (path, there) = speech::on_disk(app, &ERASER)?;
    if !there {
        return Err("The AI eraser isn't on this PC yet.".into());
    }
    // Before any tensor: ort's first call would otherwise load Windows' own older onnxruntime.dll by name.
    crate::cutout::ensure_ort_loaded(app)?;
    let env = crate::cutout::ORT_ENV.get().ok_or("Couldn't load the AI eraser: ONNX Runtime isn't loaded.")?;
    let (image, mask) = input(&rgba);
    let mut loaded = LOADED.lock().unwrap_or_else(PoisonError::into_inner);
    if loaded.is_none() {
        // shortcut: always the processor (4 s on 8 cores); DirectML can't run this file, a rewritten one took 0.4 s.
        // One picture at a time, said up front: left open, planning its 17,000 steps took 20 s more.
        let made = || -> ort::Result<Session> { Session::builder(env)?.with_execution_providers([CPU::default().build()])?.with_dimension_override("batch", 1)?.commit_from_file(&path) };
        *loaded = Some(made().map_err(|e| format!("Couldn't load the AI eraser: {e}"))?);
    }
    let session = loaded.as_mut().expect("just loaded");
    let image = Tensor::from_array(([1, 3, SIDE, SIDE], image)).map_err(|e| format!("Couldn't prepare the picture: {e}"))?;
    let mask = Tensor::from_array(([1, 1, SIDE, SIDE], mask)).map_err(|e| format!("Couldn't prepare the picture: {e}"))?;
    let outputs = session.run(ort::inputs!["image" => &image, "mask" => &mask]).map_err(|e| format!("The AI eraser stopped: {e}"))?;
    let (_, result) = outputs[0].try_extract_tensor::<f32>().map_err(|e| format!("Couldn't read the AI eraser's picture: {e}"))?;
    if result.len() != PIXELS * 3 {
        return Err("Couldn't read the AI eraser's picture: unexpected size.".into());
    }
    put(&mut rgba, result);
    Ok(rgba)
}

/// The network's two inputs, colour by colour: the picture 0 to 1, and 1 where it's missing.
fn input(rgba: &[u8]) -> (Vec<f32>, Vec<f32>) {
    let image = (0..3).flat_map(|c| rgba.iter().skip(c).step_by(4).map(|&v| v as f32 / 255.0)).collect();
    (image, rgba.iter().skip(3).step_by(4).map(|&a| if a == 0 { 1.0 } else { 0.0 }).collect())
}

/// The network's answer (0 to 255, colour by colour) in the missing pixels, now solid.
fn put(rgba: &mut [u8], result: &[f32]) {
    let plane = rgba.len() / 4;
    for (i, pixel) in rgba.chunks_exact_mut(4).enumerate() {
        if pixel[3] == 0 {
            (0..3).for_each(|c| pixel[c] = result[c * plane + i].round().clamp(0.0, 255.0) as u8);
            pixel[3] = 255;
        }
    }
}

#[cfg(test)]
mod tests {
    use super::{input, put};

    #[test]
    fn only_the_missing_pixels_change() {
        let mut rgba = vec![255, 0, 51, 255, 9, 9, 9, 0];
        assert_eq!(input(&rgba), (vec![1.0, 9.0 / 255.0, 0.0, 9.0 / 255.0, 0.2, 9.0 / 255.0], vec![0.0, 1.0]));
        put(&mut rgba, &[1.0, 200.4, 1.0, 300.0, 1.0, -4.0]);
        assert_eq!(rgba, [255, 0, 51, 255, 200, 255, 0, 255]);
    }
}
