# Base44 Project

Use this repository to run and edit the app locally, then publish changes back through Base44.

Any change pushed to the repo will also be reflected in the Base44 Builder.

## Prerequisites

1. Clone the repository using the project's Git URL.
2. Navigate to the project directory.
3. Install dependencies: `npm install`.
4. Install the Base44 CLI: `npm install -g base44@latest`.
5. Install [Deno](https://docs.deno.com/runtime/getting_started/installation/) — the local Base44 backend runs on it.

Run `base44 --help` (or see the [CLI reference](https://docs.base44.com/developers/references/cli/commands/introduction)) for the full command surface.

## Run Locally

Three commands, from the project root:

```bash
base44 login   # one-time per machine
base44 link    # one-time per clone
base44 dev     # local backend + frontend together
```

Open the frontend URL that `base44 dev` prints (typically `http://localhost:5173`).

Notes:

- **Every fresh clone needs `base44 link`.** It writes `base44/.app.jsonc` (the app-id pointer), which is deliberately gitignored. Your app id is in the Builder URL (`app.base44.com/apps/<id>/...`); `base44 link --help` shows the non-interactive flags.
- **`base44 dev` runs the frontend for you** (via `site.serveCommand` in this repo's `base44/config.jsonc`) — never run `npm run dev` yourself: alone it serves a UI with no backend behind it (`[base44] Proxy not enabled`, every `/api` call fails), and alongside `base44 dev` the second Vite silently takes the next port and you end up looking at the wrong one.
- **The app must be published at least once for the UI to load under `base44 dev`.** The frontend boots by fetching app settings from the hosted app; before the first publish that fails and every page redirects to login. The local API works regardless.
- Entities, functions, and auth run locally — entity data is **in-memory only**, wiped when `base44 dev` restarts. Everything else (Core integrations, OAuth login) is forwarded to your deployed app. Full breakdown: [Local development overview](https://docs.base44.com/developers/backend/overview/local-dev/local-development-overview).

## Frontend Only, Hosted Backend

To work on just the frontend against your app's live hosted backend:

```bash
base44 dev --remote
```

⚠️ In this mode writes go to your app's **production data** — plain `base44 dev` keeps everything local.

## Publish Your Changes

After pushing your changes to git, open the Base44 dashboard and publish the app:

```bash
base44 dashboard open
```

This repo syncs to Base44 through git, so publish from the dashboard rather than `base44 deploy` — a CLI deploy ships your local tree directly, bypassing the sync, and the deployed state silently diverges from the repo.

## Docs & Support

GitHub integration: [https://docs.base44.com/developers/app-code/local-development/github](https://docs.base44.com/developers/app-code/local-development/github)

Local development: [https://docs.base44.com/developers/backend/overview/local-dev/local-development-overview](https://docs.base44.com/developers/backend/overview/local-dev/local-development-overview)

Support: [https://app.base44.com/support](https://app.base44.com/support)


## Terrackia local runtime

The repository keeps the Agenmotor TypeScript runtime separate from the full Base44 web application and the local approval console.

### Windows one-command startup

From PowerShell 5.1 at the repository root:

```powershell
.\scripts\start-terrackia.ps1
```

Stop only the processes started by that script:

```powershell
.\scripts\stop-terrackia.ps1
```

The startup script:
- uses the local llama.cpp Qwen model at `127.0.0.1:8080`;
- starts Agenmotor/Terry on loopback `127.0.0.1:8788`;
- starts the local task/approval console on `127.0.0.1:5173`;
- starts the full Base44 UI on `127.0.0.1:5174` only when Deno, Base44 CLI, login and `base44 link` are already configured;
- stores logs and process IDs under `%LOCALAPPDATA%\Terrackia`.

### Safety and scope

Local inference is the default. Conway registration, remote state-repository creation, social relay, paid inference, sandbox creation, top-ups, transfers, shell execution, file writes, and external publication remain disabled unless separately authorized. The local task cycle is **task → human approval → Qwen/orchestrator → result**.

This does not yet process real Hotmart payments or automatically publish products. Payment validation and external delivery remain behind human approval until the corresponding Hotmart integration and webhook are configured.


## Instalación gráfica en Windows

Para clonar esta rama, sincronizar cambios y arrancar Terrackia sin escribir comandos, seguí la [Guía de instalación de Windows sin consola](GUIA-INSTALACION-WINDOWS-SIN-CONSOLA.md).

Accesos de doble clic disponibles en `scripts/`:
- `Iniciar Terrackia.vbs`
- `Detener Terrackia.vbs`

La sincronización con GitHub se realiza mediante GitHub Desktop y requiere revisar y confirmar los cambios antes de publicarlos. No hay sincronización instantánea por cada edición.

### Inicio y verificación de Qwen local

Con Qwen instalado en las rutas predeterminadas del equipo, abrí PowerShell desde la raíz del repositorio y ejecutá:

```powershell
.\scripts\Start-Terrackia-Qwen.ps1
```

El script reutiliza el iniciador local, comprueba el modelo servido por llama.cpp, realiza una inferencia directa y envía una tarea inocua de análisis local para verificar el ciclo del orquestador/worker. Solo informa éxito si la tarea termina con el marcador esperado. La tarea no modifica archivos ni realiza acciones externas. El detalle de procesos queda en `%LOCALAPPDATA%\Terrackia\logs`.


## Qwen remote constructor and GitHub access

Qwen3-Coder-30B runs remotely in Kaggle. Agenmotor executes its tools locally and exposes a scoped, read-only GitHub bridge for the configured Terrackia feature branch. To configure it, follow [docs/qwen-github-access.md](docs/qwen-github-access.md). For the separate Kaggle endpoint key, run `scripts/generate-qwen-remote-key.ps1` and paste its clipboard value into Kaggle Secret `QWEN_REMOTE_API_KEY`. Do not place a GitHub token in Kaggle Secrets or commit either secret to the repository. Qwen's edits remain in the audited workspace; publication to GitHub requires human approval.

The Windows startup script uses the authenticated Kaggle endpoint and does not start a local llama.cpp/Qwen server.
