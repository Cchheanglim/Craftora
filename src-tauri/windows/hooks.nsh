; Installer hooks (tauri.conf.json → bundle.windows.nsis.installerHooks).

; Each file packed by itself (zlib, NSIS's own way). Tauri packs everything as one block (/SOLID) unless its "compression" is
; "none": Windows' virus scan then unpacks all of it before the installer may start (37 to 40 s the first time, not 6 to 11),
; for 0.1% less to download. So it's "none" there, and turned on again here.
SetCompress auto

; Up to 0.4.0, FFmpeg came as two full programs next to craftora.exe; now it's the "ffmpeg" folder.
; An update installs over the old version, so remove those two (316 MB).
!macro NSIS_HOOK_POSTINSTALL
  Delete "$INSTDIR\ffmpeg.exe"
  Delete "$INSTDIR\ffprobe.exe"
!macroend

; Start with Windows (startup.rs) puts Craftora in the Run list: an uninstalled Craftora leaves it. Not on an update,
; which runs the old uninstaller with /UPDATE first.
!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "Craftora"
    DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run" "Craftora"
  ${EndIf}
!macroend
