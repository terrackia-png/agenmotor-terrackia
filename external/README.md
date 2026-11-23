# External agent tools — Terrackia

These projects are registered as Git submodules, pinned to exact upstream commits. Their code remains separate from Agenmotor/Terrackia source and is not executed or enabled by this import.

## Imported repositories

| Project | Purpose | Upstream | Pinned commit | License |
|---|---|---|---|---|
| Ponytail | Agent instructions to reduce unnecessary code while retaining tests, validation and security checks | https://github.com/DietrichGebert/ponytail | ebd8654c2c627f721eb8f9c0d1bd4090a29f9e10 | MIT |
| OmniRoute | Multi-provider AI gateway with quota-aware routing and fallback | https://github.com/cheaper-inference/OmniRoute | 5ffa68e835442a12ed1204a2eebf4076c298aecb | MIT |
| Graphify | Builds a queryable knowledge graph from code and project documentation | https://github.com/Graphify-Labs/graphify | a3db62f680cde2cf516642bbfef1e3ab33fd30d8 | Apache-2.0 |
| Agent Skills | Structured engineering workflows for AI coding agents | https://github.com/addyosmani/agent-skills | 8c99fa36d90068c82d547f7c12a9d67a3e95f4ee | MIT |

## Compatibility and safety

- This import only registers source repositories. It does not install plugins, run scripts, activate hooks, change model routing, or alter Agenmotor runtime.
- Ponytail and Graphify document integrations for coding-agent hosts such as Claude Code, Cursor, Codex and Gemini CLI. Their CLI commands and hooks do not automatically become available in Claude Free web.
- Agent Skills contains portable SKILL.md workflows, but host-specific slash commands are not automatically available in Claude Free web.
- OmniRoute is a gateway, not free model usage: provider accounts, quotas, keys and costs remain separate. GitHub reports a repository size of roughly 3.8 GB, so a submodule avoids copying that payload into Terrackia's main Git history.
- Do not run or enable imported code until a separate security review, dependency review, compatibility assessment and explicit approval are complete.
- Preserve upstream licenses and notices when using or redistributing source.

## Checkout

After cloning Terrackia, fetch the pinned source with:

    git submodule update --init --recursive

Or clone Terrackia and its submodules together:

    git clone --recurse-submodules https://github.com/terrackia-png/agenmotor-terrackia.git

## Update policy

Submodules are pinned intentionally. Updating one requires reviewing upstream changes, checking the new commit and license, running applicable tests in isolation, and recording the reviewed commit here. Do not track moving branches automatically.