> **Archivado en E1 (2026-12-11). Documento reemplazado; se conserva solo como historial.**
> Reemplazado por: [`AGENTS.md`](../../AGENTS.md) (roles, circuito, perfiles brain-local / brain-kaggle y reglas), [`README.md`](../../README.md) (estado real por componente) y [`docs/prompts/`](../prompts/) (prompt del cerebro de TERRY; el constructor Qwen se descartó el 12/12/2026).
> Decisión vigente: el cerebro por defecto de TERRY es brain-local (llama.cpp en la PC, solo CPU, `-ngl 0`); Kaggle queda solo para pruebas y evaluación del modelo. No uses este documento como instrucción.

# Qwen3-30B-A3B — handoff técnico y prompt para Claude
Fecha: 2026-11-20
Repositorio: `terrackia-png/agenmotor-terrackia`
Rama de documentación: `main`

## Objetivo del trabajo

Dejar Qwen3-30B-A3B operativo y accesible desde Windows mediante una interfaz de chat sencilla (acceso directo de escritorio), conectado a Kaggle/Tesla T4 y posteriormente integrado de forma verificable con Agenmotor. El usuario no quiere depender de abrir y ejecutar manualmente un notebook cada vez. No afirmar disponibilidad 24/7 mientras el alojamiento dependa de una sesión temporal de Kaggle.

## Modelo y hardware registrados

- Modelo objetivo: Qwen3-30B-A3B, GGUF Q4_K_M.
- En Kaggle se localizaron modelos bajo:
  `/kaggle/input/models/qwen-lm/qwen-3/gguf/30b-a3b/1/`
- Se listaron variantes Q4_K_M y Q5_0; el archivo Q4_K_M listado tenía aproximadamente 18.56 GB.
- En una sesión anterior se detectaron dos GPU Tesla T4, aproximadamente 15,360 MiB cada una. Esto no prueba que sigan asignadas a la sesión actual; volver a verificar al iniciar.
- El objetivo es aprovechar las dos T4 si la configuración de llama.cpp y la memoria lo permiten. No dar por hecho que ambas están siendo usadas.

## Estado operativo más reciente comunicado (20-11-2026)

Salida aportada por el usuario:
- Un proceso `llama-server` PID 13922 figuraba como `Zs [llama-server] <defunct>`.
- El puerto `127.0.0.1:8080` figuraba en LISTEN y asociado a otro PID: 13908 (`llama-server`).
- La ayuda de llama-server muestra soporte para `--api-key KEY` y `--api-key-file`.
- Se generó/actualizó un documento en la sesión Kaggle: `/kaggle/working/TERRACKIA_QWEN_KAGGLE.md`.

Interpretación estricta:
- PID 13922 zombi no es una instancia sana.
- PID 13908 escuchando en 8080 solo demuestra que hay un socket abierto; NO confirma que el modelo terminó de cargar ni que `/health`, `/v1/models` o una inferencia real respondan.
- No tenemos evidencia en esta última salida de una inferencia remota exitosa.
- El usuario informa errores Cloudflare/túnel 102 y enlaces que no funcionan. La URL del Quick Tunnel cambia al reiniciar la sesión; no inventar ni reutilizar una URL vieja.
- La disponibilidad de Kaggle puede terminar cuando se detiene/expira la sesión. No prometer servicio permanente.

## Integración Agenmotor ya documentada en el repositorio

Documento existente:
- `docs/CONNECT_QWEN_KAGGLE_TO_AGENMOTOR.md`
- Variables previstas: `QWEN_BASE_URL` (URL actual del túnel terminada en `/v1`), `QWEN_API_KEY` (secreto Kaggle `QWEN_REMOTE_API_KEY`), `QWEN_MODEL=qwen3-30b-a3b`.
- No subir URL del túnel ni clave a GitHub.
- El documento advierte correctamente que el código/configuración no equivalen a prueba de runtime; falta probar una conversación real desde Agenmotor y confirmar el modelo de respuesta.
- La integración pretende dirigir el cliente principal, workers y tiers del orquestador a Qwen cuando está configurado, sin fallback silencioso a proveedores pagos. Verificarlo en el código real antes de afirmar que está completo.

