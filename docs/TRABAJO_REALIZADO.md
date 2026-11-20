# Terrackia — Trabajo realizado

**Fecha de registro:** 2026-11-19  
**Repositorio:** `terrackia-png/agenmotor-terrackia`  
**Rama de seguimiento:** `seguimiento/terrackia-diario`  
**Rama de trabajo local observada:** `fix/qwen-constructor-dev-api-windows-20261117`

## Evidencia confirmada

1. Se localizó el repositorio local `agenmotor-terrackia` y se confirmó que la rama activa es `fix/qwen-constructor-dev-api-windows-20261117`.
2. Se identificaron cambios locales sin integrar: modificación de `apps/qwen-constructor/vite.config.js`, modificación de `scripts/start-terrackia.ps1`, tres documentos nuevos bajo `docs/`, `apps/qwen-constructor/package-lock.json`, `data/` y una copia de respaldo del script. **No se ejecutó reset, clean, checkout ni pull.**
3. Se encontró el modelo `Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf` en `C:\llama.cpp\models\`, con tamaño reportado de 16,75 GB. Esto confirma que existe una copia local; no confirma que sea el entorno de ejecución elegido.
4. Se comprobó que el acceso directo de inicio automático apuntaba a `wscript.exe` y a `iniciar_terry_silencioso.vbs`, pero el VBS no existía. El acceso defectuoso se desactivó renombrándolo a `TerrackiaAutoStart.lnk.disabled` y se conservó una copia `.bak`.
5. La inspección de `.terry\qwen.log` mostró actividad previa de herramientas y un error HTTP 500 de Qwen el 2026-11-12 a las 03:46:24 UTC.
6. La inspección de `scripts/start-terrackia.ps1` confirmó que el arranque actual está configurado para iniciar `llama-server.exe` local, cargar el GGUF local, escuchar en `127.0.0.1:8080` y exportar `QWEN_BASE_URL=http://127.0.0.1:8080/v1`. También usa `-ngl 0`, es decir, sin capas GPU.
7. La búsqueda puntual de nombres `*kaggle*`, `*qwen*` y `*terry*` en la raíz encontró `INSTRUCCION_QWEN_BUILDER.md`, logs y `.terry`, pero no identificó un archivo de Kaggle con esos patrones. Esto no demuestra que no exista en otra carpeta.

## Estado de verificación

- **VERIFICADO:** modelo GGUF presente localmente.
- **VERIFICADO:** acceso directo de inicio automático defectuoso desactivado.
- **VERIFICADO:** configuración de arranque local en puerto 8080.
- **VERIFICADO:** registro histórico con respuesta HTTP 500.
- **PENDIENTE:** Kaggle con dos Tesla T4 operativo y persistencia configurada.
- **PENDIENTE:** endpoint remoto accesible desde Agenmotor.
- **PENDIENTE:** uso real de Qwen por agente principal, workers y orquestador.
- **PENDIENTE:** arranque diario único de TERRY.
- **NO VERIFICADO:** ejecución actual satisfactoria de extremo a extremo.

## Protecciones

No se modificaron permisos, credenciales, secretos, wallets, límites de gasto ni controles de aprobación. No se realizaron pagos, publicaciones ni acciones externas. Los cambios locales preexistentes se deben preservar.


## 2026-11-20 — Revisión de evidencia GitHub (solo lectura)

### TRABAJO REALIZADO

- [VERIFICADO] Confirmada la pila de integración y su ancestry: PR #16 (`fix/qwen-builder-windows-file-verification` → `feat/qwen-builder-runtime-boot-20261115`) y PR #17 (`fix/terry-approval-qwen-constructor-boundary` → rama de PR #16). El merge-base de cada comparación coincide con el SHA de la base correspondiente.
- [VERIFICADO] Revisado el cableado estático del constructor: `src/index.ts` crea `QwenBuilderService`, `SqliteBuilderQueue` y `QwenBuilderExecutor` sobre la misma SQLite; el servicio se ejecuta en un loop independiente.
- [VERIFICADO] Revisada la exclusividad de `local_write`: la cola Qwen consulta solo ese alcance; el orquestador filtra esas tareas y el worker rechaza el dispatch directo cuando el constructor está habilitado.
- [VERIFICADO] Revisado el flujo de aprobación de TERRY: `local_write`, `external` y `financial` quedan en `awaiting_approval`; el token tiene hash, vencimiento de cinco minutos y comparación segura; aprobar consume el token y rechazar deja la tarea `blocked`.
- [VERIFICADO] Confirmada la ruta común `AGENMOTOR_HOME/terry-secure-token` mediante `TERRY_TOKEN_FILE` para el script, el servidor TERRY y el puente local.
- [VERIFICADO] Revisada la barrera Zero-Spend: lista de herramientas financieras denegadas, bloqueo de mutaciones HTTP del gateway en modo local-only y rechazo de checkout en el runtime.
- [VERIFICADO] Revisado el workflow: define typecheck/build/tests/security audit en Node 22/24, validación PowerShell/SQLite en Windows y build del puente/UI.

### TRABAJO EN PROCESO

- [BLOQUEADO] Los dos PR siguen abiertos y en borrador. No se integraron.
- [BLOQUEADO] Ninguno tiene CI verde: los cinco jobs de cada ejecución terminaron en failure con `runner_id=0`, cero pasos y sin logs. La evidencia apunta a falta de asignación de runners; no demuestra fallos de compilación ni pruebas.
- [BLOQUEADO] El script local sigue sin superar el parser. El fragmento aportado no permite localizar la causa original; no se aplicó parche.
- [BLOQUEADO] La configuración revisada apunta a Qwen loopback local y el runtime rechaza URLs no-loopback en modo local-only; la conexión a Kaggle/T4 no está implementada ni probada en esta rama.
- [NO PROBADO] Ejecución real integral en PC, uso por agente principal/workers/orquestador, disponibilidad/persistencia de Kaggle, build de UI y pruebas de expiración/token cruzado.
- [NO PROBADO] Los endpoints de borradores comerciales/marketing de TERRY son escrituras locales autenticadas fuera del flujo de aprobación de tareas; falta decidir si deben quedar exceptuadas o protegidas por aprobación humana.
- [NO PROBADO] La prueba Zero-Spend nueva cubre tres de las seis herramientas listadas; `topup`, `create_payment` y `start_checkout` requieren casos negativos individuales para completar la cobertura.

### Evidencia y referencias

- PR #16: https://github.com/terrackia-png/agenmotor-terrackia/pull/16 — `be3057ea5c3ea43c0f90e5189dcd3f181c99e406`.
- PR #17: https://github.com/terrackia-png/agenmotor-terrackia/pull/17 — `b77e56f21a7f7caf91fb17cac1e0de1fed75a8b4`.
- Base correcta: `feat/qwen-builder-runtime-boot-20261115` — `b7b1a849892a14536f37d6f45526b8094cbbed16`.
- CI PR #16: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43686378977.
- CI PR #17: https://github.com/terrackia-png/agenmotor-terrackia/actions/runs/43687670604.
- Estado: revisión remota de código y documentación; no se ejecutaron tests, procesos locales, Kaggle, pagos, publicaciones ni operaciones externas.
