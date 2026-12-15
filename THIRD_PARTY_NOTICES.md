# Third-party software in Craftora

Craftora's own code is under the [MIT License](LICENSE). The Windows installer also ships
these programs, which keep their own licences.

## FFmpeg (GPL version 3)

Craftora runs `ffmpeg.exe` and `ffprobe.exe` as separate programs for cutting, rendering and
reading media, with the FFmpeg libraries they share (`.dll` files) in the same folder. They come
from the "gpl-shared" build by
[BtbN/FFmpeg-Builds](https://github.com/BtbN/FFmpeg-Builds). That build includes GPL
libraries such as x264, so the binaries are licensed under the
[GNU General Public License, version 3](https://www.gnu.org/licenses/gpl-3.0.html). The full
licence text is installed with Craftora as `licenses/FFMPEG-LICENSE.txt`.

**Source code.** Every Craftora release on
[GitHub Releases](https://github.com/Cchheanglim/Craftora/releases) states the exact FFmpeg
version it ships. It also attaches the matching source code: the FFmpeg source at that commit,
and the BtbN build scripts used to compile it. FFmpeg's source is also at
<https://github.com/FFmpeg/FFmpeg> and <https://ffmpeg.org/download.html>.

You may replace the bundled FFmpeg with your own build. Craftora runs `ffmpeg.exe` and
`ffprobe.exe` from the `ffmpeg` folder next to its own `.exe`.

## yt-dlp (Unlicense)

Craftora runs `yt-dlp.exe` to read and download links. yt-dlp is released into the public
domain under the [Unlicense](https://github.com/yt-dlp/yt-dlp/blob/master/LICENSE). Its Windows
executable bundles Python and other components; their licences are listed in
[yt-dlp's THIRD_PARTY_LICENSES.txt](https://github.com/yt-dlp/yt-dlp/blob/master/THIRD_PARTY_LICENSES.txt).

## Deno (MIT)

yt-dlp uses [Deno](https://github.com/denoland/deno) (MIT licence, Copyright 2018-2026 the Deno
authors) to run the JavaScript that YouTube asks for before it lists a video's formats.

## whisper.cpp (MIT), the Whisper speech models (MIT), Silero VAD (MIT) and CAM++ (Apache 2.0)

Craftora runs `whisper-cli.exe` from [whisper.cpp](https://github.com/ggml-org/whisper.cpp)
(MIT licence, Copyright (c) 2023-2026 The ggml authors) to make captions from a video's sound. The
speech models (Base, Small, Medium, Large v3 Turbo) are OpenAI's [Whisper](https://github.com/openai/whisper)
models (MIT licence, Copyright (c) 2022 OpenAI) converted for whisper.cpp; Craftora downloads the one picked from
[Hugging Face](https://huggingface.co/ggerganov/whisper.cpp) the first time it's needed. With it come the
[Silero VAD](https://github.com/snakers4/silero-vad) voice detector (MIT licence, Copyright (c) 2020-present Silero
Team), converted by [ggml-org](https://huggingface.co/ggml-org/whisper-vad), and the 3D-Speaker
[CAM++](https://github.com/modelscope/3D-Speaker) speaker model (Apache 2.0 licence, Alibaba / ModelScope), in the
ONNX conversion published by [k2-fsa](https://huggingface.co/csukuangfj/speaker-embedding-models).

## Ultimate Vocal Remover's UVR-MDX-NET-Voc_FT (MIT), realfft (MIT) and rustfft (MIT / Apache 2.0)

"Make lyrics from the song" takes the music out first with UVR-MDX-NET-Voc_FT, a model trained by the developers of
[Ultimate Vocal Remover](https://github.com/Anjok07/ultimatevocalremovergui) (Anjok07 and aufr33), who let other
apps use their models under the MIT licence with credit to UVR and its developers. Craftora downloads it the first
time lyrics are made, from a [Hugging Face copy](https://huggingface.co/Blane187/all_public_uvr_models) of UVR's
public models, and runs it with ONNX Runtime. Its spectrogram is made with
[realfft](https://github.com/HEnquist/realfft) (MIT licence, Copyright (c) 2020 Henrik Enquist and RealFFT
contributors), built on [rustfft](https://github.com/ejmahler/RustFFT) (MIT or Apache 2.0 licence).

## ONNX Runtime (MIT)

Craftora ships [ONNX Runtime](https://github.com/microsoft/onnxruntime) 1.24.4 (MIT licence,
Copyright (c) Microsoft Corporation) as `onnxruntime/onnxruntime.dll` and
`onnxruntime/onnxruntime_providers_shared.dll` for local background removal. Its licence ships as
`onnxruntime/ONNXRUNTIME-LICENSE.txt` and its third-party notices ship as
`onnxruntime/ONNXRUNTIME-ThirdPartyNotices.txt`.

## DirectML (Microsoft DirectML licence)

Craftora ships DirectML 1.15.4 (Microsoft DirectML licence, redistributable) as
`onnxruntime/DirectML.dll` so background removal can run on the graphics card via DirectX 12. Its
licence ships as `onnxruntime/DIRECTML-LICENSE.txt`.

## BiRefNet "lite" model (MIT)

The `birefnet-lite-fp16.onnx` background-removal model (MIT licence) ships with Craftora in
`models/birefnet-lite-fp16.onnx`. BiRefNet is by Peng Zheng et al. ("Bilateral Reference for
High-Resolution Dichotomous Image Segmentation", [ZhengPeng7/BiRefNet](https://github.com/ZhengPeng7/BiRefNet));
the ONNX conversion is published by [onnx-community](https://huggingface.co/onnx-community/BiRefNet_lite-ONNX)
on Hugging Face.

## MediaPipe Face Landmarker model and MediaPipe Tasks Vision (Apache 2.0)

The Image editor's portrait tools find faces with Google's MediaPipe Face Landmarker model (BlazeFace short-range
detector, Face Mesh V2 and Blendshape V2; Apache License 2.0), shipped as `models/face_landmarker.task` from
[litert-community/MediaPipe-FaceLandmarker](https://huggingface.co/litert-community/MediaPipe-FaceLandmarker), and run
by Google's [@mediapipe/tasks-vision](https://www.npmjs.com/package/@mediapipe/tasks-vision) library (Apache-2.0),
built into the app, with Google's multiclass selfie segmentation model (Apache License 2.0, shipped as
`models/selfie_multiclass.tflite` from
[litert-community/MediaPipe-Selfie-Segmentation](https://huggingface.co/litert-community/MediaPipe-Selfie-Segmentation))
to find hair and skin. Craftora uses them only to place retouching on a face in your own pictures; nothing recognises
who someone is. Apache License 2.0: https://www.apache.org/licenses/LICENSE-2.0

## Real-ESRGAN x4plus model (BSD-3-Clause)

The AI sharpen model in Export picture ships with Craftora as `models/real_esrgan_x4plus.onnx` and
`models/real_esrgan_x4plus.data`. Real-ESRGAN is by Xintao Wang et al. ("Real-ESRGAN: Training Real-World Blind
Super-Resolution with Pure Synthetic Data", [xinntao/Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN)), BSD-3-Clause
licence, Copyright (c) 2021, Xintao Wang. The ONNX conversion is published by
[Qualcomm AI Hub](https://github.com/quic/ai-hub-models) (release v0.67.0).

## RNNoise model (BSD-3-Clause)

Reduce noise (a clip's sound) runs FFmpeg's `arnndn` filter with RNNoise's original model, which ships with Craftora
as `models/rnnoise.rnnn` (`std.rnnn` from [richardpl/arnndn-models](https://github.com/richardpl/arnndn-models)).
RNNoise is by Jean-Marc Valin ([xiph/rnnoise](https://github.com/xiph/rnnoise)), BSD-3-Clause licence, Copyright (c)
2017 Mozilla, Copyright (c) 2005-2017 Xiph.Org Foundation, Copyright (c) 2007-2017 Jean-Marc Valin.

## Libraries built into Craftora

The app is built with [Tauri](https://tauri.app) (MIT or Apache-2.0), [React](https://react.dev)
(MIT), [hls.js](https://github.com/video-dev/hls.js) (Apache-2.0, plays stream previews),
[anime.js](https://animejs.com) (MIT, the empty-state cat's motion), the Pixelify Sans font (SIL Open Font License 1.1, the cat's
speech bubble) and other open-source Rust crates and npm packages under permissive licences (MIT,
Apache-2.0, BSD, ISC, Zlib, Unicode). Their licence texts are in each package's source; run
`cargo license` in `src-tauri/` or check `bun.lock` for the full list.
