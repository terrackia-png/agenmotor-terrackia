# Terrackia — Trabajo en proceso

**Última actualización:** 2026-11-21  
**Rama de seguimiento:** `seguimiento/terrackia-diario`  
**Rama de código observada:** `fix/qwen-constructor-dev-api-windows-20261117`

## Objetivo activo

Conectar TERRY y Agenmotor a Qwen ejecutado en Kaggle sobre las dos Tesla T4, con almacenamiento persistente de modelo, llama.cpp, binarios, configuración y checkpoints. Evitar depender del servidor local de Windows y minimizar el trabajo manual de cada sesión.

## Próximas tareas, en orden

1. **Preservar el estado local:** revisar y respaldar los cambios sin commit que ya existen. No ejecutar `git reset`, `git clean`, checkout destructivo ni sobrescribir archivos.
2. **Recuperar la configuración de Kaggle:** localizar el notebook, dataset/input, secrets y almacenamiento persistente que ya se hayan creado. No asumir que Drive o GitHub contienen el modelo hasta comprobarlo.
3. **Verificar las dos Tesla T4:** detectar ambas GPUs, memoria disponible y entorno CUDA.
4. **Reutilizar artefactos:** comprobar si el modelo GGUF, llama.cpp y binarios CUDA ya están almacenados; descargar o compilar únicamente lo que falte.
5. **Levantar API de Qwen:** iniciar el servidor en Kaggle y comprobar `/health`, `/v1/models` y una petición real de chat.
6. **Conectar Agenmotor:** configurar el endpoint remoto sin introducir tokens ni secretos en Git. Verificar por separado agente principal, workers y orquestador.
7. **Restaurar el arranque de TERRY:** crear un inicio diario sencillo que compruebe disponibilidad del endpoint remoto y no intente arrancar el Qwen local por defecto.
8. **Prueba integral y auditoría:** documentar evidencia, errores y resultados. Mantener aprobaciones humanas y Zero-Spend.

## Bloqueos conocidos

- El script local `scripts/start-terrackia.ps1` todavía apunta a `C:\llama.cpp\...` y `127.0.0.1:8080`; no está demostrado que use Kaggle.
- Hay un error HTTP 500 histórico en `.terry\qwen.log` del 2026-11-12.
- No se identificó todavía la ubicación del notebook/dataset de Kaggle.
- El acceso directo anterior de inicio automático estaba roto; fue desactivado para evitar un arranque fallido.

## Criterio de cierre

Una tarea solo pasa a **TRABAJO REALIZADO** cuando exista evidencia reproducible. Cada verificación se etiqueta **VERIFICADO**, **BLOQUEADO** o **NO PROBADO**. No declarar conexión ni uso real de Qwen basándose únicamente en configuración o archivos presentes.

## Registro diario

Agregar una entrada fechada al final de este documento con:
- cambios y archivos afectados;
- comandos/pruebas ejecutados y resultado;
- evidencia (logs, commit o enlace);
- bloqueos y siguiente acción concreta;
- estado de protecciones y aprobaciones.

No incluir claves API, cookies, tokens, contraseñas, archivos `.env` ni datos privados.


## 2026-11-20 — Revisión diaria de integración Qwen/TERRACKIA

### TRABAJO EN PROCESO

- [VERIFICADO] La cadena de PR está apilada correctamente: PR #16 propone `fix/qwen-builder-windows-file-verification` sobre `feat/qwen-builder-runtime-boot-20261115`; PR #17 propone `fix/terry-approval-qwen-constructor-boundary` sobre la rama de PR #16. El merge-base coincide exactamente con el head del PR anterior en ambos tramos.
- [BLOQUEADO] PR #16 y PR #17 siguen `open` y `draft`, ambos `merged=false`. GitHub informa `mergeable=true` en los dos (sin conflicto reportado en esta consulta), pero no están integrados.
- [BLOQUEADO] CI de PR #16: ejecución [43686378977](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977), cinco jobs en `failure`; todos con `runner_id=0`, `runner_name=""`, `steps=[]`, duración aproximada de 1–2 segundos y sin logs recuperables. CI de PR #17: ejecución [43687670604](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604), intento 2; los cinco jobs también en `failure`, `runner_id=0`, cero pasos y sin logs. No se considera CI ejecutada ni aprobada.
- [VERIFICADO] En el código de la rama apilada, `src/index.ts` inicializa `QwenBuilderService` cuando `TERRACKIA_QWEN_BUILDER_ENABLED=true`, exige `TERRACKIA_LOCAL_ONLY=true`, comparte la conexión SQLite del runtime y ejecuta un ciclo independiente de polling.
- [VERIFICADO] La cola Qwen selecciona solo tareas `pending` con `execution_scope='local_write'` y dependencias completadas. El task graph proyecta `executionScope` en los metadatos; el orquestador filtra `local_write` cuando Qwen está activo y `LocalWorkerPool.spawn` rechaza el dispatch directo de esas tareas.
- [VERIFICADO] TERRY solicita aprobación para todo alcance distinto de `local_analysis` y `local_read`. Los tokens se generan aleatoriamente, se guardan como hash SHA-256 con vencimiento de cinco minutos, se comparan con `timingSafeEqual` y se consumen al aprobar; el rechazo deja la tarea en `blocked`. Las pruebas añadidas cubren aprobación de un solo uso, rechazo bloqueado y scopes `external`/`financial`.
- [VERIFICADO] La ruta del token es compartida por el arranque, el servidor HTTP de TERRY y el puente: `TERRY_TOKEN_FILE = AGENMOTOR_HOME/terry-secure-token`.
- [VERIFICADO] Zero-Spend agrega denegación para `transfer_credits`, `fund_child`, `x402_fetch`, `topup`, `create_payment` y `start_checkout`; en modo local-only el servidor HTTP bloquea métodos distintos de GET bajo `/v1/gateway/`, y `startCheckout` también rechaza ese modo. La prueba nueva ejercita explícitamente tres herramientas (`transfer_credits`, `fund_child`, `x402_fetch`); las otras tres están en la lista de código, pero no tienen caso individual en esa prueba.
- [BLOQUEADO] El objetivo documentado de Qwen en Kaggle/T4 no está demostrado por GitHub. El código revisado exige que `QWEN_BASE_URL` sea loopback en modo local-only; el script configura `http://127.0.0.1:8080/v1`, arranca `C:\\llama.cpp\\...\\llama-server.exe` y usa `-ngl 0`. Por tanto, esta versión no conecta por sí sola al túnel/API remota de Kaggle ni prueba las dos T4.
- [BLOQUEADO] La copia local reportada de `scripts/start-terrackia.ps1` continúa fallando en el parser: línea 278, columna 27 (cadena sin terminar), además de errores en cascada en líneas 109 y 287. El fragmento local 250–290 muestra que la instrucción de la línea 278 parece bien formada; aparecen caracteres acentuados con mojibake. La causa raíz sigue sin aislarse y no se modificó el archivo.
- [NO PROBADO] Build real de la consola/UI, funcionamiento en PC, prueba integral de agente principal/workers/orquestador/Qwen, disponibilidad de Kaggle, persistencia de artefactos y expiración/token cruzado en pruebas automatizadas.
- [NO PROBADO] El prompt de TERRY lo define como asesor/puente; sin embargo, el servidor HTTP también expone endpoints autenticados que crean borradores comerciales/marketing directamente. Son borradores locales y no publican, pero falta confirmar si esas escrituras deben pasar por el mismo flujo de aprobación de un solo uso.

### TRABAJO REALIZADO

- [VERIFICADO] Revisión de PR #16, PR #17, ramas, commits, comparación de ancestry, archivos de código relevantes, configuración de CI y los tres documentos de seguimiento. No se hizo merge, despliegue, ejecución local ni cambio de código de producto.
- [VERIFICADO] El destino de integración sigue siendo exclusivamente `feat/qwen-builder-runtime-boot-20261115`; no se abrió ni se propuso integración directa a `main`.

### Evidencia GitHub

- PR #16: https://github.com/terrackia-png/agenmotor-terrackia/pull/16 — head `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`, base `feat/qwen-builder-runtime-boot-20261115` en `b7b1a849892a14536f37d6f45526b8094cbbed16`; comparación: 16 commits ahead, 0 behind.
- PR #17: https://github.com/terrackia-png/agenmotor-terrackia/pull/17 — head `b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4`, base `fix/qwen-builder-windows-file-verification` en `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`; comparación: 17 commits ahead, 0 behind.
- CI PR #16: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977
- CI PR #17: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604

### Seguridad

- [VERIFICADO] En esta revisión no se tocaron secretos, credenciales, permisos, configuraciones administrativas, ramas de producto ni servicios externos. Solo se actualiza esta documentación de seguimiento.


## 2026-11-21 — Revisión diaria de PR #16/#17 y evidencia nueva

### TRABAJO EN PROCESO

