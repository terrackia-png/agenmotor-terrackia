# Qwen continuity + GitHub/Base44 access

This repository is the durable source of truth for Qwen/Agenmotor setup. Never commit tokens, passwords, private keys, Kaggle secrets, or Base44 session files.

## What persists and what does not

- The attached Kaggle input dataset containing the GGUF model is persistent.
- `/kaggle/working`, the running process, RAM/VRAM, and the live HTTP server are temporary. Kaggle can stop them; no script can keep a Kaggle session alive indefinitely.
- A compiled llama.cpp binary in `/kaggle/working` is temporary until saved as a private Kaggle Dataset/Notebook Version output and attached again as input. Save the CUDA build artifact; do not rebuild if it is available.
- Save code/configuration and logs to GitHub (excluding secrets) and create a new private Kaggle Dataset version for binary artifacts when they change.

## One-time Kaggle setup

1. Attach the existing Qwen GGUF dataset as notebook input.
2. Add Kaggle Secrets:
   - `GITHUB_TOKEN`: fine-grained GitHub token limited to `terrackia-png/agenmotor-terrackia`, with Contents read/write and Metadata read. Add Issues/PR permissions only if needed.
   - `QWEN_REMOTE_API_KEY`: long random secret used to protect the Qwen HTTP API.
3. Restore the previously compiled CUDA llama.cpp artifact from a private Kaggle Dataset input. Expected server path:
   `/kaggle/working/llama.cpp/build/bin/llama-server`
   If attached under another input path, set `LLAMA_SERVER_PATH` to that exact path. Do not download/recompile by default.
4. Run:
   `bash scripts/kaggle_start_qwen.sh`
5. Verify from the notebook:
   `curl -fsS http://127.0.0.1:8080/health`
   For authenticated API calls use header `Authorization: Bearer $QWEN_REMOTE_API_KEY` (or the llama.cpp API-key header supported by the deployed build). Never expose the key in notebook output or a public tunnel URL.

## Preserve the CUDA build

After a successful build, copy the complete required build/runtime files from `llama.cpp` into a dedicated output folder under `/kaggle/working`, then use Kaggle **Save Version** with notebook output enabled and publish that output as a **private dataset**. Attach that private dataset to the next notebook session and point `LLAMA_SERVER_PATH` at its `llama-server` binary. Keep the GGUF model as its existing dataset input; do not duplicate it in GitHub.

## GitHub access for Qwen/Agenmotor

Use the Kaggle Secret `GITHUB_TOKEN` only as an environment variable. Use GitHub API or `gh` against the single authorized repository:
`terrackia-png/agenmotor-terrackia`.

The token should be fine-grained and repository-scoped. Qwen can read files, create/update code and documentation, create branches, and commit changes. Never put the token in prompts, source files, logs, commits, or notebook output.

## Base44 access

Target apps:
- Terrackia: `6aca53b8ca230d105f86c2ea`
- Terrackia Copy: `6acaffd4b7c7a061d679a26b`

Base44 CLI authentication is a separate device-login flow; a GitHub token does not grant Base44 access. In the Kaggle notebook, install/use the project-local Base44 CLI and complete `npx base44 login` once through its device authorization. Then link the checked-out Terrackia project to the correct app and verify `npx base44 whoami`. Persist the authenticated CLI state only in a private, access-controlled Kaggle dataset or re-authenticate when Kaggle resets; never commit it to GitHub or print it. Follow the project's AGENTS.md and Base44 CLI/SDK instructions.

Base44 deployment is a consequential external action. Qwen may read, edit, build, and test freely, but must stop for Vic's approval before deploying/publishing, changing billing, or altering production data destructively.

## Agenmotor operating policy

- Qwen is the coding/inference model; Agenmotor/TERRY is the tool executor and approval boundary.
- Give file read/write and test execution only within the checked-out project workspace.
- GitHub commits/branches are allowed within the authorized repository.
- No wallet transfers, purchases, paid provisioning, top-ups, external publishing, production deploys, or destructive production changes without explicit human approval.
- Log every tool action and its result. Never claim a change succeeded without checking the actual result.
- If Kaggle stops, restore the saved private CUDA build artifact, reattach the model dataset, set Kaggle Secrets, then run the startup script. The model weights and GitHub history remain; the live process does not.
