# TERRACKIA — REGISTRO MAESTRO DE CONTINUIDAD

**Fecha de corte:** 20 de noviembre de 2026  
**Objetivo:** conservar el estado real del trabajo Qwen/Kaggle/TERRY/Agenmotor y las PR #23/#24. Este documento es la referencia de continuidad para no repetir diagnósticos, compilaciones, descargas ni configuraciones ya realizadas.

## 1. Reglas obligatorias para continuar

1. No reiniciar el proceso desde cero ni pedir al usuario que repita pasos ya documentados.
2. Antes de ejecutar cualquier diagnóstico, consultar este documento y los registros/notebook existentes.
3. No borrar ni reconfigurar builds persistentes que ya funcionen. No recompilar si existe un `llama-server` funcional compatible.
4. No regenerar claves por rutina. No imprimir, copiar al chat ni guardar secretos en texto plano.
5. No afirmar que una integración, test, build, worker u orquestador funciona sin evidencia verificable.
6. No fusionar PR ni realizar acciones externas, financieras o publicaciones sin aprobación humana explícita.
7. Priorizar acciones concretas y comandos cortos. Evitar celdas largas de diagnóstico repetitivo.
8. TERRY es el nombre vigente de la interfaz/puente. El objetivo no es un chatbot aislado: Qwen debe quedar integrado al agente principal, workers y orquestador de Agenmotor.

## 2. Arquitectura y objetivo final

- **Qwen:** Qwen3-Coder-30B-A3B GGUF ejecutado remotamente en Kaggle con dos GPU Tesla T4.
- **Kaggle:** ejecuta `llama.cpp`/`llama-server` y expone una API compatible con OpenAI mediante HTTPS autenticado.
- **TERRY:** interfaz y puente de interacción/orquestación; no debe saltarse las aprobaciones.
- **Agenmotor:** ejecución de agentes y herramientas. Se debe comprobar que la inferencia del agente principal, los workers y el orquestador usa efectivamente el endpoint Qwen remoto.
- **Seguridad:** el servidor local escucha en loopback; el túnel es la única entrada pública. La clave Qwen debe mantenerse secreta. El token GitHub es independiente y no debe entregarse a Qwen.
- **Aprobaciones:** acciones externas requieren aprobación humana; mantener guardas Zero-Spend. Sin pagos, transferencias, contratación, publicaciones ni movimientos de fondos automáticos.

## 3. Kaggle / Qwen — hechos documentados

### Hardware y modelo

- Se detectaron **2 × NVIDIA Tesla T4**, 15.360 MiB cada una, compute capability 7.5.
- CUDA Toolkit 13.0.88; `nvcc` en `/usr/local/cuda/bin/nvcc`.
- Driver NVIDIA reportado por `nvidia-smi`: 580.178.04.
- Modelo GGUF encontrado en el dataset Kaggle:  
  `/kaggle/input/models/qwen-lm/qwen-3/gguf/30b-a3b/1/Qwen3-30B-A3B-Q4_K_M.gguf`
- Repositorio llama.cpp: `/kaggle/working/llama.cpp`.
- Build que aparece en los registros de ejecución funcional: `/kaggle/working/llama.cpp/build-t4`.
- Ejecutable esperado en ese build: `/kaggle/working/llama.cpp/build-t4/bin/llama-server`.
- Registro de servidor documentado: `/kaggle/working/qwen-server.log`.

### Compilación: error inicial y aprendizaje

- La primera configuración CMake con `-DGGML_CUDA=ON` falló porque CMake no creó el target `CUDA::cuda_driver`.
- Intentar pasar `-DCUDA_CUDA_LIBRARY=...` no resolvió el problema: esa variable no fue utilizada por el proyecto.
- En el cache se observó `CUDA_cuda_driver_LIBRARY-NOTFOUND`.
- El driver real estaba disponible en `/usr/local/nvidia/lib64/libcuda.so*`; también existían bibliotecas de compatibilidad en `/usr/local/cuda/compat/`.
- No repetir las mismas variantes fallidas de CMake ni borrar builds que funcionen.
- Los registros posteriores sí documentan un build separado `build-t4` y un proceso `build-t4/bin/llama-server` utilizando ambas T4. Por tanto, el error inicial no debe confundirse con el estado posterior.
- Si hace falta validar compilación en una sesión nueva, primero comprobar si el ejecutable del build `build-t4` está disponible en almacenamiento persistente/dataset. No iniciar otra compilación por defecto.

