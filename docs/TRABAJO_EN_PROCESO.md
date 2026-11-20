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