- [VERIFICADO] Las cuatro ramas de la pila y seguimiento existen en GitHub. PR #16 mantiene head `fix/qwen-builder-windows-file-verification` en `be3057ea5c3ea43c0f90e5189dcd3f181c99e406` y base `feat/qwen-builder-runtime-boot-20261115` en `b7b1a849892a14536f37d6f45526b8094cbbed16`. La comparación confirma 16 commits ahead, 0 behind y merge-base igual a la base.
- [VERIFICADO] PR #17 mantiene head `fix/terry-approval-qwen-constructor-boundary` en `b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4` y base `fix/qwen-builder-windows-file-verification` en `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`. La comparación confirma 17 commits ahead, 0 behind y merge-base igual a la base.
- [BLOQUEADO] PR #16 y PR #17 continúan abiertos; no están integrados. Las comparaciones no muestran divergencia, pero la consulta actual no devolvió el campo `mergeable`; por tanto, no se certifica ausencia de conflictos.
- [BLOQUEADO] CI de PR #16: run [43686378977](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977), cinco jobs terminados en `failure`; todos devuelven `steps=[]` y `logs_url=null`. CI de PR #17: run [43687670604](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604), cinco jobs también en `failure`, con `steps=[]` y `logs_url=null`. Los estados combinados de ambos commits no devolvieron checks verdes. No se considera CI ejecutada ni aprobada. La respuesta actual de jobs no expone `runner_id`; el registro anterior del 20-11 documenta `runner_id=0`.
- [VERIFICADO] El script remoto de la rama PR #17 configura `TERRACKIA_QWEN_BUILDER_ENABLED=true`, workspace e instrucción; también activa `TERRACKIA_LOCAL_ONLY=true` y apunta a `http://127.0.0.1:8080/v1`.
- [VERIFICADO] `src/index.ts` inicializa `QwenBuilderService` sobre la misma SQLite de Agenmotor y lanza su ciclo independiente de polling. La cola selecciona solo tareas `pending` con `execution_scope='local_write'` y dependencias completadas.
- [VERIFICADO] El orquestador aplica `filterTasksOwnedByQwen` y el `LocalWorkerPool` rechaza dispatch directo de `local_write` cuando el constructor está habilitado.
- [VERIFICADO] `TerryBridge` exige aprobación para scopes distintos de `local_analysis` y `local_read`; genera token aleatorio, almacena hash y vencimiento de cinco minutos, compara con `timingSafeEqual`, consume el token al aprobar y deja `blocked` al rechazar. El script, el servidor TERRY y el puente usan `AGENMOTOR_HOME/terry-secure-token` mediante `TERRY_TOKEN_FILE`.
- [VERIFICADO] Zero-Spend incluye denegación de `transfer_credits`, `fund_child`, `x402_fetch`, `topup`, `create_payment` y `start_checkout`; el servidor HTTP bloquea métodos distintos de GET bajo `/v1/gateway/` en local-only y el runtime rechaza `startCheckout`.
- [BLOQUEADO] La prueba de Zero-Spend de `financial.test.ts` ejercita explícitamente solo `transfer_credits`, `x402_fetch` y `fund_child`. No hay casos individuales en esa prueba para `topup`, `create_payment` ni `start_checkout`.
- [BLOQUEADO] Se detectó una ruta de escritura fuera del flujo de aprobación: `terry-http-server.ts` expone POST autenticados para `/v1/research/flowkit-draft`, `/v1/commercial/product-drafts` y `/v1/commercial/campaign-drafts`; llaman directamente a los motores de producto/marketing. `createProductDraft` y `createCampaignDraft` persisten registros en SQLite. Estas rutas no pasan por `TerryBridge.submitTask` ni consumen token humano de un solo uso. La ruta de sales-page también genera contenido directamente. Debe protegerse este camino o definirse y documentarse una excepción explícita antes de afirmar que toda escritura local está aprobada.
- [BLOQUEADO] La evidencia aportada en esta conversación confirma que el archivo local `scripts/start-terrackia.ps1` falla al parsear: línea 278, columna 27 (cadena sin terminar), con errores en cascada en línea 109 (llave) y línea 287 (Catch/Finally). La instrucción visible en la línea 278 parece bien formada; varias cadenas anteriores aparecen con mojibake. La causa raíz no está aislada y no se modificó el script.
- [BLOQUEADO] El script remoto continúa configurado para `C:\\llama.cpp\\...`, loopback local y `-ngl 0`; el runtime local-only rechaza URLs Qwen no-loopback. Esta rama no demuestra conexión a Kaggle ni uso de dos Tesla T4.
- [NO PROBADO] Parseo del script en el PC, arranque de servicios, build real de UI, tarea integral con un mismo task ID desde interfaz/orquestador/worker/Qwen, expiración y token cruzado, pruebas negativas de las tres herramientas financieras faltantes y cobertura de aprobación de los endpoints comerciales.
- [VERIFICADO] También aparecen abiertos PR #18 (interfaz independiente Qwen Constructor, puente loopback en puerto 4179; su descripción declara tokens pendientes en memoria) y PR #19 (pool de proveedores de inferencia). Son líneas separadas, no forman parte de la pila #16/#17 y no se consideran integradas en el destino solicitado.

### TRABAJO REALIZADO

- [VERIFICADO] Revisión de estado de PR #16/#17, ramas, commits, comparación de ancestry, archivos modificados, workflows, jobs y pasos de CI.
- [VERIFICADO] Revisión estática de activación Qwen, propiedad de tareas, aprobación TERRY, ruta del token, reglas Zero-Spend, mutaciones del gateway y endpoints comerciales.
- [VERIFICADO] Lectura de `docs/TRABAJO_EN_PROCESO.md`, `docs/TRABAJO_REALIZADO.md` y `docs/REVISION_DIARIA_TEMPLATE.md`; contraste con la salida del parser local aportada en esta conversación.
- [VERIFICADO] No se hicieron merges, despliegues, cambios de código de producto, cambios en ramas de desarrollo, ejecución local, pruebas en Kaggle ni operaciones financieras/externas. Esta entrada documenta evidencia; no acredita ejecución.

### Evidencia GitHub

- PR #16: https://github.com/terrackia-png/agenmotor-terrackia/pull/16
- PR #17: https://github.com/terrackia-png/agenmotor-terrackia/pull/17
- Comparación PR #16: https://github.com/terrackia-png/agenmotor-terrackia/compare/feat/qwen-builder-runtime-boot-20261115...fix/qwen-builder-windows-file-verification
- Comparación PR #17: https://github.com/terrackia-png/agenmotor-terrackia/compare/fix/qwen-builder-windows-file-verification...fix/terry-approval-qwen-constructor-boundary
- CI PR #16: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977
- CI PR #17: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604


## 2026-11-22 — Revisión diaria: PR apilados y actividad del Qwen Runner en main

### TRABAJO EN PROCESO

