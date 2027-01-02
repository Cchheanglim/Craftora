//! Captions made from the sound, for videos that come without any: whisper.cpp (bundled) listens
//! to the audio with a speech model downloaded once (148 MB, or 190 MB on a graphics card). A song's timed lyrics
//! come from lrclib.net when found; listening runs on this PC.

use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_shell::process::CommandEvent;

use crate::captions::Caption;
use crate::engine::{ffmpeg_dir, last_error, run_to_end, FFMPEG, WHISPER, YT_DLP};
use crate::local::{normalize, OpenedFiles};

/// A whisper.cpp speech model (multilingual: it finds the language), downloaded once from Hugging Face. Also the other
/// AI files downloaded when first needed (the Remove brush's too, `erase.rs`).
pub(crate) struct SpeechModel {
    /// What the page calls it (`speech_models`, `make_captions`).
    pub(crate) id: &'static str,
    /// On Hugging Face, or the whole address of the folder `file` is in.
    pub(crate) repo: &'static str,
    pub(crate) file: &'static str,
    pub(crate) bytes: u64,
    pub(crate) sha256: &'static str,
    /// Its `-dtw` preset.
    pub(crate) dtw: &'static str,
}

const fn whisper_model(id: &'static str, file: &'static str, bytes: u64, sha256: &'static str, dtw: &'static str) -> SpeechModel {
    SpeechModel { id, repo: "ggerganov/whisper.cpp", file, bytes, sha256, dtw }
}

/// Smallest first. Base is quick on a laptop processor; Small on a graphics card (measured on a 12-minute film,
/// RTX 3050) had 33% words wrong instead of 36% and did a 1h30 film in ~4.5 min instead of ~7.5.
const MODELS: [SpeechModel; 4] = [
    whisper_model("base", "ggml-base.bin", 147_951_465, "60ed5bc3dd14eea856493d334349b405782ddcaf0028d4b5df4088345fba2efe", "base"),
    whisper_model("small", "ggml-small-q5_1.bin", 190_085_487, "ae85e4a935d7a567bd102fe55afc16bb595bdb618e11b2fc7591bc08120411bb", "small"),
    whisper_model("medium", "ggml-medium-q5_0.bin", 539_212_467, "19fea4b380c3a618ec4723c3eef2eb785ffba0d0538cf43f8f235e7b3b34220f", "medium"),
    whisper_model("turbo", "ggml-large-v3-turbo-q5_0.bin", 574_041_195, "394221709cd5ad1f40c46e6031ca61bce88931e6e088c188294c6d5a55ffa7e2", "large.v3.turbo"),
];

/// Silero voice detection: whisper hears only the stretches with speech, so it can't make words up over music or
/// silence (`--vad`). Downloaded with the first speech model.
const VAD: SpeechModel = SpeechModel {
    id: "vad",
    repo: "ggml-org/whisper-vad",
    file: "ggml-silero-v5.1.2.bin",
    bytes: 885_098,
    sha256: "29940d98d42b91fbd05ce489f3ecf7c72f0a42f027e4875919a28fb4c04ea2cf",
    dtw: "",
};

/// Tells the speakers apart (`speakers.rs`): 3D-Speaker CAM++, trained on Chinese and English voices (Apache 2.0).
/// Downloaded with the first speech model.
const SPEAKER: SpeechModel = SpeechModel {
    id: "speaker",
    repo: "csukuangfj/speaker-embedding-models",
    file: "3dspeaker_speech_campplus_sv_zh_en_16k-common_advanced.onnx",
    bytes: 28_281_165,
    sha256: "53cab20ba8f2eb2f6e2d89ecc18e88ef3222169b61b4419cbc13666744a4574b",
    dtw: "",
};

/// The voice alone from a song (`vocals.rs`): UVR-MDX-NET-Voc_FT, by Ultimate Vocal Remover's developers, who let
/// other apps use their models with credit (MIT). Downloaded the first time lyrics are made.
const VOCALS: SpeechModel = SpeechModel {
    id: "vocals",
    repo: "Blane187/all_public_uvr_models",
    file: "UVR-MDX-NET-Voc_FT.onnx",
    bytes: 66_762_490,
    sha256: "534b2070fcc7df514b13ef660dc8cbb328679c2374d04354a5c42bb14ecce111",
    dtw: "",
};

/// A caption line made from the sound, and who says it: 1 for the first voice heard, 2 for the next… (none when the
/// speakers couldn't be told apart, or for a song's lyrics).
#[derive(Serialize, Clone)]
pub struct SpokenLine {
    #[serde(flatten)]
    line: Caption,
    #[serde(skip_serializing_if = "Option::is_none")]
    speaker: Option<u32>,
}

fn speech_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(app.path().app_data_dir().map_err(|e| e.to_string())?.join("speech"))
}

fn known_model(id: &str) -> Result<&'static SpeechModel, String> {
    MODELS.iter().find(|m| m.id == id).ok_or_else(|| "Not a speech model.".into())
}

#[derive(Serialize, Clone)]
struct Lines<'a> {
    id: &'a str,
    lines: &'a [SpokenLine],
}

#[derive(Serialize, Clone)]
struct Progress<'a> {
    id: &'a str,
    /// "model" (downloading it, first time only), "sound" (getting and reading the audio), "listening", or "sounds"
    /// (listening again for laughs and sighs, after Turbo).
    stage: &'static str,
    percent: f64,
}

fn report(app: &AppHandle, id: &str, stage: &'static str, percent: f64) {
    let _ = app.emit("speech-progress", Progress { id, stage, percent });
}

/// Where a model is kept, and whether it's there (its hash was checked when it downloaded).
pub(crate) fn on_disk(app: &AppHandle, model: &SpeechModel) -> Result<(PathBuf, bool), String> {
    let path = speech_dir(app)?.join(model.file);
    let there = std::fs::metadata(&path).is_ok_and(|m| m.len() == model.bytes);
    Ok((path, there))
}

/// The speech model on disk, downloading it the first time.
pub(crate) async fn model(app: &AppHandle, id: &str, model: &SpeechModel) -> Result<PathBuf, String> {
    let dir = speech_dir(app)?;
    let (path, there) = on_disk(app, model)?;
    if there {
        return Ok(path);
    }
    std::fs::create_dir_all(&dir).map_err(|e| format!("Couldn't make a folder for the AI file: {e}"))?;
    // No overall time limit (the shared client has one): 150–190 MB can take minutes.
    let client = crate::privacy::client_builder()
        .connect_timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;
    let url = if model.repo.starts_with("https://") { format!("{}/{}", model.repo, model.file) } else { format!("https://huggingface.co/{}/resolve/main/{}", model.repo, model.file) };
    let part = dir.join(format!("{}.part", model.file));
    let mut file = std::fs::File::create(&part).map_err(|e| format!("Couldn't save the AI file: {e}"))?;
    let mut shown = -1.0;
    let (done, hash) = fetch_resuming(&client, &url, &mut file, model.bytes, Duration::from_secs(2), |done| {
        let percent = (done as f64 / model.bytes as f64 * 100.0).floor();
        // The voice detector is too small to show.
        if percent != shown && model.id != VAD.id {
            shown = percent;
            report(app, id, "model", percent);
        }
    })
    .await?;
    drop(file);
    if done != model.bytes || hash != model.sha256 {
        let _ = std::fs::remove_file(&part);
        return Err("The AI file didn't download properly. Try again.".into());
    }
    std::fs::rename(&part, &path).map_err(|e| format!("Couldn't save the AI file: {e}"))?;
    Ok(path)
}

/// Saves `url` (`bytes` long) into `file`: a connection that drops, or can't be made, carries on from where it stopped
/// after `wait` (then twice that), 3 tries in all, so a moment without internet doesn't end it (measured: one dropped
/// during a 574 MB model). `progress` gets the bytes saved so far. The bytes saved and their SHA-256.
async fn fetch_resuming(client: &reqwest::Client, url: &str, file: &mut std::fs::File, bytes: u64, wait: Duration, mut progress: impl FnMut(u64)) -> Result<(u64, String), String> {
    let (mut done, mut hash) = (0u64, Sha256::new());
    for tries in 1..=3u32 {
        if tries > 1 {
            tokio::time::sleep(wait * (tries - 1)).await;
        }
        let mut request = client.get(url);
        if done > 0 {
            request = request.header(reqwest::header::RANGE, format!("bytes={done}-"));
        }
        let mut response = match request.send().await {
            Ok(response) => response,
            Err(_) if tries < 3 => continue,
            Err(e) => return Err(format!("Couldn't download the AI file: {e}")),
        };
        if !response.status().is_success() || (done > 0 && response.status() != reqwest::StatusCode::PARTIAL_CONTENT) {
            return Err(format!("Couldn't download the AI file: its server answered {}.", response.status()));
        }
        loop {
            let chunk = match response.chunk().await {
                Ok(Some(chunk)) => chunk,
                Ok(None) => break,
                Err(_) if tries < 3 => break,
                Err(e) => return Err(format!("The AI file stopped downloading: {e}")),
            };
            done += chunk.len() as u64;
            if done > bytes {
                break;
            }
            file.write_all(&chunk).map_err(|e| format!("Couldn't save the AI file: {e}"))?;
            hash.update(&chunk);
            progress(done);
        }
        if done >= bytes {
            return Ok((done, format!("{:x}", hash.finalize())));
        }
    }
    Err("The AI file stopped downloading. Try again.".into())
}

/// Makes captions from what's said in a video: `source` is a file opened in Craftora (`local`) or
/// a fetched link. `id` names its progress events (`speech-progress`). `model` is a `speech_models` id (none: the
/// recommended one), `language` a whisper language code (none: whisper finds it). `song`: it's sung, so the music is
/// taken out first (`vocals.rs`) and there's no second listen for laughs.
#[tauri::command]
#[allow(clippy::too_many_arguments)]
pub async fn make_captions(
    app: AppHandle,
    opened: State<'_, OpenedFiles>,
    id: String,
    source: String,
    local: bool,
    gpu: bool,
    model: Option<String>,
    language: Option<String>,
    song: Option<bool>,
) -> Result<Vec<SpokenLine>, String> {
    check_id(&id)?;
    let file = if local {
        let path = normalize(Path::new(&source))?;
        if !opened.contains(&path) {
            return Err("Open the file first.".into());
        }
        Some(path)
    } else if source.starts_with("https://") || source.starts_with("http://") {
        None
    } else {
        return Err("Not a web link.".into());
    };
    let language = language.unwrap_or_else(|| "auto".into());
    if !(2..=4).contains(&language.len()) || !language.chars().all(|c| c.is_ascii_lowercase()) {
        return Err("Not a language.".into());
    }
    let picked = model.as_deref().map(known_model).transpose()?;
    let work = app.path().app_cache_dir().map_err(|e| e.to_string())?.join(format!("{WORK_PREFIX}{id}"));
    std::fs::create_dir_all(&work).map_err(|e| format!("Couldn't make a working folder: {e}"))?;
    let started = std::time::Instant::now();
    let made = cancellable(&id, {
        let (app, id, work) = (app.clone(), id.clone(), work.clone());
        async move {
            // In here, so Cancel works while the cards are looked up (the first time).
            let cards = graphics_cards(&app).await;
            // Settings → Preferences → Make captions with: the processor gets exactly what it had before.
            let card = if gpu { cards.own } else { None };
            let chosen = picked.unwrap_or_else(|| recommended(gpu, cards));
            listen(&app, &id, (file, &source), (chosen, &language), &work, card, song.unwrap_or(false)).await
        }
    })
    .await;
    crate::diag::note(format!("captions from the sound ({}): {} in {:.0}s", picked.map_or("recommended", |m| m.id), if made.is_ok() { "made" } else { "failed" }, started.elapsed().as_secs_f64()));
    remove_work(&work).await;
    made
}

/// Removes a run's working folder. A program stopped by Cancel holds its file a moment longer (up to 41 ms measured), and
/// the folder (gigabytes for a long song) stayed until the next start.
async fn remove_work(work: &Path) {
    for _ in 0..20 {
        if std::fs::remove_dir_all(work).is_ok() || !work.exists() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
}

fn check_id(id: &str) -> Result<(), String> {
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
        return Err("Not a media id.".into());
    }
    Ok(())
}

/// Each run's working folder in the cache: `speech-<id>`.
const WORK_PREFIX: &str = "speech-";

