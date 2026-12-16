# Perfil brain-kaggle: conectar un Qwen de Kaggle a Agenmotor (solo pruebas)

**Estado (E3.4, 15/12/2026): el perfil está apagado.** No hay ninguna URL ni clave en el repositorio ni en archivos de configuración. Se usa recién con la tarea 6 de E3 (lista cerrada de destinos) y con la prueba E-7, y siempre con la aprobación de la responsable: iniciar una sesión de Kaggle cuenta como despliegue (AGENTS.md, regla 3).

brain-kaggle sirve **solo para pruebas y evaluación del modelo**. No es un servicio permanente ni un respaldo de brain-local: la política de uso de Kaggle prohíbe el "server farming". Cada sesión es temporal: se registran los resultados en GitHub y se apaga.

## Variables (se cargan al arrancar, nunca se versionan)

| Variable | Valor |
|---|---|
| `TERRY_BRAIN_PROFILE` | `kaggle`. Sin esta variable, o con `local`, el perfil es brain-local y las variables remotas no hacen nada. |
| `TERRY_BRAIN_REMOTE_URL` | La URL HTTPS pública de la sesión de prueba. Se rechazan HTTP, IP literales, `localhost`, `*.local`, nombres sin punto, credenciales, query, fragmento y puertos distintos de 443. Se normaliza a `.../v1`. |
| `TERRY_BRAIN_REMOTE_API_KEY` | La clave con la que se inició `llama-server --api-key` en la sesión. Es obligatoria: sin ella, el runtime no arranca. |
| `TERRY_BRAIN_MODEL` | El id exacto que lista `GET /v1/models`. No hay modelo por defecto, y Qwen3-Coder se rechaza. |

Además, el host tiene que estar en la lista cerrada `REMOTE_BRAIN_ALLOWED_HOSTS` (`src/inference/brain-config.ts`, ver `docs/TERRACKIA_LOCAL_ONLY.md`). Hoy la lista está vacía, así que el perfil no puede arrancar hasta que la responsable apruebe el host.

Las variables viejas (`QWEN_BASE_URL` con una URL de Kaggle) ya no sirven: `TERRY_BRAIN_BASE_URL` y `QWEN_BASE_URL` solo aceptan loopback (brain-local).

## Cómo se comporta

- Hay un solo proveedor remoto, con costo 0. El proveedor local y los pagos quedan deshabilitados.
- No hay respaldo: `LOCAL_LLM_FALLBACKS` se ignora y avisa.
- Al arrancar se consulta `GET /v1/models` (y `/props`) con la clave como Bearer. Si el id no coincide, el runtime no arranca. Si la sesión no responde, solo avisa.
- Si Kaggle no responde (conexión rechazada, timeout, fetch failed o 503 de carga), la tarea vuelve a `pending` con `inference_unavailable`, sin gastar un reintento. Después de 10 esperas queda en `waiting_brain`, igual que en brain-local (E3.3).
- El cliente usa un timeout de 180 s y 1 reintento.
- Ni la URL remota ni la clave se imprimen en logs ni en errores: el log dice "the brain-kaggle endpoint".

## Windows PowerShell (cuando la responsable lo apruebe)

```powershell
$env:TERRY_BRAIN_PROFILE = "kaggle"
$env:TERRY_BRAIN_MODEL = "terry-brain"
$env:TERRY_BRAIN_REMOTE_URL = Read-Host "URL HTTPS de la sesión de prueba"
$secure = Read-Host "Clave de la sesión (no se mostrará)" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try { $env:TERRY_BRAIN_REMOTE_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr) }
finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
node dist/index.js --run-local
```

Las variables valen solo para esa ventana. Al terminar, cerrá la ventana, apagá la sesión de Kaggle y anotá las horas en `docs/KAGGLE_HOURS.md`. Nunca pegues la clave en un chat, un archivo del repo ni GitHub.

`scripts/kaggle_start_qwen.sh` no se modificó en E3.4.
