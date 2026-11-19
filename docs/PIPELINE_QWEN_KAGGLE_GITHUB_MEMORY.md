# Pipeline operativo: Qwen en Kaggle + memoria persistente en GitHub

**Proyecto:** Terrackia / Agenmotor  
**Rama de trabajo:** `feat/qwen-kaggle-remote-constructor`  
**Notebook existente:** `kaggle/terrackia-qwen-remote.ipynb`  
**Modelo:** Qwen3-Coder-30B-A3B-Instruct GGUF  
**GPU objetivo:** 2 × Tesla T4  
**Estado:** procedimiento documentado; la ejecución real debe verificarse en Kaggle.

## 0. Principios y límites

1. GitHub es la fuente de verdad para código, documentación, decisiones y memoria textual/checkpoints pequeños.
2. Kaggle es el entorno temporal de cómputo. No tratar `/kaggle/working` como almacenamiento permanente.
3. El GGUF y el binario compilado de llama.cpp se conservan en un **Kaggle Dataset privado/versionado**, no en GitHub. No subir modelos/binarios grandes al repositorio.
4. No guardar claves, tokens, cookies, URLs privadas con credenciales, datos personales ni secretos en GitHub, notebook, logs o prompts.
5. Qwen no recibe el token GitHub. El puente GitHub de Agenmotor sigue siendo de solo lectura. La escritura de memoria/código en GitHub se hace desde el host confiable (Windows) y requiere revisión/aprobación humana.
6. Una sesión Kaggle nueva implica URL de túnel nueva. No reusar una URL antigua sin health-check.
7. Ningún paso hace merge, push de código de producto, publicación, pago o gasto automático.

## 1. Estructura de memoria en GitHub

Crear y mantener estos archivos en una rama de memoria o en la rama de trabajo aprobada:

```text
memory/
  README.md
  SESSION_STATE.md
  DECISIONS.md
  RUNTIME_MANIFEST.json
  checkpoints/
    README.md
    <task-id>.json
  logs/
    README.md
```

- `SESSION_STATE.md`: último estado confirmado, objetivo siguiente, bloqueos y comandos pendientes.
- `DECISIONS.md`: decisiones técnicas con fecha, motivo y estado (propuesta/aprobada/reemplazada).
- `RUNTIME_MANIFEST.json`: versiones y hashes no secretos: commit del repo, commit de llama.cpp, versión CUDA, nombre/hash del modelo, cuantización, parámetros y fecha de validación.
- `checkpoints/<task-id>.json`: estado de tarea, archivos tocados, validaciones y siguiente paso. Nunca incluir secretos ni contenido privado innecesario.
- `logs/`: solo resúmenes sanitizados; no copiar logs completos que puedan contener tokens, URL sensibles o datos del usuario.

Cada actualización debe diferenciar **VERIFIED**, **BLOCKED** y **NOT TESTED**. No marcar una etapa como verificada por haberla configurado: exige salida observable.

## 2. Preparación persistente en Kaggle (una sola vez por versión de runtime)

En Kaggle:

1. Abrir `kaggle/terrackia-qwen-remote.ipynb` desde la rama indicada e importar/guardar una copia privada en tu cuenta.
2. Activar el acelerador GPU **x2** y comprobar que Kaggle asignó dos GPU CUDA Tesla T4.
3. Crear/adjuntar un Dataset privado para el GGUF, por ejemplo `terrackia-qwen-model`. Añadir el archivo aprobado `Qwen3-Coder-30B-A3B-Instruct-Q3_K_M.gguf`. No subirlo a GitHub.
4. Crear/adjuntar un segundo Dataset privado para el runtime compilado, por ejemplo `terrackia-qwen-runtime`, con el binario `llama-server` y los archivos de runtime estrictamente necesarios. Versionarlo cuando cambie el commit de llama.cpp, CUDA o los flags de compilación.
5. Crear Kaggle Secret `QWEN_REMOTE_API_KEY` con una clave aleatoria de al menos 32 caracteres generada en Windows por `scripts/generate-qwen-remote-key.ps1`. No escribir la clave en celdas ni en GitHub.

**Persistencia real:** los Datasets adjuntos sobreviven al reinicio de una sesión. El contenido de `/kaggle/working` no. Después de una compilación nueva, empaquetar el runtime y publicar una nueva versión del Dataset privado mediante el flujo de subida de Kaggle desde el equipo confiable. No guardar tokens Kaggle dentro de la notebook ni pasarlos a Qwen.

## 3. Arranque diario de Kaggle

Abrir la notebook guardada, verificar que estén adjuntos ambos Datasets y ejecutar las celdas en orden.

### Celda A — preflight de GPU, modelo y runtime