Commits recientes que ya aparecen en GitHub (no duplicar trabajo sin revisar):
- `790fbe7` Complete Qwen base URL and API key routing
- `30c8e83` Complete Qwen backend selection and typing
- `301ebc2` Prioritize configured Qwen endpoint for Qwen model IDs
- `6720e3f` Pass Qwen endpoint settings into inference backend routing
- `52bea0d` Route orchestrator inference tiers exclusively to configured Kaggle Qwen
- `6e119fd` Correct Qwen endpoint version suffix normalization
- `b8678cc` Keep OpenAI-compatible /v1 base URL for unified Qwen client
- `583e50b` Document Kaggle Qwen connection settings for Agenmotor

Rama local de trabajo conocida anteriormente:
`fix/qwen-constructor-dev-api-windows-20261117`

Checkout local conocido:
`C:\Users\rozal\Documents\GitHub\agenmotor-terrackia`

No asumir que el checkout local está sincronizado con `main`. Inspeccionar estado, rama, remotos y commits antes de tocarlo. No hacer reset, clean, checkout destructivo, rebase ni pull que sobrescriba trabajo local.

## Seguridad y restricciones obligatorias

- Nunca pedir ni imprimir `QWEN_REMOTE_API_KEY`; nunca guardarla en código, documentación, logs, commits ni mensajes.
- Nunca publicar una URL de túnel activa junto con la clave.
- Usar autenticación `--api-key` o `--api-key-file`; no dejar el servidor expuesto sin autenticación.
- Preferir bind a localhost dentro del entorno y túnel autenticado; validar origen, cabeceras y ruta.
- No desactivar aprobaciones humanas de Agenmotor/TERRY.
- No habilitar transferencias, pagos, compras, despliegues, publicaciones ni movimientos financieros.
- No instalar servicios pagos ni incurrir en gastos. Prioridad Zero-Spend.
- Mantener respuestas en español; validar explícitamente una pregunta en español.
- No confundir Qwen3-30B-A3B con el anterior Qwen3-Coder-30B-A3B local de Windows.
- No declarar Qwen operativo por ver LISTEN, por compilar, por pasar TypeScript ni por mostrar una URL.

## Criterios de aceptación (evidencia requerida)

1. GPU: salida de `nvidia-smi` que confirme las T4 realmente asignadas y uso de VRAM.
2. Servidor: un solo proceso llama-server sano; puerto 8080 correcto; `/health` exitoso.
3. API: `/v1/models` devuelve el modelo esperado y una petición autenticada `/v1/chat/completions` devuelve respuesta coherente en español.
4. Túnel: URL recién generada, prueba HTTP autenticada desde Windows, sin error 102/502/ENOTFOUND.
5. Persistencia: guardar notebook, scripts, configuración no secreta e instrucciones en GitHub/Drive de forma que no haya que recompilar o descargar de nuevo innecesariamente.
6. Windows: acceso directo de escritorio que abre un chat web/app y muestra claramente conectado/desconectado; si Kaggle está detenido, informar que el backend no está disponible y no simular respuestas.
7. Agenmotor: una prueba real desde la interfaz/agent, con identificación de modelo Qwen en respuesta/log y sin fallback a otro proveedor.
8. Verificar main agent, workers y orquestador por separado; una prueba del cliente principal no demuestra las demás rutas.

## Prompt para Claude (copiar desde aquí)

Actuá como ingeniero senior de infraestructura ML, llama.cpp, Kaggle, Cloudflare Tunnel, Windows y TypeScript/Agenmotor. Continuá este trabajo desde el estado real del repositorio; no empieces de cero y no repitas diagnósticos ya comprobados.

OBJETIVO PRIORITARIO:
Conseguir Qwen3-30B-A3B Q4_K_M funcionando de verdad en Kaggle con las Tesla T4 disponibles y accesible desde Windows con autenticación; después dejar un acceso directo de escritorio que abra una interfaz de chat estilo ChatGPT. Integrar con Agenmotor solo después de verificar el endpoint real.

