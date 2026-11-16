# TERRACKIA — Recovery & Independence Plan

Updated: 2026-11-16

## Confirmed inventory
- GitHub repository: `terrackia-png/agenmotor-terrackia` (private; default branch `main`; authenticated account has push/admin permissions).
- Local working copy reported by user: `C:\Users\rozal\Documents\GitHub\agenmotor-terrackia`.
- Base44 apps visible to the connected account: **Terrackia** (ID `6aca53b8ca230d105f86c2ea`) and **Terrackia Copy** (ID `6acaffd4b7c7a061d679a26b`). Their remote source is reported as `s3`; this is NOT evidence of a GitHub sync.
- Qwen local server reported active: PID `22244`, `127.0.0.1:8080`, model Qwen3-Coder-30B-A3B-Instruct Q4_K_M.
- Agenmotor and Qwen constructor must remain distinct from TERRY: Qwen builds; TERRY advises.

## Objective
Use remaining Base44 credits to audit/export/document the Terrackia app, then operate from a GitHub-controlled codebase with a reproducible local/cloud deployment. Preserve Base44 as a temporary source/reference until export and parity are verified.

## Safety invariants
- Human approval remains required for external publication, purchases, contracts, transfers, wallet/credit movements, account connections, and irreversible operations.
- No secret/token/key values in Git. Use environment variables and ignored local files.
- Never mark a migration, test, backup, or feature complete without command/tool evidence.
- Zero-spend preference: no paid infrastructure or new subscriptions; Base44 only if already covered by remaining credits.

## Work plan / acceptance criteria
1. **Base44 inventory:** inspect both apps, branches, entity schemas, pages/components/functions/assets/connectors; capture app ID, build/deploy state, and data export limitations.
2. **Checkpoint:** create named restore checkpoint before modifications; avoid destructive edits.
3. **Export:** obtain complete source/assets and data/schema exports where available; preserve a dated local archive. Verify archive contents and checksums.
4. **GitHub backup:** add source/docs/config templates to `terrackia-png/agenmotor-terrackia`; use branches and commits; retain existing repository history. No secrets or production data.
5. **Portability audit:** identify Base44-specific SDK/auth/database/storage/functions; map to portable replacements and separate blockers from already portable code.
6. **Qwen/Agenmotor integration:** configure OpenAI-compatible local endpoint `http://127.0.0.1:8080/v1`; verify main agent, workers, orchestrator and constructor independently; tests must demonstrate actual requests reaching Qwen.
7. **Approval controls:** test allow/deny, pending state, one-use approval token, rejection, stop/cancel, and audit trail.
8. **CI and recovery:** install/build/typecheck/test from clean clone; document restore and startup commands; ensure GitHub Actions never deploy/publish or spend without approval.
9. **Release gate:** report each item VERIFIED / BLOCKED / NOT TESTED, evidence, and next command. No false completion.

## Immediate next commands (Windows PowerShell)
```powershell
Set-Location 'C:\Users\rozal\Documents\GitHub\agenmotor-terrackia'
git status -sb
git remote -v
git branch --show-current
git log -5 --oneline --decorate
```

Then inspect Base44 app Terrackia and Terrackia Copy, create a checkpoint, and export before editing.