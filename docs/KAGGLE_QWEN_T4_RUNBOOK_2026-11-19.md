# Terrackia / Agenmotor — Qwen3 en Kaggle T4 x2: estado y arranque

**Fecha del registro:** 2026-11-19  
**Repositorio:** `terrackia-png/agenmotor-terrackia`  
**Propósito:** preservar los avances realizados con Claude y permitir retomar el trabajo sin repetir instalaciones ni diagnósticos.

> Este documento registra resultados comunicados durante la sesión de trabajo. No equivale a una auditoría independiente del notebook o del entorno Kaggle. Los elementos pendientes siguen marcados como pendientes. No contiene secretos ni URLs temporales.

## 1. Estado técnico comunicado

| Componente | Estado informado | Evidencia/observación |
|---|---|---|
| llama.cpp CUDA | COMPILADO | Compilación para Tesla T4, arquitectura `sm_75` |
| Resolución de CUDA driver | RESUELTO | Se utilizó `-DCUDA_cuda_driver_LIBRARY=/usr/local/nvidia/lib64/libcuda.so.1` |
| Binarios | RESPALDADOS | Archivo `llama-bin-t4.tar.gz` (121 MB), dataset privado Kaggle `terraquia/llama-bin-t4` |
| Modelo | DISPONIBLE COMO INPUT | `Qwen3-30B-A3B-Q4_K_M.gguf`, Kaggle Models: `qwen-lm/qwen-3/gguf/30b-a3b` |
| Ruta esperada del modelo | IDENTIFICADA | `/kaggle/input/models/qwen-lm/qwen-3/gguf/30b-a3b/1/` |
| GPU | CONFIGURACIÓN INFORMADA | Dos Tesla T4, modo de reparto `--split-mode layer --tensor-split 1,1` |
| Servidor llama.cpp | INFERENCIA VERIFICADA EN LA SESIÓN | API compatible con OpenAI, puerto local 8080, opciones `--api-key` y `--jinja` |
| Autenticación | VERIFICADA EN LA SESIÓN | Sin clave respondió HTTP 401 |
| Secreto | CONFIGURADO EN KAGGLE | Nombre: `QWEN_REMOTE_API_KEY`; el valor nunca debe guardarse en Git |
| Túnel Cloudflare | FUNCIONÓ EN LA SESIÓN | Quick Tunnel `trycloudflare.com`; la URL cambia al reiniciar |
| Integración Agenmotor | PENDIENTE DE VALIDACIÓN | Falta probar agente principal, workers y orquestador contra esta instancia |

## 2. Persistencia: qué queda guardado y qué no

### Recursos persistentes informados
- Dataset privado Kaggle: `terraquia/llama-bin-t4`, con `llama-bin-t4.tar.gz`.
- Modelo alojado en Kaggle Models: `qwen-lm/qwen-3/gguf/30b-a3b`.
- Secreto de Kaggle: `QWEN_REMOTE_API_KEY` (solo en Kaggle Secrets).
- Este runbook y la documentación del proyecto en GitHub.

### Recursos efímeros
- La sesión de Kaggle se interrumpe por inactividad o por el límite de duración.
- La URL del Cloudflare Quick Tunnel se genera nuevamente en cada sesión.
- Los procesos `llama-server` y `cloudflared` viven dentro de la sesión activa.

**Nunca guardar en GitHub:** valor de `QWEN_REMOTE_API_KEY`, tokens, archivos `.env` con secretos, ni la URL pública efímera del túnel.

## 3. Pendientes antes de considerar la persistencia cerrada

- [ ] Confirmar que Kaggle terminó de procesar el dataset `terraquia/llama-bin-t4`.
- [ ] En el notebook, adjuntar en **Add Input → Your Datasets** el dataset `llama-bin-t4`.
- [ ] Adjuntar en **Add Input → Models** el modelo `qwen-3` (GGUF, variante 30b-a3b).
- [ ] Si el modelo no aparece, ejecutar la descarga mediante `kagglehub.model_download("qwen-lm/qwen-3/gguf/30b-a3b")` y volver a verificar la ruta.
- [ ] Limpiar las celdas temporales/de prueba y conservar las celdas de arranque.
- [ ] Ejecutar **Save Version** en Kaggle para guardar el notebook.
- [ ] En una sesión nueva, repetir el arranque y confirmar GPU, servidor, autenticación e inferencia.
- [ ] Configurar Agenmotor con la URL de la sesión activa, sin escribirla en archivos versionados.
- [ ] Probar por separado agente principal, workers y orquestador; guardar trazas y resultados.

