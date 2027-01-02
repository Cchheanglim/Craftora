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

## LaMa (Apache 2.0)

The Image editor's Remove brush uses LaMa ("Resolution-robust Large Mask Inpainting with Fourier Convolutions",
[advimman/lama](https://github.com/advimman/lama), Apache 2.0 licence, Copyright (c) 2021 Samsung Research). It doesn't
ship with Craftora: when you say yes, Craftora downloads the ONNX conversion published by
[Carve](https://huggingface.co/Carve/LaMa-ONNX) on Hugging Face, and runs it with ONNX Runtime.

## ONNX Runtime (MIT)

Craftora ships [ONNX Runtime](https://github.com/microsoft/onnxruntime) 1.24.4 (MIT licence,
Copyright (c) Microsoft Corporation) as `onnxruntime/onnxruntime.dll` and
`onnxruntime/onnxruntime_providers_shared.dll` to run its AI models on your PC. Its licence ships as
`onnxruntime/ONNXRUNTIME-LICENSE.txt` and its third-party notices ship as
`onnxruntime/ONNXRUNTIME-ThirdPartyNotices.txt`. When that file can't start, the Image editor cuts out backgrounds with
Microsoft's [onnxruntime-web](https://www.npmjs.com/package/onnxruntime-web) 1.31.1 (the same licence), built into the app.

## DirectML (Microsoft DirectML licence)

Craftora ships DirectML 1.15.4 (Microsoft DirectML licence, redistributable) as
`onnxruntime/DirectML.dll` so those models can run on the graphics card via DirectX 12. Its
licence ships as `onnxruntime/DIRECTML-LICENSE.txt`.

## BiRefNet "lite" model (MIT)

Craftora downloads the `birefnet-lite-fp16.onnx` background-removal model (MIT licence) the first time a background is
removed. BiRefNet is by Peng Zheng et al. ("Bilateral Reference for
High-Resolution Dichotomous Image Segmentation", [ZhengPeng7/BiRefNet](https://github.com/ZhengPeng7/BiRefNet));
the ONNX conversion is published by [onnx-community](https://huggingface.co/onnx-community/BiRefNet_lite-ONNX)
on Hugging Face. Craftora runs it with steps of its own that need less memory (`src-tauri/cutout/birefnet-lite.onnx`,
made from that file by `scripts/cutout-model.py`).

## MediaPipe Face Landmarker model and MediaPipe Tasks Vision (Apache 2.0)

The Image editor's portrait tools find faces with Google's MediaPipe Face Landmarker model (BlazeFace short-range
detector, Face Mesh V2 and Blendshape V2; Apache License 2.0), shipped as `models/face_landmarker.task` from
[litert-community/MediaPipe-FaceLandmarker](https://huggingface.co/litert-community/MediaPipe-FaceLandmarker), and run
by Google's [@mediapipe/tasks-vision](https://www.npmjs.com/package/@mediapipe/tasks-vision) library (Apache-2.0),
built into the app, with Google's multiclass selfie segmentation model (Apache License 2.0, shipped as
`models/selfie_multiclass.tflite` from
[litert-community/MediaPipe-Selfie-Segmentation](https://huggingface.co/litert-community/MediaPipe-Selfie-Segmentation))
to find hair and skin. The library would send Google figures about its
use; Craftora blocks that. Craftora uses them only to place retouching on a face in your own pictures; nothing recognises
who someone is. Apache License 2.0: https://www.apache.org/licenses/LICENSE-2.0

## Real-ESRGAN models: x4plus and general x4v3 (BSD-3-Clause)

Craftora downloads the AI sharpen model of Export picture (`real_esrgan_x4plus.onnx` and `real_esrgan_x4plus.data`) the first
time it's used. Real-ESRGAN is by Xintao Wang et al. ("Real-ESRGAN: Training Real-World Blind
Super-Resolution with Pure Synthetic Data", [xinntao/Real-ESRGAN](https://github.com/xinntao/Real-ESRGAN)), BSD-3-Clause
licence, Copyright (c) 2021, Xintao Wang. The ONNX conversion is published by
[Qualcomm AI Hub](https://github.com/quic/ai-hub-models) (release v0.67.0).

AI enhance for videos and photos uses Real-ESRGAN's small general model, `realesr-general-x4v3`, by the same authors under
the same licence. Craftora converted the official weights to ONNX with `scripts/enhance-model.py`; they ship as the four
files in `enhance/`.

> BSD 3-Clause License
>
> Copyright (c) 2021, Xintao Wang. All rights reserved.
>
> Redistribution and use in source and binary forms, with or without modification, are permitted provided that the
> following conditions are met:
>
> 1. Redistributions of source code must retain the above copyright notice, this list of conditions and the following
>    disclaimer.
>
> 2. Redistributions in binary form must reproduce the above copyright notice, this list of conditions and the following
>    disclaimer in the documentation and/or other materials provided with the distribution.
>
> 3. Neither the name of the copyright holder nor the names of its contributors may be used to endorse or promote
>    products derived from this software without specific prior written permission.
>
> THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES,
> INCLUDING, BUT NOT LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR A PARTICULAR PURPOSE ARE
> DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT HOLDER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
> SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR
> SERVICES; LOSS OF USE, DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY THEORY OF LIABILITY,
> WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
> OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.

## RNNoise model (BSD-3-Clause)

Reduce noise (a clip's sound) runs FFmpeg's `arnndn` filter with RNNoise's original model, which ships with Craftora
as `models/rnnoise.rnnn` (`std.rnnn` from [richardpl/arnndn-models](https://github.com/richardpl/arnndn-models)).
RNNoise is by Jean-Marc Valin ([xiph/rnnoise](https://github.com/xiph/rnnoise)), BSD-3-Clause licence, Copyright (c)
2017 Mozilla, Copyright (c) 2005-2017 Xiph.Org Foundation, Copyright (c) 2007-2017 Jean-Marc Valin.

## Fonts: Inter (SIL Open Font License 1.1) and DejaVu Sans Mono (Bitstream Vera + Arev licences)

The app's own lettering, the same two files Blender 5.3 ships (src/assets/fonts):

- [Inter](https://rsms.me/inter/): Copyright 2020 The Inter Project Authors (https://github.com/rsms/inter). SIL Open
  Font License 1.1.
- [DejaVu Sans Mono](https://github.com/dejavu-fonts/dejavu-fonts): Bitstream Vera glyphs Copyright (c) 2003 by
  Bitstream, Inc.; Arev glyphs Copyright (c) 2006 by Tavmjong Bah; DejaVu changes are in the public domain. Arev Fonts
  License and Bitstream Vera Fonts License.

The text styles' 15 fonts (`src-tauri/fonts`: Poppins, Anton, Pacifico and others) are from Google's font collection, unchanged, under the
SIL Open Font License 1.1; their copyright lines and the licence ship beside them as `fonts/OFL.txt`.

The licence texts in full:

<details>
<summary>Arev Fonts License</summary>

Arev Fonts Copyright
------------------------------

Copyright (c) 2006 by Tavmjong Bah. All Rights Reserved.

Permission is hereby granted, free of charge, to any person obtaining
a copy of the fonts accompanying this license ("Fonts") and
associated documentation files (the "Font Software"), to reproduce
and distribute the modifications to the Bitstream Vera Font Software,
including without limitation the rights to use, copy, merge, publish,
distribute, and/or sell copies of the Font Software, and to permit
persons to whom the Font Software is furnished to do so, subject to
the following conditions:

The above copyright and trademark notices and this permission notice
shall be included in all copies of one or more of the Font Software
typefaces.

The Font Software may be modified, altered, or added to, and in
particular the designs of glyphs or characters in the Fonts may be
modified and additional glyphs or characters may be added to the
Fonts, only if the fonts are renamed to names not containing either
the words "Tavmjong Bah" or the word "Arev".

This License becomes null and void to the extent applicable to Fonts
or Font Software that has been modified and is distributed under the
"Tavmjong Bah Arev" names.

The Font Software may be sold as part of a larger software package but
no copy of one or more of the Font Software typefaces may be sold by
itself.

THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL
TAVMJONG BAH BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.

Except as contained in this notice, the name of Tavmjong Bah shall not
be used in advertising or otherwise to promote the sale, use or other
dealings in this Font Software without prior written authorization
from Tavmjong Bah. For further information, contact: tavmjong @ free
. fr.
</details>
<details>
<summary>Bitstream Vera Font License</summary>

Bitstream Vera Fonts Copyright
------------------------------

Copyright (c) 2003 by Bitstream, Inc. All Rights Reserved. Bitstream Vera is
a trademark of Bitstream, Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of the fonts accompanying this license ("Fonts") and associated
documentation files (the "Font Software"), to reproduce and distribute the
Font Software, including without limitation the rights to use, copy, merge,
publish, distribute, and/or sell copies of the Font Software, and to permit
persons to whom the Font Software is furnished to do so, subject to the
following conditions:

The above copyright and trademark notices and this permission notice shall
be included in all copies of one or more of the Font Software typefaces.

The Font Software may be modified, altered, or added to, and in particular
the designs of glyphs or characters in the Fonts may be modified and
additional glyphs or characters may be added to the Fonts, only if the fonts
are renamed to names not containing either the words "Bitstream" or the word
"Vera".

This License becomes null and void to the extent applicable to Fonts or Font
Software that has been modified and is distributed under the "Bitstream
Vera" names.

The Font Software may be sold as part of a larger software package but no
copy of one or more of the Font Software typefaces may be sold by itself.

THE FONT SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS
OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT OF COPYRIGHT, PATENT,
TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL BITSTREAM OR THE GNOME
FOUNDATION BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, INCLUDING
ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL DAMAGES,
WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF
THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM OTHER DEALINGS IN THE
FONT SOFTWARE.

Except as contained in this notice, the names of Gnome, the Gnome
Foundation, and Bitstream Inc., shall not be used in advertising or
otherwise to promote the sale, use or other dealings in this Font Software
without prior written authorization from the Gnome Foundation or Bitstream
Inc., respectively. For further information, contact: fonts at gnome dot
org.
</details>
<details>
<summary>SIL Open Font License 1.1</summary>

SIL Open Font License 1.1
=========================

PREAMBLE

The goals of the Open Font License (OFL) are to stimulate worldwide development of collaborative font projects, to support the font creation efforts of academic and linguistic communities, and to provide a free and open framework in which fonts may be shared and improved in partnership
with others.

The OFL allows the licensed fonts to be used, studied, modified and redistributed freely as long as they are not sold by themselves. The fonts, including any derivative works, can be bundled, embedded, redistributed and/or sold with any software provided that any reserved
names are not used by derivative works. The fonts and derivatives, however, cannot be released under any other type of license. The requirement for fonts to remain under this license does not apply to any document created using the fonts or their derivatives.

DEFINITIONS
“Font Software” refers to the set of files released by the Copyright Holder(s) under this license and clearly marked as such. This may include source files, build scripts and documentation.

“Reserved Font Name” refers to any names specified as such after the copyright statement(s).

“Original Version” refers to the collection of Font Software components as distributed by the Copyright Holder(s).

“Modified Version” refers to any derivative made by adding to, deleting, or substituting – in part or in whole – any of the components of the Original Version, by changing formats or by porting the Font Software to a new environment.

“Author” refers to any designer, engineer, programmer, technical writer or other person who contributed to the Font Software.


PERMISSION & CONDITIONS
Permission is hereby granted, free of charge, to any person obtaining a copy of the Font Software, to use, study, copy, merge, embed, modify, redistribute, and sell modified and unmodified copies of the Font Software, subject to the following conditions:

1) Neither the Font Software nor any of its individual components, in Original or Modified Versions, may be sold by itself.

2) Original or Modified Versions of the Font Software may be bundled, redistributed and/or sold with any software, provided that each copy contains the above copyright notice and this license. These can be included either as stand-alone text files, human-readable headers or in the appropriate machine-readable metadata fields within text or binary files as long as those fields can be easily viewed by the user.

3) No Modified Version of the Font Software may use the Reserved Font Name(s) unless explicit written permission is granted by the corresponding Copyright Holder. This restriction only applies to the primary font name as presented to the users.

4) The name(s) of the Copyright Holder(s) or the Author(s) of the Font Software shall not be used to promote, endorse or advertise any Modified Version, except to acknowledge the contribution(s) of the Copyright Holder(s) and the Author(s) or with their explicit written permission.

5) The Font Software, modified or unmodified, in part or in whole, must be distributed entirely under this license, and must not be distributed under any other license. The requirement for fonts to remain under this license does not apply to any document created using the Font Software.

TERMINATION

This license becomes null and void if any of the above conditions are
not met.

DISCLAIMER

THE FONT SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND,
EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO ANY WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT
OF COPYRIGHT, PATENT, TRADEMARK, OR OTHER RIGHT. IN NO EVENT SHALL THE
COPYRIGHT HOLDER BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY,
INCLUDING ANY GENERAL, SPECIAL, INDIRECT, INCIDENTAL, OR CONSEQUENTIAL
DAMAGES, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING
FROM, OUT OF THE USE OR INABILITY TO USE THE FONT SOFTWARE OR FROM
OTHER DEALINGS IN THE FONT SOFTWARE.


© 2003-2009 SIL International, all rights reserved, unless otherwise noted elsewhere on this page.
Provided by SIL’s Non-Roman Script Initiative. Contact us at nrsi@sil.org.
</details>

## Text fonts from Google Fonts (not shipped)

The fonts in the text font list don't ship with Craftora. It downloads each one from the
[Google Fonts repository](https://github.com/google/fonts) when it's first shown or used; each family is under the
SIL Open Font License 1.1 or the Apache License 2.0, in its folder there.

## Libraries built into Craftora

The app is built with [Tauri](https://tauri.app) (MIT or Apache-2.0), [React](https://react.dev)
(MIT), [hls.js](https://github.com/video-dev/hls.js) (Apache-2.0, plays stream previews),
[anime.js](https://animejs.com) (MIT, the empty-state cat's motion), the Pixelify Sans font (SIL Open Font License 1.1, the cat's
speech bubble) and other open-source Rust crates and npm packages under permissive licences (MIT,
Apache-2.0, BSD, ISC, Zlib, Unicode, Boost, CDLA-Permissive-2.0). Five crates Tauri uses, unchanged, are under the
[Mozilla Public License 2.0](https://www.mozilla.org/MPL/2.0/): `cssparser`, `cssparser-macros`, `dtoa-short`,
`option-ext` and `selectors`; their source is on [crates.io](https://crates.io). Every package and its licence text is in
[`PACKAGE-LICENSES.txt`](src-tauri/bin/PACKAGE-LICENSES.txt), which ships with Craftora (`licenses/PACKAGE-LICENSES.txt`).
