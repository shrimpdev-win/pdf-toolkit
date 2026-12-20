; PDF Toolkit v0.4.0 NSIS hooks — clean up HKCU Explorer right-click keys on real uninstall
; (never during /UPDATE upgrades) and only when the registered command belongs to $INSTDIR.
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP_STRETCH FitControl
!define MUI_HEADERIMAGE_UNBITMAP_STRETCH FitControl
!define MUI_WELCOMEFINISHPAGE_BITMAP_STRETCH FitControl
!define MUI_UNWELCOMEFINISHPAGE_BITMAP_STRETCH FitControl

!macro _PDFToolkitCleanShellKey SubKey
  ReadRegStr $R0 HKCU "Software\Classes\SystemFileAssociations\.pdf\shell\${SubKey}\command" ""
  StrCmp $R0 "" +6
  StrCpy $R1 '"$INSTDIR\'
  StrLen $R2 $R1
  StrCpy $R3 $R0 $R2
  StrCmp $R3 $R1 0 +2
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.pdf\shell\${SubKey}"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  ${If} $UpdateMode <> 1
    !insertmacro _PDFToolkitCleanShellKey "PDFToolkitCompress"
    !insertmacro _PDFToolkitCleanShellKey "PDFToolkitOpen"
  ${EndIf}
!macroend
