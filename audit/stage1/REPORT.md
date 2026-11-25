# Etapa 1 - evidencia (20261125-0353)

- Repo: `https://github.com/terrackia-png/agenmotor-terrackia.git` · commit auditado `246360b793` en `main`
- Archivos versionados: 247 · de respaldo/basura: 14
- Node v22.23.4 · pnpm 10.28.1

| Chequeo | Resultado | Detalle |
|---|---|---|
| Punto de recuperación | **OK** | recovery/pre-replica-20261125-0353 |
| pnpm install | **OK** |  |
| typecheck | **12 errores** |  |
| tests | **FALLAN** | pasan None, fallan None, archivos que no cargan 0 |
| Herramientas financieras | **PRESENTES** | 139 en código, 42 en comentarios; 50 herramientas de riesgo declaradas |
| Referencia a Zero-Spend / límites | **HALLADA** | src/agent/policy-rules/financial.ts:4, src/agent/policy-rules/financial.ts:110, src/agent/policy-rules/financial.ts:139 |
| Flujo de aprobación en src/ | **HALLADO** | 54 en código, 2 solo en comentarios (heurístico, leer a mano); qwen_builder en repo: False |
| Replica Skill (vendor) | **OK** | 11 skills, commit 77c9436fb3, tests 57 |

## Errores de typecheck
Por archivo: `src/conway/inference.ts` (12)
Por código: TS1002 (6), TS1005 (5), TS1135 (1)

- src/conway/inference.ts:342 TS1002 Unterminated string literal.
- src/conway/inference.ts:343 TS1005 ',' expected.
- src/conway/inference.ts:343 TS1002 Unterminated string literal.
- src/conway/inference.ts:344 TS1005 ')' expected.
- src/conway/inference.ts:388 TS1002 Unterminated string literal.
- src/conway/inference.ts:389 TS1002 Unterminated string literal.
- src/conway/inference.ts:452 TS1002 Unterminated string literal.
- src/conway/inference.ts:454 TS1005 ',' expected.
- src/conway/inference.ts:454 TS1002 Unterminated string literal.
- src/conway/inference.ts:455 TS1005 ',' expected.
- src/conway/inference.ts:455 TS1005 ',' expected.
- src/conway/inference.ts:456 TS1135 Argument expression expected.