/// Working folders of captions cut short by closing Craftora: a run never outlives the app, so every one made before
/// `started` (this run's start) is left over. Called at start-up.
pub(crate) fn clean_work_dirs(app: &AppHandle, started: std::time::SystemTime) {
    let Ok(entries) = app.path().app_cache_dir().and_then(|dir| std::fs::read_dir(dir).map_err(Into::into)) else { return };
    for entry in entries.flatten() {
        let ours = entry.file_name().to_string_lossy().starts_with(WORK_PREFIX) && entry.file_type().is_ok_and(|t| t.is_dir());
        if ours && entry.metadata().and_then(|m| m.created()).is_ok_and(|made| made < started) {
            let _ = std::fs::remove_dir_all(entry.path());
        }
    }
}

/// Captions being made from the sound (or a model downloading), by id.
static RUNNING: Mutex<std::collections::BTreeMap<String, tokio::task::AbortHandle>> = Mutex::new(std::collections::BTreeMap::new());

/// Runs `work` as its own task, so Cancel can stop it: whisper, FFmpeg and yt-dlp end with it (`tie`).
pub(crate) async fn cancellable<T: Send + 'static>(id: &str, work: impl std::future::Future<Output = Result<T, String>> + Send + 'static) -> Result<T, String> {
    let task = tauri::async_runtime::spawn(work);
    RUNNING.lock().unwrap().insert(id.to_owned(), task.inner().abort_handle());
    let done = task.await.unwrap_or_else(|_| Err("Cancelled".into()));
    RUNNING.lock().unwrap().remove(id);
    done
}

/// Stops making captions (or downloading a model) for `id`; nothing when it isn't running.
#[tauri::command]
pub fn cancel_captions(id: String) {
    if let Some(task) = RUNNING.lock().unwrap().remove(&id) {
        task.abort();
    }
}

#[derive(Serialize)]
struct ModelState {
    id: &'static str,
    bytes: u64,
    installed: bool,
}

#[derive(Serialize)]
pub struct SpeechModels {
    models: Vec<ModelState>,
    recommended: &'static str,
}

/// The speech models, which are on this PC, and the one that suits it.
#[tauri::command]
pub async fn speech_models(app: AppHandle, gpu: bool) -> Result<SpeechModels, String> {
    let dir = speech_dir(&app)?;
    let models = MODELS
        .iter()
        .map(|m| ModelState { id: m.id, bytes: m.bytes, installed: std::fs::metadata(dir.join(m.file)).is_ok_and(|f| f.len() == m.bytes) })
        .collect();
    Ok(SpeechModels { models, recommended: recommended(gpu, graphics_cards(&app).await).id })
}

/// Downloads a speech model (and the voice detector) ahead of making captions; progress and Cancel go by `id`.
#[tauri::command]
pub async fn download_speech_model(app: AppHandle, id: String, model: String) -> Result<(), String> {
    check_id(&id)?;
    let chosen = known_model(&model)?;
    cancellable(&id.clone(), async move {
        self::model(&app, &id, chosen).await?;
        self::model(&app, &id, &VAD).await?;
        self::model(&app, &id, &SPEAKER).await.map(|_| ())
    })
    .await
}

#[tauri::command]
pub fn delete_speech_model(app: AppHandle, model: String) -> Result<(), String> {
    match std::fs::remove_file(speech_dir(&app)?.join(known_model(&model)?.file)) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(format!("Couldn't delete the speech model: {e}")),
        _ => Ok(()),
    }
}

/// Large v3 Turbo with a graphics card of its own; Small with built-in graphics (a newer PC); Base otherwise.
fn recommended(gpu: bool, cards: Cards) -> &'static SpeechModel {
    match (gpu && cards.own.is_some(), cards.own.is_some() || cards.built_in) {
        (true, _) => &MODELS[3],
        (_, true) => &MODELS[1],
        _ => &MODELS[0],
    }
}

