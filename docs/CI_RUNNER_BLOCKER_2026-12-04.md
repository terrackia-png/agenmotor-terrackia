# CI validation and GitHub Actions runner blocker — 2026-12-04

## Scope and safety

This note records the state of the branch's validation pipeline. It does not claim a green CI run.
No PR was merged, no deployment was made, no Base44 Builder credits were used, and no finance,
wallet, payment, transfer, approval, or security-permission setting was changed.

## What is prepared in code

- CI installs dependencies with `pnpm install --frozen-lockfile`; workflows no longer rely on
  a job that rewrites and pushes a lockfile during CI.
- The workflow defines typecheck, build, test and dependency-audit jobs appropriate to this branch.
- `scripts/validate-ci.mjs` provides the local core equivalent: frozen install, typecheck, build,
  full tests, focused security tests, and (when present) Cloudflare Worker typecheck/workerd tests.
- Run it from the repository root with `node scripts/validate-ci.mjs`. If dependencies are already
  installed and the lockfile has already been checked, `node scripts/validate-ci.mjs --skip-install`
  skips only the install step. It never regenerates or edits the lockfile.
- Branch-specific jobs remain separate where the workflow covers Windows PowerShell/SQLite or
  independent Qwen/Base44 frontend packages.

## What is blocked outside the code

On 2026-12-04, the minimal `runner-smoke` job was tested and still failed before its first command.
The GitHub job records had no executed steps, a null `logs_url`, and `BlobNotFound` when logs
were requested. Earlier tests across ubuntu-slim, Ubuntu 22.04, Ubuntu 24.04 and Windows 2025
showed the same pre-step failure. This does **not** establish a TypeScript, dependency, build,
test, or application-code failure; those commands did not run in those jobs.

Latest recorded smoke runs by PR:
- PR #8: `47383670167` (also `47383659728`)
- PR #23: `47383544907`
- PR #26: `47383530249`
- PR #27: `47383521572`
- PR #28: `47383557106`
- PR #29: `47383668376`
- PR #30: `47383544245`

The following account/repository settings must be inspected by an owner with GitHub Settings access:

1. **Settings → Billing & licensing → Usage → Actions** (account or organization):
   check included Actions minutes, current consumption, spending limits/caps, and any billing
   restriction affecting private-repository hosted runners.
2. **Repository Settings → Actions → General**:
   check whether GitHub Actions is enabled, allowed actions/workflows are permitted, and the
   repository's workflow permissions/fork policies are compatible with these pull-request runs.

These settings have not been readable through the connected GitHub code interface in this session.
Do not assume either setting is the cause until inspected. The evidence proves only that hosted
jobs are not reaching their first step and their logs are unavailable.

## Validation status

- **Prepared in code:** workflow definitions, frozen dependency installation, local validation
  entry point, branch-specific tests, and (on PR #30) the real-workerd relay/hibernation test.
- **Not yet verified by a fresh successful execution:** dependency installation, TypeScript,
  builds, full tests, focused security tests, dependency audit, Windows-specific checks, and
  the Cloudflare Durable Object hibernation test.
- **Required next action:** restore GitHub Actions runner execution, then rerun the workflow and
  fix any actual command-level failures revealed by logs. Do not mark checks green before that.

## Branch-specific notes

- PR #26 and PR #27 currently share the same CI workflow content; keep them synchronized.
- PR #28 documents that its integration test uses SQLite `:memory:` and that other tests use
  temporary test databases; this is not evidence about the active runtime's persistent database.
- PR #30 retains the canonical TERRY task/sanitization/validation modules and the hibernation test.
  The test is present but is not considered passed until workerd executes it successfully.
