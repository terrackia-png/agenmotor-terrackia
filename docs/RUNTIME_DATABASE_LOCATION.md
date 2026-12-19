# Runtime SQLite location and environment

This note distinguishes the persistent Agenmotor runtime database from databases created by tests. It describes the code in this branch; it does not identify which machine currently hosts a running TERRY/Agenmotor process.

## What chooses the persistent database

1. The process starts through `node dist/index.js --run` or `--run-local`. The PowerShell helper `scripts/run-local.ps1` starts the local Qwen server check, builds the project, and invokes `node .\\dist\\index.js --run-local`.
2. `src/identity/wallet.ts` defines the Agenmotor data directory as `$HOME/.agenmotor`, or the legacy `$HOME/.automaton`: the directory that holds `state.db` wins (`~/.agenmotor` if both do); if neither does, `~/.agenmotor` only when it holds a config file (`src/runtime/home-dir.ts`), falling back to the operating system home directory when `HOME` is unset. `src/config.ts:getConfigPath()` reads `agenmotor.json` from that directory, or the legacy `automaton.json` when only that one exists.
3. `loadConfig()` merges the JSON configuration over `DEFAULT_CONFIG`. The default `dbPath` in `src/types.ts` is `~/.agenmotor/state.db`; a legacy `~/.automaton/...` value in an existing config resolves to the same data directory. There is no `DB_PATH` or equivalent environment-variable override in this configuration path.
4. `src/index.ts` resolves `config.dbPath` with `resolvePath()` and passes the result to `createDatabase()`. `resolvePath()` expands a leading `~`; a relative path remains relative to the process working directory.
5. `createDatabase(dbPath)` creates the parent directory if needed, opens that exact SQLite path with better-sqlite3, enables WAL, and initializes/migrates the schema.

Therefore the runtime's persistent SQLite is on the filesystem of the machine/container/process that runs Agenmotor, at the effective configured `dbPath`. The API gateway and local worker pool run inside that runtime process and use the same database connection. A tunnel or public endpoint only provides network access to the API; it does not move or persist the SQLite file.

## Local, notebook, and remote environments

- **Windows local:** when Agenmotor is launched by `scripts/run-local.ps1`, the default resolves under the Windows account's home directory (typically `%USERPROFILE%\\.agenmotor\\state.db`, or the legacy `.automaton` directory when that one holds `state.db`), unless that runtime's config file specifies another `dbPath`.
- **Notebook / VM / hosted server:** if Agenmotor itself is launched there, the default resolves under that process user's home directory there, not on the Windows PC. Actual durability depends on whether that environment's home/filesystem survives restarts or is backed by a persistent volume. The repository does not configure such a volume.
- **Qwen host:** hosting the inference endpoint on another machine does not put the SQLite database there. The database belongs to the process running Agenmotor, not the process serving Qwen.
- **Tunnel / proxy:** a tunnel forwards requests to the gateway listener. It does not define `dbPath` and is not a database backup or persistence mechanism.

This repository branch contains the local Windows launcher and API contract, but no Kaggle notebook launcher, hosted runtime deployment manifest, or tunnel configuration that identifies a currently active remote Agenmotor instance. The source code alone cannot reveal where the user's process is running now or what value its on-disk config file contains.

## What tests use

- The PR #28 HTTP task/worker end-to-end integration test creates SQLite with `new Database(":memory:")`. That database exists only in the test process and disappears when the test closes/exits.
- Other database-focused tests create temporary directories under the operating system temp directory and use a test database file there.
- Neither kind of test reads, migrates, or modifies the persistent runtime database under the real data directory.

## Before testing against the live runtime

Do not assume the Windows PC contains the active runtime database. First identify only:
1. Where the Agenmotor process that serves TERRY's `/v1/tasks` endpoint is currently running (Windows PC, Kaggle notebook, or another server/container).
2. Whether that runtime uses the default `dbPath` or an explicitly configured path in its own config file (`~/.agenmotor/agenmotor.json`, or the legacy `~/.automaton/automaton.json`).

Do not copy, delete, migrate, or recreate any database to answer those questions. Do not expose tokens, wallet files, or the contents of the database. If the runtime host is unknown, stop before requesting local-PC tests.