async fn listen(app: &AppHandle, id: &str, (file, link): (Option<PathBuf>, &str), (chosen, language): (&SpeechModel, &str), work: &Path, card: Option<u32>, song: bool) -> Result<Vec<SpokenLine>, String> {
    // Reading a long file's sound takes a while too, so it's said for files as well as links.
    report(app, id, "sound", 0.0);
    let (input, title) = match file {
        Some(path) => {
            let stem = path.file_stem().map(|s| s.to_string_lossy().into_owned());
            (path, stem)
        }
        None => (link_sound(app, id, link, work).await?, std::fs::read_to_string(work.join("title.txt")).ok()),
    };
    // whisper reads 16 kHz mono WAV.
    let wav = work.join("sound.wav");
    let (input, wav_text) = (input.to_string_lossy().into_owned(), wav.to_string_lossy().into_owned());
    let converted = run_to_end(
        app,
        FFMPEG,
        &["-hide_banner", "-v", "error", "-y", "-i", &input, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", &wav_text],
    )
    .await?;
    if !converted.status.success() || !wav.is_file() {
        return Err("Craftora couldn't read this video's sound.".into());
    }
    if song {
        voice_alone(app, id, &input, &wav, work).await?;
    }

    // Where it's quiet, to fit each line to its words (`fit_to_speech`). Quick, even for hours of sound.
    let silences = crate::local::find_silences(app, &["-i", &wav_text], 0.0, f64::MAX).await.unwrap_or_default();

    report(app, id, "listening", 0.0);
    // whisper reads 16 kHz, 16-bit mono: 32,000 bytes a second after the 44-byte header.
    let length = std::fs::metadata(&wav).map_or(0.0, |m| m.len().saturating_sub(44) as f64 / 32_000.0);
    let mut lyrics = None;
    if (30.0..=900.0).contains(&length)
        && let Some(title) = title.as_deref().map(str::trim).filter(|t| !t.is_empty())
        && let Some(found) = song_lyrics(title, length).await.filter(|l| !l.lines.is_empty())
    {
        if found.same_length {
            crate::diag::note("captions: song lyrics found");
            report(app, id, "listening", 100.0);
            return Ok(lyric_lines(found.lines, found.sung_ends, &silences));
        }
        // A music video is often longer than the song (an intro, an ending): its lyrics are timed by the singing.
        lyrics = Some(found);
    }
    let model = model(app, id, chosen).await?;
    let vad = self::model(app, id, &VAD).await?;
    let speech = speech_stretches(app, &model, &vad, &wav_text).await;
    // Captions still come when the speakers can't be told apart, just without who says them.
    let mut speakers = match self::model(app, id, &SPEAKER).await.and_then(|path| crate::speakers::Speakers::new(app, &path)) {
        Ok(speakers) => Some(speakers),
        Err(e) => {
            crate::diag::note(format!("captions: no speakers ({e})"));
            None
        }
    };
    let mut captions: Vec<SpokenLine> = Vec::new();
    // The language whisper found in the speech: left to find it, the sounds pass heard a 30-minute episode's gaps as Javanese.
    let mut found: Option<String> = None;
    let all = pieces(length, &silences);
    for (n, &(from, to)) in all.iter().enumerate() {
        let out = work.join(format!("captions-{n}"));
        whisper_piece(app, (id, "listening"), (&model, Some(chosen.dtw)), (&wav_text, language), &out, card, (from, to, length)).await?;
        let json = std::fs::read_to_string(out.with_extension("json")).map_err(|_| "whisper finished but made no captions.".to_string())?;
        found = found.or_else(|| heard_language(&json));
        let mut lines = split_turns(without_made_up(from_whisper_json(&json)?, &speech, captions.last().map(|c| c.line.text.as_str())));
        for line in &mut lines {
            fit_to_speech(line, &silences);
        }
        let lines = with_speakers(&mut speakers, &wav, lines).await?;
        // Each piece's lines go to the editor as soon as it's done: a long video's captions fill in as they're made.
        if n + 1 < all.len() {
            let _ = app.emit("speech-lines", Lines { id, lines: &lines });
        }
        captions.extend(lines);
    }
    if let Some(sung) = lyrics
        && let Some(lines) = fit_lyrics(&sung.lines, &captions.iter().map(|c| c.line.clone()).collect::<Vec<_>>(), length, sung.sung_ends)
    {
        crate::diag::note("captions: song lyrics fitted to the singing");
        report(app, id, "sounds", 100.0);
        return Ok(lyric_lines(lines, sung.sung_ends, &silences));
    }
    // Turbo and Base hardly ever write a laugh or a sigh ("(laughs)"; on a 30-minute episode 3 and 1, Small 17): Small
    // listens again to the sound between their lines (57 s more for that episode on an RTX 3050).
    if !song && (chosen.id == "turbo" || chosen.id == "base") {
        report(app, id, "sounds", 0.0);
        let small = self::model(app, id, &MODELS[1]).await?;
        let spans: Vec<(f64, f64)> = captions.iter().map(|c| (c.line.start, c.line.end)).collect();
        let language = found.as_deref().filter(|_| language == "auto").unwrap_or(language);
        match voice_sounds(app, id, &small, (&wav, language), work, card, &sound_gaps(&spans, &silences, length)).await {
            Ok(notes) => {
                crate::diag::note(format!("captions: {} sounds between the lines", notes.len()));
                captions.extend(with_speakers(&mut speakers, &wav, notes).await?);
                captions.sort_by(|a, b| a.line.start.total_cmp(&b.line.start));
            }
            Err(e) => crate::diag::note(format!("captions: no sounds between the lines ({e})")),
        }
    }
    // A line at the end of one piece mustn't overlap the first of the next.
    for i in 1..captions.len() {
        let next = captions[i].line.start;
        let before = &mut captions[i - 1].line;
        before.end = before.end.min(next).max(before.start);
    }
    Ok(captions)
}

/// A song's lyric lines as captions. Unless lrclib said when their singing ends (`sung_ends`), each ends where the
/// voice goes quiet in it (`fit_to_speech`; the music is out of the sound when it's a song): a line otherwise
/// stayed up through the pause until the next one.
fn lyric_lines(mut lines: Vec<Caption>, sung_ends: bool, silences: &[(f64, f64)]) -> Vec<SpokenLine> {
    for line in lines.iter_mut().filter(|_| !sung_ends) {
        let mut fitted = line.clone();
        fit_to_speech(&mut fitted, silences);
        line.end = fitted.end;
    }
    lines.into_iter().map(|line| SpokenLine { line, speaker: None }).collect()
}

/// Puts the voice alone from `input` (a song) in `wav`, for whisper: on two songs it heard 2–14 points more of the
/// words right than over the music.
// shortcut: the song waits on disk as raw sound, 21 MB a minute (2.5 GB for 2 hours); pipe it from FFmpeg if that's too much.
async fn voice_alone(app: &AppHandle, id: &str, input: &str, wav: &Path, work: &Path) -> Result<(), String> {
    report(app, id, "voice", 0.0);
    let model = self::model(app, id, &VOCALS).await?;
    let raw = work.join("song.raw");
    let raw_text = raw.to_string_lossy().into_owned();
    let read = run_to_end(app, FFMPEG, &["-hide_banner", "-v", "error", "-y", "-i", input, "-vn", "-ac", "2", "-ar", "44100", "-f", "f32le", &raw_text]).await?;
    if !read.status.success() {
        return Err("Craftora couldn't read this song's sound.".into());
    }
    crate::cutout::ensure_ort_loaded(app)?;
    let (app2, id2, song) = (app.clone(), id.to_string(), raw.clone());
    // Gone when Cancel drops this: the work, on a thread of its own, then stops too.
    let running = std::sync::Arc::new(());
    let watched = std::sync::Arc::downgrade(&running);
    let going_on = move |p| {
        let wanted = watched.strong_count() > 0;
        if wanted {
            report(&app2, &id2, "voice", p);
        }
        wanted
    };
    tauri::async_runtime::spawn_blocking(move || crate::vocals::voice_only(&model, &song, going_on)).await.map_err(|e| e.to_string())??;
    drop(running);
    let wav_text = wav.to_string_lossy().into_owned();
    let made = run_to_end(app, FFMPEG, &["-hide_banner", "-v", "error", "-y", "-f", "f32le", "-ar", "44100", "-ac", "2", "-i", &raw_text, "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", &wav_text]).await?;
    let _ = std::fs::remove_file(&raw);
    if !made.status.success() {
        return Err("Craftora couldn't take the music out of this song.".into());
    }
    Ok(())
}

/// The lines with who says them (`speakers.rs`); none when the speakers can't be told apart.
async fn with_speakers(speakers: &mut Option<crate::speakers::Speakers>, wav: &Path, lines: Vec<Caption>) -> Result<Vec<SpokenLine>, String> {
    let who = match speakers.take() {
        Some(mut found) => {
            // Seconds of work for a long piece: off the async threads.
            let (spans, wav) = (lines.iter().map(|l| (l.start, l.end)).collect::<Vec<_>>(), wav.to_path_buf());
            let (found, who) = tauri::async_runtime::spawn_blocking(move || {
                let who = found.label(&wav, &spans);
                (found, who)
            })
            .await
            .map_err(|e| e.to_string())?;
            *speakers = Some(found);
            who.unwrap_or_else(|e| {
                crate::diag::note(format!("captions: speakers failed ({e})"));
                Vec::new()
            })
        }
        None => Vec::new(),
    };
    Ok(lines.into_iter().enumerate().map(|(i, line)| SpokenLine { line, speaker: who.get(i).copied().filter(|&n| n > 0) }).collect())
}

/// Where a laugh or a sigh may be that the lines don't cover: the sound between them (and before the first and after
/// the last), without its quiet parts, in stretches of at most 8 s. On a 30-minute episode, 949 s in 218 stretches.
fn sound_gaps(lines: &[(f64, f64)], silences: &[(f64, f64)], length: f64) -> Vec<(f64, f64)> {
    const SHORTEST: f64 = 0.6;
    const LONGEST: f64 = 8.0;
    let mut sorted = lines.to_vec();
    sorted.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut gaps = Vec::new();
    let mut at = 0.0f64;
    for &(start, end) in sorted.iter().chain([(length, length)].iter()) {
        // The gap's sound: without the quiet stretches in it.
        let mut sound = vec![(at, start)];
        for &(quiet_from, quiet_to) in silences {
            sound = sound
                .into_iter()
                .flat_map(|(a, b)| if quiet_to <= a || quiet_from >= b { vec![(a, b)] } else { vec![(a, quiet_from.max(a)), (quiet_to.min(b), b)] })
                .filter(|(a, b)| b > a)
                .collect();
        }
        for (a, b) in sound.into_iter().filter(|(a, b)| b - a >= SHORTEST) {
            let mut from = a;
            while from < b - 0.2 {
                gaps.push((from, b.min(from + LONGEST)));
                from += LONGEST;
            }
        }
        at = at.max(end);
    }
    gaps
}

/// A voice's sounds in `gaps` of the sound, as caption lines: the gaps go into one file, a moment of silence after
/// each so whisper hears them apart, and only its sound notes are kept (`sound_notes`), timed back into the video. The
/// same sound coming again within 8 s is one: Small once wrote "(breathing heavily)" 18 times across neighbouring gaps.
async fn voice_sounds(app: &AppHandle, id: &str, model: &Path, (wav, language): (&Path, &str), work: &Path, card: Option<u32>, gaps: &[(f64, f64)]) -> Result<Vec<Caption>, String> {
    const APART: f64 = 0.3;
    if gaps.is_empty() {
        return Ok(Vec::new());
    }
    // Where each gap is in the file whisper hears: (its start there, its start in the video, its end).
    let mut layout = Vec::new();
    let mut samples: Vec<u8> = Vec::new();
    let mut heard = 0.0;
    for &(from, to) in gaps {
        let piece = crate::speakers::read_samples(wav, from, to)?;
        samples.extend(piece.iter().flat_map(|x| ((x * 32768.0).round().clamp(-32768.0, 32767.0) as i16).to_le_bytes()));
        samples.extend(std::iter::repeat_n(0u8, (APART * 16_000.0) as usize * 2));
        layout.push((heard, from, to));
        heard += piece.len() as f64 / 16_000.0 + APART;
    }
    let file = work.join("sounds.wav");
    std::fs::write(&file, [wav_header(samples.len()), samples].concat()).map_err(|e| e.to_string())?;
    let out = work.join("sounds");
    // No word timing: with it (`-dtw`, flash attention off) Small lost 4 of that episode's 6 laughs.
    whisper_piece(app, (id, "sounds"), (model, None), (&file.to_string_lossy(), language), &out, card, (0.0, heard, heard)).await?;
    let json = std::fs::read_to_string(out.with_extension("json")).map_err(|e| e.to_string())?;
    let parsed: WhisperJson = serde_json::from_str(&json).map_err(|_| "whisper's sounds couldn't be read.".to_string())?;
    let in_video = |t: f64| {
        let (start, from, to) = layout.iter().rev().find(|(start, ..)| *start <= t).copied().unwrap_or(layout[0]);
        from + (t - start).clamp(0.0, to - from)
    };
    let mut notes: Vec<Caption> = Vec::new();
    // Each sound's last time heard, kept or not: a loop is one note however long it goes on.
    let mut heard_last: std::collections::HashMap<String, f64> = std::collections::HashMap::new();
    for segment in parsed.transcription {
        for note in sound_notes(&segment.text, segment.offsets.from as f64 / 1000.0, segment.offsets.to as f64 / 1000.0) {
            let (start, end) = (in_video(note.start), in_video(note.end));
            let looping = heard_last.insert(note.text.clone(), start).is_some_and(|last| start - last < 8.0);
            if !looping {
                notes.push(Caption { start, end: end.max(start + 0.6), text: note.text, words: None });
            }
        }
    }
    Ok(notes)
}

/// A 16 kHz, 16-bit mono WAV's header for `bytes` of samples.
fn wav_header(bytes: usize) -> Vec<u8> {
    let bytes = bytes as u32;
    [&b"RIFF"[..], &(36 + bytes).to_le_bytes(), b"WAVEfmt ", &16u32.to_le_bytes(), &1u16.to_le_bytes(), &1u16.to_le_bytes(), &16_000u32.to_le_bytes(), &32_000u32.to_le_bytes(), &2u16.to_le_bytes(), &16u16.to_le_bytes(), b"data", &bytes.to_le_bytes()].concat()
}

/// whisper marks a second speaker in a line with " - " ("How could you-- - Shut up!") and may start a line with "- ":
/// the dashes go (the editor adds its own), and the line is cut there, each part from its first word's time (else
/// timed by its share of the letters).
fn split_turns(lines: Vec<Caption>) -> Vec<Caption> {
    let mut out = Vec::new();
    for line in lines {
        let said: Vec<&str> = line.text.split_whitespace().collect();
        let times = line.words.as_ref().filter(|w| w.len() == said.len());
        // Each part's words, between lone dashes.
        let mut parts: Vec<std::ops::Range<usize>> = Vec::new();
        let mut from = 0;
        for (i, word) in said.iter().chain(["-"].iter()).enumerate() {
            if *word == "-" {
                parts.push(from..i);
                from = i + 1;
            }
        }
        parts.retain(|p| said[p.clone()].iter().any(|w| w.chars().any(char::is_alphanumeric)));
        let letters = parts.iter().map(|p| said[p.clone()].join(" ").chars().count()).sum::<usize>().max(1) as f64;
        let mut at = line.start;
        for (k, part) in parts.iter().enumerate() {
            let text = said[part.clone()].join(" ");
            let end = match (times, parts.get(k + 1)) {
                (_, None) => line.end,
                (Some(times), Some(next)) => times[next.start],
                (None, Some(_)) => at + (line.end - line.start) * text.chars().count() as f64 / letters,
            };
            out.push(Caption { start: at, end, text, words: times.map(|t| t[part.clone()].to_vec()) });
            at = end;
        }
    }
    out
}

/// Where a long sound is cut into pieces of about 5 minutes, so their captions show while the rest is made: in the
/// middle of the quiet stretch nearest each cut (within 30 s), so no word is cut in two.
fn pieces(length: f64, silences: &[(f64, f64)]) -> Vec<(f64, f64)> {
    const PIECE: f64 = 300.0;
    let mut cuts = vec![0.0];
    while let Some(&last) = cuts.last()
        && length - last > PIECE * 1.5
    {
        let target = last + PIECE;
        let quiet = silences.iter().map(|(a, b)| (a + b) / 2.0).filter(|m| (m - target).abs() <= 30.0);
        cuts.push(quiet.min_by(|a, b| (a - target).abs().total_cmp(&(b - target).abs())).unwrap_or(target));
    }
    cuts.push(length.max(0.0));
    cuts.windows(2).map(|w| (w[0], w[1])).collect()
}

/// Runs whisper on `from`–`to` seconds of the sound, writing `out`.json; progress is reported for the whole sound.
async fn whisper_piece(
    app: &AppHandle,
    (id, stage): (&str, &'static str),
    (model, dtw): (&Path, Option<&str>),
    (wav, language): (&str, &str),
    out: &Path,
    card: Option<u32>,
    (from, to, length): (f64, f64, f64),
) -> Result<(), String> {
    // Half the processor: fetching, the preview and exports stay quick while captions are made.
    let threads = std::thread::available_parallelism().map_or(2, |n| (n.get() / 2).clamp(1, 8)).to_string();
    let (model, out) = (model.to_string_lossy().into_owned(), out.to_string_lossy().into_owned());
    let (offset, duration) = (((from * 1000.0) as u64).to_string(), (((to - from) * 1000.0).ceil() as u64).to_string());
    // `-dtw` times each word (`from_whisper_json`; it needs flash attention off), measured 0.1–0.25 s from the
    // speech even under music. No `--vad`: on an anime episode it threw away half the lines, shouted over music.
    let device = card.map(|n| n.to_string());
    let mut args = vec!["-m", &model, "-f", wav, "-l", language, "-t", &threads, "-ot", &offset, "-d", &duration, "-ojf", "-of", &out, "-pp"];
    if let Some(dtw) = dtw {
        args.extend(["-nfa", "-dtw", dtw]);
    }
    match &device {
        // `-mc 0` (no earlier text carried into the next 30 s): on the graphics card whisper otherwise looped and wrote
        // 3 lines for a 12-minute film. On the processor it isn't needed and it lost lines (23 of 76 against 19).
        Some(n) => args.extend(["-dev", n, "-mc", "0"]),
        None => args.push("-ng"),
    }
    let (mut rx, child) = crate::engine::command(app, WHISPER)?
        .args(args)
        .spawn()
        .map_err(|e| format!("Couldn't start whisper: {e}"))?;
    let _tied = crate::engine::tie(child.pid());
    let (mut last_line, mut code) = (String::new(), None);
    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) | CommandEvent::Stderr(bytes) => {
                // The lines whisper prints as it goes ("[00:00:04.640 --> …] It records…") aren't used: with `-dtw` it
                // prints only some, repeated and out of order. Each piece's JSON is read when it's done instead.
                for line in String::from_utf8_lossy(&bytes).lines().map(str::trim).filter(|l| !l.is_empty() && !l.starts_with('[')) {
                    // "whisper_print_progress_callback: progress =  45%"
                    if let Some(percent) = line.split("progress =").nth(1).and_then(|p| p.trim().trim_end_matches('%').trim().parse::<f64>().ok()) {
                        report(app, id, stage, ((from + (to - from) * percent / 100.0) / length.max(1.0) * 100.0).min(100.0));
                    } else {
                        line.clone_into(&mut last_line);
                    }
                }
            }
            CommandEvent::Terminated(end) => code = end.code,
            _ => {}
        }
    }
    if code != Some(0) {
        return Err(format!("Making captions failed: {last_line}"));
    }
    Ok(())
}

/// Where someone seems to be speaking: whisper's voice detection alone (`-d 10` ends the listening at once; 6 s for a
/// 30-minute episode). Only a hint for `without_made_up`: it missed a third of that episode's shouted lines even at 0.15.
async fn speech_stretches(app: &AppHandle, model: &Path, vad: &Path, wav: &str) -> Vec<(f64, f64)> {
    let (model, vad) = (model.to_string_lossy(), vad.to_string_lossy());
    let args = ["-m", &model, "-f", wav, "-ng", "-d", "10", "--vad", "-vm", &vad, "-vp", "200", "-vsd", "500", "-vt", "0.15"];
    match run_to_end(app, WHISPER, &args).await {
        Ok(output) => [output.stderr, output.stdout].iter().flat_map(|o| String::from_utf8_lossy(o).lines().filter_map(kept_stretch).collect::<Vec<_>>()).collect(),
        Err(_) => Vec::new(),
    }
}

/// A stretch whisper's voice detection kept: "whisper_vad: Including segment 3: 18.79 - 19.49 (duration: 0.70)".
fn kept_stretch(line: &str) -> Option<(f64, f64)> {
    let (_, rest) = line.split_once("Including segment ")?;
    let (from, to) = rest.split_once(": ")?.1.split_once(" (")?.0.split_once(" - ")?;
    Some((from.trim().parse().ok()?, to.trim().parse().ok()?))
}

/// The language whisper heard ("result": {"language": "en"}), the one it was told when it was told one.
fn heard_language(json: &str) -> Option<String> {
    let value: serde_json::Value = serde_json::from_str(json).ok()?;
    value["result"]["language"].as_str().filter(|l| *l != "auto").map(str::to_string)
}

#[derive(Deserialize)]
struct WhisperJson {
    transcription: Vec<WhisperSegment>,
}

