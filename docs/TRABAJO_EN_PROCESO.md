# Terrackia — Trabajo en proceso

**Última actualización:** 2026-11-19  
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
