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
- Attempt to create Base44 Builder checkpoint returned: **source code is managed outside Base44 (e.g. Base44 CLI); files can't be changed from here; edit source and deploy with Base44 CLI**.
- Therefore no Builder checkpoint was created by this API call. Preserve source via its linked Git repository/CLI instead; verify which remote is canonical before changing anything.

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
