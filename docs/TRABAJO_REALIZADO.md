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
