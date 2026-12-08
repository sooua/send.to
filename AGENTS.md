# Agent instructions

## Working with other agents

Claude Code integrates work from other coding agents (Cursor, Codex and so on).

- Push only your own branch (`cursor/*`, `codex/*`) and open a **draft** pull request against `main`.
- Never merge a pull request and never push to `main`.
- Write the handoff in the pull request description: what changed, what was verified and how, what is left. Do not commit handoff notes, plans or task reports to the repository.

The integrator audits the diff, rebases onto the latest `main`, verifies, and marks the pull request ready. Merging needs the maintainer's go-ahead.
