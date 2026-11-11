# Terry — Terry-class personal AI system

Status: expanded product vision and implementation contract. "Terry-class" means a broad, integrated, natural-language computer and environment operator inspired by the fictional assistant in Iron Man. It is a target, not a claim that current software can reproduce fictional omniscience, perfect prediction, holography, robotics, or armor control.

## Core identity

Terry is the user's persistent executive AI and primary interface to Terrackia and the user's authorized digital environment. Terry understands a goal, plans the work, selects tools and specialist agents, executes permitted actions, observes results, detects failure, retries safely, and reports what happened. It is not merely a chatbot and not merely a commercial multi-agent manager.

Terry has two complementary command domains:
1. Personal operations: information, computer, files, applications, development, research, system monitoring, and compatible connected devices.
2. Terrackia operations: agent workforce, product factory, quality, marketing preparation, sales operations, order reconciliation, fulfillment and customer success.

The same Terry identity, memory, task ledger, permissions, and audit history should span both domains.

## Terry capability capability catalogue

### A. Natural interaction and intelligence
- Natural voice conversation, streaming spoken responses, interruption/barge-in, push-to-talk and optional wake word.
- Text interface remains available when audio is unavailable.
- Contextual memory of user-approved projects, instructions, decisions, and task history, with review and correction.
- Multi-step planning, decomposition, prioritization, delegation, progress monitoring and recovery.
- Web research with source citations, cross-checking and clear uncertainty.
- Multimodal understanding of user-provided images, documents, audio, video and (when explicitly enabled) live camera/screen input.
- Proactive briefings and alerts only for configured priorities; do not spam or fabricate monitoring.

### B. Computer and workstation operator
- Inspect system status, processes, storage, memory, CPU/GPU, battery, network and logs.
- Open and control approved Windows applications, browser tabs, windows, clipboard, keyboard/mouse workflows and settings through scoped tools.
- Read, create, edit, organize and search files within authorized workspaces.
- Develop, test, debug, build and version software; interact with Git and GitHub using least-privilege access.
- Run long jobs in a supervised background service with durable task state, cancellation, restart recovery and logs.
- Capture screenshots and analyze the visible screen only after the user enables the relevant permission.
- Destructive actions (delete, overwrite, shutdown, install, privilege changes, credential changes) require a preview and explicit approval.

### C. Research, design and engineering laboratory
- Research technical subjects, compare designs, calculate, model and simulate scenarios.
- Create software, prototypes, diagrams, images, documents and 3D assets using connected local tools.
- Run test benches, collect measurements, compare output against requirements and report defects.
- Maintain source provenance, reproducible steps, versioned artifacts and QA evidence.
- Never claim physical-world testing or measurements that were not actually performed.

### D. Connected environment and devices
- Optional integrations for compatible smart-home controllers, lighting, climate, cameras, sensors, media and local network devices.
- Read-only monitoring first; allowlisted control actions only after pairing, authentication and explicit configuration.
- Device status, telemetry, alerts, automation routines and safe fallback behavior.
- Camera/microphone access must be visible, permissioned, scoped and easy to disable.
- Physical devices, robotics, drones, vehicles, weapons, medical equipment and any safety-critical control are outside default autonomy. They require dedicated hardware, domain-specific safeguards, and explicit per-action authorization; some actions should remain unavailable.

### E. Security and reliability operator
- Monitor local security events, application health, service status, resource anomalies and approved audit sources.
- Detect suspicious behavior, preserve relevant evidence and alert the user.
- Enforce least privilege, workspace boundaries, secret redaction, signed/validated requests, one-use approvals and immutable audit records.
- No autonomous retaliation, offensive intrusion, credential harvesting, disabling security controls or destructive remediation.
- Isolate a suspected process or revoke a session only if the user has explicitly configured that response policy; otherwise alert and request approval.

### F. Terrackia commercial director
- Terry directs the complete agent factory: market research, opportunity selection, product strategy, content and asset production, originality review, QA, offer preparation, launch approval, sales reconciliation, fulfillment and post-sale improvement.
- Terry owns the plan, dependencies, stage gates, worker assignments, quality standards and business reporting.
- Workers have narrow roles, bounded tools, explicit outputs and independent acceptance criteria.
- No product is considered complete without versioned artifacts and evidence; no sale is considered real without authenticated provider evidence.

## Runtime architecture

- **Terry Core:** persistent identity, intent understanding, planner, policy engine, task graph, memory interface and reporting.
- **Local inference:** Qwen through the configured OpenAI-compatible llama.cpp endpoint; the provider configuration must have one source of truth. No silent cloud/Conway fallback.
- **Agenmotor execution:** tool registry, ReAct/task loop, specialist workers, orchestration, queues, retries, cancellation and durable state.
- **TerryBridge / Terry Bridge:** authenticated loopback API for voice/UI and desktop interaction; no unauthenticated network binding. Migrate legacy naming without breaking approval semantics.
- **Multimodal layer:** speech-to-text, text-to-speech, screenshot/image understanding, optional camera/video and image/3D generation through explicitly configured local or approved tools.
- **Desktop HUD:** live status, listening/speaking state, task board, agent activity, approvals, alerts, system telemetry, artifacts and audit timeline. The UI is a control surface, not a substitute for real backend behavior.
- **Device adapters:** optional, individually paired connectors with capability declarations and policy enforcement.
- **Terrackia business services:** product catalog, artifact store, QA, campaign drafts, sales events, transactions, access entitlements, delivery outbox, support and analytics.