### Configuración de ejecución registrada

- Usar ambas GPU con `--split-mode layer --tensor-split 1,1 -ngl 99`.
- Contexto inicial documentado: 4096.
- Puerto local: 8080.
- Flash Attention activado en la configuración descrita.
- Endpoints de comprobación:
  - `GET http://127.0.0.1:8080/health`
  - `GET http://127.0.0.1:8080/v1/models`
  - chat: `POST http://127.0.0.1:8080/v1/chat/completions`

### Evidencia de inferencia que sí aparece en el registro

En una ejecución del 20/11/2026 se documentó:

- `/health` devolvió `{"status":"ok"}`.
- Chat completions devolvió texto de prueba `QWEN FUNCIONANDO`.
- Rendimiento medido en esa prueba: 69,99 tokens/s de generación y 157,52 tokens/s de prompt.
- 126 tokens generados.
- `nvidia-smi` mostró el mismo proceso `llama-server` usando ambas GPU: aproximadamente 9.458 MiB en GPU 0 y 8.980 MiB en GPU 1 (otra lectura cercana: 9.461/8.983 MiB).

**Alcance de esta evidencia:** demuestra que Qwen respondió y que el servidor distribuyó carga entre dos T4 en esa sesión. No demuestra por sí sola que el túnel remoto, la autenticación, TERRY ni Agenmotor estén conectados de extremo a extremo.

### Claves y autenticación — no confundir estados

- En Windows existe una clave `QWEN_REMOTE_API_KEY` protegida/guardada en el flujo local DPAPI, según el estado previo del proyecto. No volver a generarla ni pedir que la pegue en el chat.
- En Kaggle se intentó leer `GITHUB_TOKEN` y `QWEN_REMOTE_API_KEY` desde `UserSecretsClient`.
- Un registro devolvió error indicando que el kernel ID `145671854` no tenía un Secret llamado `GITHUB_TOKEN`. Eso significa que ese Secret no estaba adjuntado/disponible para ese kernel; no demuestra que la clave de GitHub no exista en otro lugar.
- Otro registro intenta obtener `QWEN_REMOTE_API_KEY` desde Kaggle Secrets, pero el archivo no aporta evidencia concluyente y actual de que el Secret estuviera correctamente creado y adjuntado en el notebook activo.
- En una ejecución anterior se indicó expresamente “API key todavía no configurada”; luego hubo intentos de leer el Secret. El estado final de la clave en Kaggle queda **pendiente de verificación no destructiva**.
- Nunca imprimir la clave ni incluirla en este documento, notebook público, logs, GitHub o mensajes.

### Túnel HTTPS

- El diseño documentado usa Cloudflare Quick Tunnel (`cloudflared`) hacia `http://127.0.0.1:8080`.
- `llama-server` debe escuchar sólo en loopback; no exponer directamente el puerto 8080.
- El túnel debe levantarse únicamente después de validar servidor, autenticación e inferencia/tool calling.
- La URL Quick Tunnel cambia al recrearse y sólo vive mientras el proceso/sesión esté activo. No tratar una URL vieja como permanente.
- No hay evidencia concluyente en el material inspeccionado de una URL HTTPS activa y autenticada vigente al corte.

### Importante: no confundir las pruebas

