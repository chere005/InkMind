; Start menu: electron-builder puts the shortcut in the MindSuite folder (nsis.menuCategory). Older versions put it at the top
; level, and an upgrade does not always remove that one, so delete it here (after the new shortcut is made). SHORTCUT_NAME is
; the shortcut's own name, so a --test-name install never deletes the real KinoMind shortcut.
!macro customInstall
  ${if} "$newStartMenuLink" != "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
    Delete "$SMPROGRAMS\${SHORTCUT_NAME}.lnk"
  ${endIf}
!macroend
