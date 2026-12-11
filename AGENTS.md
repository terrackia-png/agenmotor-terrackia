# AGENTS.md — Terrackia canonical agent guide

This is the single source of instructions for any agent (human-driven or automated) working in this repository. `CLAUDE.md` and other tool-specific files only point here. If another document contradicts this file or `constitution.md` (the Terrackia Charter), this file and the charter win — stop and ask the human.

## Roles

| Role | What it is | What it does | What it never does |
|---|---|---|---|
| **TERRY** | The main agent. | Perceives, decides, delegates and evaluates. | Writes files or runs tools directly. All execution goes through Agenmotor. |
| **Agenmotor** | The runtime. | Queue, workers, SQLite state, leases, checkpoints, recovery, approvals and returning results to TERRY. | Decides goals on its own. |
| **Workers** | Executors run by Agenmotor. | Carry out one scoped task and return a result. | Act outside their persisted task scope or touch protected files. |
| **Builder (optional)** | A coding model used by a worker. | Proposes patches. | Commits, pushes, deploys or acts as TERRY's brain. |
| **Base44** | User interface only. | Shows state and collects input. | Holds the source of truth or runs business logic. |
| **GitHub** | Source of truth. | Stores code, docs and history. | — |

## Target circuit

```
TERRY -> Agenmotor -> Workers -> result -> TERRY
```

TERRY never short-circuits this loop. A result is not "done" until it comes back to TERRY with evidence and TERRY evaluates it.

## Brain vs. builder

These two models are **not interchangeable**.

| | Brain | Builder |
|---|---|---|
| Model | **Qwen3-30B-A3B** (general family) | **Qwen3-Coder-30B-A3B** |
| Used by | TERRY | An optional builder worker |
| Purpose | Perceive, plan, decide, delegate, evaluate | Produce code patches only |
| Required | Yes | No — the system must work without it |
| Prompt | [`docs/prompts/TERRY_BRAIN.md`](docs/prompts/TERRY_BRAIN.md) | [`docs/prompts/BUILDER.md`](docs/prompts/BUILDER.md) |

Never route TERRY's reasoning to the coder model, and never let the builder output anything other than patches for human or Agenmotor review.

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
2. **Branches:** work only on the stage branch, created from `main`. Do not push to `main`, merge, close or rebase existing PRs, or delete branches.
3. **No deploys, no secrets:** do not deploy anything (Cloudflare, Base44, Kaggle) or touch secrets or credentials. If a step needs it, stop and ask for approval.
4. **Human approval:** money, publication, sales and risky actions always require human approval.
5. **Before starting:** run `git fetch`, confirm `main` and the branches you use are as expected, and report anything that changed.
6. **Status vocabulary:** report each component with exactly one status — `documentado`, `implementado`, `probado` or `operativo`. `operativo` requires evidence in the real environment (the creator's PC or Kaggle) with the real model.
7. **Finish with a draft PR to `main`** and a report: what changed, commands run with their output, what is pending, and whether the gate passed.
8. **Contradictions:** if anything contradicts these rules or this file, stop and ask the human.

## Validation while CI is unavailable

GitHub Actions is currently blocked by account billing; the creator handles that. Until it is fixed, validate locally (`pnpm typecheck`, `pnpm test`, builds) and report the result as `probado`, never as a CI pass.

## Key files

- [`constitution.md`](constitution.md) — Terrackia Charter (protected).
- [`README.md`](README.md) — overview, local start and component status.
- [`docs/prompts/`](docs/prompts/) — system prompts for the brain and the builder.
- [`docs/archive/`](docs/archive/) — superseded documents, kept for history only.