- **Inferencia local dentro de Kaggle:** sí documentada como exitosa.
- **Uso de ambas Tesla T4:** sí documentado por `nvidia-smi`.
- **Tool calling nativo `QWEN_E2E_OK`:** el notebook contiene una prueba diseñada para exigir `qwen_probe`, pero no se debe afirmar aprobada si no se conserva su salida exitosa.
- **API remota autenticada desde Windows:** pendiente de evidencia vigente.
- **TERRY → Agenmotor → Qwen → TERRY:** pendiente de E2E.
- **Agente principal + workers + orquestador en Qwen:** pendiente de verificación/implementación.

## 4. PR de GitHub — estado al corte

Repositorio: `terrackia-png/agenmotor-terrackia`

### PR #23

URL: https://github.com/terrackia-png/agenmotor-terrackia/pull/23

- Estado: abierta y en borrador; no fusionada.
- Base: `fix/qwen-constructor-dev-api-windows-20261117`.
- Head: `feat/qwen-kaggle-remote-constructor`.
- Último commit registrado: `f6384610f28eec719f9cb11e6c7e6ed10720931a`.
- Mensaje: `fix: start remote Qwen runtime with supported --run command`.
- Cambio concreto: `scripts/start-terrackia.ps1` cambió el argumento del supervisor de `--run-local` a `--run`, porque la rama ya no acepta `--run-local`.
- La descripción de PR se corrigió para aclarar que integra el **constructor Qwen remoto**, no que ya haya conectado la inferencia de todos los agentes.
- Seguridad documentada: token GitHub read-only, limitado al repositorio y guardado en Windows; Qwen no recibe token y no puede hacer push, crear PR, fusionar ni publicar.
- Windows no debe iniciar llama.cpp local ni usar `TERRACKIA_LOCAL_ONLY` en esta ruta remota.

