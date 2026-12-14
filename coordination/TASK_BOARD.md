# Terrackia — Tablero de tareas

Estados permitidos: **PENDIENTE**, **EN CURSO**, **EN REVISIÓN**, **BLOQUEADO**, **HECHO (VERIFICADO)**, **FALLIDO**. Para HECHO se requiere enlace/ruta y evidencia concreta.

| ID | Tarea | Responsable | Estado | Dependencia | Evidencia / salida |
|---|---|---|---|---|---|
| COORD-001 | Auditar estado remoto: main, ramas, PR y documentos relevantes, solo lectura | ChatGPT | EN CURSO | Acceso GitHub | Informe en `reports/` |
| COORD-002 | Auditar estado local: rama, diferencias con remoto, archivos modificados/no rastreados, componentes y pruebas seguras; solo lectura | Claude Code | EN REVISIÓN | Acceso PC/repositorio | [`reports/2026-12-14-claude-code-auditoria-local.md`](reports/2026-12-14-claude-code-auditoria-local.md): typecheck FALLIDO (12 errores conocidos en `src/conway/inference.ts`); vitest 7/8 archivos (220 tests) pasan, `data-layer` FALLIDO (worker cae); 12 commits solo locales en `Documents/GitHub/agenmotor-terrackia` |
| COORD-003 | Auditar arquitectura y riesgos de forma independiente | Claude Web | PENDIENTE | Recibir documentos/informes | Informe en `reports/` |
| COORD-004 | Inspeccionar interfaz visible y distinguir funcionalidad real de elementos visuales | Gemini | PENDIENTE | Acceso a página | Informe en `reports/` |
| COORD-005 | Especificar ciclo de razonamiento PERCEIVE → PLAN → DELEGATE → MONITOR → EVALUATE → RESPOND para TERRY | Qwen (a través de TERRY) | PENDIENTE | Contexto y contrato de TERRY | Diseño en `qwen/` |
| COORD-006 | Consolidar E0 y proponer una única secuencia de implementación | ChatGPT | BLOQUEADO | COORD-001 y COORD-002 | Actualización del plan maestro |

## Reglas
- No marcar HECHO por haber redactado un plan o generado código; exigir evidencia.
- No cambiar responsable/alcance sin registrar la decisión.
- No realizar trabajo fuera del alcance asignado.
- Si no se puede acceder a este tablero, informar el bloqueo; no inventar sincronización.
- Antes de editar, sincronizar la rama y revisar cambios ajenos para evitar sobrescrituras.