#[derive(Deserialize)]
struct WhisperSegment {
    /// Milliseconds.
    offsets: WhisperOffsets,
    #[serde(default)]
    text: String,
    tokens: Vec<WhisperToken>,
}

#[derive(Deserialize)]
struct WhisperOffsets {
    from: i64,
    to: i64,
}

#[derive(Deserialize)]
struct WhisperToken {
    text: String,
    /// Hundredths of a second; -1 when it has none.
    t_dtw: i64,
}

/// whisper's full JSON (`-ojf` with `-dtw`) as caption lines, each timed by when its own words are said. A whisper
/// segment can hold several sentences (measured: up to 25 s); shown whole, the editor cut it by letter count and its
/// later sentences showed seconds early. So a line ends at a sentence's end or a pause, and one over 80 letters is cut
/// (`cut_long`).
fn from_whisper_json(json: &str) -> Result<Vec<Caption>, String> {
    // Measured: a word is timed 0.1–0.25 s after it starts; a drawn-out one ("Soooo") about halfway through.
    const LEAD: f64 = 0.2;
    // After the last word's time: the rest of it, and a moment more (unless the next line starts).
    const TAIL: f64 = 0.7;
    // A new line when a word comes this long after the last one, or this long after a comma.
    const PAUSE: f64 = 1.0;
    const COMMA_PAUSE: f64 = 0.5;
    // Shorter, a comma doesn't end a line: "First," alone flashed by.
    const COMMA_LINE: usize = 20;
    // As much as the editor shows at once (model.ts CAPTION_CHARS).
    const MOST: usize = 80;
    let parsed: WhisperJson = serde_json::from_str(json).map_err(|_| "whisper's captions couldn't be read.".to_string())?;
    let mut lines = Vec::new();
    // Each line's words and punctuation, without special tokens ([_BEG_]) and sound tags. Only words are timed: punctuation
    // is timed seconds late. With its segment's own times, for one without any.
    let mut groups: Vec<(Vec<(&str, Option<f64>)>, (f64, f64))> = Vec::new();
    let mut last_at: Option<f64> = None;
    for segment in &parsed.transcription {
        let (from, to) = (segment.offsets.from as f64 / 1000.0, segment.offsets.to as f64 / 1000.0);
        let notes = sound_notes(&segment.text, from, to);
        // Segments end mid-sentence: the line goes on into one that starts in small letters.
        let mut goes_on = notes.is_empty() && segment.text.trim_start().starts_with(char::is_lowercase);
        lines.extend(notes);
        let (mut tagged, mut first) = (false, true);
        for token in segment.tokens.iter().filter(|t| !t.text.starts_with("[_")) {
            let inside = tagged || token.text.contains(['[', '(']);
            tagged = inside && !token.text.contains([']', ')']);
            if inside {
                continue;
            }
            let at = (token.t_dtw >= 0 && token.text.chars().any(char::is_alphanumeric)).then_some(token.t_dtw as f64 / 100.0);
            goes_on &= !first || at.zip(last_at).is_some_and(|(at, last)| at >= last);
            let new_line = match (groups.last(), at) {
                (None, _) => true,
                _ if first && !goes_on => true,
                (Some((line, _)), Some(at)) if starts_word(&token.text) => {
                    let so_far: String = line.iter().map(|p| p.0).collect();
                    let so_far = so_far.trim();
                    let gap = last_at.map_or(0.0, |last| at - last);
                    ends_sentence(so_far)
                        || gap > PAUSE
                        || (so_far.ends_with(COMMAS) && gap >= COMMA_PAUSE && so_far.chars().count() >= COMMA_LINE)
                }
                _ => false,
            };
            if new_line {
                groups.push((Vec::new(), (from, to)));
            }
            groups.last_mut().expect("a line was just started").0.push((&token.text, at));
            last_at = at.or(last_at);
            first = false;
        }
    }
    for (line, segment) in groups {
        let parts = cut_long(line, MOST);
        for (i, line) in parts.iter().enumerate() {
            let text = without_sound_tags(&line.iter().map(|p| p.0).collect::<String>());
            if !text.chars().any(char::is_alphanumeric) {
                continue;
            }
            let times: Vec<f64> = line.iter().filter_map(|p| p.1).collect();
            let next = parts.get(i + 1).and_then(|g| g.iter().find_map(|p| p.1));
            let (start, end) = match (times.first(), times.last()) {
                (Some(first), Some(last)) => ((first - LEAD).max(0.0), next.map_or(last + TAIL, |n| (last + TAIL).min(n - LEAD))),
                _ => segment,
            };
            let words = line_words(line, &text, start, LEAD);
            lines.push(Caption { start, end: end.max(start + 0.3), text, words });
        }
    }
    lines.sort_by(|a, b| a.start.total_cmp(&b.start));
    for i in 1..lines.len() {
        let next = lines[i].start;
        lines[i - 1].end = lines[i - 1].end.min(next);
    }
    lines.retain(|c| c.end - c.start >= 0.05);
    // A short line joins the one before when it comes within a pause and both fit: whisper's segments (and its
    // voice detection's stretches) end mid-sentence, leaving "scratches." or "dogs," alone.
    let count = |t: &str| t.chars().count();
    let mut joined: Vec<Caption> = Vec::new();
    for line in lines {
        if let Some(last) = joined.last_mut()
            && line.start - last.end < PAUSE
            && !ends_sentence(&last.text)
            // A sound note stays a line of its own.
            && !last.text.starts_with('(')
            && !line.text.starts_with('(')
            && (count(&last.text) < COMMA_LINE || count(&line.text) < COMMA_LINE)
            && count(&last.text) + 1 + count(&line.text) <= MOST
        {
            let space = if line.text.starts_with(unspaced) { "" } else { " " };
            last.text = format!("{}{space}{}", last.text, line.text);
            last.end = line.end;
            // Glued on without a space, its first word is part of the last one's.
            last.words = match (last.words.take(), line.words) {
                (Some(mut a), Some(b)) => {
                    a.extend(b.into_iter().skip(usize::from(space.is_empty())));
                    Some(a)
                }
                _ => None,
            };
            continue;
        }
        joined.push(line);
    }
    Ok(joined)
}

/// A line of whisper's pieces cut where it's over `most` letters: into parts about as long as each other (filled up one by
/// one, the last was often two words: "the river."), rather after a comma or where the speaker takes longer.
fn cut_long<'a>(mut line: Vec<(&'a str, Option<f64>)>, most: usize) -> Vec<Vec<(&'a str, Option<f64>)>> {
    let mut out = Vec::new();
    loop {
        let letters = line.iter().map(|p| p.0).collect::<String>().trim().chars().count();
        let parts = letters.div_ceil(most).max(1);
        let mut best: Option<(f64, usize)> = None;
        let (mut so_far, mut last_at) = (String::new(), None);
        for (i, &(piece, at)) in line.iter().enumerate() {
            let long = so_far.trim().chars().count();
            if parts == 1 || long > most {
                break;
            }
            if let (true, Some(now), Some(before)) = (starts_word(piece), at, last_at) {
                let off = (long as f64 - letters as f64 / parts as f64).abs() / most as f64;
                let comma = if so_far.trim_end().ends_with(COMMAS) { 0.25 } else { 0.0 };
                // What's left must fit the other parts, or there would be one more.
                let over = if letters - long > most * (parts - 1) { 1.0 } else { 0.0 };
                let score = off + over - comma - 0.2 * f64::min(now - before, 1.0);
                if best.is_none_or(|b| score < b.0) {
                    best = Some((score, i));
                }
            }
            so_far.push_str(piece);
            last_at = at.or(last_at);
        }
        let Some((_, i)) = best else {
            out.push(line);
            return out;
        };
        let rest = line.split_off(i);
        out.push(std::mem::replace(&mut line, rest));
    }
}

/// When each word of a line's `text` (split at spaces, as the editor splits it) starts: its first timed piece's time,
/// `lead` earlier, never before `start` or the word before; an untimed word takes the one before's. None when whisper's
/// pieces don't spell out `text` word for word (a sound tag left inside), so the editor estimates them.
fn line_words(pieces: &[(&str, Option<f64>)], text: &str, start: f64, lead: f64) -> Option<Vec<f64>> {
    let mut said: Vec<(String, Option<f64>)> = Vec::new();
    for &(piece, at) in pieces {
        if said.is_empty() || piece.starts_with(char::is_whitespace) {
            said.push((String::new(), None));
        }
        let word = said.last_mut().expect("a word was just started");
        word.0.push_str(piece);
        word.1 = word.1.or(at);
    }
    let said: Vec<(String, Option<f64>)> = said.into_iter().map(|(w, at)| (without_sound_tags(&w), at)).filter(|(w, _)| !w.is_empty()).collect();
    if said.iter().map(|w| w.0.as_str()).collect::<Vec<_>>().join(" ") != text {
        return None;
    }
    let mut last = start;
    Some(
        said.iter()
            .map(|w| {
                last = w.1.map_or(last, |at| (at - lead).max(last));
                (last * 1000.0).round() / 1000.0
            })
            .collect(),
    )
}

const COMMAS: [char; 3] = [',', '，', '、'];

fn ends_sentence(text: &str) -> bool {
    let text = text.trim_end();
    // "Dr. Finch": a title's dot ends nothing.
    let title = ["Mr.", "Mrs.", "Ms.", "Dr.", "Prof.", "St."].contains(&text.rsplit(char::is_whitespace).next().unwrap_or_default());
    text.ends_with(['.', '?', '!', '…', '。', '？', '！', '។']) && !title
}

/// A letter of a script written without spaces: Khmer, Lao, Myanmar, Japanese, Chinese.
fn unspaced(c: char) -> bool {
    matches!(c, '\u{0E00}'..='\u{0EFF}' | '\u{1000}'..='\u{109F}' | '\u{1780}'..='\u{17FF}' | '\u{3040}'..='\u{30FF}' | '\u{3400}'..='\u{4DBF}' | '\u{4E00}'..='\u{9FFF}' | '\u{F900}'..='\u{FAFF}')
}

/// A voice's sounds whisper writes between brackets ("[giggles]", "(laughing)", "*Sigh*") as lines of their own, in
/// round brackets ("(giggles)"); music and other noises ("[gunshot]", "(upbeat music)") aren't. Timed by where they are
/// in the segment: its sound tags aren't timed by word (on an anime episode Small wrote 17, Turbo hardly any).
fn sound_notes(text: &str, from: f64, to: f64) -> Vec<Caption> {
    const VOICE: [&str; 22] = [
        "laugh", "giggl", "chuckl", "snicker", "cackl", "chortl", "sigh", "gasp", "scream", "shriek", "cry", "cries", "sob", "whimper", "groan",
        "cough", "sneez", "yawn", "scoff", "sniff", "pant", "breath",
    ];
    let letters = text.chars().count().max(1) as f64;
    let words_outside = !without_sound_tags(text).is_empty();
    let mut notes = Vec::new();
    let mut open: Option<(char, usize, String)> = None;
    for (at, c) in text.chars().enumerate() {
        match &mut open {
            Some((close, start, inside)) if c == *close => {
                let note = inside.trim().to_lowercase();
                if VOICE.iter().any(|v| note.contains(v)) && !note.contains("music") {
                    // A tag alone in its segment is timed by the segment; one among words, by where it is in the text.
                    let (start, end) = if words_outside {
                        let at = from + (to - from) * *start as f64 / letters;
                        (at, (at + 1.2).min(to.max(at + 0.3)))
                    } else {
                        (from, to.min(from + 2.0).max(from + 0.3))
                    };
                    notes.push(Caption { start, end, text: format!("({note})"), words: None });
                }
                open = None;
            }
            Some((_, _, inside)) => inside.push(c),
            None if c == '[' => open = Some((']', at, String::new())),
            None if c == '(' => open = Some((')', at, String::new())),
            None if c == '*' => open = Some(('*', at, String::new())),
            None => {}
        }
    }
    notes
}

/// Whether a caption line may start at this piece of whisper's text: a new word (after a space), or any letter of a
/// script written without spaces (`unspaced`), never the middle of a word ("So" + "ooo") or a Khmer sign, which belongs to
/// the letter before it.
fn starts_word(text: &str) -> bool {
    let letter = |c| unspaced(c) && !matches!(c, '\u{17B4}'..='\u{17D3}' | '\u{17DD}');
    (text.starts_with(char::is_whitespace) && text.chars().any(char::is_alphanumeric)) || text.chars().next().is_some_and(letter)
}

