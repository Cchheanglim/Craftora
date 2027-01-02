<#
.SYNOPSIS
  Downloads the yt-dlp and FFmpeg binaries Craftora bundles as Tauri sidecars.

.DESCRIPTION
  Fetches official release builds, verifies their SHA-256 checksums, and places them in
  src-tauri/bin/ as folders bundled as resources: FFmpeg and FFprobe with the libraries they
  share as bin/ffmpeg, yt-dlp's unpacked build as bin/yt-dlp, Deno, whisper.cpp, the BiRefNet
  background-removal, Real-ESRGAN AI sharpen and RNNoise (Reduce noise) models in bin/models, and ONNX Runtime + DirectML in bin/onnxruntime. The
  binaries are gitignored; run this once per machine:

    powershell -ExecutionPolicy Bypass -File scripts/fetch-sidecars.ps1

  Re-run with -Force to replace existing binaries (for example to update yt-dlp).
#>
param(
  # BtbN FFmpeg build. "gpl" includes libx264 (used for precise cuts and transforms); "shared"
  # puts the libraries in DLLs that ffmpeg and ffprobe share, instead of a copy inside each.
  [string]$FfmpegBuild = "ffmpeg-n9.0.2-39-g7adfbe40dc-win64-gpl-shared-9.0",
  # The BtbN release that holds it. The "latest" one only keeps the newest FFmpeg versions, so 9.0 left it. A month's
  # last build stays for two years. release.yml reads this line to attach the matching build scripts.
  [string]$FfmpegRelease = "autobuild-2026-10-31-12-59",
  [switch]$Force
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$root = Split-Path -Parent $PSScriptRoot
$binDir = Join-Path $root "src-tauri\bin"
New-Item -ItemType Directory -Force -Path $binDir | Out-Null

$triple = (& rustc -vV | Select-String "^host: (.+)$").Matches[0].Groups[1].Value
if (-not $triple) { throw "Could not read the Rust target triple from 'rustc -vV'. Is Rust installed?" }

$tmp = Join-Path ([IO.Path]::GetTempPath()) "craftora-sidecars"
New-Item -ItemType Directory -Force -Path $tmp | Out-Null

function Get-File([string]$Url, [string]$OutFile) {
  Write-Host "  downloading $Url"
  & curl.exe -fL --progress-bar --retry 3 --connect-timeout 30 -o $OutFile $Url
  if ($LASTEXITCODE -ne 0) { throw "Download failed: $Url" }
}

function Assert-Sha256([string]$File, [string]$Expected, [string]$Name) {
  $actual = (Get-FileHash -Algorithm SHA256 $File).Hash.ToLower()
  if ($Expected.ToLower() -ne $actual) { throw "Checksum mismatch for $Name (expected $Expected, got $actual)" }
  Write-Host "  checksum OK: $Name"
}

function Assert-Checksum([string]$File, [string]$SumsFile, [string]$Name) {
  $line = Get-Content $SumsFile | Where-Object { $_ -match "\s\*?$([regex]::Escape($Name))$" } | Select-Object -First 1
  if (-not $line) { throw "No checksum listed for $Name" }
  $expected = ($line -split "\s+")[0]
  Assert-Sha256 $File $expected $Name
}

# --- yt-dlp -------------------------------------------------------------------
# The unpacked build (a folder): the one-file yt-dlp.exe unpacks itself on every run, which
# took about 4 s per run (28 s on the first) with the virus scanner, against under 1 s.
$ytdlpDir = Join-Path $binDir "yt-dlp"
$ytdlpTarget = Join-Path $ytdlpDir "yt-dlp.exe"
if ($Force -or -not (Test-Path $ytdlpTarget)) {
  Write-Host "yt-dlp"
  $base = "https://github.com/yt-dlp/yt-dlp/releases/latest/download"
  Get-File "$base/SHA2-256SUMS" (Join-Path $tmp "yt-dlp.sums")
  Get-File "$base/yt-dlp_win.zip" (Join-Path $tmp "yt-dlp_win.zip")
  Assert-Checksum (Join-Path $tmp "yt-dlp_win.zip") (Join-Path $tmp "yt-dlp.sums") "yt-dlp_win.zip"
  if (Test-Path $ytdlpDir) { Remove-Item -Recurse -Force $ytdlpDir }
  Expand-Archive (Join-Path $tmp "yt-dlp_win.zip") $ytdlpDir
  # The old one-file sidecar, from before the switch.
  Remove-Item (Join-Path $binDir "yt-dlp-$triple.exe") -ErrorAction SilentlyContinue
} else {
  Write-Host "yt-dlp already present (use -Force to replace)"
}

# --- FFmpeg + ffprobe -----------------------------------------------------------
$ffmpegDir = Join-Path $binDir "ffmpeg"
$ffmpegTarget = Join-Path $ffmpegDir "ffmpeg.exe"
$ffprobeTarget = Join-Path $ffmpegDir "ffprobe.exe"
if ($Force -or -not (Test-Path $ffmpegTarget) -or -not (Test-Path $ffprobeTarget)) {
  Write-Host "FFmpeg ($FfmpegBuild)"
  $base = "https://github.com/BtbN/FFmpeg-Builds/releases/download/$FfmpegRelease"
  $zip = Join-Path $tmp "$FfmpegBuild.zip"
  Get-File "$base/checksums.sha256" (Join-Path $tmp "ffmpeg.sums")
  Get-File "$base/$FfmpegBuild.zip" $zip
  Assert-Checksum $zip (Join-Path $tmp "ffmpeg.sums") "$FfmpegBuild.zip"
  $unzipped = Join-Path $tmp "ffmpeg"
  if (Test-Path $unzipped) { Remove-Item -Recurse -Force $unzipped }
  Expand-Archive -Path $zip -DestinationPath $unzipped
  $bin = Join-Path $unzipped "$FfmpegBuild\bin"
  if (Test-Path $ffmpegDir) { Remove-Item -Recurse -Force $ffmpegDir }
  New-Item -ItemType Directory -Force -Path $ffmpegDir | Out-Null
  # Not ffplay.exe: Craftora doesn't use it.
  Get-ChildItem $bin | Where-Object { $_.Name -in "ffmpeg.exe", "ffprobe.exe" -or $_.Extension -eq ".dll" } | Copy-Item -Destination $ffmpegDir
  Copy-Item (Join-Path $unzipped "$FfmpegBuild\LICENSE.txt") (Join-Path $binDir "FFMPEG-LICENSE.txt") -Force
  # The old sidecars, from before the switch to the folder.
  Remove-Item (Join-Path $binDir "ffmpeg-$triple.exe"), (Join-Path $binDir "ffprobe-$triple.exe") -ErrorAction SilentlyContinue
} else {
  Write-Host "FFmpeg already present (use -Force to replace)"
}

# --- Deno (JavaScript for yt-dlp) -------------------------------------------------
# YouTube makes yt-dlp solve JavaScript challenges; without a runtime, signed-in fetches find no
# formats ("Requested format is not available"). yt-dlp looks for Deno first.
$denoVersion = "v2.9.8"
# Its .sha256sum files are in PowerShell's list format, so the hash of this build lives here.
$denoSha256 = "cba84b26e0df5ae7f74fc66b86a95b866872a86292ebd84fa1e959927edd93bf"
$denoDir = Join-Path $binDir "deno"
$denoTarget = Join-Path $denoDir "deno.exe"
if ($Force -or -not (Test-Path $denoTarget)) {
  Write-Host "Deno ($denoVersion)"
  $base = "https://github.com/denoland/deno/releases/download/$denoVersion"
  $zip = Join-Path $tmp "deno-x86_64-pc-windows-msvc.zip"
  Get-File "$base/deno-x86_64-pc-windows-msvc.zip" $zip
  $actual = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLower()
  if ($actual -ne $denoSha256) { throw "Checksum mismatch for deno-x86_64-pc-windows-msvc.zip (expected $denoSha256, got $actual)" }
  Write-Host "  checksum OK: deno-x86_64-pc-windows-msvc.zip"
  if (Test-Path $denoDir) { Remove-Item -Recurse -Force $denoDir }
  Expand-Archive -Path $zip -DestinationPath $denoDir
} else {
  Write-Host "Deno already present (use -Force to replace)"
}

# --- whisper.cpp (speech to text, for captions made from the sound) --------------
# Release b5454. With the Vulkan SDK installed (release.yml installs it), built from its source with graphics-card
# support (Vulkan: NVIDIA, AMD and Intel), which its releases don't offer for Windows: the official CUDA build
# needs 1.1 GB of NVIDIA libraries, the Vulkan part adds ~5 MB to the installer. Without the SDK, the official
# processor-only build. Pinned: the source by commit; the zip by SHA-256 (its releases publish no checksum file).
# The speech models (148 MB, or 190 MB on a graphics card) aren't bundled: Craftora downloads one on first use.
$whisperRelease = "b5454"
$whisperCommit = "d1be6fde11ac6e0407606b4e42fe72d34add8037"
$whisperSha256 = "6ba69e3482d7826214f90a6a9c84ca07782aec1e1d0c6a7c30c994fd5d816ccb"
$whisperDir = Join-Path $binDir "whisper"
$whisperTarget = Join-Path $whisperDir "whisper-cli.exe"
if ($Force -or -not (Test-Path $whisperTarget)) {
  if ($env:VULKAN_SDK -and (Test-Path $env:VULKAN_SDK)) {
    Write-Host "whisper.cpp ($whisperRelease, built with Vulkan)"
    # A short folder: Visual Studio's build stops on paths over 260 characters.
    $src = Join-Path $tmp "w"
    if (Test-Path $src) { Remove-Item -Recurse -Force $src }
    & git -c core.longpaths=true clone --quiet --depth 1 --branch $whisperRelease https://github.com/ggml-org/whisper.cpp $src
    if ($LASTEXITCODE -ne 0) { throw "Couldn't download the whisper.cpp source" }
    $head = (& git -C $src rev-parse HEAD).Trim()
    if ($head -ne $whisperCommit) { throw "whisper.cpp $whisperRelease is commit $head, expected $whisperCommit" }
    $cmake = (Get-Command cmake -ErrorAction SilentlyContinue).Source
    if (-not $cmake) {
      $vswhere = Join-Path ${env:ProgramFiles(x86)} "Microsoft Visual Studio\Installer\vswhere.exe"
      $cmake = & $vswhere -latest -products * -find "Common7\IDE\CommonExtensions\Microsoft\CMake\CMake\bin\cmake.exe" | Select-Object -First 1
    }
    if (-not $cmake) { throw "CMake wasn't found: install Visual Studio's C++ build tools" }
    $build = Join-Path $src "build"
    # whisper.cpp's own Windows release options, plus Vulkan.
    & $cmake -S $src -B $build -A x64 -DCMAKE_BUILD_TYPE=Release -DBUILD_SHARED_LIBS=ON -DGGML_NATIVE=OFF -DGGML_BACKEND_DL=ON -DGGML_CPU_ALL_VARIANTS=ON -DGGML_VULKAN=ON -DWHISPER_BUILD_TESTS=OFF
    if ($LASTEXITCODE -ne 0) { throw "Couldn't set up the whisper.cpp build" }
    & $cmake --build $build --config Release --parallel
    if ($LASTEXITCODE -ne 0) { throw "Couldn't build whisper.cpp" }
    $release = Join-Path $build "bin\Release"
  } else {
    Write-Host "whisper.cpp ($whisperRelease, processor only: install the Vulkan SDK for graphics-card captions)"
    $zip = Join-Path $tmp "whisper-bin-x64.zip"
    Get-File "https://github.com/ggml-org/whisper.cpp/releases/download/$whisperRelease/whisper-bin-x64.zip" $zip
    $actual = (Get-FileHash -Algorithm SHA256 $zip).Hash.ToLower()
    if ($actual -ne $whisperSha256) { throw "Checksum mismatch for whisper-bin-x64.zip (expected $whisperSha256, got $actual)" }
    Write-Host "  checksum OK: whisper-bin-x64.zip"
    $unzipped = Join-Path $tmp "whisper"
    if (Test-Path $unzipped) { Remove-Item -Recurse -Force $unzipped }
    Expand-Archive -Path $zip -DestinationPath $unzipped
    $release = Join-Path $unzipped "Release"
  }
  if (Test-Path $whisperDir) { Remove-Item -Recurse -Force $whisperDir }
  New-Item -ItemType Directory -Force -Path $whisperDir | Out-Null
  # Only the command-line tool and the libraries it loads; the zip also has demos and tests.
  Copy-Item (Join-Path $release "whisper-cli.exe") $whisperDir
  # Only what whisper-cli loads: not SDL2, llama or parakeet (3.3 MB).
  Get-ChildItem (Join-Path $release "*.dll") | Where-Object { $_.Name -like "ggml*.dll" -or $_.Name -eq "whisper.dll" } | Copy-Item -Destination $whisperDir
} else {
  Write-Host "whisper.cpp already present (use -Force to replace)"
}

# --- Craftora's fetch engine (craftora-observer) ----------------------------------
# Reads pages yt-dlp can't (media.rs `read_link_engine`). It has no download yet: copied from a local build,
# $env:CRAFTORA_ENGINE_EXE or the engine kept in Refer/. Without one the folder holds only a note, so the
# bundle still builds and Craftora reads links with yt-dlp alone, as before the engine.
$engineDir = Join-Path $binDir "craftora-observer"
$engineTarget = Join-Path $engineDir "craftora-observer.exe"
$engineBuild = @($env:CRAFTORA_ENGINE_EXE, (Join-Path $root "Refer\engine\engine_files\craftora-web-observer_mvp\engine-observer\target\release\craftora-observer.exe")) |
  Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
New-Item -ItemType Directory -Force -Path $engineDir | Out-Null
if ($engineBuild -and ($Force -or -not (Test-Path $engineTarget))) {
  Write-Host "Fetch engine (from $engineBuild)"
  Copy-Item $engineBuild $engineTarget -Force
} elseif (Test-Path $engineTarget) {
  Write-Host "Fetch engine already present (use -Force to replace)"
} else {
  Write-Host "Fetch engine not found: set CRAFTORA_ENGINE_EXE to its craftora-observer.exe. Building without it."
  Set-Content -Path (Join-Path $engineDir "README.txt") -Value "Craftora's fetch engine (craftora-observer.exe) goes here; see scripts/fetch-sidecars.ps1."
}

# --- Remove background (BiRefNet model + ONNX Runtime + DirectML) ---------------
$modelsDir = Join-Path $binDir "models"
Remove-Item (Join-Path $modelsDir "isnet-general-use.onnx") -ErrorAction SilentlyContinue
$modelFile = "birefnet-lite-fp16.onnx"
$modelTarget = Join-Path $modelsDir $modelFile
$modelSizeExpected = 114538221
$modelSha256 = "d39b897ceb16ae654c1731f3dba0cf9b368d9cae74b5a57459b455cc8bfec402"
if ($Force -or -not (Test-Path $modelTarget)) {
  Write-Host "BiRefNet background-removal model"
  $modelTmpDir = Join-Path $tmp "models"
  if (Test-Path $modelTmpDir) { Remove-Item -Recurse -Force $modelTmpDir }
  New-Item -ItemType Directory -Force -Path $modelTmpDir | Out-Null
  $modelTmp = Join-Path $modelTmpDir $modelFile
  Get-File "https://huggingface.co/onnx-community/BiRefNet_lite-ONNX/resolve/de15b22ba131738a16dff04aab8bdf8dc32e3ac1/onnx/model_fp16.onnx" $modelTmp
  $modelSizeActual = (Get-Item $modelTmp).Length
  if ($modelSizeActual -ne $modelSizeExpected) {
    throw "Size mismatch for $modelFile (expected $modelSizeExpected bytes, got $modelSizeActual)"
  }
  Assert-Sha256 $modelTmp $modelSha256 $modelFile
  New-Item -ItemType Directory -Force -Path $modelsDir | Out-Null
  Move-Item $modelTmp $modelTarget -Force
  Remove-Item -Recurse -Force $modelTmpDir -ErrorAction SilentlyContinue
} else {
  Write-Host "BiRefNet model already present (use -Force to replace)"
}

# --- AI sharpen (Real-ESRGAN x4plus, Export picture) --------------------------
# Qualcomm AI Hub's ONNX build: the graph and its weights (.data) must sit side by side, the graph loads them by name.
$esrganSha256 = "2ac78e1073a67a7577116ac5c44af78f6cce9642efca3c8e62675d68255fa91c"
$esrganFiles = @(
  @("real_esrgan_x4plus.onnx", 3060406, "31188dbf6464f7b82a38df0359df25ad0c3a55e5d075d1d9cbfb61ee635bfd5d"),
  @("real_esrgan_x4plus.data", 66737664, "28fada125730d3c87d504d48dd8332837f65811ec431a570ea4919ba3eee3287")
)
if ($Force -or ($esrganFiles | Where-Object { -not (Test-Path (Join-Path $modelsDir $_[0])) })) {
  Write-Host "Real-ESRGAN x4plus model (AI sharpen)"
  $esrganTmp = Join-Path $tmp "esrgan"
  if (Test-Path $esrganTmp) { Remove-Item -Recurse -Force $esrganTmp }
  New-Item -ItemType Directory -Force -Path $esrganTmp | Out-Null
  $zip = Join-Path $esrganTmp "real_esrgan_x4plus-onnx-float.zip"
  Get-File "https://qaihub-public-assets.s3.us-west-2.amazonaws.com/qai-hub-models/models/real_esrgan_x4plus/releases/v0.67.0/real_esrgan_x4plus-onnx-float.zip" $zip
  Assert-Sha256 $zip $esrganSha256 "real_esrgan_x4plus-onnx-float.zip"
  Expand-Archive -Path $zip -DestinationPath $esrganTmp
  $inner = Join-Path $esrganTmp "real_esrgan_x4plus-onnx-float\real_esrgan_x4plus_onnx"
  foreach ($file in $esrganFiles) {
    $path = Join-Path $inner $file[0]
    if (-not (Test-Path $path)) { throw "Missing expected file in package: $($file[0])" }
    $size = (Get-Item $path).Length
    if ($size -ne $file[1]) { throw "Size mismatch for $($file[0]) (expected $($file[1]) bytes, got $size)" }
    Assert-Sha256 $path $file[2] $file[0]
  }
  New-Item -ItemType Directory -Force -Path $modelsDir | Out-Null
  foreach ($file in $esrganFiles) { Move-Item (Join-Path $inner $file[0]) (Join-Path $modelsDir $file[0]) -Force }
  Remove-Item -Recurse -Force $esrganTmp -ErrorAction SilentlyContinue
} else {
  Write-Host "Real-ESRGAN model already present (use -Force to replace)"
}

# --- Portrait tools (Google MediaPipe Face Landmarker, Apache 2.0) --------------
# The face finder the Image editor's portrait tools run in the page (@mediapipe/tasks-vision), shipped with the app.
$faceFile = Join-Path $modelsDir "face_landmarker.task"
$faceSize = 3758596
$faceSha256 = "64184e229b263107bc2b804c6625db1341ff2bb731874b0bcc2fe6544e0bc9ff"
if ($Force -or -not (Test-Path $faceFile)) {
  Write-Host "MediaPipe Face Landmarker model (portrait tools)"
  $faceTmp = Join-Path $tmp "face_landmarker.task"
  Get-File "https://huggingface.co/litert-community/MediaPipe-FaceLandmarker/resolve/cfb66f449dc5cb9f8dada3d52174d4cdae1c9ef1/face_landmarker.task" $faceTmp
  $size = (Get-Item $faceTmp).Length
  if ($size -ne $faceSize) { throw "Size mismatch for face_landmarker.task (expected $faceSize bytes, got $size)" }
  Assert-Sha256 $faceTmp $faceSha256 "face_landmarker.task"
  New-Item -ItemType Directory -Force -Path $modelsDir | Out-Null
  Move-Item $faceTmp $faceFile -Force
} else {
  Write-Host "Face Landmarker model already present (use -Force to replace)"
}

# The person parts finder (hair, face and body skin, clothes) for Hair colour and Smooth skin on the neck and arms.
$partsFile = Join-Path $modelsDir "selfie_multiclass.tflite"
$partsSize = 16371837
$partsSha256 = "c6748b1253a99067ef71f7e26ca71096cd449baefa8f101900ea23016507e0e0"
if ($Force -or -not (Test-Path $partsFile)) {
  Write-Host "MediaPipe multiclass selfie segmentation model (portrait tools)"
  $partsTmp = Join-Path $tmp "selfie_multiclass.tflite"
  Get-File "https://huggingface.co/litert-community/MediaPipe-Selfie-Segmentation/resolve/d22c1f5ea6f5bf3643fb267c04b9a800ad393483/selfie_multiclass.tflite" $partsTmp
  $size = (Get-Item $partsTmp).Length
  if ($size -ne $partsSize) { throw "Size mismatch for selfie_multiclass.tflite (expected $partsSize bytes, got $size)" }
  Assert-Sha256 $partsTmp $partsSha256 "selfie_multiclass.tflite"
  Move-Item $partsTmp $partsFile -Force
} else {
  Write-Host "Selfie segmentation model already present (use -Force to replace)"
}

# --- Reduce noise (RNNoise's original model for FFmpeg's arnndn) ---------------
$rnnFile = Join-Path $modelsDir "rnnoise.rnnn"
$rnnSha256 = "6b8943dc4a9b6b24425873992a44f29c0577503276456af46a8854774faeb294"
if ($Force -or -not (Test-Path $rnnFile)) {
  Write-Host "RNNoise model (Reduce noise)"
  $rnnTmp = Join-Path $tmp "rnnoise.rnnn"
  Get-File "https://raw.githubusercontent.com/richardpl/arnndn-models/c670d8220c9db2667f0879541f9dd80bc5abfbdc/std.rnnn" $rnnTmp
  Assert-Sha256 $rnnTmp $rnnSha256 "std.rnnn"
  New-Item -ItemType Directory -Force -Path $modelsDir | Out-Null
  Move-Item $rnnTmp $rnnFile -Force
} else {
  Write-Host "RNNoise model already present (use -Force to replace)"
}

$ortVersion = "1.24.4"
$ortNupkgSha256 = "57e9f11b73437bef7a309496135d4c1f96b1a8e9ddba60013fa27bfc1d788681"
$ortDllSha256 = "e7eedec6a6f26dc39dc948276a75ef6d2bee3fff944d874ceed0bbd3b97bff40"
$ortProvidersDllSha256 = "265c8daf29637cb259cac8be9f08f2cd45f3883f0f0e4949cbfddd5b4cbec3b6"
$dmlVersion = "1.15.4"
$dmlNupkgSha256 = "4e7cb7ddce8cf837a7a75dc029209b520ca0101470fcdf275c1f49736a3615b9"
$dmlDllSha256 = "9c9e6d822561c6c41b90e6994b3e8857cf1d66dbfb1e0c4c799c7c89b4e92da1"
$ortDir = Join-Path $binDir "onnxruntime"
$ortTargets = @(
  (Join-Path $ortDir "onnxruntime.dll"),
  (Join-Path $ortDir "onnxruntime_providers_shared.dll"),
  (Join-Path $ortDir "DirectML.dll"),
  (Join-Path $ortDir "ONNXRUNTIME-LICENSE.txt"),
  (Join-Path $ortDir "ONNXRUNTIME-ThirdPartyNotices.txt"),
  (Join-Path $ortDir "DIRECTML-LICENSE.txt")
)
if ($Force -or ($ortTargets | Where-Object { -not (Test-Path $_) })) {
  Write-Host "ONNX Runtime ($ortVersion) + DirectML ($dmlVersion)"
  $ortTmp = Join-Path $tmp "onnxruntime"
  if (Test-Path $ortTmp) { Remove-Item -Recurse -Force $ortTmp }
  New-Item -ItemType Directory -Force -Path $ortTmp | Out-Null

  # Expand-Archive in Windows PowerShell 5.1 requires a .zip extension.
  $ortZip = Join-Path $ortTmp "microsoft.ml.onnxruntime.directml.$ortVersion.zip"
  Get-File "https://api.nuget.org/v3-flatcontainer/microsoft.ml.onnxruntime.directml/$ortVersion/microsoft.ml.onnxruntime.directml.$ortVersion.nupkg" $ortZip
  Assert-Sha256 $ortZip $ortNupkgSha256 "microsoft.ml.onnxruntime.directml.$ortVersion.nupkg"
  $ortUnzipped = Join-Path $ortTmp "ort-pkg"
  Expand-Archive -Path $ortZip -DestinationPath $ortUnzipped

  $dmlZip = Join-Path $ortTmp "microsoft.ai.directml.$dmlVersion.zip"
  Get-File "https://api.nuget.org/v3-flatcontainer/microsoft.ai.directml/$dmlVersion/microsoft.ai.directml.$dmlVersion.nupkg" $dmlZip
  Assert-Sha256 $dmlZip $dmlNupkgSha256 "microsoft.ai.directml.$dmlVersion.nupkg"
  $dmlUnzipped = Join-Path $ortTmp "dml-pkg"
  Expand-Archive -Path $dmlZip -DestinationPath $dmlUnzipped

  $ortStage = Join-Path $ortTmp "stage"
  New-Item -ItemType Directory -Force -Path $ortStage | Out-Null
  $ortExtracts = @(
    @((Join-Path $ortUnzipped "runtimes\win-x64\native\onnxruntime.dll"), "onnxruntime.dll"),
    @((Join-Path $ortUnzipped "runtimes\win-x64\native\onnxruntime_providers_shared.dll"), "onnxruntime_providers_shared.dll"),
    @((Join-Path $ortUnzipped "LICENSE"), "ONNXRUNTIME-LICENSE.txt"),
    @((Join-Path $ortUnzipped "ThirdPartyNotices.txt"), "ONNXRUNTIME-ThirdPartyNotices.txt"),
    @((Join-Path $dmlUnzipped "bin\x64-win\DirectML.dll"), "DirectML.dll"),
    @((Join-Path $dmlUnzipped "LICENSE.txt"), "DIRECTML-LICENSE.txt")
  )
  foreach ($item in $ortExtracts) {
    if (-not (Test-Path $item[0])) { throw "Missing expected file in package: $($item[0])" }
    Copy-Item $item[0] (Join-Path $ortStage $item[1])
  }

  Assert-Sha256 (Join-Path $ortStage "onnxruntime.dll") $ortDllSha256 "onnxruntime.dll"
  Assert-Sha256 (Join-Path $ortStage "onnxruntime_providers_shared.dll") $ortProvidersDllSha256 "onnxruntime_providers_shared.dll"
  Assert-Sha256 (Join-Path $ortStage "DirectML.dll") $dmlDllSha256 "DirectML.dll"

  if (Test-Path $ortDir) { Remove-Item -Recurse -Force $ortDir }
  New-Item -ItemType Directory -Force -Path $ortDir | Out-Null
  Copy-Item (Join-Path $ortStage "*") $ortDir
  Remove-Item -Recurse -Force $ortTmp -ErrorAction SilentlyContinue
} else {
  Write-Host "ONNX Runtime + DirectML already present (use -Force to replace)"
}

Remove-Item -Recurse -Force $tmp -ErrorAction SilentlyContinue

# The licence texts of the npm packages and crates, which ship too (needs `bun install` first).
& bun (Join-Path $PSScriptRoot "licences.mjs")
if ($LASTEXITCODE -ne 0) { throw "Couldn't collect the packages' licence texts." }

Write-Host ""
Write-Host "Sidecars in $binDir"
$ErrorActionPreference = "Continue"
Write-Host ("  {0,-40} {1}" -f (Split-Path -Leaf $ytdlpTarget), (& $ytdlpTarget --version | Select-Object -First 1))
foreach ($tool in @($ffmpegTarget, $ffprobeTarget)) {
  Write-Host ("  {0,-40} {1}" -f (Split-Path -Leaf $tool), (& $tool -version | Select-Object -First 1))
}
