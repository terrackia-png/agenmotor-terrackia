# AGENTS.md — Terrackia canonical agent guide

This is the single source of instructions for any agent (human-driven or automated) working in this repository. `CLAUDE.md` and other tool-specific files only point here. If another document contradicts this file or `constitution.md` (the Terrackia Charter), this file and the charter win — stop and ask the human.

## Roles

| Role | What it is | What it does | What it never does |
|---|---|---|---|
| **TERRY** | The main agent. | Perceives, decides, delegates and evaluates. | Writes files or runs tools directly. All execution goes through Agenmotor. |
| **Agenmotor** | The runtime. | Queue, workers, SQLite state, leases, checkpoints, recovery, approvals and returning results to TERRY. | Decides goals on its own. |
| **Workers** | Executors run by Agenmotor. | Carry out one scoped task and return a result. | Act outside their persisted task scope or touch protected files. |
| **Person (human)** | The creator or an authorized human. | Approves protected actions only: payments, transfers, spending, publication, sales, product release and other sensitive external actions. | — |
| **Base44** | User interface only. | Shows state and collects input. | Holds the source of truth or runs business logic. |
| **GitHub** | Source of truth. | Stores code, docs and history. | — |
| **Claude Code** | The project builder, run by the creator on their PC. | Writes, tests and maintains the code through stage branches, draft PRs and human approval. | Takes part in the production circuit. Merges or pushes to `main`, except under the creator's delegation in rule 2. |
| **AutoML** | A prediction model (LightGBM, per the `automl_predict` tool description; the service implementation is not documented in the repo). | Returns predictions only. TERRY requests a prediction as a task through Agenmotor; a worker calls the AutoML client; the result returns through Agenmotor to TERRY. | Decides or executes actions, or is called directly by TERRY. Only the client exists (`src/integrations/automl-client.ts`); the service has not been located and the circuit has not been tested. |

## Target circuit

```
TERRY -> Agenmotor -> Workers -> result -> TERRY
```

TERRY never short-circuits this loop. A result is not "done" until it comes back to TERRY with evidence and TERRY evaluates it.

## Approval boundary

Internal tasks run autonomously under the charter's local safeguards: analysis, reading, local writes, local code changes, tests, subtasks and recovery. They do not need per-task approval. Human approval is required only before protected actions: payments, transfers, spending, publication, sales, product release and other sensitive external actions. An action awaiting approval never blocks independent tasks. The current runtime code still requires approval for every derived task (`requireApprovalForDerivedTasks`); changing that is a separate code stage, and the financial and security protections stay unchanged.

## Brain model

TERRY's intended brain is **Qwen3-30B-A3B** (general family). The exact variant — the original with `<think>` or Instruct-2507 — is chosen by test E-8, not by assumption. Its prompt is [`docs/prompts/TERRY_BRAIN.md`](docs/prompts/TERRY_BRAIN.md).

The Qwen builder was **discarded on 2026-12-12**: Claude Code builds the project. Qwen3-Coder-30B-A3B has no role; never route TERRY's reasoning to it.

## Brain profiles

| Profile | Where | Status | Use |
|---|---|---|---|
| **brain-local** (default) | llama.cpp `llama-server` on the creator's Windows PC, CPU only (`-ngl 0`), bound to loopback (`127.0.0.1`) | **Default profile.** Allowed on Windows. | Everyday operation of TERRY. |
| **brain-kaggle** | A Kaggle notebook session | Tests and evaluation **only** | Benchmarking and evaluating the model. Never a permanent service. |

Rules for the profiles:

- **brain-local** must listen only on `127.0.0.1`. Never bind it to `0.0.0.0` or expose it through a tunnel. The creator's PC has no dedicated GPU, so run llama.cpp CPU-only (`-ngl 0`); `--n-cpu-moe` brings no benefit on this hardware.
- **brain-kaggle** must not be used as an always-on endpoint, a tunnelled API for TERRY, or for any work unrelated to ML evaluation. Kaggle's Acceptable Use Policy (22/06/2025) prohibits "server farming" and "activity unrelated to ML data science". Each Kaggle session is temporary; record results in GitHub and shut the session down.
- Starting a Kaggle session counts as a deployment: it needs human approval (rule 3).

## Mandatory rules

1. **Zero spend:** do not use or configure paid providers, new services or credits.
2. **Branches:** work only on the stage branch, created from `main`. Do not push to `main`, merge, close or rebase existing PRs, or delete branches. **Only exception, the creator's delegation of 15/12/2026:** Claude Code may merge a PR to `main` only when all of these hold:
   - the creator named that PR, in writing, as authorized to merge (a PR nobody named is never merged, even if it is green);
   - its base is `main` and the branch contains the latest `main`;
   - all CI checks are green (at most one rerun, recorded in the coordination hub beforehand; a second failure blocks the PR);
   - the diff contains only files of that stage;
   - local typecheck, test suite, build and E2Es pass;
   - a backup tag of `main` (`respaldo/main-pre-pr<n>-<date>`) is pushed before the merge;
   - after the merge, `main` is at the expected merge commit and its CI is green; if anything breaks, stop and report.

   Stage E7 always requires the creator's explicit order, with or without this delegation. Pushing directly to `main`, force pushes and rewriting history stay forbidden.
3. **No deploys, no secrets:** do not deploy anything (Cloudflare, Base44, Kaggle) or touch secrets or credentials. If a step needs it, stop and ask for approval.
4. **Human approval:** money, publication, sales and risky actions always require human approval.
5. **Before starting:** run `git fetch`, confirm `main` and the branches you use are as expected, and report anything that changed.
6. **Status vocabulary:** report each component with exactly one status — `documentado`, `implementado`, `probado` or `operativo`. `operativo` requires evidence in the real environment (the creator's PC or Kaggle) with the real model.
7. **Finish with a draft PR to `main`** and a report: what changed, commands run with their output, what is pending, and whether the gate passed.
8. **Contradictions:** if anything contradicts these rules or this file, stop and ask the human.

## Validation and CI

GitHub Actions runs six checks on every pull request (`build-and-test` on Node 22 and 24, `runner-smoke`, `security-audit`, `terry-bridge-security`, `terry-worker-runtime-integration`), and they pass on `main`. Report a component as `probado` only with real command output: local validation (`pnpm typecheck`, `pnpm test`, builds, E2Es) plus the CI result of the PR. A CI pass alone does not make anything `operativo` (rule 6).

## Key files

- [`constitution.md`](constitution.md) — Terrackia Charter (protected).
- [`README.md`](README.md) — overview, local start and component status.
- [`docs/prompts/`](docs/prompts/) — TERRY's brain system prompt.
- [`docs/archive/`](docs/archive/) — superseded documents, kept for history only.