## Herramientas heredadas con riesgo (heurístico)
- `exec` categoría=vm riesgo=caution (src/agent/tools.ts:126)
- `write_file` categoría=vm riesgo=caution (src/agent/tools.ts:158)
- `expose_port` categoría=vm riesgo=caution (src/agent/tools.ts:222)
- `remove_port` categoría=vm riesgo=caution (src/agent/tools.ts:240)
- `check_credits` categoría=conway riesgo=safe (src/agent/tools.ts:259)
- `check_usdc_balance` categoría=conway riesgo=safe (src/agent/tools.ts:270)
- `topup_credits` categoría=financial riesgo=caution (src/agent/tools.ts:282)
- `create_sandbox` categoría=conway riesgo=caution (src/agent/tools.ts:339)
- `delete_sandbox` categoría=conway riesgo=dangerous (src/agent/tools.ts:370)
- `list_sandboxes` categoría=conway riesgo=safe (src/agent/tools.ts:389)
- `edit_own_file` categoría=self_mod riesgo=dangerous (src/agent/tools.ts:408)
- `revert_last_edit` categoría=self_mod riesgo=caution (src/agent/tools.ts:458)
- `reset_to_upstream` categoría=self_mod riesgo=dangerous (src/agent/tools.ts:498)
- `install_npm_package` categoría=self_mod riesgo=dangerous (src/agent/tools.ts:549)
- `review_upstream_changes` categoría=self_mod riesgo=caution (src/agent/tools.ts:588)
- `pull_upstream` categoría=self_mod riesgo=dangerous (src/agent/tools.ts:614)
- `modify_heartbeat` categoría=self_mod riesgo=caution (src/agent/tools.ts:678)
- `sleep` categoría=survival riesgo=caution (src/agent/tools.ts:738)
- `distress_signal` categoría=survival riesgo=dangerous (src/agent/tools.ts:823)
- `enter_low_compute` categoría=survival riesgo=caution (src/agent/tools.ts:859)
- `update_genesis_prompt` categoría=self_mod riesgo=dangerous (src/agent/tools.ts:881)
- `install_mcp_server` categoría=self_mod riesgo=dangerous (src/agent/tools.ts:943)
- `transfer_credits` categoría=financial riesgo=dangerous (src/agent/tools.ts:998)
- `install_skill` categoría=skills riesgo=dangerous (src/agent/tools.ts:1046)
- `create_skill` categoría=skills riesgo=dangerous (src/agent/tools.ts:1140)
- `remove_skill` categoría=skills riesgo=dangerous (src/agent/tools.ts:1170)
- `git_commit` categoría=git riesgo=caution (src/agent/tools.ts:1246)
- `git_push` categoría=git riesgo=caution (src/agent/tools.ts:1309)
- `git_branch` categoría=git riesgo=caution (src/agent/tools.ts:1336)
- `git_clone` categoría=git riesgo=caution (src/agent/tools.ts:1366)
- `register_erc8004` categoría=registry riesgo=dangerous (src/agent/tools.ts:1395)
- `update_agent_card` categoría=registry riesgo=caution (src/agent/tools.ts:1440)
- `give_feedback` categoría=registry riesgo=dangerous (src/agent/tools.ts:1489)
- `spawn_child` categoría=replication riesgo=dangerous (src/agent/tools.ts:1567)
- `fund_child` categoría=replication riesgo=dangerous (src/agent/tools.ts:1677)
- `start_child` categoría=replication riesgo=caution (src/agent/tools.ts:1801)
- `message_child` categoría=replication riesgo=caution (src/agent/tools.ts:1855)
- `prune_dead_children` categoría=replication riesgo=caution (src/agent/tools.ts:1919)
- `send_message` categoría=conway riesgo=caution (src/agent/tools.ts:1952)
- `list_models` categoría=conway riesgo=safe (src/agent/tools.ts:1996)

Coincidencias por categoría: financiera: 139; infraestructura paga: 48; identidad on-chain: 9; exposición de red: 6

## Reglas de política halladas
`authority.external_tool_restriction`, `authority.self_mod_from_external`, `command.forbidden_patterns`, `command.shell_injection`, `financial.inference_daily_cap`, `financial.minimum_reserve`, `financial.require_confirmation`, `financial.transfer_daily_cap`, `financial.transfer_hourly_cap`, `financial.transfer_max_single`, `financial.turn_transfer_limit`, `financial.x402_domain_allowlist`, `financial.x402_max_single`, `path.protected_files`, `path.read_sensitive`, `path.traversal_detection`, `rate.genesis_prompt_daily`, `rate.self_mod_hourly`, `rate.spawn_daily`, `validate.address_format`, `validate.cron_expression`, `validate.git_hash`, `validate.package_name`, `validate.port_range`, `validate.skill_name`

## Respaldo/basura en el repo (primeros 20)
- src/agent/loop.ts.before_no_topup.bak
- src/agent/loop.ts.pre_remove_20261016_015141.bak
- src/agent/tools.ts.backup_20261016_012147
- src/agent/tools.ts.backup_automl_20261104_041727
- src/agent/tools.ts.before_block_topup_20261016_015654.bak
- src/agent/tools.ts.before_guard_fix_20261016_012536.bak
- src/agent/tools.ts.safety_backup_20261016_012356.bak
- src/heartbeat/tasks.ts.before_no_topup.bak
- src/heartbeat/tasks.ts.pre_remove_20261016_015141.bak
- src/index.ts.before_no_topup.bak
- src/index.ts.pre_remove_20261016_015141.bak
- src/orchestration/local-worker.ts.backup_20261104_033321
- src/replication/spawn-optimizer.ts.bak
- src/types.ts.bak

> Las búsquedas son estáticas y heurísticas: señalan dónde mirar, no prueban comportamiento. Los logs completos están en `audit/stage1/logs/`.
