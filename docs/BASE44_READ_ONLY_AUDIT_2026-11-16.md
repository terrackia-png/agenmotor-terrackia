# Base44 audit — 2026-11-16 (read-only)

## Apps/account
- Terrackia: `6aca53b8ca230d105f86c2ea`
- Terrackia Copy: `6acaffd4b7c7a061d679a26b`
- Terrackia main branch: active; app status `ready`; version `adff9ad70d42d93e0cf528e1528e922a4a42b1cf`.
- Both apps show `git_remote_source: s3` in account app list. Do not assume this is GitHub.
- Connector inventory: integrations available (including GitHub API) are not connected; no OAuth connection should be presumed.

## Source characteristics (Terrackia)
- React 18 + Vite 8; JavaScript/JSX, with TypeScript shared modules.
- Package includes `@base44/sdk ^0.8.62`, `@base44/vite-plugin ^1.0.52`; `base44 dev/login/link` local workflow described in README.
- Build scripts: `vite`, `vite build`, `eslint`, `tsc -p ./jsconfig.json`.
- `src/` contains application UI and components; `base44/shared/` contains business logic (agent engine, action guardrails, commerce, IP policy, city economy, payment providers, bridge, etc.); `base44/entities/` contains JSONC entity definitions.
- Read-only listing surfaced a large entity inventory including Agent, Task, Approval, Product, Order, FinancialRecord, CTRRAAccount, PaymentDestination, IPRightsOperation, CityResident/Lease/Ledger, etc.
- README says a fresh clone requires `base44 login`, `base44 link`, `base44 dev`; local entity data is in-memory and reset on restart. Publishing once is required for UI app settings to load locally.

## Checkpoint limitation
- Dedicated checkpoint tool errored with a CLI-managed-source warning, but the platform checkpoint API subsequently **successfully created** `TERRACKIA backup checkpoint 2026-11-16 before portability audit` on app main (checkpoint `6afb416d2c51b8f69195cfdb`, commit `adff9ad70d42d93e0cf528e1528e922a4a42b1cf`, preview ready). Thus a restore point exists.
- Source ZIP endpoint was discovered and invoked; `execute_api` explicitly rejects binary ZIP responses (`binary_response`, application/zip). The ZIP must be downloaded through the Base44 REST endpoint/CLI in a browser or authenticated local environment; it was not downloaded by this chat tool.
- GitHub connection query for both Base44 apps returned `connected:false`. No Base44 app is currently linked to GitHub through Base44's integration. Link the appropriate CLI app to a GitHub repo only after choosing the repo/remote to avoid overwriting or conflating the Agenmotor repository.

## Export / migration status
- Source listing/read access works through Base44 MCP.
- No complete ZIP/source export has yet been generated or pushed to GitHub.
- The codebase is NOT yet proven independent of Base44: SDK/auth/entities/functions/storage/integrations require a portability inventory and replacement plan.
- No production records were exported; avoid copying user/customer data into Git.

## Next verified path
1. Locate canonical Base44 CLI-linked Git remote in Builder / `git remote -v` from local app source folder.
2. Make a local backup/branch before changes; confirm clean status and commit hash.
3. Export source/assets via that repository or CLI; test clean clone/build.
4. Port Base44-dependent services behind adapters and choose independent database/auth/storage.
5. Verify each migration with tests and evidence before declaring complete.


## Further evidence (same session)
- Source file-list endpoint returned **369 source paths** for Terrackia, including `src/pages`, `src/components`, `base44/entities`, and `base44/functions` (e.g. `jarvisChat/entry.ts`, `runAgent`, `runAllAgents`, `builderAgent`, `agenmotorBridge`). This proves the original source exists and can be enumerated.
- A direct binary ZIP export cannot be captured by the current platform API wrapper (it returns `binary_response`); no source ZIP has yet been committed. Batch code endpoint responses are truncated at the tool output boundary when trying to retrieve too many files at once; do not claim source backup complete.
- Terrackia Copy's previous build is ready but explicitly paused asking whether to recopy original, rebuild, or fix chat/team. I answered **Re-copiar el original**, then sent a concrete instruction to copy the full app (pages/components/layout/styles/backend source/entities/team), diagnose 500, validate, preserve approval controls, and not deploy production. The app now reports ready/no pending question, but the directory still showed the prior sparse scaffold/auth-only files. Therefore full copy is **not verified** and likely needs actual source export/import or Base44 CLI workflow.
- Created checkpoints on original and copy. Original checkpoint: `6afb416d2c51b8f69195cfdb`; Copy checkpoint: `6afb41c69be3b4618f51d3fb` (`Pasos para clonar app`) and `6afb41f56f27a446c7fc4245` (`Informe de error técnico`).
- Created a GitHub branch `backup/base44-terrackia-2026-11-16` as a safe target for eventual source archive. Branch currently inherits documentation; full 369-file source has NOT been committed there.