PRIMER PASO OBLIGATORIO:
1. Inspeccioná `git status --short --branch`, `git log -12 --oneline --decorate`, `git remote -v`, archivos de continuidad y cambios locales.
2. Identificá la rama correcta y compará con `main`. No hagas `git reset`, `git clean`, checkout destructivo, rebase ni sobrescribas archivos modificados.
3. Leé `docs/CONNECT_QWEN_KAGGLE_TO_AGENMOTOR.md`, este handoff, el script `scripts/qwen-kaggle-proxy.mjs` si existe, y la implementación efectiva de provider registry, inference client, workers y orquestador.
4. Informá en pocas líneas qué está comprobado, qué falta y cuál es el siguiente paso. No pidas al usuario repetir información que ya está aquí.

DIAGNÓSTICO Y RECUPERACIÓN:
- En Kaggle verificar primero `nvidia-smi`, rutas de modelo y espacio disponible. Confirmar si las dos Tesla T4 están realmente asignadas.
- Verificar el archivo exacto Qwen3-30B-A3B Q4_K_M en `/kaggle/input/models/qwen-lm/qwen-3/gguf/30b-a3b/1/`; no sustituirlo por Qwen3-Coder local sin autorización.
- Examinar procesos llama-server y propietario de 8080. Resolver procesos zombi/duplicados sin matar procesos ajenos; dejar una sola instancia sana.
- Revisar el log completo de carga y los parámetros CUDA/offload. No afirmar uso de GPU por solo compilar con CUDA.
- Lanzar llama-server con autenticación `--api-key` o `--api-key-file`, endpoint OpenAI compatible y configuración de GPU apropiada a la memoria. No exponer la clave en salida.
- Probar localmente en Kaggle `/health`, `/v1/models` y una inferencia real `/v1/chat/completions` con pregunta en español. Registrar solo status, latencia, modelo y resultado no sensible.
- Solo después iniciar/reparar Cloudflare Quick Tunnel. Capturar URL nueva de la sesión y verificar desde Windows con clave sin imprimirla. Investigar específicamente error 102, 502, ENOTFOUND y EADDRINUSE. No reutilizar URL caducada.
- Si Kaggle detiene la sesión, explicar la limitación: un acceso directo no mantiene vivo un backend apagado. No prometer 24/7 con Kaggle.

WINDOWS / EXPERIENCIA DE USO:
- Preparar un acceso directo llamado QWEN en el escritorio que abra una interfaz de chat limpia en navegador o app local.
- Mostrar estado backend: conectado, desconectado, verificando. No simular respuestas cuando no hay conexión.
- La app local debe leer URL y API key desde variables/almacenamiento seguro local; no hardcodear secretos ni escribirlos al repo.
- No volver a crear enlaces de descarga ficticios. Si se entrega archivo, generar un archivo real en el checkout y confirmar ruta.

AGENMOTOR:
- Revisar y probar configuración `QWEN_BASE_URL`, `QWEN_API_KEY`, `QWEN_MODEL=qwen3-30b-a3b`.
- Asegurar normalización exacta de base URL con sufijo `/v1` sin duplicarlo.
- Confirmar que main inference client, worker inference y cada tier del orquestador usan el endpoint Qwen configurado.
- Cuando Qwen está seleccionado, no permitir fallback silencioso a proveedor pago.
- Ejecutar pruebas automatizadas relevantes y luego una prueba real de inferencia desde Agenmotor.
- Verificar aprobación humana antes de herramientas que escriban o ejecuten acciones. No eludir guardrails.

FORMA DE TRABAJO:
- Celdas Kaggle cortas, salida breve y accionable; evitar largas compilaciones y descargas repetidas.
- Reutilizar artefactos persistidos si se verifican íntegros; no recompilar ni descargar sin necesidad.
- Hacer un paso por vez, con evidencia observable antes de avanzar.
- No marcar tareas como terminadas sin logs/salidas que lo demuestren.
- No pedir ni mostrar claves/tokens.
- Al terminar, actualizar este handoff con hechos nuevos, pruebas, comandos exactos no secretos, commits y pendientes. Hacer commit en la rama correcta sin perder cambios del usuario.

RESULTADO ESPERADO:
Un Qwen3-30B-A3B que responde realmente en español desde Kaggle, autenticado y accesible desde Windows mediante el acceso directo QWEN; después, integración comprobada en main agent, workers y orquestador de Agenmotor. Si Kaggle no ofrece continuidad permanente, presentar esa limitación con claridad y no fingir disponibilidad 24/7.
