# Terry local worker execution policy

Terry and the local worker pool can perform development work without sending commands to a paid remote sandbox.

## Execution scopes

| Scope | Local command allowlist | Workspace read | Workspace write | Human approval |
|---|---:|---:|---:|---:|
| `local_analysis` | Yes | Yes | No | No |
| `local_read` | Yes | Yes | No | No |
| `local_write` | Yes | Yes | Yes, guarded | No |
| `external` | No | Yes | No | Yes |
| `financial` | No | Yes | No | Yes |

Legacy tasks default to `external`. The scope is persisted in SQLite schema version 11 and carried into each worker task. The worker only receives tools permitted by that stored scope.

## Local command boundary

The local command runner accepts only inspection, git status/diff summaries, TypeScript type-checking, build commands and JavaScript syntax checks. It rejects arbitrary shell, network commands, package installation, tests that execute arbitrary code, destructive commands and shell metacharacters. Command execution is bounded by a five-minute timeout and a 1 MB output cap.

## Workspace write boundary

- Paths must resolve inside `TERRACKIA_WORKSPACE_ROOT` (defaults to the Agenmotor working directory).
- Symlink escapes, credentials, sensitive directories, Git metadata, dependencies, package manifests, lockfiles, build configuration and hard-coded safety files are blocked.
- Individual writes are capped at 100 KB.
- All writes are recorded in the SQLite modification audit trail using content hashes, not file contents.
- A maximum of 20 local code writes per hour is enforced. If the audit insert fails, the runtime attempts to roll back the file write and explicitly reports if rollback also fails.
- Worker tools cannot edit the workspace guard, worker runtime, task graph, database schema or policy enforcement files.

## External and financial actions

No local command or workspace-write capability authorizes a payment, transfer, publication, outbound message, permission change, deployment or Git push. Those actions remain separate capabilities and require the existing human-approval path. A task scope cannot grant tools that are not present in the worker's tool set.