/// Text without whisper's sound tags ("[Music]", "(laughs)", "*Gasp*", "♪"): the small model calls cries and groans music.
fn without_sound_tags(text: &str) -> String {
    let mut kept = String::new();
    let mut close = None;
    for c in text.chars() {
        match close {
            Some(end) if c == end => close = None,
            Some(_) => {}
            None if c == '[' => close = Some(']'),
            None if c == '*' => close = Some('*'),
            None if c == '(' => close = Some(')'),
            None if !matches!(c, '♪' | '♫' | '♬' | '♩') => kept.push(c),
            None => {}
        }
    }
    kept.split_whitespace().collect::<Vec<_>>().join(" ")
}

/// Lines whisper makes up where no one speaks (found on an anime episode and over music): a stock phrase ("Thank you.",
/// "Transcription by CastingWords"), a word looping ("drip, drip, drip…"), or the line before said again (one line 8
/// times, 2 s apart). Only outside `speech`, so a real "Thank you." in a scene stays. `before`: the line before these.
/// Anywhere: a line of 3+ words said again less than 1.5 s after it starts (over a song's voice, one line 9 times in 7 s).
fn without_made_up(lines: Vec<Caption>, speech: &[(f64, f64)], before: Option<&str>) -> Vec<Caption> {
    const STOCK: [&str; 11] = [
        "thank you",
        "thank you very much",
        "thank you for watching",
        "thanks for watching",
        "thank you so much for watching",
        "please subscribe",
        "subscribe",
        "you",
        "bye",
        "transcription by castingwords",
        "subtitles by the amara org community",
    ];
    let words = |text: &str| -> Vec<String> {
        text.to_lowercase().split(|c: char| !c.is_alphanumeric() && c != '\'').filter(|w| !w.is_empty()).map(String::from).collect()
    };
    let mut last = before.map(words).unwrap_or_default();
    let mut last_start = f64::NEG_INFINITY;
    let mut kept = Vec::new();
    for line in lines {
        let said = words(&line.text);
        let longest_run = said.chunk_by(|a, b| a == b).map(<[String]>::len).max().unwrap_or(0);
        let distinct = said.iter().collect::<std::collections::BTreeSet<_>>().len();
        let looping = longest_run >= 5 || (said.len() >= 8 && distinct * 4 <= said.len());
        let echo = said.len() >= 3 && last.len() >= 3 && said[said.len() - 3..] == last[last.len() - 3..];
        let heard: f64 = speech.iter().map(|&(a, b)| (b.min(line.end) - a.max(line.start)).max(0.0)).sum();
        let outside = heard < 0.2 * (line.end - line.start);
        // A sound note said again straight after ("(gasp)" 9 times, 2 s apart) is one.
        let again = line.text.starts_with('(') && said == last;
        let stutter = said.len() >= 3 && said == last && line.start - last_start < 1.5;
        let made_up = again || stutter || (outside && (STOCK.contains(&said.join(" ").as_str()) || looping || echo));
        last = said;
        last_start = line.start;
        if !made_up {
            kept.push(line);
        }
    }
    kept
}

