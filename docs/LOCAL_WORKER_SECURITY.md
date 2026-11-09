# Local worker execution boundary

Local-only mode enables the in-process worker pool by default. This is not an unrestricted shell sandbox: worker capabilities are deliberately narrow.

## Task authorization

1. JARVIS-created external task requests enter `awaiting_approval`.
2. The one-use, expiring approval token must be validated before JARVIS moves that task to `pending`; approval also inserts a durable wake event so a sleeping local runtime resumes promptly.
3. The orchestrator assigns a pending task by persisting `status='assigned'` and `assigned_to='local://<worker-id>'`.
4. The worker starts on the next event-loop turn and atomically claims only that exact persisted assignment, changing it to `running`.
5. A missing, pending, or differently assigned row is refused before inference or tool execution.

Tasks decomposed internally by the orchestrator are ordinary pending graph nodes. Workers do not ask for a new human approval for each internal subtask.

## Worker tools

- `exec`: exact allowlist only — Node version, pnpm version/typecheck, and read-only Git status/diff/log/branch commands. No arbitrary shell, network command, package installation, tests, payment, transfer, or publication.
- `read_file`: non-sensitive regular files under `src`, `docs`, and `scripts`.
- `write_file`: non-sensitive text files under `src` and `docs`, up to 1 MB. Security-critical runtime, policy, authorization, inference, wallet, database, orchestration, assistant gateway, agent loop, tool registry, and observability modules are read-only to workers.
- `task_done`: worker completion signal.

Path checks reject absolute paths, traversal, symlink escapes, hidden state folders, credentials, wallet/token/secret files, databases, and test directories/files. Test execution is intentionally reserved for trusted CI because a test runner executes repository code.

## External-action boundary

The local worker toolset has no wallet, payment, transfer, product publication, social publishing, Conway control-plane, or remote sandbox tools. The main agent's local-only mode continues to expose no built-in or installed remote tools. Approved sales receipts are not routed through this worker toolset; settlement automation must be implemented separately behind its own verified payment-provider integration and ledger reconciliation.

## Remaining verification

GitHub Actions must pass typecheck, build, and unit/security tests. Live Qwen/llama.cpp tool-call behavior must still be smoke-tested on the Windows host because GitHub-hosted runners cannot reach `127.0.0.1:8080` on the user's PC. Cloud provider billing/free-tier status is not verifiable from repository configuration, so cloud fallback remains disabled by default.