## Permission model

Three action classes:
1. **Read / observe:** status, search, logs, files explicitly in approved workspaces, and configured device telemetry.
2. **Reversible local work:** create drafts, edit project files, run tests/builds in the sandbox, create internal assets and assign local agent tasks. Respect workspace boundaries and keep backups/version history.
3. **External or high-impact actions:** publishing, sending messages, production checkout activation, connecting accounts, purchases, payments, refunds, transfers, withdrawals, wallet/crypto movement, deletion outside workspace, system security changes and physical-device actuation. These require a human approval describing the exact action, target, scope and consequence. Approval tokens are one-use, short-lived and bound to the action. A general instruction such as "do everything" does not authorize every future high-impact action.

Terry may autonomously complete all permitted internal steps and prepare approval packages, but must not bypass the policy engine. Zero-Spend remains active: no new paid service, subscription, cloud deployment or purchase without explicit approval.

## Proactive operation
- Run as a lightweight supervised background service, not an unattended unrestricted shell.
- Maintain a durable queue, heartbeat, health checks, structured logs, task deadlines and restart recovery.
- Proactively continue eligible tasks from the approved backlog; pause on missing credentials, ambiguous scope, policy blocks, failed quality gates or external approvals.
- Provide concise briefings with completed work, evidence, current tasks, blockers, resource use and next actions.
- Support user interruption, cancellation, pause, safe mode and shutdown.

## Phased acceptance roadmap

### Phase 1 — reliable core
- One canonical Qwen configuration used by Terry, orchestrator and workers.
- Authenticated loopback bridge; text command and response; durable task state.
- Scoped tools for read/write workspace, command execution, browser/search and GitHub.
- Approval preview, one-use token, audit log, cancel/restart recovery.
- Tests proving no unintended cloud fallback or policy bypass.

### Phase 2 — voice and desktop operator
- Push-to-talk, speech recognition, spoken output, streaming and interruption.
- Optional wake word after privacy and false-activation testing.
- Desktop HUD, process/system telemetry, approved app/window control and screenshot analysis.
- Background service with safe startup/shutdown and diagnostics.

### Phase 3 — research and creative lab
- Web research with citations; document/image/audio/video understanding.
- Local asset generation, software prototyping, test automation and artifact management.
- Repeatable engineering workflows and evidence-backed QA.

### Phase 4 — Terrackia autonomous factory
- Role-based specialist agents and task graph.
- Product pipeline with independent QA and originality evidence.
- Campaign and listing drafts with human publication approval.
- Hotmart authenticated inbound event processing, idempotent order reconciliation, approved fulfillment and post-sale workflow.
- Business metrics and margin reporting.

### Phase 5 — connected environment
- Optional smart-home/device integrations, paired one at a time.
- Read-only telemetry first, then allowlisted reversible actions.
- Explicit per-device safety and failure policies.


## Spanish Terry capability voice identity

Terry's default spoken voice should evoke the *style* of the fictional assistant without copying a protected voice performance or pretending to be the film character:
- Spanish-language male-presenting voice, low-to-mid-low register, warm, composed, polished and confident.
- Refined, precise diction; measured pace; subtle British-inspired restraint in delivery, while speaking idiomatic, natural Spanish. Do not force a British accent onto Spanish phonetics.
- Neutral Latin American Spanish as the default pronunciation, with natural Argentine comprehension and vocabulary when speaking with the user.
- Emotionally controlled and understated; never cartoonish, metallic, exaggerated, or an ordinary GPS/navigation voice.
- Context-aware delivery: concise confirmations for commands, calm alerts for risks, detailed explanations on request, and short progress updates during long tasks.
- Full-duplex interaction where supported: speech recognition, streaming speech synthesis, interruption/barge-in, echo cancellation, voice activity detection and optional push-to-talk. Wake-word activation is opt-in and must have a visible microphone/privacy indicator.
- Voice is a configurable layer: retain text fallback, allow mute/voice selection, and never imply that Terry heard audio when the microphone was not enabled.

Implementation requirements:
1. Add a voice provider abstraction so local/offline speech-to-text and text-to-speech can be configured first, with external providers only when explicitly enabled.
2. Evaluate Spanish voices using native-speaker listening tests for intelligibility, naturalness, latency, pronunciation, and long-session fatigue. Do not select by demo quality alone.
3. Support streaming output and interruption; queue short status messages so they do not talk over the user.
4. Keep voice generation separate from the language model. Qwen remains the reasoning model; STT/TTS are dedicated replaceable services.
5. Do not claim the film actor's exact voice or clone a real actor. Target the broad vocal qualities above.
6. Acceptance test: user gives a multi-step instruction in Spanish by voice; Terry transcribes accurately, confirms only ambiguous/high-impact details, executes permitted work, speaks concise progress, can be interrupted, and reads the final result naturally in Spanish.

## Definition of Terry-class success

A controlled end-to-end demonstration must show Terry receiving a natural-language goal, clarifying only truly missing essentials, planning tasks, researching with citations, delegating to multiple workers, creating a real artifact, running independent QA, correcting a detected defect, operating approved local tools, presenting an external-action approval, executing only after approval, recovering after restart, and producing an auditable report.

The project must label each capability as implemented, partially implemented, planned, or unavailable, backed by tests or runtime evidence. Never describe a planned capability as working.