## 4. Preparación de una sesión nueva

1. Abrir el notebook de Kaggle.
2. Seleccionar acelerador **GPU T4 x2**.
3. Adjuntar el dataset privado `llama-bin-t4`.
4. Adjuntar el modelo `qwen-3` GGUF 30b-a3b.
5. Verificar que el secreto `QWEN_REMOTE_API_KEY` esté disponible en Kaggle Secrets.
6. Ejecutar las celdas 1, 2 y 3 de este documento en orden.
7. Copiar la URL recién generada a la configuración de ejecución de Agenmotor como **base URL = URL + `/v1`**. No reutilizar una URL de una sesión anterior.

## 5. Celda 1 — Extraer binarios e iniciar llama-server

La celda reutiliza el dataset adjunto y no vuelve a compilar llama.cpp. Si el archivo del dataset no aparece, detenerse y corregir el input en Kaggle; no descargar ni compilar a ciegas.

```python
import os, glob, tarfile, subprocess, time, urllib.request
from pathlib import Path
from kaggle_secrets import UserSecretsClient

BIN = Path("/kaggle/working/llama-bin/llama-server")
if not BIN.exists():
    tar = glob.glob("/kaggle/input/**/llama-bin-t4.tar.gz", recursive=True)
    assert tar, "Falta adjuntar el dataset llama-bin-t4"
    with tarfile.open(tar[0]) as archive:
        archive.extractall("/kaggle/working")
    assert BIN.exists(), f"No se encontró el binario esperado: {BIN}"
    os.chmod(BIN, 0o755)

M = glob.glob("/kaggle/input/**/Qwen3-30B-A3B-Q4_K_M.gguf", recursive=True)
assert M, "Falta adjuntar el modelo Qwen3-30B-A3B-Q4_K_M.gguf"

KEY = UserSecretsClient().get_secret("QWEN_REMOTE_API_KEY").strip()
assert KEY, "El secreto QWEN_REMOTE_API_KEY está vacío"

# Evitar dejar servidores duplicados en la misma sesión.
subprocess.run(["pkill", "-f", "llama-server"], check=False)
time.sleep(2)

cmd = [
    str(BIN), "-m", M[0], "-ngl", "99",
    "--split-mode", "layer", "--tensor-split", "1,1",
    "-c", "8192", "--parallel", "1",
    "--host", "127.0.0.1", "--port", "8080",
    "--api-key", KEY, "--jinja"
]
log = open("/kaggle/working/server.log", "w")
subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)

ready = False
for _ in range(120):
    try:
        req = urllib.request.Request(
            "http://127.0.0.1:8080/health",
            headers={"Authorization": f"Bearer {KEY}"}
        )
        urllib.request.urlopen(req, timeout=3)
        print("SERVIDOR LISTO")
        ready = True
        break
    except Exception:
        time.sleep(5)

assert ready, "El servidor no quedó listo; revisar /kaggle/working/server.log"
```

## 6. Celda 2 — Iniciar Cloudflare Quick Tunnel

```python
import stat, subprocess, urllib.request, time
from pathlib import Path

CF = Path("/kaggle/working/cloudflared")
if not CF.exists():
    u = "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-amd64"
    urllib.request.urlretrieve(u, str(CF))
    CF.chmod(CF.stat().st_mode | stat.S_IXUSR)

subprocess.run(["pkill", "-f", "cloudflared"], check=False)
time.sleep(1)

log = open("/kaggle/working/tunnel.log", "w")
cmd = [str(CF), "tunnel", "--no-autoupdate", "--url", "http://127.0.0.1:8080"]
subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
print("TÚNEL INICIADO")
```

## 7. Celda 3 — Obtener la URL pública de esta sesión

```python
import re, time
from pathlib import Path

url = None
for _ in range(30):
    log_path = Path("/kaggle/working/tunnel.log")
    if log_path.exists():
        txt = log_path.read_text(errors="ignore")
        match = re.search(r"https://[a-z0-9-]+\.trycloudflare\.com", txt)
        if match:
            url = match.group(0)
            break
    time.sleep(2)

assert url, "No se pudo detectar la URL; revisar /kaggle/working/tunnel.log"
print("URL PÚBLICA DE ESTA SESIÓN:", url)
print("BASE URL PARA AGENMOTOR:", url + "/v1")
```

