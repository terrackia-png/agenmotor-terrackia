# Qwen local en Windows — contexto para Agenmotor y Claude Code

## Objetivo

Arrancar el GGUF local de Qwen3-Coder con un contexto de 32.768 tokens y un único slot. Esto evita que el contexto total se reparta entre varios slots y permite recibir prompts mayores que el límite anterior de 8.192 tokens.

## Requisitos conocidos

- llama.cpp: `C:\llama.cpp\build\bin\llama-server.exe`
- Modelo: `C:\llama.cpp\models\Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf`
- Windows PowerShell 5.1 o posterior.
- Puerto local: `8080`.

## Arranque

Desde la raíz del repositorio:

```powershell
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\start-qwen-local.ps1
```

El script usa `-c 32768 -np 1`, mantiene la ejecución en primer plano y no mata procesos existentes. Si el puerto 8080 está ocupado, informa el PID y se detiene; cerrá manualmente el servidor anterior antes de reintentarlo.

Parámetros opcionales:

```powershell
.\scripts\start-qwen-local.ps1 -ContextSize 32768 -GpuLayers 0 -Port 8080
```

No aumentes el contexto por encima de 32K sin comprobar memoria disponible y estabilidad. Si 32K no carga, no reduzcas a 16K para Claude Code: primero revisá memoria/logs y liberá recursos.

## Verificación

En otra ventana de PowerShell:

```powershell
Invoke-RestMethod http://127.0.0.1:8080/health
Invoke-RestMethod http://127.0.0.1:8080/props
Invoke-RestMethod http://127.0.0.1:8080/v1/models
```

Confirmá que `/props` informa el contexto esperado (32768) y que `/health` responde correctamente. Después probá Claude Code con una tarea corta. El servidor debe permanecer abierto mientras se usa el modelo.

## Alcance y límites

- Este cambio solo prepara el arranque local de llama.cpp. GitHub no puede cambiar los argumentos de un proceso que ya está corriendo en Windows.
- No modifica `~/.agenmotor/agenmotor.json`, `~/.automaton/inference-providers.json`, SQLite, claves, billeteras ni datos del usuario.
- No habilita OpenAI, Groq, Together ni ningún proveedor remoto.
- No modifica las reglas de aprobación humana.
- El límite del servidor y los presupuestos de contexto internos de Agenmotor son capas distintas; este script corrige el límite del servidor, no el prompt de sistema que Claude Code construye.

## Referencia técnica

En llama.cpp, `-c/--ctx-size` define el tamaño del contexto y `-np/--parallel` define la cantidad de slots del servidor. Con KV unificado, el contexto puede ser compartido entre slots; por eso este arranque fija un único slot.

- https://github.com/ggml-org/llama.cpp/blob/master/tools/server/README.md
