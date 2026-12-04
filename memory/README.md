# Memoria operativa Terrackia / Qwen

Esta carpeta conserva memoria técnica textual y checkpoints pequeños. GitHub es la fuente de verdad para decisiones y estado del trabajo; Kaggle ejecuta el modelo y conserva GGUF/runtime en Datasets privados versionados.

## Reglas
- No guardar tokens, claves, cookies, secretos, datos personales ni URLs con credenciales.
- No guardar modelos GGUF, binarios CUDA, carpetas build, bases SQLite ni logs crudos.
- Registrar solo hechos verificados y citar commit/salida de evidencia cuando corresponda.
- Usar VERIFIED / BLOCKED / NOT TESTED; nunca convertir configuración en prueba de funcionamiento.
- Revisar `git diff -- memory/` antes de cada commit.
- Los cambios a esta carpeta se publican desde un host confiable con aprobación humana. Qwen conserva acceso GitHub de solo lectura.

Archivos:
- `SESSION_STATE.md`: último estado confirmado y próximo paso.
- `DECISIONS.md`: decisiones técnicas vigentes.
- `RUNTIME_MANIFEST.json`: inventario no secreto de versiones y validaciones.
- `checkpoints/`: checkpoints de tareas suspendidas, sanitizados.
- `logs/`: solo resúmenes sanitizados.