La URL es temporal y debe tratarse como dato sensible operativo: compartirla solo con el cliente que deba conectarse y no commitearla.

## 8. Detener los procesos

Ejecutar solo cuando se quiera apagar el servidor y el túnel de la sesión:

```bash
!pkill -f llama-server
!pkill -f cloudflared
```

## 9. Configuración de Agenmotor y respuestas en español

- En la configuración del proveedor OpenAI-compatible de Agenmotor, usar la base URL de la sesión actual terminada en `/v1`.
- Usar la clave configurada en el entorno seguro correspondiente. No incluirla en el repositorio, logs ni capturas.
- Incluir en el mensaje `system`: `Respondé siempre en español.`
- La opción para desactivar el razonamiento visible se envía como parte del **cuerpo JSON HTTP** de la petición a Qwen, no como una celda Python ni como una instrucción aislada en terminal:

```json
{
  "model": "nombre-del-modelo-servido",
  "messages": [
    {"role": "system", "content": "Respondé siempre en español."},
    {"role": "user", "content": "Hola"}
  ],
  "chat_template_kwargs": {
    "enable_thinking": false
  }
}
```

El fragmento `"chat_template_kwargs": {"enable_thinking": false}` es una propiedad JSON al mismo nivel que `model` y `messages`. Debe incorporarse al objeto que Agenmotor envía al endpoint de chat. No pegarlo como código Python independiente. Si la integración actual no admite campos adicionales, primero localizar el punto donde se construye el body de la petición y comprobar que el proveedor/servidor soporta el parámetro.

## 10. Diagnóstico mínimo por sesión

- GPU: confirmar dos Tesla T4 disponibles.
- Binario: confirmar que existe `/kaggle/working/llama-bin/llama-server`.
- Modelo: confirmar que se encontró el GGUF adjunto.
- Servidor: `/health` responde con la clave.
- Modelos: consultar `/v1/models` con autenticación.
- Seguridad: petición sin clave debe responder 401.
- Inferencia: enviar un chat real autenticado.
- Túnel: detectar una URL `trycloudflare.com` nueva.
- Agenmotor: comprobar una petición real y registrar qué proveedor/modelo respondió.

No marcar la integración completa solo porque el servidor arranca o `/health` responde. La validación de Agenmotor requiere trazas del agente principal, workers y orquestador.

## 11. Nota de error aclarado

El fragmento `"chat_template_kwargs": ...` no es código Python. Es parte del JSON enviado por HTTP al servidor de inferencia. Debe ir dentro del cuerpo JSON de la petición, junto a `model` y `messages`. No se pega en una celda independiente.

## 12. Próximo paso único recomendado

Confirmar el dataset y guardar una versión limpia del notebook Kaggle con los inputs adjuntos y las tres celdas de arranque. Después, ejecutar una sesión nueva y capturar evidencia de servidor + inferencia + conexión Agenmotor. Mantener el criterio VERIFIED / BLOCKED / NOT TESTED y no declarar integración terminada sin pruebas de cada consumidor.


## 13. Arranque de una sola ejecución (preferido)

Se agregó `kaggle/qwen_autostart.py` en el repositorio. Es el flujo consolidado: verifica las dos T4, reutiliza el binario persistido, localiza el GGUF adjunto, lee el secreto, inicia llama-server, espera la carga del modelo, prueba una inferencia real, inicia Cloudflare y muestra la nueva base URL para Agenmotor.

En Kaggle:
1. Mantener adjuntos el dataset `llama-bin-t4` y el modelo Qwen 30B A3B.
2. Seleccionar GPU T4 x2 e Internet habilitado.
3. Abrir `kaggle/qwen_autostart.py` desde GitHub y copiarlo como una única celda (o usar el editor Script de Kaggle).
4. Ejecutar esa celda. No ejecutar las tres celdas antiguas por separado.

La celda informa errores en el punto exacto y no declara Qwen listo hasta completar una inferencia real. La primera ejecución de una sesión puede tardar por la carga del GGUF de 17,28 GB; no volver a descargar ni recompilar el modelo/binarios si los inputs están adjuntos.

**Límite importante:** Kaggle no inicia una sesión GPU persistente solo por abrir la página del notebook. Se requiere iniciar la sesión y ejecutar el notebook/script. El arranque queda reducido a una única ejecución, pero la GPU y el túnel siguen sujetos al ciclo de vida y límites de Kaggle. La URL Quick Tunnel cambia en cada sesión.
