# Integración TERRY ↔ Agenmotor ↔ Workers ↔ Qwen: auditoría (2026-12-07)

Alcance: rama de consolidación `#8 → #28 → #29 → #30` más parches de endurecimiento.
Evidencia reproducible: `node scripts/validate-ci.mjs` (escribe `artifacts/ci-evidence.json`) y `node scripts/e2e/local-slice.mjs` (escribe `artifacts/e2e-evidence.json`).

## Verificado con ejecución real
- Flujo TERRY → relay → conector → gateway → `awaiting_approval` → aprobación humana (ámbito `approval`) → **Orchestrator real** → LocalWorkerPool → resultado persistido → lectura por TERRY. Solo el modelo es simulado.
- `kill -9` a mitad de tarea, reinicio y recuperación (`recoverOrphanedTasks`), y una segunda tarea sobre el mismo objetivo.
- El `approvalToken` y las credenciales locales no cruzan el relay en ninguno de los frames.

## Defectos hallados con el Orchestrator real (no visibles con la simulación)
1. **Worker local muerto reutilizado como "idle"**: tras un reinicio (o al terminar un worker, que es de un solo uso) la fila de `children` seguía `running`; `matchTaskToAgent` le asignaba la tarea, el tick siguiente la detectaba como huérfana y la reiniciaba, en bucle, sin ejecutarla. Corregido: solo se reutilizan direcciones `local://` que `isWorkerAlive` confirma.
2. **`isWorkerAlive` siempre `true` para la dirección del proceso padre**: una tarea auto-asignada al padre que nunca se procesa quedaba colgada en un proceso vivo. Corregido en el orquestador: pasado `timeout + gracia` (300 s + 60 s) se reencola. Los workers locales no se tocan (tienen su propio timeout).

## Qwen (auditoría de lectura; no integrado en esta rama)
- La rama de este stack (#30) **no contiene** `src/builder`. El constructor Qwen remoto vive en #23/#27 y su fusión con el stack tiene conflictos en ~23 archivos (gateway, bridge, loop, orquestador, index…). No se fusionó.
- En #27 los 15 tests del constructor pasan en su propia rama (aprobación, cola, ownership, seguridad del executor).
- **Aprobación por tarea, no por escritura**: `write_file` del executor escribe en el workspace sin aprobación individual; la barrera es la aprobación humana de la tarea TERRY (cuando `executionScope` no es `local_analysis`/`local_read`), más confinamiento de ruta, bloqueo de symlinks, archivos protegidos, límite de 100 KB y 20 escrituras/hora. Si se exige aprobación por cada escritura, falta implementarlo.
- `request_approval` pausa la tarea, pero el ciclo aprobar → reanudar de ese camino debe probarse con el gateway endurecido (las ramas divergen en `gateway.ts`/`terry-bridge.ts`).
- **Contradicción de definición**: `TERRACKIA_LOCAL_ONLY=true` y un Qwen remoto en HTTPS público (`QWEN_REMOTE_BASE_URL`, que además prohíbe loopback). Hay que fijar por escrito qué significa "local-only".
- No verificado con un modelo Qwen real.

## GitHub Actions (`steps: []`, `logs_url: null`, `BlobNotFound`)
- Datos obtenidos: 8 check runs en #8 (runs 47421450085 y 47421458882), todos `failure` en 1–3 s, entre 20:43:18Z y 20:43:24Z del 2026-12-04, incluido `runner-smoke`.
- **Causa no determinada**: la herramienta de check runs no expone las annotations y la API directa requiere credenciales que esta sesión no tiene. Hace falta leer el aviso del job o `gh api repos/terrackia-png/agenmotor-terrackia/check-runs/145350778721/annotations`. No se relanzó ningún run.

## Pendiente fuera de esta sesión
Deploy real en Cloudflare, prueba en Windows, Qwen real (local o Kaggle) y el diagnóstico de Actions.

## Segunda ronda de endurecimiento (misma fecha)
- **Lectura acotada del stream (conector)**: `readBoundedBody` corta y cancela el stream al superar 700 000 bytes (o si `content-length` ya lo excede) en lugar de acumularlo entero antes de comprobar el tamaño. Tests: un stream "infinito" no se consume (se leyeron < 20 chunks).
- **Recuperación sin reencolar trabajos activos**: `src/runtime/lease.ts` mantiene un lease de un solo escritor en la tabla `kv` (pid vivo + heartbeat de 10 s, caduca a los 30 s). El arranque solo ejecuta `recoverOrphanedTasks` si obtiene el lease; si otro runtime vivo lo tiene, no toca nada y lo registra como error. Tras un `kill -9` el pid está muerto y el lease se toma.
- **TLS real en el E2E**: se eliminó `NODE_TLS_REJECT_UNAUTHORIZED=0`; el runtime confía en el certificado del relay solo vía `NODE_EXTRA_CA_CERTS`. Un paso negativo comprueba que **sin** esa confianza el conector no se conecta. Alcance: certificado autofirmado local con SAN `IP:127.0.0.1`, no la cadena de Cloudflare.
- **Defecto hallado por ese paso negativo**: con un handshake fallido (certificado no confiable) el manejador `error` del conector llamaba a `ws.close()`, que volvía a disparar `error`: recursión hasta `RangeError: Maximum call stack size exceeded` y caída del proceso. Corregido con un guard idempotente y un test de regresión (falla con el código anterior).
- **Observación (corregida en la ronda 3; ver `QWEN_ROLES_AND_APPROVAL_BOUNDARY.md` §4)**: una meta activa sin tareas hace que el Orchestrator cree y ejecute una tarea derivada de la propia meta, sin pasar por `awaiting_approval` de TERRY. La aprobación humana de TERRY cubre solo las tareas enviadas por TERRY; las herramientas de los workers siguen pasando por `authorizeToolAction`. Decidir si las tareas derivadas de metas también deben quedar en `awaiting_approval`.

## Tercera ronda (cierre)
- **Lease con fencing** (`owner` + `epoch`): un runtime congelado y superado ya no puede refrescar ni operar al reanudarse; el segundo runtime vivo se rechaza y el proceso sale. Antes, un runtime pausado más de 30 s perdía el lease pero seguía ejecutando (solo se registraba un error).
- **`readBoundedBody`**: un único buffer acotado (antes: `chunks[]` + un segundo `Uint8Array` concatenado). Test de regresión con un productor que reutiliza su buffer (el código anterior devolvía bytes corruptos).
- **Tareas derivadas de metas** → `awaiting_approval` en modo local (`requireApprovalForDerivedTasks`); `reissueApprovalToken` emite el primer token para esas tareas.
