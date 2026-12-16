# InkMind

A screenplay writer that is basically just a Fountain file editor. InkMind is a local-first screenplay editor for Apple silicon and Intel Macs. Its continuous writing surface has a scene and note outline, an element panel, and a focus mode.

## Download

Download the signed universal ZIP, unzip it and move InkMind to Applications. [InkMind releases](https://github.com/chere005/InkMind/releases/latest)

## Writing

Open a screenplay from the project name in the title bar. A first-run sample shows the core element types and how they read in a draft.

- Select an element type in the right panel or the toolbar. Within the editor, Tab and Shift-Tab cycle types. Option-1 through Option-9 and Option-0 select them directly.
- Enter advances to the next element. A character cue or parenthetical leads into dialogue. Shift-Enter inserts a line break inside the current element.
- Build a scene from a setting, location, and time of day. The insert panel also adds timestamps and writer’s notes. Edit the title and byline by clicking the paper heading.
- Use Command-F to find text and Command-Shift-F to enter focus mode. Escape closes search or leaves focus mode.

## Files and sharing

Existing ScriptMind installations keep their original library and profile. New Fountain markers and metadata use InkMind. Existing ScriptMind markers, sidecars and single-file drafts still open. On new installations drafts autosave in `~/Documents/InkMind/Screenplays`. Each draft has a plain-text `.fountain` file containing the screenplay and its Fountain notes. The matching `.scpm` file contains editor metadata such as element IDs and formatting details. The footer shows when a save has finished and lets you retry it. Workspace preferences live in Application Support.

When an open Fountain file changes in another editor, InkMind pauses autosave and offers **Reload saved screenplay**. Export a copy first to keep any unsaved edits you made in InkMind.

Choose **Fountain** to export a standalone screenplay or **InkMind pair** to export both files together. Keep the pair together and import either file for a complete copy in InkMind. You can also import standalone Fountain, plain text, and older `.scriptmind` files (the companion's name before 0.4.0, and the earlier single-file drafts). InkMind converts older library drafts to `.scpm` pairs when you open them and keeps a legacy copy of single-file drafts for recovery.

PDF and Final Draft FDX exports are available in the same dialog. PDF can include a title page, scene numbers, and writer’s notes.

The library keeps the previous saved version in `~/Documents/InkMind/Recovery`. Deleted drafts move to `~/Documents/InkMind/Recently Deleted` with their files together. Import a deleted draft’s Fountain file to recover it as a new draft.

Fountain exchange covers the screenplay elements available in the editor. Inline rich styling, dual dialogue layout, and manual page breaks do not have dedicated editing controls. Page counts in the editor are estimates.

## Development

Use Node 22.12 or later. Run `npm ci` and `npx install-electron` once, then `npm start`. Run `npm run preflight` before merging or releasing. Desktop tests open hidden windows and use temporary libraries.

On macOS, `npm run package:mac` creates an ad-hoc-signed universal development app in `dist/InkMind-darwin-universal`. The packaging checks run on Apple silicon with Rosetta so both architectures can load a sample screenplay.

For a public build, run the preflight and then `npm run release:mac` from a clean committed tree on an Apple Silicon Mac. Set `INK_MIND_SIGN_IDENTITY` to select a Developer ID Application certificate and `INK_MIND_NOTARY_PROFILE` to select a notarytool keychain profile. Use `npm run release:mac -- --verify` to check the notarized ZIP and its SHA-256 checksum before publishing them with the matching Git tag.

## Licensing

InkMind's original code uses the [BSD Zero Clause License](LICENSE.txt). You can use, change, and redistribute it for any purpose. The ZIP includes the license beside the app. A copy stays in `InkMind.app/Contents/Resources` with the [copyright notice](COPYRIGHT.txt) and separate licenses for Electron, Chromium, and the dependencies bundled in the editor.