- [VERIFICADO] PR #16 continúa abierto, en borrador y sin merge: head `fix/qwen-builder-windows-file-verification` = `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`; base `feat/qwen-builder-runtime-boot-20261115` = `b7b1a849892a14536f37d6f45526b8094cbbed16`. Comparación: 16 commits ahead, 0 behind; merge-base igual a la base.
- [VERIFICADO] PR #17 continúa abierto, en borrador y sin merge: head `fix/terry-approval-qwen-constructor-boundary` = `b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4`; base `fix/qwen-builder-windows-file-verification` = `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`. Comparación: 17 commits ahead, 0 behind; merge-base igual a la base. GitHub devuelve `mergeable=true` en ambos, pero siguen sin integrar.
- [BLOQUEADO] La CI no avanzó: PR #16 conserva run [43686378977](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977) y PR #17 conserva run [43687670604](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604), ambos `failure`. Los cinco jobs de cada run devuelven `steps=[]` y `logs_url=null`; los diez jobs fueron consultados individualmente y ninguno expone pasos ejecutados. Los estados combinados de ambos commits devuelven cero checks. No hay CI aprobada.
- [VERIFICADO] El workflow define typecheck, build, tests y security tests en Node 22/24; job Windows con parseo de PowerShell, typecheck y SQLite/task-ownership; build del frontend web, UI y puente; y security audit. La definición del workflow no equivale a ejecución.
- [VERIFICADO] Se detectó actividad adicional del Qwen Runner en la rama `main`: el commit [ac8d04c](https://github.com/terrackia-png/agenmotor-terrackia/commit/ac8d04c1b562ca79b85d66b1dff4d8cb583e81a5) es idéntico al HEAD de `main`. No pertenece a los heads de PR #16/#17 ni integra la rama destino solicitada. La comparación entre `feat/qwen-builder-runtime-boot-20261115` y ese commit de `main` da `diverged` (63 commits ahead y 434 behind); no usar `main` como destino ni intentar reconciliarla en esta revisión.
- [BLOQUEADO] T001 figura `failed` tras 3 intentos por HTTP 401 `Invalid API Key` ([registro](https://github.com/terrackia-png/agenmotor-terrackia/blob/main/state/tasks/T001.json)). No se expone ni se modifica ninguna credencial.
- [BLOQUEADO] T002 figura `done`, aprobado y con un intento, pero el artefacto [test_policy_boundaries.py](https://github.com/terrackia-png/agenmotor-terrackia/blob/main/qwen_builder/tests/test_policy_boundaries.py) contiene un bloque JSON cercado, no código Python ejecutable. Enumera funciones hipotéticas (`validate_path`, `is_symlink`, `write_file`, `is_protected_path`) y declara sus verificaciones como no verificadas. Además, `qwen_builder/policy.py` y `qwen_builder/runner.py` no existen en `main` (404 al consultarlos). El estado `done` no demuestra pruebas ejecutables ni aprobadas. Resultado: [T002.md](https://github.com/terrackia-png/agenmotor-terrackia/blob/main/state/results/T002.md).
- [VERIFICADO] T003 y T005 siguen `awaiting_approval`, sin intentos; T011 también está `awaiting_approval`, sin intentos ([T011](https://github.com/terrackia-png/agenmotor-terrackia/blob/main/state/tasks/T011.json)). No se inició ninguna tarea pendiente de aprobación.
- [BLOQUEADO] T010 figura `done`, pero su resultado es un informe genérico de comandos/requisitos de `@conway/automaton`, no un registro de ejecución de typecheck, build o tests ([T010.md](https://github.com/terrackia-png/agenmotor-terrackia/blob/main/state/results/T010.md)). Los resultados T004 y T006–T009 son diagnósticos, matrices o escenarios de prueba; no acreditan ejecución de las pruebas descritas.
- [NO PROBADO] Los commits y estados de tareas del Runner demuestran actividad registrada en GitHub, pero no incluyen logs de inferencia que permitan verificar qué modelo generó cada resultado. Tampoco prueban ejecución local en Windows, disponibilidad de Kaggle/T4 ni una integración Qwen–Agenmotor en PC.
- [BLOQUEADO] Siguen vigentes los bloqueos de la revisión anterior: bypass de aprobación en endpoints de borradores comerciales/research, tres herramientas financieras sin caso negativo individual, parser local de PowerShell sin causa raíz aislada y conexión Kaggle/T4 no demostrada.

### TRABAJO REALIZADO

- [VERIFICADO] Reconsultados los metadatos de PR #16/#17, comparaciones de commits, existencia de ramas, runs, jobs, pasos y estados combinados de CI.
- [VERIFICADO] Revisados los cambios relevantes de propiedad de tareas Qwen, arranque, TERRY Bridge/HTTP, reglas financieras, gateway y puente Base44.
- [VERIFICADO] Leídos nuevamente `docs/TRABAJO_EN_PROCESO.md`, `docs/TRABAJO_REALIZADO.md` y `docs/REVISION_DIARIA_TEMPLATE.md`.
- [VERIFICADO] Inspeccionados los estados `state/tasks/T001.json` a `T011.json`, el resultado T002, el artefacto `test_policy_boundaries.py` y los informes T004/T006–T010 en el HEAD actual de `main`.
- [VERIFICADO] Actualización limitada a esta documentación en `seguimiento/terrackia-diario`. No se modificó código de producto ni ramas de desarrollo; no hubo merge, despliegue, ejecución local, acceso a Kaggle, cambio de secretos/permisos ni operación externa.

### Evidencia

- PR #16: https://github.com/terrackia-png/agenmotor-terrackia/pull/16
- PR #17: https://github.com/terrackia-png/agenmotor-terrackia/pull/17
- Commit Runner en main: https://github.com/terrackia-png/agenmotor-terrackia/commit/ac8d04c1b562ca79b85d66b1dff4d8cb583e81a5
- T002 artefacto: https://github.com/terrackia-png/agenmotor-terrackia/blob/main/qwen_builder/tests/test_policy_boundaries.py
- T001 estado: https://github.com/terrackia-png/agenmotor-terrackia/blob/main/state/tasks/T001.json
- T011 estado: https://github.com/terrackia-png/agenmotor-terrackia/blob/main/state/tasks/T011.json
- CI #16: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977
- CI #17: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604


## 2026-11-24 — Revisión diaria: PR #16/#17 sin integración; nueva línea Kaggle/TERRY

### TRABAJO EN PROCESO

- [BLOQUEADO] PR [#16](https://github.com/terrackia-png/agenmotor-terrackia/pull/16) sigue `open`, `draft=true`, `merged=false`, `mergeable=true`. Head `fix/qwen-builder-windows-file-verification` = `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`; base correcta `feat/qwen-builder-runtime-boot-20261115` = `b7b1a849892a14536f37d6f45526b8094cbbed16`.
- [VERIFICADO] Comparación PR #16: 16 commits ahead, 0 behind; merge-base igual al SHA de la base. No se usó `main` como destino.
- [BLOQUEADO] PR [#17](https://github.com/terrackia-png/agenmotor-terrackia/pull/17) sigue `open`, `draft=true`, `merged=false`, `mergeable=true`. Head `fix/terry-approval-qwen-constructor-boundary` = `b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4`; base `fix/qwen-builder-windows-file-verification` = `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`.
- [VERIFICADO] Comparación PR #17: 17 commits ahead, 0 behind; merge-base igual al head de PR #16. La cadena apilada permanece correcta y GitHub reporta `mergeable=true` para ambos, pero no están integrados.
- [BLOQUEADO] CI PR #16: [run 43686378977](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977), cinco jobs `failure`; CI PR #17: [run 43687670604](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604), cinco jobs `failure`. Los jobs no exponen pasos (`steps=null` en el listado; consulta individual de pasos devuelve `[]` para un job de cada PR), no hay logs descargables (`logs_url=null`) y los estados combinados no contienen checks. No hay evidencia de typecheck/build/tests/security/Windows/UI ejecutados ni de CI verde.
- [VERIFICADO] En el head de PR #17, `scripts/start-terrackia.ps1` activa `TERRACKIA_QWEN_BUILDER_ENABLED=true`. La copia GitHub del archivo tiene blob `75a34a94b57012378f0bc3900cfb81dd1c74b742`; la copia de la base #16 tiene blob `72dd59a1c6bd6c602a486e0e8624b60195c9b5d5`. En el archivo remoto, la instrucción de la línea 278 está bien formada y el bloque `try/finally` termina correctamente. Esto es inspección de texto, no ejecución del parser PowerShell.
- [BLOQUEADO] La salida de PowerShell aportada por la usuaria sigue reportando error local en línea 278 y errores estructurales en 109/287. No se recibió ni ejecutó el archivo local completo en este entorno; la causa raíz y la equivalencia entre copia local y copia GitHub siguen sin determinarse.
- [VERIFICADO] Inspección estática en el head #17: `task-ownership.ts` filtra `local_write` de las tareas listas cuando Qwen está habilitado; el orquestador aplica ese filtro y `LocalWorkerPool.spawn` rechaza dispatch directo de tareas reservadas a Qwen.
- [VERIFICADO] Inspección estática: el prompt de `assistant/gateway.ts` define a TERRY como asesor/interfaz de aprobación, Qwen como constructor y Agenmotor como coordinador. `TerryBridge` exige aprobación para scopes distintos de `local_analysis`/`local_read`; guarda hash SHA-256 del token, vence a los cinco minutos, compara en tiempo constante y consume el token transaccionalmente. `rejectTask` cambia la tarea a `blocked`.
- [VERIFICADO] El servidor TERRY usa `TERRY_TOKEN_FILE` o `getAgenmotorDir()/terry-secure-token`; el puente usa `TERRY_TOKEN_FILE` o `AGENMOTOR_HOME/terry-secure-token` (con el mismo directorio por defecto). El puente no devuelve el token en `GET /api/approvals`.
- [VERIFICADO] La política Zero-Spend en `TERRACKIA_LOCAL_ONLY=true` deniega `transfer_credits`, `fund_child`, `x402_fetch`, `topup`, `create_payment` y `start_checkout`. El servidor bloquea métodos no-GET bajo `/v1/gateway/` en local-only y el runtime rechaza `startCheckout`.
- [BLOQUEADO] La prueba `financial.test.ts` ejercita solo tres herramientas (`transfer_credits`, `x402_fetch`, `fund_child`); faltan casos negativos individuales para `topup`, `create_payment` y `start_checkout`.
- [BLOQUEADO] Los endpoints autenticados `/v1/research/flowkit-draft` y `/v1/commercial/*` persisten borradores directamente sin pasar por el token de aprobación de `TerryBridge`. Publicación y pago están marcados como manuales, pero la creación de esos borradores no usa el flujo de aprobación de tareas.
- [VERIFICADO] Nueva línea separada: PR [#23](https://github.com/terrackia-png/agenmotor-terrackia/pull/23), `feat/qwen-kaggle-remote-constructor` sobre `fix/qwen-constructor-dev-api-windows-20261117`, está `open`, en borrador, sin merge; head `31cc1fe60ef8fa765d5dd0c88faaa3787d995798`, 88 commits y 34 archivos. Su descripción declara constructor remoto por Kaggle, puente GitHub de solo lectura y token GitHub conservado en Windows; también aclara que todavía no integra el agente conversacional principal, workers y orquestador, ni demuestra E2E vivo de Kaggle/TERRY.
- [BLOQUEADO] CI PR #23: [run 44753258487](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/44753258487), seis jobs `failure`, sin pasos ni logs. La conexión real de Kaggle, ambas T4, inferencia, aprobación real y marca `QWEN_E2E_OK` siguen sin evidencia en este repositorio.
- [VERIFICADO] Nueva PR [#25](https://github.com/terrackia-png/agenmotor-terrackia/pull/25), `feat/terry-claude-agentic-workflow-20261123`, está abierta y en borrador sobre el head de PR #23; head `3368c1ecc9d49a5c9a2d2ec0b25536b8f3005c98`, tres commits y tres archivos. Añade protocolo observe–act–verify al prompt de TERRY; no agrega herramientas ni permisos según su descripción.
- [BLOQUEADO] CI PR #25: [run 45124321885](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/45124321885), seis jobs `failure`, sin pasos ni logs. PR #25 no está validada por CI.
- [VERIFICADO] PR #24 está cerrada sin merge y marcada como obsoleta/sustituida por la línea remota de PR #23. PR #23/#25 son una cadena separada; ninguna cambia la base de PR #16/#17 ni integra automáticamente Kaggle en `feat/qwen-builder-runtime-boot-20261115`.
- [NO PROBADO] Conexión de Kaggle/T4, ejecución de Qwen en PC, parseo/arranque local, prueba integral con un mismo task ID, enrutamiento del agente principal/workers/orquestador a Qwen y build/test local de cualquiera de estas ramas.

### Seguridad

- [VERIFICADO] Esta revisión fue de solo lectura sobre código/PR/CI, salvo la actualización de estos documentos de seguimiento. No se modificaron ramas de desarrollo ni código de producto, no hubo merge/despliegue, no se tocaron secretos/permisos y no se ejecutaron pagos, publicaciones ni acciones externas.


## 2026-11-26 — Revisión diaria: estado estable de PR #16/#17 y verificación exhaustiva de CI

### TRABAJO EN PROCESO

- [VERIFICADO] PR [#16](https://github.com/terrackia-png/agenmotor-terrackia/pull/16) permanece abierto y en borrador; la búsqueda de GitHub con filtros `is:open` y `is:draft` lo incluye, mientras que `is:merged` no devuelve el PR. El issue asociado está en estado `open`. Head observado: `fix/qwen-builder-windows-file-verification`, commit [be3057e](https://github.com/terrackia-png/agenmotor-terrackia/commit/be3057ea5c3ea43c0f90e5189dcd3f181c99e406). Base: `feat/qwen-builder-runtime-boot-20261115`, SHA `b7b1a849892a14536f37d6f45526b8094cbbed16).
- [VERIFICADO] Comparación #16: 16 commits ahead, 0 behind; merge-base igual a la base `b7b1a849892a14536f37d6f45526b8094cbbed16`. La rama destino indicada sigue siendo la única base correcta; no se usa `main`.
- [VERIFICADO] PR [#17](https://github.com/terrackia-png/agenmotor-terrackia/pull/17) permanece abierto y en borrador; `is:open` y `is:draft` lo incluyen y `is:merged` no devuelve el PR. El issue asociado está en estado `open`. Head observado: `fix/terry-approval-qwen-constructor-boundary`, commit [b77e56f](https://github.com/terrackia-png/agenmotor-terrackia/commit/b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4). Base: `fix/qwen-builder-windows-file-verification`, SHA `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`.
- [VERIFICADO] Comparación #17: 17 commits ahead, 0 behind; merge-base igual al head de PR #16. Las tres ramas de desarrollo y la rama de seguimiento existen. La cadena apilada conserva la ancestry esperada.
- [BLOQUEADO] CI #16: [run 43686378977](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977); CI #17: [run 43687670604](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604). Ambos runs están `completed/failure`, con cinco jobs cada uno: `windows-node24-sqlite`, `build-and-test (22)`, `build-and-test (24)`, `security-audit` y `terrackia-bridge-ui`. El listado de jobs devuelve `steps=null`; se consultó individualmente el endpoint de pasos para los diez job IDs y los diez resultados fueron listas vacías (`[]`). Los estados combinados de ambos commits devuelven cero checks.
- [BLOQUEADO] Se intentó descargar el log individual de cada uno de los diez jobs. Las diez solicitudes devolvieron HTTP 404 `BlobNotFound`; por tanto, no existen logs recuperables para inspeccionar. La respuesta actual de jobs no expone `runner_id`, así que no se afirma un valor actual de runner. No hay evidencia de que typecheck, build, tests, security audit, Windows/SQLite o bridge/UI hayan ejecutado pasos ni de que CI esté verde.
- [VERIFICADO] Inspección estática del código en las ramas de la pila: el launcher activa `TERRACKIA_QWEN_BUILDER_ENABLED=true`; `task-ownership.ts` filtra `local_write` cuando Qwen está habilitado; el orquestador aplica el filtro y `LocalWorkerPool.spawn` rechaza el dispatch directo de tareas reservadas a Qwen.
- [VERIFICADO] En el head #17, `TerryBridge` exige aprobación para scopes distintos de `local_analysis` y `local_read`; almacena hash del token, aplica vencimiento de cinco minutos, compara con `timingSafeEqual`, consume el token al aprobar y deja la tarea en `blocked` al rechazar.
- [VERIFICADO] El launcher define `TERRY_TOKEN_FILE` bajo `AGENMOTOR_HOME/terry-secure-token`; el servidor HTTP y el puente local resuelven el mismo archivo protegido mediante esa variable o el directorio Agenmotor por defecto.
- [VERIFICADO] La regla Zero-Spend en `TERRACKIA_LOCAL_ONLY=true` deniega `transfer_credits`, `fund_child`, `x402_fetch`, `topup`, `create_payment` y `start_checkout`. El servidor HTTP bloquea métodos distintos de GET bajo `/v1/gateway/` y el runtime rechaza `startCheckout` en modo local-only.
- [BLOQUEADO] La prueba `financial.test.ts` solo incluye casos explícitos para `transfer_credits`, `x402_fetch` y `fund_child`; no se encontraron casos individuales para `topup`, `create_payment` y `start_checkout`.
- [BLOQUEADO] Siguen existiendo POST autenticados de research/commercial que crean borradores directamente (`/v1/research/flowkit-draft`, `/v1/commercial/product-drafts`, `/v1/commercial/campaign-drafts`) sin pasar por `TerryBridge` ni consumir token de aprobación de un solo uso. No se ha probado una excepción formal para estas escrituras.
- [BLOQUEADO] El archivo remoto `scripts/start-terrackia.ps1` activa Qwen pero sigue apuntando a `http://127.0.0.1:8080/v1` y al runtime local de llama.cpp. No demuestra conexión a Kaggle/T4. La salida local de PowerShell aportada en esta conversación sigue indicando error de parser en la línea 278 y errores en cascada en 109/287; la causa raíz no está aislada.
- [NO PROBADO] Parser/arranque en el PC, build local de UI, integración viva con un mismo task ID a través de interfaz/Agenmotor/orquestador/worker/Qwen, disponibilidad Kaggle/T4 y pruebas negativas adicionales de Zero-Spend.

### TRABAJO REALIZADO

- [VERIFICADO] Reconsultados metadatos de PR #16/#17, filtros de estado, existencia de ramas y comparaciones de commits; los heads/bases y conteos de ancestry no cambiaron respecto del registro del 24/11.
- [VERIFICADO] Consultados los dos workflow runs, los diez jobs, los diez endpoints individuales de pasos, los estados combinados de ambos commits y los diez endpoints de logs. Los logs devolvieron HTTP 404 `BlobNotFound`; no se atribuye el fallo a compilación ni a tests.
- [VERIFICADO] Reinspeccionados launcher, propiedad de tareas Qwen, orquestador, worker, TerryBridge, servidor HTTP, puente local, política financiera y prueba Zero-Spend.
- [VERIFICADO] Leídos nuevamente `docs/TRABAJO_EN_PROCESO.md`, `docs/TRABAJO_REALIZADO.md` y `docs/REVISION_DIARIA_TEMPLATE.md`; el registro previo no tenía una entrada posterior al 24/11.
- [VERIFICADO] Esta actualización se limita a los dos documentos de seguimiento en `seguimiento/terrackia-diario`. No se modificó código de producto ni ramas de desarrollo, no hubo merge/despliegue, ejecución local, sesión Kaggle, cambios de secretos/permisos ni operaciones financieras/externas.

### Evidencia GitHub

- PR #16: https://github.com/terrackia-png/agenmotor-terrackia/pull/16
- PR #17: https://github.com/terrackia-png/agenmotor-terrackia/pull/17
- Comparación #16: https://github.com/terrackia-png/agenmotor-terrackia/compare/feat/qwen-builder-runtime-boot-20261115...fix/qwen-builder-windows-file-verification
- Comparación #17: https://github.com/terrackia-png/agenmotor-terrackia/compare/fix/qwen-builder-windows-file-verification...fix/terry-approval-qwen-constructor-boundary
- Head #16: https://github.com/terrackia-png/agenmotor-terrackia/commit/be3057ea5c3ea43c0f90e5189dcd3f181c99e406
- Head #17: https://github.com/terrackia-png/agenmotor-terrackia/commit/b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4
- CI #16: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977
- CI #17: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604


## 2026-11-28 — Revisión diaria y reconciliación de ramas Qwen

### TRABAJO EN PROCESO

- [BLOQUEADO] PR #16 sigue abierto/en borrador, `merged=false`: `fix/qwen-builder-windows-file-verification` (`be3057ea5c3ea43c0f90e5189dcd3f181c99e406`) → `feat/qwen-builder-runtime-boot-20261115` (`b7b1a849892a14536f37d6f45526b8094cbbed16`). Comparación: 16 commits ahead, 0 behind; merge-base igual a la base esperada. GitHub informa `mergeable=true`, pero eso no reemplaza CI ni integración.
- [BLOQUEADO] PR #17 sigue abierto/en borrador, `merged=false`: `fix/terry-approval-qwen-constructor-boundary` (`b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4`) → `fix/qwen-builder-windows-file-verification` (`be3057ea5c3ea43c0f90e5189dcd3f181c99e406`). Comparación: 17 commits ahead, 0 behind; merge-base igual a la base esperada. GitHub informa `mergeable=true`. No se usa `main` como destino.
- [BLOQUEADO] CI de #16: run [43686378977](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977), cinco jobs en `failure`. CI de #17: run [43687670604](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604), cinco jobs en `failure`. Los diez endpoints individuales de pasos devolvieron `[]`; los diez logs devolvieron HTTP 404 `BlobNotFound`. Los estados combinados de ambos commits devuelven cero checks. Los jobs consultados no exponen `runner_id`; no se presume su valor. No hay CI aprobada.
- [BLOQUEADO] Se reconcilia una línea paralela omitida en la entrada anterior: [PR #27](https://github.com/terrackia-png/agenmotor-terrackia/pull/27) está abierta/en borrador y apilada sobre `feat/qwen-kaggle-remote-constructor` (head de PR #23), no sobre la rama destino de #16. Head `a659fabb923b7111fed94cbb0948967916132964`; comparación 16 ahead/0 behind. No sustituye ni integra la pila #16/#17.
- [BLOQUEADO] La CI de PR #27, [run 45681384516 / #1904](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/45681384516), fue creada el 25/11/2026 y terminó en `failure`: seis jobs, seis listas de pasos vacías y seis logs HTTP 404 `BlobNotFound`. No demuestra typecheck, build, tests, security, Windows/SQLite ni UI ejecutados.
- [VERIFICADO] Reinspección estática del head #17: el launcher habilita `TERRACKIA_QWEN_BUILDER_ENABLED=true`; `task-ownership.ts` excluye `local_write` de la cola general y `LocalWorkerPool` rechaza dispatch directo de esas tareas.
- [VERIFICADO] TERRY conserva la frontera de asesor/puente: `TerryBridge` exige aprobación para `local_write`, `external` y `financial`, valida token hasheado con expiración y comparación segura, y el rechazo deja la tarea bloqueada. Launcher y servidor usan `AGENMOTOR_HOME/terry-secure-token`.
- [VERIFICADO] `TERRACKIA_LOCAL_ONLY` agrega denegación para `transfer_credits`, `fund_child`, `x402_fetch`, `topup`, `create_payment` y `start_checkout`; gateway bloquea checkout/mutaciones en modo local-only.
- [BLOQUEADO] Se mantienen los POST autenticados de borradores research/commercial que escriben directamente sin pasar por `TerryBridge`. La prueba financiera contiene casos explícitos para tres de las seis herramientas; faltan casos individuales para `topup`, `create_payment` y `start_checkout`.
- [NO PROBADO] La copia local de PowerShell sigue teniendo el error de parser informado en esta conversación (líneas 278, 109 y 287); el contenido remoto de GitHub no permite determinar la causa en el PC. Tampoco están probados el arranque local, el E2E integral, ni la disponibilidad/inferencia real en Kaggle/T4.
- [NO PROBADO] El flujo remoto propuesto por PR #27 tiene configuración y pruebas unitarias estáticas en su rama, pero no hay CI ejecutada ni evidencia de sesión Kaggle viva o del flujo interfaz → Agenmotor → orquestador → worker → Qwen.

### TRABAJO REALIZADO

- [VERIFICADO] Reconsultados metadatos de #16/#17, refs de ramas, SHAs, comparaciones de ancestry y merge-base. No cambiaron sus heads ni bases respecto de la revisión anterior.
- [VERIFICADO] Consultados los dos workflow runs de #16/#17, sus diez jobs, los diez endpoints de pasos, los diez logs y los estados combinados. No se encontraron pasos ejecutados, logs recuperables ni checks.
- [VERIFICADO] Consultados PR #23/#27 y la comparación de la pila Kaggle: #27 sigue separado de la ruta de integración #16/#17. Se verificó su run #1904 y sus seis jobs sin pasos ni logs. Esta evidencia de PR #27/run #1904 no figuraba en el registro del 26/11 y se agrega para evitar confundir las dos pilas.
- [VERIFICADO] Reinspeccionados launcher, propiedad de tareas, orquestador, worker, TerryBridge, servidor HTTP, puente local, reglas financieras, tests financieros y runtime del gateway en el head #17.
- [VERIFICADO] Leídos nuevamente `docs/TRABAJO_EN_PROCESO.md`, `docs/TRABAJO_REALIZADO.md` y `docs/REVISION_DIARIA_TEMPLATE.md`; se conserva el historial y se mantienen separadas las categorías.
- [VERIFICADO] Esta revisión solo actualiza documentación en `seguimiento/terrackia-diario`. No modifica código de producto ni ramas de desarrollo; no realiza merge, despliegue, pruebas locales, acceso a Kaggle, cambios de secretos/permisos ni operaciones financieras/externas.

### Evidencia GitHub

- PR #16: https://github.com/terrackia-png/agenmotor-terrackia/pull/16
- PR #17: https://github.com/terrackia-png/agenmotor-terrackia/pull/17
- Comparación #16: https://github.com/terrackia-png/agenmotor-terrackia/compare/feat/qwen-builder-runtime-boot-20261115...fix/qwen-builder-windows-file-verification
- Comparación #17: https://github.com/terrackia-png/agenmotor-terrackia/compare/fix/qwen-builder-windows-file-verification...fix/terry-approval-qwen-constructor-boundary
- PR #23 (base de la pila Kaggle): https://github.com/terrackia-png/agenmotor-terrackia/pull/23
- PR #27 (enrutamiento Qwen Kaggle): https://github.com/terrackia-png/agenmotor-terrackia/pull/27
- CI #27 run #1904: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/45681384516
- CI #16: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977
- CI #17: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604


## 2026-11-29 — Revisión diaria y nueva evidencia TERRY–worker

### TRABAJO EN PROCESO

- [BLOQUEADO] PR #16 sigue abierta/en borrador y sin merge: `fix/qwen-builder-windows-file-verification` (`be3057ea5c3ea43c0f90e5189dcd3f181c99e406`) → `feat/qwen-builder-runtime-boot-20261115` (`b7b1a849892a14536f37d6f45526b8094cbbed16`). Comparación actual: 16 ahead/0 behind; merge-base igual a la base esperada. PR #17 sigue abierta/en borrador y sin merge: `fix/terry-approval-qwen-constructor-boundary` (`b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4`) → `fix/qwen-builder-windows-file-verification` (`be3057ea5c3ea43c0f90e5189dcd3f181c99e406`). Comparación: 17 ahead/0 behind; merge-base igual a la base esperada. GitHub informa `mergeable=true`; esto no equivale a integración ni a CI aprobada.
- [BLOQUEADO] CI de #16 (run [43686378977](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977)) y #17 (run [43687670604](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604)): cinco jobs por run, todos `failure`. Los diez endpoints de pasos consultados devuelven `[]`; los estados combinados de ambos heads no tienen checks. La descarga de logs consultada en un job de cada run devuelve HTTP 404 `BlobNotFound`. No se declara ejecución de typecheck/build/tests/security/Windows/SQLite/UI.
- [BLOQUEADO] Nueva PR [#28](https://github.com/terrackia-png/agenmotor-terrackia/pull/28), rama `fix/terry-worker-e2e-20261128` (head `56cb65af3b45fc5c634b8163bf053a9fc4aa2cdd`) sobre `fix/local-runtime-authorization-regressions` (base `0f144b6333a500f8cae98cabeb06d1893ec5b4d8`), 14 ahead/0 behind. Está abierta, en borrador, no merged y pertenece a una pila separada de #16/#17.
- [BLOQUEADO] CI de PR #28, run [46187807120](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/46187807120): tres jobs (`security-audit`, `build-and-test (22)`, `build-and-test (20)`) en `failure`; los tres listados de pasos están vacíos y los tres logs consultados devuelven `BlobNotFound`. No se considera CI ejecutada.
- [NO PROBADO] El E2E nuevo de #28 cubre una secuencia TERRY→Agenmotor→worker y lectura del resultado, pero usa SQLite `:memory:` e inferencia simulada (`modelId: qwen-test`); no prueba Qwen real, Kaggle/T4, persistencia productiva ni ejecución en el PC.
- [BLOQUEADO] El contrato API documentado en #28 describe que el rechazo cambia la tarea a `cancelled`; el flujo de PR #17 exige dejarla `blocked`. Como #28 se basa en PR #8 y no en la pila #16/#17, no se atribuye ese cambio a #17, pero ambos contratos deben reconciliarse antes de combinar el trabajo.
- [NO PROBADO] En #28 la documentación indica que el token de aprobación no prueba por sí solo identidad humana y confía en la UI/llamador para que una persona revise y apruebe. La identidad del aprobador no queda demostrada por el E2E simulado.
- [NO PROBADO] Continúan sin demostración el arranque local del script PowerShell, la integración viva de Qwen en PC/Kaggle y una prueba integral con el mismo task ID.

### Evidencia

- PR #16: https://github.com/terrackia-png/agenmotor-terrackia/pull/16
- PR #17: https://github.com/terrackia-png/agenmotor-terrackia/pull/17
- Comparación #16: https://github.com/terrackia-png/agenmotor-terrackia/compare/feat/qwen-builder-runtime-boot-20261115...fix/qwen-builder-windows-file-verification
- Comparación #17: https://github.com/terrackia-png/agenmotor-terrackia/compare/fix/qwen-builder-windows-file-verification...fix/terry-approval-qwen-constructor-boundary
- PR #28: https://github.com/terrackia-png/agenmotor-terrackia/pull/28
- Head #28: https://github.com/terrackia-png/agenmotor-terrackia/commit/56cb65af3b45fc5c634b8163bf053a9fc4aa2cdd
- Base #28 (head de PR #8): https://github.com/terrackia-png/agenmotor-terrackia/commit/0f144b6333a500f8cae98cabeb06d1893ec5b4d8
- CI #28: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/46187807120
- CI #16: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977
- CI #17: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604

### Seguridad

- [VERIFICADO] Se preservan las aprobaciones humanas y Zero-Spend en la rama #17 revisada. No se aprobaron tareas pendientes, ni se modificaron código de producto, ramas de desarrollo, secretos, permisos o configuración administrativa. No hubo merge, despliegue, pagos ni acciones externas.


## 2026-12-01 — Revisión diaria: frontera del constructor y rechazo desde la UI

### TRABAJO EN PROCESO

- [BLOQUEADO] PR [#16](https://github.com/terrackia-png/agenmotor-terrackia/pull/16) sigue abierta, en borrador y sin merge: `fix/qwen-builder-windows-file-verification` (`be3057ea5c3ea43c0f90e5189dcd3f181c99e406`) → `feat/qwen-builder-runtime-boot-20261115` (`b7b1a849892a14536f37d6f45526b8094cbbed16`). Comparación: 16 ahead/0 behind; merge-base igual a la base esperada; GitHub informa `mergeable=true`.
- [BLOQUEADO] PR [#17](https://github.com/terrackia-png/agenmotor-terrackia/pull/17) sigue abierta, en borrador y sin merge: `fix/terry-approval-qwen-constructor-boundary` (`b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4`) → `fix/qwen-builder-windows-file-verification` (`be3057ea5c3ea43c0f90e5189dcd3f181c99e406`). Comparación: 17 ahead/0 behind; merge-base igual a la base esperada; GitHub informa `mergeable=true`. No se usa `main` como destino.
- [BLOQUEADO] CI de #16 (run [43686378977](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977)) y #17 (run [43687670604](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604)): cinco jobs por ejecución, todos `failure`. Los diez endpoints de pasos devuelven `[]`; los jobs muestran `steps=null` y `logs_url=null`; los estados combinados de ambos commits devuelven cero checks. No hay evidencia de CI ejecutada ni aprobada. Esta consulta no expuso `runner_id`; no se presume su valor.
- [BLOQUEADO — hallazgo nuevo] El agente principal de TERRY recibe `write_file` como herramienta integrada: `runAgentLoop` incluye `createBuiltinTools` en las herramientas del modelo, y `write_file` llama directamente a `writeWorkspaceFile` con motivo `Main Terry agent workspace write`. Esa ruta no pasa por Qwen, `TerryBridge` ni una aprobación humana de un solo uso. Además, el prompt de TERRY lo define como asistente/orquestador central y permite escribir archivos locales. Esto contradice la frontera solicitada (TERRY asesor/puente; Qwen único constructor), aunque las escrituras siguen sujetas a controles de ruta, archivos protegidos y auditoría local.
- [BLOQUEADO — hallazgo nuevo] En el puente UI, una tarea se envía a Agenmotor y recibe su token recién cuando la persona pulsa Aprobar. Si pulsa Rechazar antes, la rama de rechazo solo llama al endpoint backend cuando ya existen `agenmotorTaskId` y `approvalToken`; en el flujo inicial no existen. El puente guarda entonces `task.status="rejected"`, sin crear/actualizar una fila canónica de Agenmotor a `blocked`. `TerryBridge.rejectTask` sí cambia a `blocked` cuando se invoca con token válido, pero esa ruta no se alcanza desde el rechazo inicial de la UI. No se ejecuta la tarea; la discrepancia es de estado canónico y contrato.
- [BLOQUEADO] Se reconfirma que los POST de borradores research/commercial persisten mediante el motor comercial sin pasar por `TerryBridge`; y que el test financiero local-only ejercita tres herramientas, aunque la regla de código deniega seis.
- [VERIFICADO] El launcher configura `TERRACKIA_QWEN_BUILDER_ENABLED=true`, `TERRACKIA_LOCAL_ONLY=true` y `TERRY_TOKEN_FILE=AGENMOTOR_HOME/terry-secure-token`. También apunta a Qwen local `127.0.0.1:8080` y arranca llama.cpp con `-ngl 0`; esto no prueba Kaggle/T4.
- [NO PROBADO] Arranque PowerShell en el PC, prueba integral, ejecución real de Qwen en Kaggle/T4 y comportamiento de los cambios bajo CI.

### Bloqueos / próxima acción

- Retirar la capacidad de escritura directa del agente principal TERRY o encaminarla exclusivamente por Qwen y el control de aprobación requerido.
- Hacer que el rechazo inicial de la UI produzca un estado terminal canónico `blocked` en Agenmotor, sin permitir dispatch ni consumo de token.
- Cerrar los bypasses de borradores y completar tests negativos de las seis herramientas Zero-Spend.
- Resolver la asignación/ejecución real de CI antes de considerar cualquier integración.


## 2026-12-02 — Revisión de PR #16/#17 y comprobación directa de runners

### TRABAJO EN PROCESO

- [BLOQUEADO] PR [#16](https://github.com/terrackia-png/agenmotor-terrackia/pull/16) sigue abierta, en borrador y sin merge: head `fix/qwen-builder-windows-file-verification` (`be3057ea5c3ea43c0f90e5189dcd3f181c99e406`) → base `feat/qwen-builder-runtime-boot-20261115` (`b7b1a849892a14536f37d6f45526b8094cbbed16`). GitHub informa `mergeable=true`; comparación: 16 ahead/0 behind y merge-base igual a la base.
- [BLOQUEADO] PR [#17](https://github.com/terrackia-png/agenmotor-terrackia/pull/17) sigue abierta, en borrador y sin merge: head `fix/terry-approval-qwen-constructor-boundary` (`b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4`) → base `fix/qwen-builder-windows-file-verification` (`be3057ea5c3ea43c0f90e5189dcd3f181c99e406`). GitHub informa `mergeable=true`; comparación: 17 ahead/0 behind y merge-base igual a la base. No se usa `main` como destino.
- [BLOQUEADO] CI #16, run [43686378977](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977), y CI #17, run [43687670604](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604), siguen en `failure`. La consulta directa de los diez jobs confirma `runner_id=0`, `runner_name=""`, cero pasos y `logs_url=null` en cada job. Los runs fueron creados el 15/11/2026; no son ejecuciones nuevas. Los estados combinados de ambos commits son `pending` sin statuses individuales; no hay typecheck, build, tests, security audit, Windows/SQLite ni bridge/UI ejecutados y aprobados.
- [VERIFICADO] El launcher en el head #17 establece `TERRACKIA_QWEN_BUILDER_ENABLED=true`, `TERRACKIA_LOCAL_ONLY=true` y `TERRY_TOKEN_FILE=AGENMOTOR_HOME/terry-secure-token`. Configura Qwen en `http://127.0.0.1:8080/v1` y arranca llama.cpp local con `-ngl 0`; esto no demuestra conexión Kaggle/T4.
- [VERIFICADO] La propiedad de tareas se mantiene en el código: el orquestador filtra `local_write` cuando Qwen está habilitado y `LocalWorkerPool` rechaza dispatch directo de esas tareas. `TerryBridge` exige aprobación para scopes `local_write`, `external` y `financial`; almacena hash del token, verifica expiración/uso único y su rechazo cambia la fila canónica a `blocked`.
- [BLOQUEADO] La frontera de roles sigue incumplida en el agente principal: `createBuiltinTools` incluye `write_file`, que llama directamente a `writeWorkspaceFile`; `runAgentLoop` añade las herramientas integradas al agente y el prompt define a TERRY como asistente/orquestador central con permiso para escribir archivos locales. Esta ruta no pasa por Qwen ni por `TerryBridge`.
- [BLOQUEADO] El rechazo inicial desde la UI sigue sin crear una fila canónica `blocked` en Agenmotor: el puente crea la tarea backend/token al pulsar Aprobar; al rechazar antes, solo llama a `/reject` si ya existen `agenmotorTaskId` y token, y guarda el estado local `rejected`. `TerryBridge.rejectTask` sí bloquea correctamente cuando recibe una tarea/token válidos.
- [BLOQUEADO] Los POST autenticados de borradores research/commercial siguen persistiendo directamente mediante los motores comerciales/marketing sin pasar por `TerryBridge`. La regla Zero-Spend deniega las seis herramientas `transfer_credits`, `fund_child`, `x402_fetch`, `topup`, `create_payment` y `start_checkout`; el test revisado solo cubre explícitamente las tres primeras.
- [NO PROBADO] No hubo nueva ejecución local del parser PowerShell ni prueba integral en PC. La disponibilidad/inferencia real de Kaggle/T4 tampoco está demostrada; no se infiere desde la configuración de GitHub.

### TRABAJO REALIZADO

- [VERIFICADO] Reconsultados los metadatos actuales de #16/#17, head/base SHA, estado, draft y mergeability; comparadas ambas relaciones de ancestry y merge-base.
- [VERIFICADO] Consultados los workflow runs, los diez jobs mediante la API de GitHub, los pasos y los estados combinados. La evidencia directa confirma runner sin asignar (`runner_id=0`) y cero pasos, no solo ausencia de logs en el conector.
- [VERIFICADO] Reinspeccionados en el head #17 launcher, propiedad de tareas, orquestador, worker, `TerryBridge`, servidor HTTP, prompt/herramientas del agente, puente UI, reglas financieras, tests y runtime del gateway.
- [VERIFICADO] Leídos `docs/TRABAJO_EN_PROCESO.md`, `docs/TRABAJO_REALIZADO.md` y `docs/REVISION_DIARIA_TEMPLATE.md`; se conserva el historial y las dos categorías.
- [VERIFICADO] Esta revisión solo actualiza documentación en `seguimiento/terrackia-diario`. No se modificaron código de producto ni ramas de desarrollo; no hubo merge, despliegue, ejecución local, sesión Kaggle, cambios de secretos/permisos, aprobación de tareas ni operaciones externas/financieras.

### Evidencia

- PR #16: https://github.com/terrackia-png/agenmotor-terrackia/pull/16
- PR #17: https://github.com/terrackia-png/agenmotor-terrackia/pull/17
- Comparación #16: https://github.com/terrackia-png/agenmotor-terrackia/compare/feat/qwen-builder-runtime-boot-20261115...fix/qwen-builder-windows-file-verification
- Comparación #17: https://github.com/terrackia-png/agenmotor-terrackia/compare/fix/qwen-builder-windows-file-verification...fix/terry-approval-qwen-constructor-boundary
- Herramienta de escritura TERRY: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/src/agent/tools.ts#L175-L191
- Loop del agente: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/src/agent/loop.ts#L92-L100
- Prompt TERRY: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/src/agent/system-prompt.ts#L28-L38
- Rechazo backend: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/src/orchestration/terry-bridge.ts#L187-L230
- Rechazo UI: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/apps/terrackia-base44/bridge/server.mjs#L163-L190
- Borradores directos: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/src/orchestration/terry-http-server.ts#L269-L315
- Zero-Spend: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/src/agent/policy-rules/financial.ts#L295-L342
- CI #16: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977
- CI #17: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604


## 2026-12-04 — Revisión de PR #16/#17 y nuevo intento de CI

### TRABAJO EN PROCESO

- [BLOQUEADO] PR [#16](https://github.com/terrackia-png/agenmotor-terrackia/pull/16) sigue abierta, en borrador y sin merge. Head `fix/qwen-builder-windows-file-verification` (`be3057ea5c3ea43c0f90e5189dcd3f181c99e406`) → base `feat/qwen-builder-runtime-boot-20261115` (`b7b1a849892a14536f37d6f45526b8094cbbed16`).
- [BLOQUEADO] PR [#17](https://github.com/terrackia-png/agenmotor-terrackia/pull/17) sigue abierta, en borrador y sin merge. Head `fix/terry-approval-qwen-constructor-boundary` (`b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4`) → base `fix/qwen-builder-windows-file-verification` (`be3057ea5c3ea43c0f90e5189dcd3f181c99e406`). Ambas PR informan `mergeable=true`; no se usa `main` como destino.
- [BLOQUEADO] No hay commits nuevos en los heads de #16/#17 desde la última revisión documentada. El repo informa `pushed_at=2026-12-04T05:17:37Z`, pero ese dato del repositorio no demuestra cambios en estas ramas ni modifica sus SHA.
- [BLOQUEADO] Nuevo run #16 [43687312832](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687312832) y nuevo run #17 [43763251451](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43763251451): los cinco jobs de cada ejecución concluyeron `failure`; cada job informa `runner_id=0`, `runner_name=""` y cero pasos. No son validaciones ejecutadas ni CI aprobada. El run #17 se creó el 15/11/2026 a las 21:21 UTC.
- [VERIFICADO] En el head #17, `scripts/start-terrackia.ps1` contiene la configuración del runtime local Qwen; también mantiene loopback `127.0.0.1:8080` y arranque llama.cpp local con `-ngl 0`. No demuestra Kaggle/T4 ni disponibilidad remota.
- [BLOQUEADO] Se reconfirma en `src/agent/tools.ts` que el agente principal expone `write_file` y llama directamente a `writeWorkspaceFile(..., "Main Terry agent workspace write")`. Esto contradice la exclusividad de Qwen como constructor y no pasa por el circuito de aprobación de Qwen/TerryBridge.
- [BLOQUEADO] Siguen vigentes los hallazgos del 02/12: rechazo inicial de UI sin fila canónica `blocked` en Agenmotor; borradores research/commercial escritos fuera de TerryBridge; cobertura individual incompleta de las seis herramientas Zero-Spend. No se hicieron pruebas dinámicas nuevas.
- [NO PROBADO] Parser/arranque PowerShell en PC, E2E integral local, endpoint Qwen real y disponibilidad de las dos Tesla T4.

### TRABAJO REALIZADO

- [VERIFICADO] Consultados metadatos actuales de ambas PR, head/base SHA, estado, borrador, mergeability y los runs asociados a los dos heads.
- [VERIFICADO] Consultados los diez jobs de los dos runs adicionales: todos carecen de runner asignado y pasos ejecutados.
- [VERIFICADO] Leídos los tres documentos de seguimiento y contrastada la entrada anterior del 02/12 con evidencia actual. Esta entrada conserva el historial y separa trabajo realizado de trabajo en proceso.
- [VERIFICADO] No se modificaron código de producto, ramas de desarrollo, PR, secretos, permisos ni configuración administrativa. No hubo merge, despliegue, ejecución local, Kaggle, aprobación de tareas ni operaciones externas/financieras.

### Evidencia

- PR #16: https://github.com/terrackia-png/agenmotor-terrackia/pull/16
- PR #17: https://github.com/terrackia-png/agenmotor-terrackia/pull/17
- CI #16 adicional: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687312832
- CI #17 adicional: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43763251451
- Herramienta de escritura directa: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/src/agent/tools.ts
- Launcher Qwen: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/scripts/start-terrackia.ps1

### Seguridad

- [VERIFICADO] Aprobaciones humanas y Zero-Spend se mantienen como requisitos; no se ejecutaron acciones de aprobación, financieras ni externas. No se tocaron secretos o permisos.


## 2026-12-05 — Revisión de PR #16/#17 y señal reciente de Actions

### TRABAJO EN PROCESO
- [BLOQUEADO] PR #16 continúa abierta/draft, head `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`, base `b7b1a849892a14536f37d6f45526b8094cbbed16`; PR #17 continúa abierta/draft, head `b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4`, base `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`. Ninguna está merged; ambos informan mergeable=true.
- [BLOQUEADO] No se obtuvo una ejecución nueva de CI asociada inequívocamente a los heads de #16/#17. Los runs recientes del 05/12 consultados pertenecen a `chore/inori-review-integration-test`, no a estas PR; no deben contabilizarse como CI de #16/#17.
- [BLOQUEADO] Señal de infraestructura reciente: run [47474377196](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/47474377196), rama `chore/inori-review-integration-test`, terminó failure; sus tres jobs devuelven `steps=null` y `logs_url=null` (dos failure, uno cancelled). No hay evidencia de ejecución útil ni se atribuye a #16/#17.
- [VERIFICADO] El launcher en head #17 mantiene `TERRACKIA_LOCAL_ONLY=true`, `TERRACKIA_QWEN_BUILDER_ENABLED=true`, Qwen loopback `127.0.0.1:8080` y llama.cpp con `-ngl 0`; esto no prueba Kaggle/T4.
- [BLOQUEADO] Se reconfirma que `src/agent/tools.ts` expone `write_file` en el agente principal y escribe con `writeWorkspaceFile(..., "Main Terry agent workspace write")`; TERRY conserva escritura directa fuera de Qwen/TerryBridge.
- [BLOQUEADO] El rechazo UI llama al endpoint canónico de Agenmotor solo cuando ya existen `agenmotorTaskId` y `approvalToken`; en rechazo temprano puede quedar solo `rejected` en la consola, sin fila backend `blocked`.
- [NO PROBADO] No se ejecutaron pruebas locales, PowerShell en PC, inferencia Qwen real ni Kaggle/T4.

### TRABAJO REALIZADO
- [VERIFICADO] Reconsultados metadatos/diffs de #16 y #17, comparaciones de las ramas apiladas y tres documentos de seguimiento (incluida la plantilla).
- [VERIFICADO] Inspeccionados launcher, herramienta/loop de TERRY y endpoint de rechazo en el head #17.
- [VERIFICADO] Consultado run reciente ajeno a #16/#17 y sus jobs para distinguir actividad general de Actions de CI pertinente a las PR.
- [VERIFICADO] Solo se actualizaron documentos de seguimiento; sin cambios de producto, ramas de desarrollo, PR, secretos, permisos, merges, despliegues ni operaciones externas/financieras.

### Evidencia
- PR #16: https://github.com/terrackia-png/agenmotor-terrackia/pull/16
- PR #17: https://github.com/terrackia-png/agenmotor-terrackia/pull/17
- Comparaciones: https://github.com/terrackia-png/agenmotor-terrackia/compare/feat/qwen-builder-runtime-boot-20261115...fix/qwen-builder-windows-file-verification y https://github.com/terrackia-png/agenmotor-terrackia/compare/fix/qwen-builder-windows-file-verification...fix/terry-approval-qwen-constructor-boundary
- Run reciente no atribuible a las PR: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/47474377196

### Seguridad
- [VERIFICADO] Se mantienen aprobaciones humanas y Zero-Spend como condiciones; no se modificaron secretos, permisos ni configuración administrativa.


## 2026-12-06 — Revisión diaria de integración y fronteras de seguridad

### TRABAJO EN PROCESO

- [BLOQUEADO] PR #16 y #17 continúan abiertos, en borrador y sin merge. La pila conserva las bases correctas; todavía no hay integración ni condición para la prueba integral local.
- [BLOQUEADO] Los runs asociados a los heads actuales siguen en failure sin ejecución real: jobs con `runner_id=0`, `steps=null`/listas vacías y `logs_url=null`. Los estados combinados de ambos commits no contienen checks.
- [BLOQUEADO] El agente principal conserva la herramienta `write_file`, cuya implementación llama directamente a `writeWorkspaceFile`; no está limitada al puente de aprobación ni a Qwen.
- [BLOQUEADO] El rechazo de la consola, cuando aún no existe `agenmotorTaskId` y token backend, solo marca `rejected` en el estado local; no crea una tarea canónica `blocked` en Agenmotor.
- [NO PROBADO] No se ejecutaron pruebas locales, PowerShell, Kaggle/T4 ni E2E vivo en esta revisión. El launcher apunta a Qwen loopback `127.0.0.1:8080`; la configuración no demuestra disponibilidad remota.

### Evidencia
- PR #16: https://github.com/terrackia-png/agenmotor-terrackia/pull/16
- PR #17: https://github.com/terrackia-png/agenmotor-terrackia/pull/17
- CI #16: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977
- CI #17: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604
- Launcher Qwen: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/scripts/start-terrackia.ps1
- Escritura directa del agente: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/src/agent/tools.ts
- Rechazo UI: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/apps/terrackia-base44/bridge/server.mjs

### Seguridad
- [VERIFICADO] La política Zero-Spend en local-only deniega `transfer_credits`, `fund_child`, `x402_fetch`, `topup`, `create_payment` y `start_checkout`.
- [VERIFICADO] La exclusividad de `local_write` se aplica en el filtro del orquestador y en el dispatch directo de LocalWorkerPool.
- [BLOQUEADO] La escritura directa de TERRY y el rechazo UI sin tarea backend siguen contradiciendo el contrato arquitectónico requerido.
- [VERIFICADO] No se modificaron ramas de producto, secretos, permisos ni configuración administrativa; no hubo merge, despliegue ni operaciones externas/financieras.


## 2026-12-07 — Revisión de pila Qwen, CI y cambios adyacentes

### TRABAJO EN PROCESO

- [BLOQUEADO] PR #16 sigue abierta y en borrador. Comparación exacta: `fix/qwen-builder-windows-file-verification` sobre `feat/qwen-builder-runtime-boot-20261115`, 16 commits ahead / 0 behind; merge-base = SHA de la rama destino. No se usa `main`.
- [BLOQUEADO] PR #17 sigue abierta y en borrador. Comparación exacta: `fix/terry-approval-qwen-constructor-boundary` sobre `fix/qwen-builder-windows-file-verification`, 17 commits ahead / 0 behind; merge-base = SHA de la rama destino intermedia.
- [BLOQUEADO] Los heads consultados no devuelven runs de workflow asociados por SHA abreviado y sus estados combinados devuelven cero checks. No hay evidencia de CI verde ni de ejecución reciente; los runs históricos documentados no deben presentarse como nuevos.
- [BLOQUEADO] La revisión del bridge confirma que el rechazo temprano no crea la tarea backend: el endpoint `/api/approvals/:id/reject` llama a Agenmotor solo si ya existen `agenmotorTaskId` y `approvalToken`, mientras el backend task se crea recién en la rama de aprobación. La UI registra `rejected` local, no el estado canónico `blocked`.
- [BLOQUEADO] En el head de PR #17, `src/agent/tools.ts` todavía expone `write_file` y escribe directamente con `writeWorkspaceFile`; además, `src/agent/system-prompt.ts` conserva instrucciones que permiten a TERRY editar archivos y coordinar workers. Esto contradice la separación TERRY asesor/puente y Qwen constructor.
- [VERIFICADO] El launcher de la rama intermedia sí configura `TERRACKIA_LOCAL_ONLY=true`, `TERRACKIA_QWEN_BUILDER_ENABLED=true`, workspace e instrucción Qwen; levanta llama.cpp en loopback 8080 con `-ngl 0`. Es configuración de arranque, no prueba de ejecución en PC ni Kaggle/T4.
- [VERIFICADO] El LocalWorkerPool llama a `assertTaskCanRunInLocalWorker(...)` con el flag de Qwen; la comparación de PR #16 incluye los cambios de propiedad de tareas y pruebas correspondientes.
- [BLOQUEADO] PR #18 agrega una UI independiente Qwen Constructor y bridge loopback; su propia descripción advierte que los tokens pendientes viven en memoria y que reiniciar el bridge pierde aprobaciones pendientes. Sigue draft y su CI no está validada.
- [BLOQUEADO] PR #19 propone pool de proveedores gratuitos y adaptador opcional Supabase; permanece draft. Su descripción reconoce que el uso de cuentas Free no garantiza cero facturación si el proveedor cambia límites/planes, y que la memoria remota requiere opt-in y secretos de servicio.

### Evidencia
- PR #16: https://github.com/terrackia-png/agenmotor-terrackia/pull/16
- PR #17: https://github.com/terrackia-png/agenmotor-terrackia/pull/17
- PR #18 (UI Qwen adyacente): https://github.com/terrackia-png/agenmotor-terrackia/pull/18
- PR #19 (pool proveedores/memoria opcional): https://github.com/terrackia-png/agenmotor-terrackia/pull/19
- Compare #16: https://github.com/terrackia-png/agenmotor-terrackia/compare/feat/qwen-builder-runtime-boot-20261115...fix/qwen-builder-windows-file-verification
- Compare #17: https://github.com/terrackia-png/agenmotor-terrackia/compare/fix/qwen-builder-windows-file-verification...fix/terry-approval-qwen-constructor-boundary
- Launcher: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/qwen-builder-windows-file-verification/scripts/start-terrackia.ps1
- Herramienta write_file: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/src/agent/tools.ts
- Prompt TERRY: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/src/agent/system-prompt.ts
- Rechazo del bridge: https://github.com/terrackia-png/agenmotor-terrackia/blob/fix/terry-approval-qwen-constructor-boundary/apps/terrackia-base44/bridge/server.mjs

### Seguridad
- [VERIFICADO] Se preservó Zero-Spend y aprobación humana: esta revisión fue de lectura más actualización de documentación; no hubo ejecución de tareas, cambios de producto, merges, despliegues, operaciones externas ni cambios de secretos/permisos.
- [NO PROBADO] No se ejecutó PowerShell, Qwen, Kaggle/T4 ni E2E local en esta revisión.


## 2026-12-08 — Revisión diaria PR #16/#17

### TRABAJO EN PROCESO
- [BLOQUEADO] PR #16 continúa open, draft=true, merged=false, mergeable=true: head be3057ea5c3ea43c0f90e5189dcd3f181c99e406, base feat/qwen-builder-runtime-boot-20261115 (b7b1a849892a14536f37d6f45526b8094cbbed16). Comparación: 16 ahead/0 behind; merge-base igual a la base.
- [BLOQUEADO] PR #17 continúa open, draft=true, merged=false, mergeable=true: head b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4, base fix/qwen-builder-windows-file-verification (be3057ea5c3ea43c0f90e5189dcd3f181c99e406). Comparación: 17 ahead/0 behind; merge-base igual a la base.
- [BLOQUEADO] Los runs asociados siguen siendo #16 [43686378977](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977) y #17 [43687670604](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604), ambos completed/failure. No hay nueva ejecución exitosa ni CI aprobada.
- [VERIFICADO] El launcher en el head #17 establece TERRACKIA_QWEN_BUILDER_ENABLED=true, TERRACKIA_LOCAL_ONLY=true, workspace/instrucción, QWEN_BASE_URL=http://127.0.0.1:8080/v1 y TERRY_TOKEN_FILE=AGENMOTOR_HOME/terry-secure-token. Esto verifica configuración estática, no arranque ni inferencia real.
- [VERIFICADO] El diff #16 mantiene el filtro del orquestador y el rechazo de dispatch directo del LocalWorker para tareas local_write reservadas a Qwen.
- [BLOQUEADO] Se mantienen las brechas de rol ya documentadas: el agente principal registra write_file y puede escribir directamente; el rechazo temprano en la UI solo notifica a Agenmotor si ya existe taskId/token, por lo que puede quedar solo como rejected local sin tarea canónica blocked. Los POST de borradores comerciales/research requieren revisión de su frontera de aprobación.
- [VERIFICADO] La regla local-only incluye transfer_credits, fund_child, x402_fetch, topup, create_payment y start_checkout; el bloqueo de mutaciones del gateway está presente en el código revisado. No se ejecutaron pruebas dinámicas.
- [NO PROBADO] Windows/SQLite, PowerShell, build, tests, security audit, bridge/UI, prueba integral en PC, disponibilidad de Kaggle ni inferencia real Qwen/T4.

### Próxima acción
- Resolver la infraestructura de runners de Actions y las brechas de escritura directa/rechazo canónico antes de considerar la pila lista para la prueba integral local.


## 2026-12-13 — Revalidación de PR #16/#17

### TRABAJO EN PROCESO
- [BLOQUEADO] PR [#16](https://github.com/terrackia-png/agenmotor-terrackia/pull/16) sigue open/draft/no merged; head `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`, base `feat/qwen-builder-runtime-boot-20261115` en `b7b1a849892a14536f37d6f45526b8094cbbed16`; 16 ahead/0 behind.
- [BLOQUEADO] PR [#17](https://github.com/terrackia-png/agenmotor-terrackia/pull/17) sigue open/draft/no merged; head `b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4`, base `fix/qwen-builder-windows-file-verification` en `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`; 17 ahead/0 behind.
- [BLOQUEADO] Los runs asociados [#16](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977) y [#17](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604) siguen completed/failure. Los cinco jobs de cada run tienen `steps=null`, `logs_url=null`; no son CI ejecutada ni aprobada.
- [BLOQUEADO] Siguen vigentes las brechas de escritura directa `write_file` desde TERRY y rechazo temprano de UI sin estado canónico `blocked` en Agenmotor.
- [NO PROBADO] No se ejecutaron hoy PowerShell/Windows, SQLite, typecheck/build/tests/security audit, bridge/UI, E2E local ni Kaggle/T4.

### Evidencia / siguiente acción
- Comparaciones: [#16](https://github.com/terrackia-png/agenmotor-terrackia/compare/feat/qwen-builder-runtime-boot-20261115...fix/qwen-builder-windows-file-verification) y [#17](https://github.com/terrackia-png/agenmotor-terrackia/compare/fix/qwen-builder-windows-file-verification...fix/terry-approval-qwen-constructor-boundary).
- [VERIFICADO] La pila y el destino siguen correctos; `main` no es destino. GitHub informa `mergeable=true`, pero ambos PR permanecen draft y no integrados.
- [BLOQUEADO] No iniciar prueba integral en PC hasta CI ejecutada/verde y resolución de las brechas de rol/rechazo.


## 2026-12-15 — Revisión diaria

### TRABAJO EN PROCESO
- [BLOQUEADO] PR [#17](https://github.com/terrackia-png/agenmotor-terrackia/pull/17) permanece open/draft/no merged; head `b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4`, base `fix/qwen-builder-windows-file-verification` en `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`; 17 ahead/0 behind.
- [BLOQUEADO] PR [#16](https://github.com/terrackia-png/agenmotor-terrackia/pull/16) permanece open/draft/no merged; head `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`, base correcta `feat/qwen-builder-runtime-boot-20261115` en `b7b1a849892a14536f37d6f45526b8094cbbed16`; 16 ahead/0 behind.
- [VERIFICADO] El script `scripts/start-terrackia.ps1` en la rama de PR #16/#17 asigna `TERRACKIA_QWEN_BUILDER_ENABLED=true`, workspace e instrucción del constructor. Esto verifica configuración en código, no ejecución local.
- [BLOQUEADO] Runs [CI #16](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977) y [CI #17](https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604): ambos completed/failure; cinco jobs por run, todos failure con `steps=null` y `logs_url=null`. El objeto de run sí expone URL general de logs, pero los jobs no ofrecen logs ni pasos; no hay CI válida ni evidencia de runner asignado.
- [NO PROBADO] No se ejecutaron en este ciclo typecheck, build, tests, security audit, PowerShell/Windows, SQLite, bridge/UI, E2E local, Kaggle ni inferencia real.

### TRABAJO REALIZADO
- [VERIFICADO] Se consultaron metadatos completos de ambos PR, comparaciones de commits, ramas, archivos de seguimiento, plantilla y launcher PowerShell. No se modificó código de producto ni ramas de desarrollo.
- [VERIFICADO] La cadena apilada y el destino de integración siguen correctos; `main` no es destino.
- [BLOQUEADO] La integración no está lista para la única prueba integral local: PR sin fusionar y CI sin pasos ejecutados/aprobados. Se conservan las brechas previamente documentadas de escritura directa de TERRY y rechazo temprano no canónico.
- [VERIFICADO] No hubo merge, despliegue, gasto, ni cambios de secretos, permisos o configuración administrativa.

### Evidencia
- Comparaciones: [#16](https://github.com/terrackia-png/agenmotor-terrackia/compare/feat/qwen-builder-runtime-boot-20261115...fix/qwen-builder-windows-file-verification) · [#17](https://github.com/terrackia-png/agenmotor-terrackia/compare/fix/qwen-builder-windows-file-verification...fix/terry-approval-qwen-constructor-boundary)
- Heads: [be3057e](https://github.com/terrackia-png/agenmotor-terrackia/commit/be3057ea5c3ea43c0f90e5189dcd3f181c99e406) · [b77e56f](https://github.com/terrackia-png/agenmotor-terrackia/commit/b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4)
- [Plantilla de revisión](https://github.com/terrackia-png/agenmotor-terrackia/blob/seguimiento/terrackia-diario/docs/REVISION_DIARIA_TEMPLATE.md)
