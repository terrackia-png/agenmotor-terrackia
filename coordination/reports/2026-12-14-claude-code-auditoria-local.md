# COORD-002 — Auditoría local (Claude Code)

- **Autor / herramienta:** Claude Code (Opus 5.5), en la PC de la responsable (Windows 11, Node v24.21.0, pnpm 10.28.1, git 2.56).
- **Fecha:** 2026-12-14.
- **Tarea:** COORD-002 del tablero.
- **Modo:** solo lectura sobre el código. Las únicas escrituras de esta tarea son este informe y la fila COORD-002 del tablero, hechas en un worktree aparte (`C:\terrackia\coord-hub`) de la rama `docs/terrackia-coordination-hub`.

## 1. Alcance y fuentes

- **Clones de `terrackia-png/agenmotor-terrackia` encontrados en la PC:** `C:\Users\rozal\agenmotor-terrackia`, `C:\Users\rozal\Documents\GitHub\*`, `C:\Users\rozal\Desktop\{agenmotor-terrackia,Terrackia-Codigo}`, `C:\Agenmotor\*` y el worktree `C:\terrackia-runner\repo`.
- **Remoto consultado:** `git fetch origin` del 2026-12-14.
  - `origin/main` = `246360b` (2026-11-23).
  - `origin/canon/e1-identidad` = `b7cdd27`.
  - `origin/feat/terrackia-hardened-stack-20261207` (línea A) = `8790be0`.
- **Pruebas:** se ejecutaron solo en el clon de trabajo `C:\Users\rozal\agenmotor-terrackia`, rama `canon/e1-identidad`, cuyo `src/` es idéntico al de `main`.
- **No se leyeron** archivos `.env`, credenciales, bases de datos ni el contenido de los archivos no rastreados (solo sus nombres).

## 2. Acciones ejecutadas y no ejecutadas

| Acción | Estado |
|---|---|
| `git fetch origin`; `git status`, `git log`, `git worktree list` y `git stash list` en cada clon | Ejecutado |
| Comparar los commits locales con los del remoto (`rev-list --branches --not --remotes`, más verificación de objetos en el clon principal) | Ejecutado |
| `pnpm run typecheck` | Ejecutado |
| `vitest run` sobre 8 archivos de prueba seleccionados (abajo) | Ejecutado |
| `pnpm test` completo | **No ejecutado**: se sabe que se cuelga (worker de vitest). Se priorizó un subconjunto acotado |
| `scripts/validate-ci.mjs`, `local-slice.mjs`, E2E, Qwen real, `llama-server` | **No ejecutado**: fuera de alcance (solo lectura, sin levantar servicios) |
| Pruebas en la línea A o en otros clones | **No ejecutado**: habría que instalar dependencias o tocar árboles con archivos no rastreados |
| Cambios de código, merge, push a ramas de código, `main` | No ejecutado (prohibido por la tarea) |

## 3. Hallazgos

### 3.1 Clon de trabajo — VERIFICADO
`C:\Users\rozal\agenmotor-terrackia`:
- rama `canon/e1-identidad` en `b7cdd27`, igual a `origin/canon/e1-identidad` (0 atrás / 0 adelante);
- sin archivos modificados ni sin rastrear;
- sin commits locales ausentes del remoto.

### 3.2 Trabajo que existe solo en esta PC — VERIFICADO (riesgo alto de pérdida)
El repositorio `C:\Users\rozal\Documents\GitHub\agenmotor-terrackia` comparte su base de objetos con 4 worktrees:
- `C:\terrackia-runner\repo` en `qwen/work`;
- `agenmotor-qwen-builder-runtime`;
- `agenmotor-qwen-constructor-runtime`;
- `agenmotor-qwen-pr10`.

Ese repositorio tiene **12 commits que no están en ningún ref remoto** (verificado contra el `git fetch` del 2026-12-14):

| Rama local | Commits locales | Contenido (asunto de los commits) |
|---|---|---|
| `feat/terrackia-hardened-stack-20261207` (HEAD `b02e484`, 08–10/12) | 10 por encima de `origin` (`8790be0`) | `515cd21` "fix(orchestration): honour task_done and reopen completed goals on TERRY approval; add real-Qwen E2E", `9a042f2` (loopback model server, modo stub), `aa27d9d` / `c493fe0` / `e8914fc` (`AUTONOMY_MODE`, registro central de políticas, compuerta humana por acción), `c88f533` (multi-objetivo), `599ca95` (E2E autónomo), `3694b95` (fallback local de inferencia con health probe), `b757e72` (`test:security` y `test:financial` en Windows), `b02e484` (arreglo de codificación) |
| `backup/wip-recuperacion-20261125`, `fix/qwen-constructor-dev-api-windows-20261117`, `pre-integracion-20261207` | 1 (el mismo `97aaf78`, 25/11) | "WIP: respaldo de trabajo sin guardar" |
| `qwen-runtime-setup` | 1 (`34a46cd`, 14/11) | "docs: integrate autonomous Qwen builder mission into main dev branch" |

- **Stash:** 3 entradas (14 y 15/11): "respaldo-local-antes-de-lanzar-qwen", "Respaldo antes de integrar Qwen" y "Auto-stash … antes de unificar".
- **No rastreados** (solo nombres): `apps/qwen-constructor/`, `apps/terrackia-base44/`, `data/` y `scripts/start-terrackia.ps1.bak-20261117-135449`.
- **Inferencia (no verificada):** los 10 commits de la línea A parecen la continuación más reciente del trabajo de runtime (E2E con Qwen real, autonomía). Ningún documento del remoto los menciona.