**CI:** el workflow run asociado al commit f6384610 es run ID `44750211302` (run #1763). Los seis jobs reportaron `failure` con `runner_id=0`, sin pasos ni logs:
`terrackia-bridge-ui`, `build-and-test (22)`, `security-audit`, `windows-node24-sqlite`, `build-and-test (24)`, `qwen-constructor-ui`.

Interpretación: no hay evidencia de que tests/build/typecheck hayan llegado a ejecutarse. Esto apunta a fallo de asignación/infraestructura de runners de GitHub Actions; no permite concluir ni que el código pasó ni que falló en tests. Los reintentos tampoco consiguieron runners.

No marcar PR #23 como terminada ni fusionarla hasta obtener CI ejecutado y pruebas E2E reales.

### PR #24

URL: https://github.com/terrackia-png/agenmotor-terrackia/pull/24

- Estado: cerrada, no fusionada.
- Título: `Superseded: Qwen local-only verification (replaced by Kaggle remote)`.
- La PR probaba configuración local-only por loopback (`QWEN_BASE_URL`, `configureQwenLocalOnly()`).
- PR #23 reemplaza esa arquitectura por Qwen remoto en Kaggle. Mezclar la PR #24 podría reintroducir una ruta local-only incompatible.
- Se cerró como obsoleta/sustituida; no se fusionó ningún cambio y no se modificó la rama base por ese cierre.
- Los tests de PR #24 tampoco se ejecutaron por el problema de runners.
- No reabrir ni fusionar automáticamente.

## 5. Qué falta para considerar terminado el objetivo

1. **Persistencia Kaggle:** confirmar que el notebook, el dataset GGUF y el runtime compilado `build-t4` están guardados como artefactos/datasets reutilizables. El directorio `/kaggle/working` es temporal; no asumir persistencia tras terminar una sesión.
2. **Arranque rápido:** construir/usar un único arranque idempotente que reutilice el binario ya compilado, encuentre el GGUF existente, compruebe si el puerto 8080 ya está ocupado y no mate/reinicie un servidor sano innecesariamente.
3. **Autenticación Kaggle:** verificar sin mostrar secretos que `QWEN_REMOTE_API_KEY` está disponible para el notebook activo y que las peticiones sin clave son rechazadas y con clave autorizada responden.
4. **Tool calling:** conservar salida explícita de la prueba nativa de función `qwen_probe` y la marca `QWEN_E2E_OK` antes de abrir el túnel.
5. **Túnel:** verificar que `cloudflared` está activo, que el endpoint HTTPS llega al servidor correcto y que exige Bearer token.
6. **Windows:** reutilizar la clave DPAPI ya guardada y el mecanismo ya preparado; probar `/health`, `/v1/models` y chat remoto sin pedir que el usuario vuelva a copiar claves ni reconstruir el setup.
7. **Agenmotor:** revisar el flujo real de inferencia en `src/index.ts`, `runAgentLoop`, `InferenceRouter`, `UnifiedInferenceClient`, `workerInference` y proveedor/registry. Implementar o completar el routing de agente principal, workers y orquestador al mismo Qwen remoto con fallback explícito y observable, sin asumir que el constructor por sí solo los conecta.
8. **TERRY Bridge:** probar ida y vuelta real TERRY → Agenmotor → Qwen → TERRY.
9. **Aprobaciones:** probar que acciones sensibles quedan en `awaiting_approval`/`pending` y que tokens de aprobación son de un solo uso; sin aprobación no hay ejecución externa.
10. **CI:** resolver asignación de runners de GitHub Actions y ejecutar los seis jobs reales. Guardar enlaces/IDs y resultados. No reinterpretar `runner_id=0` como test fallido de código.
11. **Cierre:** sólo después de los puntos anteriores, actualizar PR #23, retirar el estado draft si corresponde y pedir aprobación antes de fusionar.

## 6. Orden de continuación para evitar repetir trabajo

**Primero:** revisar el estado actual de PR #23 y el commit `f6384610...`; no recrear la PR ni volver a aplicar el fix `--run`.

**Segundo:** comprobar la existencia del artefacto persistente `llama-server` de `build-t4` y del GGUF. Si están disponibles, usarlos directamente. No volver a compilar.

**Tercero:** arrancar el runtime con una sola celda/script idempotente. Primero comprobar `/health` y procesos/puerto; sólo iniciar si no hay servidor sano.

**Cuarto:** validar autenticación, inferencia y tool calling; sólo después activar Cloudflare Tunnel.

**Quinto:** desde Windows, probar el endpoint remoto con el secreto DPAPI existente sin mostrarlo.

**Sexto:** terminar routing de inferencia en Agenmotor para principal/workers/orquestador y hacer E2E con TERRY.

**Séptimo:** resolver runners CI y ejecutar pruebas reales. Mantener PR #23 abierta hasta entonces.

## 7. Registro de hechos no demostrados / prohibiciones de afirmación

No afirmar todavía:

- que PR #23 está completa o fusionada;
- que los seis jobs CI pasaron;
- que QWEN_E2E_OK/tool calling pasó, salvo que se recupere su salida exitosa;
- que el endpoint remoto HTTPS está activo hoy;
- que TERRY está conectado de extremo a extremo;
- que agente principal, workers y orquestador usan Qwen;
- que la clave Kaggle está correctamente adjuntada en el kernel activo;
- que el runtime de `/kaggle/working` persiste tras cerrar sesión.

## 8. Referencias

- PR #23: https://github.com/terrackia-png/agenmotor-terrackia/pull/23
- PR #24: https://github.com/terrackia-png/agenmotor-terrackia/pull/24
- Repositorio: https://github.com/terrackia-png/agenmotor-terrackia
- Modelo Kaggle documentado: `/kaggle/input/models/qwen-lm/qwen-3/gguf/30b-a3b/1/Qwen3-30B-A3B-Q4_K_M.gguf`
- Runtime Kaggle documentado: `/kaggle/working/llama.cpp/build-t4/bin/llama-server`
- Puerto local: `8080`

---

**Regla de actualización:** cada sesión de trabajo debe agregar fecha, acción concreta, evidencia (commit, run ID, salida de prueba o ruta) y estado. No sobrescribir la historia ni borrar errores previos: registrar qué error quedó resuelto y cómo se comprobó.