```python
import os, shutil, subprocess
from pathlib import Path
import torch

assert torch.cuda.is_available(), "CUDA no disponible"
assert torch.cuda.device_count() >= 2, f"Se requieren 2 GPU; detectadas: {torch.cuda.device_count()}"
gpu_names = [torch.cuda.get_device_name(i) for i in range(2)]
print("GPU:", gpu_names)
assert all("T4" in name for name in gpu_names), "Las GPU asignadas no son las Tesla T4 esperadas"

# Ajustar estas rutas a los nombres/rutas reales de los Datasets adjuntos.
MODEL = Path("/kaggle/input/terrackia-qwen-model/Qwen3-Coder-30B-A3B-Instruct-Q3_K_M.gguf")
SERVER = Path("/kaggle/input/terrackia-qwen-runtime/llama-server")

assert MODEL.is_file(), f"Falta el GGUF: {MODEL}"
assert SERVER.is_file(), f"Falta llama-server: {SERVER}"
assert os.access(SERVER, os.X_OK), "llama-server no tiene permiso de ejecución"

os.environ["QWEN_MODEL_PATH"] = str(MODEL)
os.environ["LLAMA_SERVER_PATH"] = str(SERVER)
print("PREFLIGHT_OK")
print("Modelo:", MODEL.name, "bytes:", MODEL.stat().st_size)
print("Runtime:", SERVER)
```

Si todavía no existe el Dataset de runtime, usar la primera celda de la notebook actual para clonar y compilar llama.cpp con CUDA. No recompilar si el binario persistido coincide con el manifiesto. Tras compilar y validar, conservar el runtime en una nueva versión del Dataset privado.

### Celda B — iniciar Qwen y validar

Ejecutar la celda de arranque ya incluida en la notebook. Esta:

- lee `QWEN_REMOTE_API_KEY` desde Kaggle Secrets;
- exige dos GPU CUDA;
- inicia `llama-server` en loopback, puerto 8000, con `--n-gpu-layers 99`, `--split-mode layer` y `--tensor-split 1,1`;
- espera `/health`;
- ejecuta una inferencia real con tool-calling nativo;
- solo si ambas pruebas pasan, inicia Cloudflare Tunnel y muestra la URL HTTPS.

La marca exigida es:

```text
QWEN_E2E_OK: inference and native tool calling verified on Kaggle GPUs.
QWEN_REMOTE_BASE_URL=https://<host-efimero>.trycloudflare.com
```

No compartir la clave. La URL es efímera y cambia cuando se reinicia Kaggle. Mantener viva la sesión mientras Agenmotor usa Qwen.

### Celda C — comprobación adicional

```python
import os, requests
from kaggle_secrets import UserSecretsClient

key = UserSecretsClient().get_secret("QWEN_REMOTE_API_KEY")
base = "http://127.0.0.1:8000"
h = {"Authorization": f"Bearer {key}"}
health = requests.get(base + "/health", headers=h, timeout=10)
models = requests.get(base + "/v1/models", headers=h, timeout=20)
assert health.ok and models.ok, (health.status_code, models.status_code)
assert models.json().get("data"), "El servidor no anuncia modelos"
print("LOCAL_QWEN_HEALTH_OK")
print("MODEL_COUNT:", len(models.json()["data"]))
```

## 4. Conectar Agenmotor en Windows

Solo después de ver `QWEN_E2E_OK` y la URL HTTPS:

1. En el repositorio local, ejecutar:

```powershell
Set-Location "$HOME\Documents\GitHub\agenmotor-terrackia"
git status -sb
git switch feat/qwen-kaggle-remote-constructor
powershell -ExecutionPolicy Bypass -File .\scripts\configure-qwen-kaggle-remote.ps1
```

2. Pegar la URL HTTPS de la sesión actual cuando el script la solicite.
3. El script recupera la clave DPAPI local y valida `/v1/models`. La clave no debe pasarse como argumento ni guardarse en el repositorio.
4. Reiniciar Agenmotor/constructor para que lea las variables del usuario.
5. Verificar desde el host que el endpoint responde y que el constructor muestra modo `kaggle-remote`.

No ejecutar Qwen local en Windows. Windows aloja Agenmotor, sus herramientas y el puente de aprobación; la inferencia corre en Kaggle.

## 5. Memoria persistente y recuperación de tareas

Al terminar cada sesión o hito, generar un resumen sanitizado con:

- fecha UTC;
- rama y commit de Agenmotor;
- estado Kaggle (GPU/modelo/runtime);
- hash del modelo y commit de llama.cpp;
- resultado de health, inferencia y tool-calling;
- tareas iniciadas, terminadas o bloqueadas;
- archivos cambiados y pruebas ejecutadas;
- siguiente paso exacto.

Guardar ese resumen en `memory/SESSION_STATE.md` y, si hay una tarea suspendida, en `memory/checkpoints/<task-id>.json`.

Ejemplo de checkpoint:

