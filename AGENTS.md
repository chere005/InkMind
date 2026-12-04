<!-- AgentSuite:reference:begin -->
Read and follow the shared baseline at `~/GIT/AgentSuite/AGENTS.md` before working here.
If the checkout is elsewhere, locate `AgentSuite/AGENTS.md` beside this repository's main checkout.
The shared `dtp` and `tdtp` definitions, authorization, and installed result apply in every project and worktree; local lane details do not redefine them.
@~/GIT/AgentSuite/AGENTS.md
<!-- AgentSuite:reference:end -->

- Keep screenplay conversion in `src/core`, file operations in `src/main`, and the writing surface in `src/renderer`.
- Use disposable libraries and hidden Electron windows for desktop checks.
- Run `npm run preflight` before merging or releasing.
- Regenerate all icon variants from `assets/logo.svg` with MindSuite's `tools/make-app-icons.mjs`.
