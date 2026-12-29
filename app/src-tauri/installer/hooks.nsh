; Ask the small helper that opens the app with the game to stop, so nobody is told that
; "Stash Session is running" when they only have that. Same name as in src/helper.rs.
; Its event is gone when the helper is, so ask until then, for up to 6 seconds.
!macro StopHelper
  ${For} $1 1 60
    System::Call 'kernel32::OpenEvent(i 2, i 0, t "Local\${BUNDLEID}-helper") p .r0'
    ${If} $0 P= 0
      ${Break}
    ${EndIf}
    System::Call 'kernel32::SetEvent(p r0)'
    System::Call 'kernel32::CloseHandle(p r0)'
    Sleep 100
  ${Next}
  ${If} $1 > 1
    Sleep 200
  ${EndIf}
!macroend

!macro NSIS_HOOK_PREINSTALL
  !insertmacro StopHelper
!macroend

!macro NSIS_HOOK_PREUNINSTALL
  !insertmacro StopHelper
!macroend