/// Trims a line to the sound inside it. whisper starts a line where the last one ended and ends it
/// where the next one begins, so lines showed seconds before their words and stayed through the
/// silence after (measured: speech at 3.1–6.1 s was captioned 0–11 s). Under music nothing is quiet,
/// and the line keeps its words' times (`from_whisper_json`).
fn fit_to_speech(caption: &mut Caption, silences: &[(f64, f64)]) {
    // Sound shorter than this at a line's edge is the neighbouring line's word, unless whisper's word times say it's
    // this line's ("Yes, … really." showed 0.8 s late, at "really").
    const SHORTEST: f64 = 0.3;
    // Stays up a moment after the last word, as subtitles do.
    const LINGER: f64 = 0.3;
    let mut sounds = Vec::new();
    let mut at = caption.start;
    for &(quiet_from, quiet_to) in silences.iter().filter(|(a, b)| *b > caption.start && *a < caption.end) {
        if quiet_from > at {
            sounds.push((at, quiet_from));
        }
        at = at.max(quiet_to);
    }
    if caption.end > at {
        sounds.push((at, caption.end));
    }
    // Shorter than this it's a click, never a word.
    const WORD: f64 = 0.1;
    sounds.retain(|(a, b)| b - a >= WORD);
    let long = |(a, b): &(f64, f64)| b - a >= SHORTEST;
    if let (Some(from), Some(to)) = (sounds.iter().position(long), sounds.iter().rposition(long)) {
        let words = caption.words.as_deref().unwrap_or_default();
        // Its second word is said as soon as the quiet ends: the first came before it.
        let first = sounds[if from > 0 && words.get(1).is_some_and(|w| *w < sounds[from].0 + 0.1) { from - 1 } else { from }];
        let last = sounds[to + 1..].iter().rfind(|s| words.last().is_some_and(|w| *w > s.0 - 0.2)).copied().unwrap_or(sounds[to]);
        caption.end = (last.1 + LINGER).min(caption.end);
        caption.start = first.0;
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
struct Cards {
    /// The graphics card whisper should use: the first with memory of its own (`uma: 0`); graphics built into the
    /// processor share its memory and weren't measured.
    own: Option<u32>,
    built_in: bool,
}

/// Asked once: whisper lists the cards, then stops on a dummy model.
async fn graphics_cards(app: &AppHandle) -> Cards {
    static FOUND: Mutex<Option<Cards>> = Mutex::new(None);
    if let Some(found) = *FOUND.lock().unwrap() {
        return found;
    }
    let ask = async {
        let dir = app.path().app_cache_dir().ok()?;
        std::fs::create_dir_all(&dir).ok()?;
        let dummy = dir.join("graphics-card-check.bin");
        std::fs::write(&dummy, b"x").ok()?;
        let dummy = dummy.to_string_lossy().into_owned();
        run_to_end(app, WHISPER, &["-m", &dummy, "-f", &dummy]).await.ok()
    };
    let found = ask.await.map(|output| cards_in(&String::from_utf8_lossy(&output.stderr))).unwrap_or_default();
    crate::diag::note(format!("captions: graphics {found:?}"));
    *FOUND.lock().unwrap() = Some(found);
    found
}

/// The cards in whisper's list: "ggml_vulkan: 0 = NVIDIA GeForce RTX 3050 Laptop GPU (NVIDIA) | uma: 0 | …".
fn cards_in(log: &str) -> Cards {
    let mut cards = Cards::default();
    for line in log.lines() {
        let Some((number, rest)) = line.trim().strip_prefix("ggml_vulkan: ").and_then(|l| l.split_once(" = ")) else { continue };
        if rest.contains("| uma: 0 |") {
            cards.own = cards.own.or(number.trim().parse().ok());
        } else if rest.contains("| uma: 1 |") {
            cards.built_in = true;
        }
    }
    cards
}

/// Downloads just the sound of a fetched link (with its sign-in, Referer and bot-check settings).
async fn link_sound(app: &AppHandle, id: &str, link: &str, work: &Path) -> Result<PathBuf, String> {
    let (link_args, _cookies) = crate::signin::link_args(app, link).await;
    let template = work.join("sound.%(ext)s").to_string_lossy().into_owned();
    let title = work.join("title.txt").to_string_lossy().into_owned();
    let engines = ffmpeg_dir(app)?.to_string_lossy().into_owned();
    let mut args: Vec<String> = [
        "--no-playlist",
        "--no-warnings",
        "--newline",
        "--progress",
        "--progress-template",
        "download:CRAFTORA|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s",
        "--encoding",
        "utf-8",
        "--ffmpeg-location",
        &engines,
        "-f",
        "bestaudio/best",
        "--print-to-file",
        "%(title)s",
        &title,
        "-o",
        &template,
    ]
    .map(String::from)
    .to_vec();
    args.extend(link_args);
    let (mut rx, child) = crate::engine::command(app, YT_DLP)?.args(args).spawn().map_err(|e| format!("Couldn't start yt-dlp: {e}"))?;
    let _tied = crate::engine::tie(child.pid());
    let (mut said, mut code) = (String::new(), None);
    while let Some(event) = rx.recv().await {
        match event {
            CommandEvent::Stdout(bytes) | CommandEvent::Stderr(bytes) => {
                for line in String::from_utf8_lossy(&bytes).lines() {
                    match line.trim().strip_prefix("CRAFTORA|").and_then(sound_percent) {
                        Some(percent) => report(app, id, "sound", percent),
                        None => said.push_str(&format!("{line}
")),
                    }
                }
            }
            CommandEvent::Terminated(end) => code = end.code,
            _ => {}
        }
    }
    if code != Some(0) {
        return Err(last_error(&said).unwrap_or_else(|| "Couldn't get the video's sound.".into()));
    }
    std::fs::read_dir(work)
        .map_err(|e| e.to_string())?
        .filter_map(Result::ok)
        .map(|entry| entry.path())
        .find(|p| p.file_stem().is_some_and(|s| s == "sound") && p.extension().is_some_and(|e| e != "part" && e != "wav"))
        .ok_or_else(|| "yt-dlp finished but the sound file wasn't found.".into())
}

/// "1048576|4194304|NA" (downloaded, size, estimated size) as a percent.
fn sound_percent(progress: &str) -> Option<f64> {
    let mut numbers = progress.split('|').map(|n| n.trim().parse::<f64>().ok());
    let (done, size, estimate) = (numbers.next()??, numbers.next().flatten(), numbers.next().flatten());
    let size = size.or(estimate).filter(|s| *s > 0.0)?;
    Some((done / size * 100.0).floor().min(100.0))
}

#[derive(Deserialize)]
struct LrcHit {
    #[serde(rename = "trackName")]
    track: Option<String>,
    #[serde(rename = "artistName")]
    artist: Option<String>,
    duration: Option<f64>,
    instrumental: Option<bool>,
    #[serde(rename = "syncedLyrics")]
    synced: Option<String>,
    /// Timed word by word: its `lyricsfile` then says when each line's singing ends.
    #[serde(rename = "hasWordSync")]
    word_sync: Option<bool>,
    lyricsfile: Option<String>,
}

/// A song's timed lyrics, and when they end.
struct Lyrics {
    lines: Vec<Caption>,
    /// Same length as the video (within 2 s), so timed right as they are.
    same_length: bool,
    /// Each line ends when its singing does (lrclib's word times); otherwise it lasts until the next line.
    sung_ends: bool,
}

/// Timed lyrics for a song from lrclib.net, when a hit matches its name: the one nearest the video's length (within
/// a minute).
async fn song_lyrics(title: &str, length: f64) -> Option<Lyrics> {
    let client = crate::privacy::client_builder().connect_timeout(Duration::from_secs(5)).timeout(Duration::from_secs(8)).build().ok()?;
    for query in song_queries(title) {
        let Ok(response) = client.get("https://lrclib.net/api/search").query(&[("q", &query)]).send().await else { continue };
        let hits: Vec<LrcHit> = response.json().await.unwrap_or_default();
        let best = hits
            .into_iter()
            .filter(|hit| !hit.instrumental.unwrap_or(false) && same_song(&query, hit) && hit.synced.as_deref().is_some_and(|s| !s.trim().is_empty()))
            .filter_map(|hit| Some(((hit.duration? - length).abs(), hit)))
            .filter(|(off, _)| *off <= 60.0)
            .min_by(|a, b| a.0.total_cmp(&b.0));
        if let Some((off, hit)) = best {
            // Read to the song's own end: `fit_lyrics` moves lines from past the video's end (a cut) into it.
            let song = hit.duration.unwrap_or(length).max(length);
            let mut lines = parse_lrc(hit.synced.as_deref().unwrap_or_default(), song);
            // Without word times its line ends are just the next line's start.
            let sung_ends = hit.word_sync == Some(true) && hit.lyricsfile.as_deref().is_some_and(|file| end_sung(&mut lines, file));
            return Some(Lyrics { lines, same_length: off <= 2.0, sung_ends });
        }
    }
    None
}

/// Ends each LRC line when its singing ends, from lrclib's `lyricsfile`: a YAML list of lines under `lines:` ("- text:
/// …\n  start_ms: 9130\n  end_ms: 12580\n  words: …", its words indented further). Whether it held any.
fn end_sung(lines: &mut [Caption], lyricsfile: &str) -> bool {
    let mut ends = Vec::new();
    let mut start = None;
    for row in lyricsfile.lines() {
        let ms = |key: &str| row.strip_prefix(key).and_then(|n| n.trim().parse::<f64>().ok()).map(|n| n / 1000.0);
        if row.starts_with("- ") {
            start = None;
        } else if let Some(at) = ms("  start_ms:") {
            start = Some(at);
        } else if let (Some(from), Some(to)) = (start, ms("  end_ms:")) {
            ends.push((from, to));
        }
    }
    // Its line times differ from the LRC's by up to 0.07 s (measured); lines are seconds apart.
    let near = |at: f64| ends.iter().filter(|(from, _)| (from - at).abs() < 0.5).min_by(|a, b| (a.0 - at).abs().total_cmp(&(b.0 - at).abs()));
    for line in lines.iter_mut() {
        if let Some(&(from, to)) = near(line.start) {
            line.end = line.end.min(line.start + (to - from)).max(line.start + 0.3);
        }
    }
    !ends.is_empty()
}

/// What a video's song is looked up by: for a title like `Show | “Song” by Singer | Music Video` or `Singer ft Other —
/// Song`, the singer and the song; then the title without what's in brackets ("(Official Video)").
fn song_queries(title: &str) -> Vec<String> {
    let mut queries = Vec::new();
    for (open, close) in [('“', '”'), ('"', '"'), ('「', '」')] {
        if let Some((_, rest)) = title.split_once(open)
            && let Some((song, after)) = rest.split_once(close)
        {
            let singer = after.trim_start().strip_prefix("by ").and_then(|s| s.split(['|', '(', '[']).next()).unwrap_or_default();
            queries.push(format!("{} {}", singer.trim(), song.trim()).trim().to_string());
            break;
        }
    }
    let mut kept = String::new();
    let mut close = None;
    for c in title.chars() {
        match close {
            Some(end) if c == end => close = None,
            Some(_) => {}
            None if c == '(' => close = Some(')'),
            None if c == '[' => close = Some(']'),
            None if c == '【' => close = Some('】'),
            None => kept.push(c),
        }
    }
    let cleaned = kept.split_whitespace().collect::<Vec<_>>().join(" ");
    // "Singer ft Other — Song": lrclib found nothing for such a title whole, but did for "Singer Song".
    for part in cleaned.split('|') {
        if let Some((singer, song)) = [" — ", " – ", " - "].iter().find_map(|dash| part.split_once(dash)) {
            let lower = singer.to_ascii_lowercase();
            let singer = [" ft", " feat"].iter().filter_map(|ft| lower.find(ft)).min().map_or(singer, |at| &singer[..at]);
            queries.push(format!("{} {}", singer.trim(), song.trim()));
            break;
        }
    }
    queries.push(if cleaned.is_empty() { title.to_string() } else { cleaned });
    queries.dedup();
    queries
}

/// Lyrics timed by the singing. Their words are matched, in order, to the words whisper heard (the most words in the
/// same order: lines the video cut, or whisper missed, are skipped), and a line with half its words found moves by
/// their middle move. Whole lines couldn't be told apart: a song's ending repeats one line again and again. A line
/// whisper didn't hear moves with its neighbours; one that fits between them neither way was cut from the video (a
/// music video dropped a chorus's end) and goes. None when too few lines are found: another song, or version of it.
/// Unless the lyrics say when their singing ends (`sung_ends`), a found line ends with whisper's line holding its last
/// found word.
fn fit_lyrics(lyrics: &[Caption], heard: &[Caption], length: f64, sung_ends: bool) -> Option<Vec<Caption>> {
    // Each word, its line, and about when it's sung: at a steady pace from the line's start (a lyric line lasts until
    // the next one, pause and all; whisper's ends with its last word).
    let spread = |lines: &[Caption]| -> Vec<(String, usize, f64)> {
        let mut all = Vec::new();
        for (n, line) in lines.iter().enumerate() {
            let text = plain(&line.text);
            let words: Vec<&str> = text.split(' ').filter(|w| !w.is_empty()).collect();
            for (i, word) in words.iter().enumerate() {
                all.push(((*word).to_string(), n, line.start + 0.3 * i as f64));
            }
        }
        all
    };
    let (sung, said) = (spread(lyrics), spread(heard));
    // most[i][j]: the most words of sung[i..] found in said[j..], in order.
    let mut most = vec![vec![0_u32; said.len() + 1]; sung.len() + 1];
    for i in (0..sung.len()).rev() {
        for j in (0..said.len()).rev() {
            most[i][j] = if sung[i].0 == said[j].0 { most[i + 1][j + 1] + 1 } else { most[i + 1][j].max(most[i][j + 1]) };
        }
    }
    let mut moves: Vec<Vec<f64>> = vec![Vec::new(); lyrics.len()];
    // The heard line of each lyric line's last found word.
    let mut last_heard: Vec<Option<usize>> = vec![None; lyrics.len()];
    let (mut i, mut j) = (0, 0);
    while i < sung.len() && j < said.len() {
        if sung[i].0 == said[j].0 {
            moves[sung[i].1].push(said[j].2 - sung[i].2);
            last_heard[sung[i].1] = Some(said[j].1);
            (i, j) = (i + 1, j + 1);
        } else if most[i + 1][j] >= most[i][j + 1] {
            i += 1;
        } else {
            j += 1;
        }
    }
    let counts: Vec<usize> = (0..lyrics.len()).map(|n| sung.iter().filter(|w| w.1 == n).count()).collect();
    let shift: Vec<Option<f64>> = moves
        .iter_mut()
        .zip(&counts)
        .map(|(m, &count)| {
            (m.len() >= 2 && m.len() * 2 >= count).then(|| {
                m.sort_by(f64::total_cmp);
                m[m.len() / 2]
            })
        })
        .collect();
    let found = shift.iter().flatten().count();
    if found < 3 || found * 3 < counts.iter().filter(|&&c| c >= 3).count() {
        return None;
    }
    let mut out: Vec<Caption> = Vec::new();
    for (i, line) in lyrics.iter().enumerate() {
        let mut long = line.end - line.start;
        let start = match shift[i] {
            Some(s) => {
                // Never longer than the lyrics' own time: whisper's line may hold the next one too.
                if let (false, Some(h)) = (sung_ends, last_heard[i]) {
                    long = long.min(heard[h].end - (line.start + s)).max(0.3);
                }
                line.start + s
            }
            None => {
                let before = (0..i).rev().find_map(|k| shift[k].map(|s| (k, s)));
                let after = (i + 1..lyrics.len()).find_map(|k| shift[k].map(|s| (k, s)));
                // Between where the found line before ends and the one after starts (half a second either way).
                let from = before.map_or(0.0, |(k, s)| lyrics[k].end + s) - 0.5;
                let to = after.map_or(length, |(k, s)| lyrics[k].start + s) + 0.5;
                match [before, after].into_iter().flatten().map(|(_, s)| line.start + s).find(|t| *t >= from && t + long <= to) {
                    Some(t) => t,
                    None => continue,
                }
            }
        };
        out.push(Caption { start, end: start + long, text: line.text.clone(), words: None });
    }
    out.sort_by(|a, b| a.start.total_cmp(&b.start));
    for k in 1..out.len() {
        let next = out[k].start;
        out[k - 1].end = out[k - 1].end.min(next);
    }
    Some(out.into_iter().map(|l| Caption { end: l.end.min(length), ..l }).filter(|l| l.start >= 0.0 && l.end - l.start >= 0.3).collect())
}

fn plain(s: &str) -> String {
    s.chars()
        .filter(|c| c.is_alphanumeric() || c.is_whitespace())
        .flat_map(char::to_lowercase)
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// A vlog called "my trip home" mustn't match a song called "Home": unless the query is the song's name alone,
/// it needs the singer's name too.
fn same_song(query: &str, hit: &LrcHit) -> bool {
    let q = plain(query);
    let t = hit.track.as_deref().map(plain).unwrap_or_default();
    let singers: Vec<String> = hit.artist.as_deref().unwrap_or_default().split(['&', ',', '/', ';', '•']).map(plain).filter(|a| !a.is_empty()).collect();
    !t.is_empty() && (q == t || (q.contains(&t) && singers.iter().any(|a| q.contains(a.as_str()))))
}

/// LRC lines, each until the next (LRC has no end times: `song_lyrics` and `lyric_lines` end them at the singing's end).
// shortcut: a video whose intro differs from the released song by up to 2 s gets lyrics that much early/late.
pub(crate) fn parse_lrc(lrc: &str, length: f64) -> Vec<Caption> {
    let mut entries: Vec<(f64, &str)> = Vec::new();
    for line in lrc.lines() {
        let mut rest = line.trim();
        let mut times = Vec::new();
        while let Some((tag, after)) = rest.strip_prefix('[').and_then(|s| s.split_once(']'))
            && let Some(t) = lrc_time(tag)
        {
            times.push(t);
            rest = after;
        }
        let text = rest.trim();
        for t in times {
            entries.push((t, text));
        }
    }
    entries.sort_by(|a, b| a.0.total_cmp(&b.0));
    let mut lines = Vec::new();
    for (i, &(start, text)) in entries.iter().enumerate() {
        if text.is_empty() {
            continue;
        }
        let next = entries.get(i + 1).map_or(length, |e| e.0);
        let end = next.min(start + 10.0).min(length);
        if end - start >= 0.3 {
            lines.push(Caption { start, end, text: text.to_string(), words: None });
        }
    }
    lines
}

fn lrc_time(tag: &str) -> Option<f64> {
    let (mins, secs) = tag.split_once(':')?;
    let mins: u32 = mins.parse().ok()?;
    if !secs.bytes().all(|b| b.is_ascii_digit() || b == b'.') {
        return None;
    }
    let secs: f64 = secs.parse().ok()?;
    Some(f64::from(mins) * 60.0 + secs)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A model download that drops halfway, then can't connect once (the internet still down), carries on from where it
    /// stopped and saves the whole file.
    #[tokio::test]
    async fn a_dropped_model_download_carries_on() {
        use std::io::Read;
        let body: Vec<u8> = (0..200_000u32).map(|i| (i % 251) as u8).collect();
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let url = format!("http://{}/model.bin", listener.local_addr().unwrap());
        let served = body.clone();
        let server = std::thread::spawn(move || {
            let mut ranges = Vec::new();
            for (n, stream) in listener.incoming().take(3).enumerate() {
                let mut stream = stream.unwrap();
                let mut request = [0u8; 4096];
                let len = stream.read(&mut request).unwrap();
                let request = String::from_utf8_lossy(&request[..len]).to_lowercase();
                let range = request.lines().find_map(|l| l.strip_prefix("range: bytes=")).map(|r| r.trim().trim_end_matches('-').parse::<usize>().unwrap());
                ranges.push(range);
                match n {
                    // Half of it, then the connection drops.
                    0 => {
                        write!(stream, "HTTP/1.1 200 OK\r\nContent-Length: {}\r\n\r\n", served.len()).unwrap();
                        stream.write_all(&served[..served.len() / 2]).unwrap();
                    }
                    // Still no internet: closed before any answer.
                    1 => {}
                    // Back: the rest.
                    _ => {
                        let from = range.unwrap();
                        write!(stream, "HTTP/1.1 206 Partial Content\r\nContent-Length: {}\r\nContent-Range: bytes {from}-{}/{}\r\n\r\n", served.len() - from, served.len() - 1, served.len()).unwrap();
                        stream.write_all(&served[from..]).unwrap();
                    }
                }
            }
            ranges
        });
        let path = std::env::temp_dir().join(format!("craftora-resume-{}.bin", std::process::id()));
        let mut file = std::fs::File::create(&path).unwrap();
        let (done, hash) = fetch_resuming(&reqwest::Client::new(), &url, &mut file, body.len() as u64, Duration::from_millis(10), |_| {}).await.unwrap();
        drop(file);
        let saved = std::fs::read(&path).unwrap();
        let _ = std::fs::remove_file(&path);
        assert_eq!(done, body.len() as u64);
        assert!(saved == body, "the saved file isn't the whole download");
        assert_eq!(hash, format!("{:x}", Sha256::digest(&body)));
        assert_eq!(server.join().unwrap(), [None, Some(body.len() / 2), Some(body.len() / 2)]);
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_working_folder_goes_once_its_file_is_let_go() {
        use std::os::windows::fs::OpenOptionsExt;
        let dir = std::env::temp_dir().join(format!("craftora-work-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        // Held as FFmpeg holds what it writes: nobody else may delete it.
        let held = std::fs::File::options().write(true).create(true).truncate(true).share_mode(1).open(dir.join("song.raw")).unwrap();
        assert!(std::fs::remove_dir_all(&dir).is_err());
        std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(120));
            drop(held);
        });
        remove_work(&dir).await;
        assert!(!dir.exists());
    }

    #[test]
    fn language_heard() {
        assert_eq!(heard_language(r#"{"result": {"language": "en"}, "transcription": []}"#).as_deref(), Some("en"));
        assert_eq!(heard_language(r#"{"result": {"language": "auto"}}"#), None);
        assert_eq!(heard_language("not json"), None);
    }

    #[test]
    fn lines_fit_their_words() {
        // Measured on Windows speech with pauses: whisper said 0–11, 11–20 and 20–22.04 s.
        let silences = [(0.0, 3.13), (3.81, 4.24), (6.14, 11.05), (12.12, 12.6), (13.92, 19.84), (21.89, f64::MAX)];
        let fitted: Vec<(f64, f64)> = [(0.0, 11.0), (11.0, 20.0), (20.0, 22.04)]
            .into_iter()
            .map(|(start, end)| {
                let mut c = Caption { start, end, text: "x".into(), words: None };
                fit_to_speech(&mut c, &silences);
                ((c.start * 100.0).round() / 100.0, (c.end * 100.0).round() / 100.0)
            })
            .collect();
        assert_eq!(fitted, [(3.13, 6.44), (11.05, 14.22), (20.0, 22.04)]);
        // All quiet (or music only): whisper's times stay.
        let mut c = Caption { start: 1.0, end: 2.0, text: "x".into(), words: None };
        fit_to_speech(&mut c, &[(0.0, 5.0)]);
        assert_eq!((c.start, c.end), (1.0, 2.0));
        // Measured on "Yes, … really.": a first word shorter than 0.3 s is still this line's when the second one is said as
        // the quiet ends. Without word times, or when the second comes later, it's the line before's.
        let fit = |words: Option<Vec<f64>>| {
            let mut c = Caption { start: 21.5, end: 23.1, text: "Yes, really.".into(), words };
            fit_to_speech(&mut c, &[(20.88, 21.4), (21.66, 22.2), (22.55, 26.57)]);
            (c.start, (c.end * 100.0).round() / 100.0)
        };
        assert_eq!([fit(Some(vec![21.5, 22.18])), fit(None), fit(Some(vec![21.5, 22.6]))], [(21.5, 22.85), (22.2, 22.85), (22.2, 22.85)]);
    }

    #[test]
    fn breaks_lines_between_phrases() {
        let texts = |segments: &[&str]| -> Vec<String> {
            let mut at = 0;
            let segments: Vec<String> = segments
                .iter()
                .map(|text| {
                    let from = at;
                    let tokens: Vec<String> = text.split_inclusive(' ').map(|word| {
                        at += 30;
                        format!(r#"{{"text":" {}","t_dtw":{at}}}"#, word.trim())
                    }).collect();
                    format!(r#"{{"offsets":{{"from":{},"to":{}}},"text":" {text}","tokens":[{}]}}"#, from * 10, at * 10, tokens.join(","))
                })
                .collect();
            from_whisper_json(&format!(r#"{{"transcription":[{}]}}"#, segments.join(","))).unwrap().into_iter().map(|c| c.text).collect()
        };
        // Over 80 letters: two even lines, not a full one and "the river."
        assert_eq!(texts(&["The names of the families who worked on it are still carved into the wall beside the river."]), ["The names of the families who worked on it are", "still carved into the wall beside the river."]);
        // A comma is the better place.
        assert_eq!(texts(&["Nobody told me that the wheelbarrow had a flat tire, so I carried every single stone across the yard by hand."]), ["Nobody told me that the wheelbarrow had a flat tire,", "so I carried every single stone across the yard by hand."]);
        // whisper's segments end mid-sentence: cut as one.
        assert_eq!(texts(&["We can finish the whole fence before lunch and still have time to paint", "the gate and feed all of the chickens."]), ["We can finish the whole fence before lunch and still have", "time to paint the gate and feed all of the chickens."]);
        // A title's dot doesn't end a sentence.
        assert_eq!(texts(&["Dr. Finch said so. Then he left."]), ["Dr. Finch said so.", "Then he left."]);
        // Never before a Khmer sign: it belongs to the letter before it.
        assert!(starts_word("ខ") && !starts_word("ុ") && !starts_word("្ញ") && !starts_word("ំ"));
    }

    #[test]
    fn cuts_long_sound_in_quiet_places() {
        // 16:40 of sound, quiet at 4:58–5:02 and 9:40–9:44: cut in the middle of each; the last piece runs to the end.
        let cut = pieces(1000.0, &[(100.0, 101.0), (298.0, 302.0), (580.0, 584.0), (900.0, f64::MAX)]);
        assert_eq!(cut, [(0.0, 300.0), (300.0, 582.0), (582.0, 1000.0)]);
        // No quiet stretch near a cut: cut there anyway. Short sound: one piece.
        assert_eq!(pieces(700.0, &[]), [(0.0, 300.0), (300.0, 700.0)]);
        assert_eq!(pieces(400.0, &[]), [(0.0, 400.0)]);
    }

    #[test]
    fn finds_a_graphics_card_of_its_own() {
        let log = "ggml_vulkan: Found 2 Vulkan devices:\nggml_vulkan: 0 = Intel(R) UHD Graphics (Intel Corporation) | uma: 1 | fp16: 1\nggml_vulkan: 1 = NVIDIA GeForce RTX 3050 Laptop GPU (NVIDIA) | uma: 0 | fp16: 1\n";
        assert_eq!(cards_in(log), Cards { own: Some(1), built_in: true });
        let built_in = cards_in("ggml_vulkan: 0 = Intel(R) UHD Graphics (Intel Corporation) | uma: 1 | fp16: 1");
        assert_eq!(built_in, Cards { own: None, built_in: true });
        let none = cards_in("whisper_init_with_params_no_state: failed to load model");
        assert_eq!(none, Cards::default());
        // A card of its own gets Turbo, unless Settings says the processor; built-in graphics Small; none Base.
        let own = Cards { own: Some(0), built_in: false };
        let picks = [(true, own), (false, own), (true, built_in), (true, none)].map(|(gpu, cards)| recommended(gpu, cards).id);
        assert_eq!(picks, ["turbo", "small", "small", "base"]);
    }

    #[test]
    fn reads_where_someone_speaks() {
        let log = "whisper_vad: Including segment 0: 15.20 - 15.84 (duration: 0.64)
whisper_vad: Including segment 1: 16.03 - 17.31 (duration: 1.28)
whisper_vad: Reduced audio from 1600000 to 345440 samples";
        let kept: Vec<(f64, f64)> = log.lines().filter_map(kept_stretch).collect();
        assert_eq!(kept, [(15.2, 15.84), (16.03, 17.31)]);
    }

    #[test]
    fn cuts_a_line_where_whisper_marks_another_speaker() {
        let lines = split_turns(vec![
            Caption { start: 0.0, end: 4.0, text: "How could you-- - Shut up!".into(), words: None },
            Caption { start: 5.0, end: 6.0, text: "- Of course I am!".into(), words: None },
            Caption { start: 7.0, end: 8.0, text: "A well-known place - you know?".into(), words: None },
        ]);
        let got: Vec<(f64, f64, &str)> = lines.iter().map(|c| ((c.start * 100.0).round() / 100.0, (c.end * 100.0).round() / 100.0, c.text.as_str())).collect();
        assert_eq!(got, [(0.0, 2.61, "How could you--"), (2.61, 4.0, "Shut up!"), (5.0, 6.0, "Of course I am!"), (7.0, 7.67, "A well-known place"), (7.67, 8.0, "you know?")]);
        // With whisper's word times, the next part starts at its first word, and each part keeps its words' times.
        let timed = split_turns(vec![Caption { start: 0.0, end: 4.0, text: "How could you-- - Shut up!".into(), words: Some(vec![0.0, 0.4, 0.8, 2.0, 3.5, 3.8]) }]);
        let got: Vec<(f64, f64, &str, Option<&[f64]>)> = timed.iter().map(|c| (c.start, c.end, c.text.as_str(), c.words.as_deref())).collect();
        assert_eq!(got, [(0.0, 3.5, "How could you--", Some(&[0.0, 0.4, 0.8][..])), (3.5, 4.0, "Shut up!", Some(&[3.5, 3.8][..]))]);
    }

    #[test]
    fn finds_the_sound_between_lines() {
        // Lines at 2-4 and 10-12 s of 30 s; quiet 20-30 s. Gaps: 0-2, 4-10 (6 s), 12-20 (8 s, cut at 8), none after.
        let gaps = sound_gaps(&[(10.0, 12.0), (2.0, 4.0)], &[(20.0, 30.0)], 30.0);
        assert_eq!(gaps, [(0.0, 2.0), (4.0, 10.0), (12.0, 20.0)]);
        // A gap too short to hold a laugh, and a long one cut in 8 s stretches.
        assert_eq!(sound_gaps(&[(0.0, 5.0), (5.3, 6.0)], &[], 6.0), []);
        assert_eq!(sound_gaps(&[(0.0, 1.0)], &[], 18.0), [(1.0, 9.0), (9.0, 17.0), (17.0, 18.0)]);
        assert_eq!(wav_header(64).len(), 44);
    }

    #[test]
    fn keeps_a_voices_sounds_as_lines_of_their_own() {
        let notes = |text: &str| sound_notes(text, 10.0, 14.0).into_iter().map(|c| (c.start, c.end, c.text)).collect::<Vec<_>>();
        // Alone in its segment: timed by the segment (2 s at most).
        assert_eq!(notes(" [giggles]"), [(10.0, 12.0, "(giggles)".to_string())]);
        assert_eq!(notes(" *Sigh*")[0].2, "(sigh)");
        assert_eq!(notes(" [GASPING]")[0].2, "(gasping)");
        // Music and other noises aren't a voice's.
        assert!(notes(" (upbeat music)").is_empty());
        assert!(notes(" [MUSIC PLAYING]").is_empty());
        assert!(notes(" [gunshot]").is_empty());
        // Among words: where it is in the text.
        let mid = notes("Stop it (laughing) now");
        assert_eq!(mid.len(), 1);
        assert!(mid[0].0 > 11.0 && mid[0].0 < 12.0);
        // Said again straight after, a sound note is one ("*Gasp*" 9 times, 2 s apart).
        let gasps = (0..3).map(|i| Caption { start: 20.0 + 2.0 * f64::from(i), end: 21.0 + 2.0 * f64::from(i), text: "(gasp)".into(), words: None }).collect();
        assert_eq!(without_made_up(gasps, &[], None).len(), 1);
    }

    #[test]
    fn drops_lines_made_up_where_no_one_speaks() {
        let line = |start: f64, text: &str| Caption { start, end: start + 2.0, text: text.into(), words: None };
        // Someone speaks at 10–20 s only (the voice detection's stretches).
        let speech = [(10.0, 20.0)];
        let lines = vec![
            line(0.0, "Transcription by CastingWords"),
            line(12.0, "Thank you."),
            line(30.0, "Thank you."),
            line(40.0, "Talia! Stop! Don't do this!"),
            line(50.0, "Drip, drip, drip, drip, drip, drip"),
            line(60.0, "Shut up! Shut up! Shut up!"),
            line(70.0, "You know that I don't like you."),
            line(72.0, "You know that I don't like you."),
        ];
        let kept: Vec<String> = without_made_up(lines, &speech, None).into_iter().map(|c| c.text).collect();
        // A real "Thank you." where someone speaks stays; so does a shouted line the detection missed, and the first of
        // a repeated line.
        assert_eq!(kept, ["Thank you.", "Talia! Stop! Don't do this!", "Shut up! Shut up! Shut up!", "You know that I don't like you."]);
        // The line before these counts too: a piece's first line saying the last piece's last line again goes.
        assert!(without_made_up(vec![line(80.0, "and children on bicycles.")], &speech, Some("dogs and children on bicycles.")).is_empty());
        // Where someone sings, the same line again within 1.5 s goes (each again counts from the last); later, it's sung again.
        let sung = [12.0, 12.8, 13.6, 14.4, 18.0].map(|at| line(at, "I keep on walking down the road"));
        let kept: Vec<f64> = without_made_up(sung.to_vec(), &speech, None).into_iter().map(|c| c.start).collect();
        assert_eq!(kept, [12.0, 18.0]);
        // A short line can really be sung that fast.
        assert_eq!(without_made_up(vec![line(12.0, "Oh, oh"), line(12.8, "Oh, oh")], &speech, None).len(), 2);
    }

    #[test]
    fn reads_sound_download_progress() {
        assert_eq!(sound_percent("1048576|4194304|NA"), Some(25.0));
        assert_eq!(sound_percent("1048576|NA|2097152.5"), Some(49.0));
        assert_eq!(sound_percent("1048576|NA|NA"), None);
        assert_eq!(sound_percent("NA|NA|NA"), None);
    }

    #[test]
    fn times_lines_by_their_words() {
        let tok = |text: &str, t_dtw: i64| format!(r#"{{"text":{text:?},"t_dtw":{t_dtw}}}"#);
        let seg = |from: i64, to: i64, text: &str, tokens: &[String]| format!(r#"{{"offsets":{{"from":{from},"to":{to}}},"text":{text:?},"tokens":[{}]}}"#, tokens.join(","));
        // Real output under music: one segment for "I'll come with you, but only this once." and "Did you hear that noise
        // just now?" (said at 30.75–34.55 and 34.90–36.53 s). Shown whole, the second sentence came seconds early.
        let glued = [(" I", 3212), ("'ll", 3220), (" come", 3242), (" with", 3260), (" you", 3286), (",", 3332), (" but", 3350), (" only", 3380), (" this", 3406), (" once", 3436), (",", 3482), (" did", 3500), (" you", 3522), (" hear", 3540), (" that", 3558), (" noise", 3586), (" just", 3618), (" now", 3648), ("?", 3720), ("[_TT_617]", -1)];
        let json = format!(
            r#"{{"transcription":[{},{},{},{},{},{}]}}"#,
            seg(11440, 17320, " Sooo.", &[tok(" So", 1362), tok("ooo", 1380), tok(".", 1512)]),
            seg(30700, 37820, " I'll come with you, but only this once, did you hear that noise just now?", &glued.map(|(t, d)| tok(t, d))),
            seg(37820, 38500, " [Music]", &[tok(" [", 3800), tok("Music", 3810), tok("]", 3820)]),
            seg(38500, 40800, " (laughs) Okay.", &[tok(" (", 3910), tok("laugh", 3920), tok(")", 3930), tok(" Okay", 4000), tok(".", 4040)]),
            seg(41000, 42500, " Again.", &[tok(" Again", -1), tok(".", -1)]),
            seg(42500, 47000, "你好，我们走吧。他来了", &[tok("你好", 4300), tok("，", 4340), tok("我们", 4400), tok("走", 4420), tok("吧", 4440), tok("。", 4460), tok("他", 4600), tok("来了", 4620)]),
        );
        let lines: Vec<(f64, f64, String)> = from_whisper_json(&json)
            .unwrap()
            .into_iter()
            .map(|c| ((c.start * 100.0).round() / 100.0, (c.end * 100.0).round() / 100.0, c.text))
            .collect();
        let expected = [
            // A drawn-out word stays one word, and is still being said after its time.
            (13.42, 14.5, "Soooo."),
            // Cut at a pause after a comma, each part from its own first word; not where it would leave a short line.
            (31.92, 34.8, "I'll come with you, but only this once,"),
            (34.8, 37.18, "did you hear that noise just now?"),
            // A voice's sound is a line of its own, timed by where it is in the segment; its words don't time the next.
            (38.65, 39.8, "(laughs)"),
            (39.8, 40.7, "Okay."),
            // One without word times keeps whisper's own.
            (41.0, 42.5, "Again."),
            // No spaces: cut between characters, at a pause after a comma and at a sentence's end, timed by its last one.
            (42.8, 45.1, "你好，我们走吧。"),
            (45.8, 46.9, "他来了"),
        ];
        assert_eq!(lines, expected.map(|(a, b, t)| (a, b, t.to_string())));
        // Each word's own time (split at spaces), for the editor: a comma isn't timed, a word without a time takes the
        // line's start, and text without spaces is one word.
        let words: Vec<Option<Vec<f64>>> = from_whisper_json(&json).unwrap().into_iter().map(|c| c.words).collect();
        assert_eq!(words[1].as_deref(), Some(&[31.92, 32.22, 32.4, 32.66, 33.3, 33.6, 33.86, 34.16][..]));
        assert_eq!(words[3], None);
        assert_eq!(words[4].as_deref(), Some(&[39.8][..]));
        assert_eq!(words[5].as_deref(), Some(&[41.0][..]));
        assert_eq!(words[6].as_deref(), Some(&[42.8][..]));
        assert!(from_whisper_json("not json").is_err());
        // A segment ending mid-sentence leaves a short line, which joins the one before.
        let piece = format!(
            r#"{{"transcription":[{},{}]}}"#,
            seg(0, 2000, " Check the lens for", &[tok(" Check", 50), tok(" the", 70), tok(" lens", 90), tok(" for", 110)]),
            seg(2000, 3000, " scratches.", &[tok(" scratches", 150), tok(".", 190)]),
        );
        let moved: Vec<(f64, f64, String)> = from_whisper_json(&piece).unwrap().into_iter().map(|c| ((c.start * 100.0).round() / 100.0, (c.end * 100.0).round() / 100.0, c.text)).collect();
        assert_eq!(moved, [(0.3, 2.2, "Check the lens for scratches.".to_string())]);
        assert_eq!(from_whisper_json(&piece).unwrap()[0].words.as_deref(), Some(&[0.3, 0.5, 0.7, 0.9, 1.3][..]));
        assert_eq!(without_sound_tags(" ♪ la la ♪  [Music] (sighs) *Gasp* bye "), "la la bye");
    }

    #[test]
    fn reads_timed_song_lyrics() {
        let lrc = "\
[ar:Ana Rivers]
[00:15.20] (Ooh)
[00:18.50]
[00:22.125]Paper boats along the river
[00:40.00][01:10.00]Every lamp is burning low
[00:43.00]
";
        let lines: Vec<(f64, f64, String)> = parse_lrc(lrc, 120.0).into_iter().map(|c| (c.start, c.end, c.text)).collect();
        assert_eq!(
            lines,
            [
                (15.2, 18.5, "(Ooh)".into()),
                // Over 10 s before the 00:40 line: capped at 10 s.
                (22.125, 32.125, "Paper boats along the river".into()),
                // Two time tags: same line at 00:40 (ended by the empty 00:43 line) and at 01:10 (capped at 10 s).
                (40.0, 43.0, "Every lamp is burning low".into()),
                (70.0, 80.0, "Every lamp is burning low".into()),
            ]
        );
        let hit = |track: &str, artist: &str| LrcHit {
            track: Some(track.into()),
            artist: Some(artist.into()),
            duration: Some(234.0),
            instrumental: Some(false),
            synced: None,
            word_sync: None,
            lyricsfile: None,
        };
        assert!(same_song("Ana Rivers - Paper Boats", &hit("Paper Boats", "Ana Rivers")));
        assert!(!same_song("my trip home", &hit("Home", "X")));
        assert!(same_song("Paper Boats", &hit("Paper Boats", "Ana Rivers")));
        assert!(same_song("Ana Rivers Song of the Night", &hit("Song of the Night", "Ana Rivers & Ben Hall")));
    }

    #[test]
    fn looks_a_music_video_up_by_its_song() {
        assert_eq!(
            song_queries("Some Show | “Song of the Night” by Ana Rivers | Music Video"),
            ["Ana Rivers Song of the Night", "Some Show | “Song of the Night” by Ana Rivers | Music Video"]
        );
        assert_eq!(song_queries("Ana Rivers - Paper Boats (Official Video)"), ["Ana Rivers Paper Boats", "Ana Rivers - Paper Boats"]);
        assert_eq!(
            song_queries("Ana Rivers ft Ben Hall — Night Drive (from the series Some Show)"),
            ["Ana Rivers Night Drive", "Ana Rivers ft Ben Hall — Night Drive"]
        );
    }

    #[test]
    fn times_lyrics_by_the_singing() {
        let line = |start: f64, text: &str| Caption { start, end: start + 3.0, text: text.into(), words: None };
        let lyrics = [line(1.0, "Paper boats along the river carry every name"), line(8.5, "Morning comes and finds the windows open wide"), line(16.0, "Somewhere past the bridges someone hums along"), line(24.0, "Every lamp is burning low tonight")];
        // whisper, 15 s later (an intro), one word wrong and a line it didn't hear.
        let heard = [line(16.1, "Paper boats along the river carry every game"), line(23.4, "Morning comes and finds the windows open wide"), line(39.2, "Every lamp is burning low tonight")];
        let fitted = fit_lyrics(&lyrics, &heard, 300.0, false).expect("fitted");
        assert_eq!(fitted.iter().map(|l| (l.start * 10.0).round() / 10.0).collect::<Vec<_>>(), [16.1, 23.4, 30.9, 39.2]);
        // A video that cuts a chorus's end: the lines after the cut move back, the cut ones go.
        let lyrics = [line(10.0, "Maybe later we will meet downtown"), line(17.0, "Follow me across the hill"), line(20.0, "You are my quiet summer"), line(25.0, "Round and round the lights go"), line(30.0, "Waiting for the snow to fall")];
        let heard = [line(9.1, "Maybe later we will meet downtown"), line(16.2, "Round and round the light go"), line(21.3, "Waiting for the snow to fall")];
        let fitted = fit_lyrics(&lyrics, &heard, 60.0, false).expect("fitted");
        assert_eq!(fitted.iter().map(|l| (l.text.as_str(), (l.start * 10.0).round() / 10.0)).collect::<Vec<_>>(), [("Maybe later we will meet downtown", 9.1), ("Round and round the lights go", 16.2), ("Waiting for the snow to fall", 21.3)]);
        // Another song: nothing fits.
        assert!(fit_lyrics(&lyrics, &[line(5.0, "Something else entirely here"), line(9.0, "And more words")], 300.0, false).is_none());
        // Lines end with whisper's line of their last found word, when it ends before the next lyric line.
        let short = |start: f64, end: f64, text: &str| Caption { start, end, text: text.into(), words: None };
        let lyrics = [line(10.0, "Paper boats along the river"), line(14.0, "Every lamp is burning low"), line(20.0, "Morning comes and finds the windows")];
        let heard = [short(10.2, 12.0, "Paper boats along the river"), short(14.1, 19.5, "Every lamp is burning low"), short(20.1, 22.0, "Morning comes and finds the windows")];
        let ends = |sung_ends| fit_lyrics(&lyrics, &heard, 60.0, sung_ends).expect("fitted").iter().map(|l| (l.end * 10.0).round() / 10.0).collect::<Vec<_>>();
        // Ended by whisper's 12 and 22, not the lyrics' 3 s; never later (the second's 19.5); told the lyrics' own ends, they stay.
        assert_eq!(ends(false), [12.0, 17.1, 22.0]);
        assert_eq!(ends(true), [13.2, 17.1, 23.1]);
    }

    #[test]
    fn reads_when_each_sung_line_ends() {
        let file = "version: '1.0'
metadata:
  duration_ms: 210000
lines:
- text: Paper boats along the river
  start_ms: 9130
  end_ms: 12580
  words:
  - text: 'Paper '
    start_ms: 9130
  - text: river
    start_ms: 11950
- text: ''
  start_ms: 14000
  end_ms: 16000
";
        // Its times a little off the LRC's: matched to the nearest line; ended 3.45 s in, not at the next line.
        let mut lines = parse_lrc("[00:09.14]Paper boats along the river\n[00:14.00]\n[00:15.00]Every lamp", 20.0);
        assert!(end_sung(&mut lines, file));
        assert_eq!(lines.iter().map(|l| ((l.start * 100.0).round() / 100.0, (l.end * 100.0).round() / 100.0)).collect::<Vec<_>>(), [(9.14, 12.59), (15.0, 20.0)]);
        assert!(!end_sung(&mut lines, "not yaml"));
        // Untold, a lyric line ends where the voice goes quiet in it (a moment after); not at the next line.
        let lines = lyric_lines(vec![Caption { start: 9.13, end: 14.0, text: "Paper boats".into(), words: None }], false, &[(12.6, 14.5)]);
        assert_eq!((lines[0].line.start, (lines[0].line.end * 100.0).round() / 100.0), (9.13, 12.9));
        assert_eq!(lyric_lines(vec![Caption { start: 9.13, end: 14.0, text: "x".into(), words: None }], true, &[(12.6, 14.5)])[0].line.end, 14.0);
    }

    /// Against lrclib.net, for a song named on the command line (none is kept in the code):
    /// `SONG_TITLE="Singer - Song" SONG_LENGTH=200 cargo test --lib -- --ignored --nocapture finds_a_songs`.
    #[tokio::test]
    #[ignore]
    async fn finds_a_songs_lyrics() {
        let title = std::env::var("SONG_TITLE").expect("SONG_TITLE");
        let length: f64 = std::env::var("SONG_LENGTH").expect("SONG_LENGTH").parse().expect("seconds");
        let Lyrics { lines, same_length, sung_ends } = song_lyrics(&title, length).await.expect("found");
        println!("same length: {same_length}, sung ends: {sung_ends}");
        for c in &lines {
            println!("{:.2}	{:.2}	{}", c.start, c.end, c.text);
        }
        assert!(lines.len() > 5);
    }
}
