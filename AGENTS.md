# AGENTS.md

## Terrackia system architecture

This repository contains the existing Terrackia application, Agenmotor runtime, the single Qwen constructor integration, and TERRY's advisor/orchestration bridge. It is not an empty starter project.

Before implementation, read:
- `constitution.md` — non-negotiable project and safety constraints.
- `INSTRUCCION_QWEN_BUILDER.md` — Qwen constructor operating contract.
- `README.md` — repository structure and local startup.
- `docs/architecture/` and `docs/implementation/` — current architecture and status.

Important role boundaries:
- Qwen3-Coder-30B is the single constructor model and runs remotely in Kaggle.
- Agenmotor is the task execution/orchestration runtime and owns local tools, checkpoints, audit and approval flow.
- TERRY is the single Terrackia advisor/approval bridge. Do not duplicate or replace TERRY.
- Preserve the existing Base44 application and modules. Do not generate a toy Dashboard or replace the product with a chatbot.
- GitHub tools exposed to Qwen are read-only and restricted to one configured feature branch. File edits happen in the audited local workspace. Pushes, PRs, merges, deployment and other external publication require separate human approval.
- Do not start a local Qwen/llama.cpp server on Windows. Qwen inference is provided by the authenticated Kaggle HTTPS endpoint.

Never infer implementation status from documentation alone. Inspect the code and tests, run the available checks, and report designed/implemented/tested/operational as separate states.

## Project Context

This is a Base44 app repository. Treat it as user-owned application code, keep changes focused on the user's request, and preserve existing project conventions.

Start with `README.md` for local setup, environment variables, and publish workflow.

## Base44 References

- CLI overview: https://docs.base44.com/developers/references/cli/get-started/overview.md
- Agent skills: https://docs.base44.com/developers/backend/overview/skills.md

If your agent supports Agent Skills, install or update Base44 skills before Base44-specific work:

```bash
npx skills add base44/skills
```

## Key Files

- `src/`: frontend application source.
- `src/api/base44Client.js`: frontend Base44 SDK client.
- `vite.config.js`: Vite config and Base44 Vite plugin setup.
- `.env.local`: local-only environment values; never commit secrets.

## Working Notes

- Use `base44 dev` as the default local development command when you need the local Base44 backend. It can run the backend and frontend together.
- When docs or code mention the frontend being started automatically, that usually means the Base44 project config includes `site.serveCommand`, for example `"serveCommand": "npm run dev"` in `base44/config.jsonc`.
- Use `npm run dev` only for frontend-only work against the hosted Base44 backend.
- Prefer the existing Base44 CLI workflow over adding new npm scripts for Base44-specific tasks.
- Reuse the existing SDK client and Vite plugin patterns before adding new Base44 integration paths.
- Run the relevant checks from `package.json` before finishing code changes.