### 3.3 Otros clones — VERIFICADO
Ninguno de estos tiene commits ausentes del remoto. El "atrás N" se calcula contra referencias locales que pueden no estar actualizadas.

| Ruta | Rama / HEAD | Estado |
|---|---|---|
| `Documents\GitHub\agenmotor-terrackia-qwen-verificado` | `fix/node24-sqlite-lifecycle-qwen-startup` `5db33df` (14/11) | Limpio |
| `Desktop\agenmotor-terrackia` | `integracion-zip-noviembre` `5c545c3` (11/11) | 1 no rastreado (`package-lock.json`) |
| `Desktop\Terrackia-Codigo` | `integracion-zip-noviembre` `5428114` (10/11) | **1 archivo modificado sin commit** (`src/orchestration/jarvis-http-server.ts`), 1 no rastreado (`.terry/`) y 1 stash |
| `C:\Agenmotor\agenmotor` | `fix/terry-worker-e2e-20261128` `0dfa94f` | Limpio; 3 stash |
| `C:\Agenmotor\pr8-validation` | detached `37353ac` | Limpio |
| `C:\Agenmotor\qwen-local-integration` | `qwen-local-integration` `d3ea27e` (08/11) | Limpio |

### 3.4 Tareas programadas — VERIFICADO
- La única tarea de Terrackia es `Terrackia-E2`, **deshabilitada**. Corre `C:\terrackia\correr-etapa.ps1 -Etapa E2 -RamaAnterior canon/e1-identidad` cada hora, solo si E1 está fusionada en `main`.
- La tarea `Terrackia-E0`, que existía el 12/12, ya no aparece.
- No hay ninguna tarea local que escriba en `origin/seguimiento/terrackia-diario`. El proceso que empuja esa rama no está en esta PC (PENDIENTE de identificar).

### 3.5 Pruebas — ejecutadas en el clon de trabajo (`src/` = `main`)

| Prueba | Comando | Resultado | Estado |
|---|---|---|---|
| Typecheck | `pnpm run typecheck` (`tsc --noEmit`) | rc 2; **12 errores, todos en `src/conway/inference.ts`** ("Unterminated string literal"), por los dos `.join("…")` partidos en las líneas 342–343 y 452–454 que introdujo el commit `048477e` (20/11) | FALLIDO (conocido) |
| Subconjunto de vitest | `npx vitest run` sobre `data-layer`, `database-transactions`, `policy-engine`, `financial`, `authority-rules`, `inference/provider-registry`, `orchestration/task-graph` y `orchestration/orchestrator` | **7 de 8 archivos pasan (220 tests):** `provider-registry` 31, `orchestrator` 26, `task-graph` 61, `financial` 23, `policy-engine` 26, `database-transactions` 17 y `authority-rules` 36. **`data-layer` no termina: "Error: Worker exited unexpectedly"** (tinypool). Los "JSON parse failed" del log son de casos que prueban JSON inválido | 7 VERIFICADO / 1 FALLIDO |

- **Inferencia (no verificada):** la caída del worker en `data-layer` podría venir del módulo nativo `better-sqlite3` con Node v24 en Windows. La línea A trae `8790be0` "fix(windows): upgrade better-sqlite3 to 13.2.0, …".
- **Logs:** `C:\terrackia\logs\COORD-002-typecheck.log` y `C:\terrackia\logs\COORD-002-vitest.log`, guardados en la PC y no versionados.

### 3.6 Estado de etapas y ramas relevantes — VERIFICADO (git) / REPORTADO
- **E1** (`canon/e1-identidad`, PR #31): no está fusionada. `main` sigue en `246360b` y el PR está abierto, en borrador.
- **PR #32** (`chore/agenmotor-identity-provenance-20261214`): se apoya en la línea A, no en `main`.
- **Simulación `git merge-tree`** de `origin/main` con la línea A, del 2026-12-14: 0 conflictos de texto. El resultado conserva el `inference.ts` roto de `main`, porque la línea A nunca tocó ese archivo.

## 4. Riesgos
1. **Pérdida de trabajo (alto).** Hay 12 commits, 3 stash y directorios no rastreados que existen solo en `Documents\GitHub\agenmotor-terrackia`. Si se pierde la PC o se borra el clon, se pierden. Incluyen el E2E con Qwen real y el modo autónomo.
2. **Divergencia entre la línea A remota y la local.** Cualquier plan que integre `origin/feat/terrackia-hardened-stack-20261207` deja afuera esos 10 commits.
3. **Clones dispersos.** Hay 11 árboles de trabajo, con nombres que sugieren líneas abandonadas (constructor Qwen, JARVIS). Es fácil trabajar sobre el equivocado.
4. **La base no compila.** `typecheck` falla en `main` y la suite completa no termina en Windows con Node 24.
5. **Un cambio local sin commit** en `Desktop\Terrackia-Codigo` (`jarvis-http-server.ts`).

## 5. Siguiente paso recomendado
Todos son decisiones de la responsable; esta tarea no los ejecuta.
1. **Decidir si se respaldan los 10 commits locales de la línea A** (y los WIP) empujándolos a una rama nueva de respaldo, por ejemplo `backup/hardened-stack-local-20261210`, sin tocar la rama remota existente. Requiere aprobación.
2. **Antes de E2,** decidir qué línea A se integra: la remota (`8790be0`) o la local (`b02e484`).
3. **Consolidar con COORD-001** (estado remoto) en COORD-006.
4. **Decidir qué clones archivar.** Antes hay que verificar que no tengan trabajo único: hoy solo lo tiene el repositorio de `Documents\GitHub\agenmotor-terrackia`.
