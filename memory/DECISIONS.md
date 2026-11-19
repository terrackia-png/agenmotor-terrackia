# Decisiones técnicas — Terrackia / Qwen

## Vigentes

### D-001 — Separación memoria y cómputo
- GitHub conserva código, decisiones, documentación y checkpoints textuales sanitizados.
- Kaggle proporciona GPU y ejecuta Qwen.
- GGUF y runtime CUDA se conservan en Datasets privados/versionados de Kaggle, no en GitHub.

### D-002 — Qwen remoto en Kaggle
- Objetivo: Qwen3-Coder-30B-A3B-Instruct GGUF sobre dos Tesla T4 mediante llama.cpp CUDA.
- Endpoint llama-server local a loopback en Kaggle; exposición externa solo mediante túnel HTTPS autenticado.
- URL del túnel es efímera y debe validarse en cada sesión.

### D-003 — Separación de credenciales
- `QWEN_REMOTE_API_KEY` vive en Kaggle Secrets y en almacenamiento local protegido por DPAPI para Agenmotor.
- Token GitHub no se envía a Kaggle ni al prompt de Qwen.
- El puente GitHub de Qwen permanece de solo lectura.
- Publicar memoria requiere revisión/aprobación humana desde el host confiable.

### D-004 — Aprobación y seguridad
- TERRY mantiene el puente de aprobación humana.
- No se fusionan PR, publican cambios, ejecutan gastos ni reanudan tareas con escrituras parciales automáticamente.
- Si falla Kaggle, marcar BLOCKED y revisar checkpoint antes de reanudar.

## Pendiente de validar
- Compatibilidad efectiva de la cuantización y contexto con VRAM de las dos T4.
- Persistencia y compatibilidad del binario llama.cpp entre versiones del entorno Kaggle.
- Inferencia real, tool-calling y consumo desde Agenmotor.
