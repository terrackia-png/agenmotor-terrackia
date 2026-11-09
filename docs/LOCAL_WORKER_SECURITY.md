# Local worker execution boundary

Local-only mode enables the in-process worker pool by default. This is not an unrestricted shell sandbox: worker capabilities are deliberately narrow.

## Task authorization

1. Ordinary JARVIS task requests are authenticated, validated, and inserted directly as `pending`; a durable wake event resumes a sleeping runtime.
2. Only requests explicitly marked `metadata.requiresHumanApproval=true` enter `awaiting_approval` and receive an expiring, one-use token.
3. The one-use token must be validated before JARVIS moves a flagged task to `pending`; approval and its wake event are persisted in one transaction.
4. The orchestrator assigns a pending task by persisting `status='assigned'` and `assigned_to='local://<worker-id>'`.
5. The worker atomically claims only that exact persisted assignment, changing it to `running`; missing, pending, or differently assigned rows are refused before inference or tool execution.

Tasks decomposed internally by the orchestrator and ordinary user-requested internal tasks proceed without repeated human approval. External tool actions must enforce their own risk policy at execution time; the local worker toolset has no critical external-action capabilities.

## Worker tools

- `exec`: exact allowlist only — Node version, pnpm version/typecheck, and read-only Git status/diff/log/branch commands. No arbitrary shell, network command, package installation, tests, payment, transfer, or publication.
- `read_file`: non-sensitive regular files under `src` and `docs`.
- `write_file`: non-sensitive text files under `src` and `docs`, up to 1 MB. Security-critical runtime, policy, authorization, inference, wallet, database, and orchestration files are read-only to workers.
- `task_done`: worker completion signal.

Path checks reject absolute paths, traversal, symlink escapes, hidden state folders, credentials, wallet/token/secret files, databases, and test directories/files. Test execution is intentionally reserved for trusted CI because a test runner executes repository code.

## External-action boundary

The financial policy and the central `executeTool` boundary both fail closed for outbound transfers, child funding, paid x402 requests, credit purchases, paid registrations, child spawning, payouts, withdrawals, refunds, and product-publication/payment tools. The executor blocks these actions even if a caller omits the PolicyEngine. These calls return `HUMAN_APPROVAL_REQUIRED` and are not executed. The current repository does not yet connect that policy decision to an interactive approve-and-resume action-token workflow, so these operations remain disabled rather than being silently auto-approved. Verified incoming sale receipts are intentionally not in the outbound deny list; a provider webhook and ledger adapter are still absent.


The local worker toolset has no wallet, payment, transfer, product publication, social publishing, Conway control-plane, or remote sandbox tools. The main agent's local-only mode continues to expose no built-in or installed remote tools. Approved sales receipts are not routed through this worker toolset; settlement automation must be implemented separately behind its own verified payment-provider integration and ledger reconciliation.

## Remaining verification

GitHub Actions must pass typecheck, build, and unit/security tests. Live Qwen/llama.cpp tool-call behavior must still be smoke-tested on the Windows host because GitHub-hosted runners cannot reach `127.0.0.1:8080` on the user's PC. Cloud provider billing/free-tier status is not verifiable from repository configuration, so cloud fallback remains disabled by default.


## Windows smoke test

After starting `llama-server` on `127.0.0.1:8080`, run `.\scripts\run-local.ps1` in one PowerShell window (it builds the checked-out branch and starts local-only Agenmotor/JARVIS on `127.0.0.1:8090`). In a second PowerShell window, from the same repository root, run:

```powershell
.\scripts\verify-local-qwen-workers.ps1
```

The script prompts for the local gateway token, verifies both loopback health endpoints, submits one internal read-only task, and waits for a worker to read `src/orchestration/local-worker-security.ts` and complete. It does not call payment, transfer, publication, or cloud-provider APIs.
