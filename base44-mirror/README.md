# Base44 source snapshot

This directory stores the exact Terrackia Base44 files changed in the Qwen-constructor integration work.

It is a **partial, manually synchronized snapshot**, not a complete export of the Base44 application and not an automatic deployment source. The live Base44 app remains the source of truth for the migrated UI, entities, data, and backend configuration.

Files currently mirrored:
- `src/pages/Builder.jsx` — local Qwen3-Coder UI, patch preview and human approval.
- `base44/functions/qwenBuilder/entry.ts` and `function.jsonc` — guarded context/apply function.
- `base44/functions/builderAgent/entry.ts` — legacy Claude builder disabled.
- `base44/shared/sandboxBridge.ts` — checkpoint helper used by the Qwen patch flow.

Do not copy this folder over the Agenmotor repository root or treat it as a full application migration. Add every future Base44 file change here in a separate commit, or use a supported native sync integration when available.
