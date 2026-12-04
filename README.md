# ScriptMind

ScriptMind is a local-first screenplay editor for Apple Silicon Macs. Its continuous writing surface has a scene and note outline, an element panel, and a focus mode.

## Writing

Open a screenplay from the project name in the title bar. A first-run sample shows the core element types and how they read in a draft.

- Select an element type in the right panel or the toolbar. Within the editor, Tab and Shift-Tab cycle types. Option-1 through Option-9 and Option-0 select them directly.
- Enter advances to the next element. A character cue or parenthetical leads into dialogue. Shift-Enter inserts a line break inside the current element.
- Build a scene from a setting, location, and time of day. The insert panel also adds timestamps and private drafting notes. Edit the title and byline by clicking the paper heading.
- Use Command-F to find text and Command-Shift-F to enter focus mode. Escape closes search or leaves focus mode.
- Export PDF, Fountain, Final Draft FDX, or a native ScriptMind copy. PDF can include a separate title page, scene numbers, and notes. Import native ScriptMind, Fountain, and plain text.

Drafts save into Documents/ScriptMind. The library keeps the previous saved version for recovery and puts deleted drafts in Recently Deleted inside the same folder. Import a file from that folder to recover it as a new draft. The footer shows when a save has finished and lets you retry it. Workspace preferences live in Application Support.

Fountain exchange covers the screenplay elements available in the editor. Inline rich styling, dual dialogue layout, and manual page breaks do not have dedicated editing controls. Page counts in the editor are estimates.

## Development

Use Node 22.12 or later. Run `npm ci` and `npx install-electron` once, then `npm start`. Run `npm run preflight` before merging or releasing. Desktop tests open hidden windows and use temporary libraries.

On macOS, `npm run package:mac` creates an ad-hoc-signed Apple Silicon development app in `dist/ScriptMind-darwin-arm64`.
