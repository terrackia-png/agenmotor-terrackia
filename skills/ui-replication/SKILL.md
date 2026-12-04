# Qwen Skill: UI Replication, App Reconstruction & Rebranding

## Mission
Build an original, maintainable application that reproduces the observable UX and user-authorized functionality of a reference product, then adapt it to a new brand, name, content, and screen system. This is a product-engineering workflow, not a screenshot-only exercise.

## Inputs
Accept one or more of:
- URL(s) of a site/app the user owns or is authorized to reproduce.
- Screenshots, screen recordings, exported design files, or source code supplied by the user.
- A written specification of screens, roles, workflows, and required integrations.

Before work, identify the reference scope and record the requested new product name, brand assets, target platforms, viewports, and required workflows. If ownership/authorization is unclear for a private app, authenticated area, or proprietary source, ask before accessing or reproducing it. Never bypass login, paywalls, CAPTCHAs, rate limits, or access controls.

## Pipeline
1. **Inventory** — map routes, navigation, page states, forms, dialogs, menus, responsive breakpoints, loading/empty/error states, and visible interactions. Use sitemap/navigation discovery and browser automation where available.
2. **Measure** — capture desktop/tablet/mobile viewports (default 1440, 768, 390 px), screenshots, DOM structure, computed styles, typography, spacing, colors, assets, and interaction-state differences. Prefer measured values over visual guesses.
3. **Specify** — create a route/screen inventory and concise component specs. Separate observed facts from assumptions. Mark inaccessible or unverified behavior explicitly.
4. **Architecture** — inspect the existing Terrackia app before editing. Reuse its framework, components, routing, auth, data layer, and conventions. Do not replace the product with a toy demo or a standalone clone unless the task explicitly requests a separate app.
5. **Build** — implement reusable, responsive components and real interactions. Keep content/data separate from presentation so the app can be rebranded without breaking layout. Preserve keyboard accessibility and semantic controls.
6. **Rebrand** — apply the user-provided new name, logo, colors, typography, copy, icons, and domain placeholders. Remove reference branding only where the user is entitled to do so. Do not impersonate the original service or create deceptive login/payment pages.
7. **Functionality** — reproduce only documented or user-authorized workflows. Treat backend features as separate work: identify data entities, roles/permissions, APIs, validation, persistence, notifications, and integrations. Never claim backend parity from a frontend screenshot.
8. **Verify** — run available lint, typecheck, tests, and build. Use Playwright or an existing browser tool to compare reference and local clone at each viewport. Generate screenshot diffs and fix the largest mismatches first. Target >=95% visual similarity per screen/viewport only when a valid reference capture and pixel-diff tool are available; otherwise report that the score was not measured.
9. **Handoff** — report routes built, interactions tested, backend implemented, missing/assumed behavior, commands/results, screenshots/diff artifacts, and exact next step. Save a resumable checkpoint.

## Quality gates
- No invented pages, styles, assets, or business rules presented as observed facts.
- No dead buttons, fake forms, placeholder data presented as live data, or simulated backend presented as production.
- No copied credentials, private user data, tokens, cookies, or secrets.
- Do not copy trademarks, logos, proprietary illustrations, paid assets, or protected source code without permission. Prefer user-owned assets, licensed assets, or original replacements.
- Do not reproduce a third party's brand in a way that causes confusion, phishing, credential collection, or impersonation.
- Respect site terms, robots/access restrictions, privacy, and applicable licenses. The AI Site Cloner reference project is MIT-licensed; review its current license and dependencies before incorporating code. Prefer learning from its workflow (Playwright measurement, spec gates, resumable manifests, pixel-diff QA, rebrand separation) over blindly importing its repository.
- Do not install dependencies, launch paid services, publish, deploy, create accounts, or expose a public endpoint without the required human approval.
- No changes to production data, payment flows, wallet settings, or external integrations without human approval.

## Tool adaptation
Use the tools actually available in the Qwen/Agenmotor session. The AI Site Cloner project demonstrates a useful pipeline: crawl -> measured recon -> component specs -> build -> responsive pixel-diff QA -> restyle. Its README says it supports URL crawling, interaction-state capture, responsive measurements, resumable runs, and a separate /restyle step. Do not assume its Claude-specific slash commands run under Qwen. Translate the method into this skill and the existing Agenmotor tools. If Playwright/browser tooling or screenshot-diff tooling is absent, report the blocker and do not claim pixel-perfect verification.

### Reusable visual QA components

- **Default, zero-extra-dependency path:** use the Playwright screenshot assertions already available in the existing test stack (for example, `toHaveScreenshot()`). Keep baselines in the repository and require human review before updating them.
- **Optional advanced path:** evaluate [TestivAI Witness for Playwright](https://github.com/testivai/testivai-oss/tree/main/packages/playwright) when pixel-only diffs create too much noise or the workflow needs DOM/style attribution and machine-readable `results.json`. The upstream project and adapter declare MIT licensing and use Playwright's native APIs; the adapter adds dependencies (including `sharp`), so do not install it or alter the lockfile automatically. First check release stability, Node/Playwright compatibility, bundle impact, and whether the existing Playwright assertions already satisfy the acceptance criteria.
- TestivAI's own comparison guide recommends keeping Playwright's built-in screenshots when pixel diffs are sufficient. Prefer the smallest working toolchain; adoption is a separate, human-approved dependency decision.


## Deliverables
For each task, create/update:
- `replication/REFERENCE_INVENTORY.md` — observed routes, screens, states, viewports, and evidence.
- `replication/IMPLEMENTATION_PLAN.md` — components, data/backend scope, assumptions, and acceptance criteria.
- `replication/QA_REPORT.md` — commands, pass/fail results, viewport comparison, and known gaps.
- A checkpoint in the existing task system; follow the repository's actual checkpoint format.

## Terrackia product guardrails

When this skill is applied to Terrackia, Agenmotor, TERRY, or the Qwen Constructor UI:

- Use a clean, light interface: white or neutral surfaces, restrained blue accents, clear typography, and compact navigation.
- Do not introduce pyramid/obelisk imagery, a sci-fi control-room aesthetic, or decorative automation mascots.
- Keep the product roles distinct: **Qwen is the Constructor**, **Agenmotor is the bridge/runtime**, and **TERRY is the UI, agent, and advisor**.
- Preserve the main navigation labels: Dashboard, Agentes, Oportunidades, Productos, Tareas, Monetización, Finanzas, and Billetera CTRRA.
- Do not use the labels “Automaton”, “modo espera”, “no operativo”, or “Zero-Spend” in user-facing product UI.
- Keep payments, transfers, egresos, publishing, sales release, and risky integrations behind explicit human approval. The interface must never imply autonomous financial authority.
- Prefer reusing the existing React, Vite, and Lucide components before adding another UI framework or component library.
## Delivery and validation checklist

- Reuse the existing React/Vite/Lucide stack before adding a new component framework.
- Keep API keys, approval tokens, and runtime credentials on the local server; never put them in browser bundles or client-side storage.
- Build the affected UI package and run its local bridge tests before declaring the screen complete.
- If the app uses the shared root Tailwind/PostCSS config, include that app's HTML and source directories in the Tailwind `content` globs.
- Show approval-required states explicitly; never make a pending approval look like an executed task.
- Do not substitute mock health or task data for live status in a production-facing screen.