```json
{
  "schema_version": 1,
  "task_id": "TASK_ID",
  "updated_at_utc": "YYYY-MM-DDTHH:MM:SSZ",
  "repo": "terrackia-png/agenmotor-terrackia",
  "branch": "feat/qwen-kaggle-remote-constructor",
  "commit": "COMMIT_SHA",
  "status": "BLOCKED",
  "runtime": {
    "provider": "kaggle",
    "gpu": ["Tesla T4", "Tesla T4"],
    "model_file": "Qwen3-Coder-30B-A3B-Instruct-Q3_K_M.gguf",
    "llama_cpp_commit": "COMMIT_SHA",
    "health": "VERIFIED",
    "inference": "VERIFIED",
    "tool_calling": "VERIFIED"
  },
  "completed": [],
  "blocked": [],
  "next_action": "Escribir un comando concreto y seguro",
  "approval_required": true
}
```

Los estados del ejemplo son ilustrativos: no copiarlos como resultados reales sin haberlos observado.

### Publicar la memoria desde Windows

El puente GitHub que usa Qwen es de solo lectura por diseño. La memoria se publica desde el equipo confiable, tras revisar el diff:

```powershell
Set-Location "$HOME\Documents\GitHub\agenmotor-terrackia"
git switch feat/qwen-kaggle-remote-constructor
git pull --ff-only
git status -sb
# Editar memory/SESSION_STATE.md y el checkpoint correspondiente.
git diff --check
git diff -- memory/
# Solo después de revisar y aprobar:
git add memory/
git commit -m "docs(memory): checkpoint Qwen Kaggle runtime"
git push origin feat/qwen-kaggle-remote-constructor
```

No usar `git add .` para evitar incluir accidentalmente claves, logs, modelos, bases SQLite o archivos temporales. El push requiere credenciales GitHub de escritura configuradas en Windows; nunca usar el token de solo lectura de Qwen ni copiar un token a Kaggle.

## 6. Flujo de trabajo completo

```text
GitHub: obtener rama y notebook
        |
Kaggle: adjuntar Dataset del modelo + Dataset runtime
        |
Preflight: dos T4 + archivos + permisos
        |
llama-server: cargar GGUF repartido entre T4
        |
Health + inferencia + tool-calling
        |
QWEN_E2E_OK
        |
Crear túnel HTTPS efímero
        |
Windows: configurar endpoint remoto y reiniciar Agenmotor
        |
Agenmotor: prueba de tarea controlada y aprobación de TERRY
        |
Verificar main agent + workers + orchestrator
        |
Guardar checkpoint sanitizado en GitHub
```

## 7. Puertas de aceptación (release gates)

| Etapa | Evidencia obligatoria | Estado inicial |
|---|---|---|
| Código/notebook | rama y commit correctos | NOT TESTED |
| GPU | dos Tesla T4 visibles | NOT TESTED |
| Modelo | GGUF localizado y tamaño correcto | NOT TESTED |
| Runtime | llama-server CUDA ejecutable | NOT TESTED |
| Servidor | `/health` HTTP 200 | NOT TESTED |
| Modelo API | `/v1/models` no vacío | NOT TESTED |
| Inferencia | respuesta real | NOT TESTED |
| Tool-calling | `qwen_probe` devuelto | NOT TESTED |
| Túnel | URL HTTPS responde con autenticación | NOT TESTED |
| Agenmotor | endpoint remoto validado | NOT TESTED |
| Agentes | principal, workers y orquestador probados | NOT TESTED |
| TERRY | aprobación/rechazo de una tarea de prueba | NOT TESTED |
| Memoria GitHub | commit de checkpoint revisado | NOT TESTED |

No avanzar si falla una puerta. Si Kaggle se desconecta, marcar el endpoint como BLOCKED; no reintentar tareas con escrituras parcialmente ejecutadas sin inspeccionar su checkpoint y requerir aprobación del operador.

## 8. Recuperación ante reinicio

1. Abrir la misma notebook y adjuntar las mismas versiones de los Datasets.
2. Ejecutar preflight. No recompilar si el runtime persistido pasa las comprobaciones.
3. Iniciar Qwen y volver a obtener `QWEN_E2E_OK` y la nueva URL.
4. Actualizar el endpoint desde Windows con el script de configuración.
5. Leer `memory/SESSION_STATE.md` y el checkpoint activo.
6. Inspeccionar el estado real de la tarea antes de reanudarla. La reanudación exige una decisión explícita del operador.

## 9. Situación conocida del repositorio

La PR #23 contiene la integración remota Kaggle, notebook, launcher y configuración Windows. La PR #24 es una rama separada de verificación local-only; no reemplaza la arquitectura remota Kaggle. Mantener las PR en draft hasta que las puertas de aceptación tengan evidencia real. No fusionar ni desplegar automáticamente.
