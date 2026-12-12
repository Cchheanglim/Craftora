; Installer hooks (tauri.conf.json → bundle.windows.nsis.installerHooks).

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
