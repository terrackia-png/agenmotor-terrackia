# Terry para Windows

Cliente local PowerShell 5.1+ sin Electron ni dependencias npm. Requiere FFmpeg para capturar el micrófono.

## Seguridad y privacidad

- Solo acepta HTTP en 127.0.0.1, localhost o ::1; rechaza direcciones LAN y públicas.
- Token: ASSISTANT_API_TOKEN (gateway bearer), TERRY_SECURE_TOKEN o %USERPROFILE%\\.automaton\\terry-secure-token. Durante la transición lee el token heredado jarvis-secure-token/JARVIS_SECURE_TOKEN, sin mostrarlo ni reescribirlo.
- No se instala como servicio ni se inicia con Windows. El usuario inicia el script y lo detiene con Ctrl+C.
- La pantalla solo se captura con -CaptureScreen o modo watch. Las capturas se reducen a 1280 px y JPEG calidad 65.
- Audio e imágenes se guardan temporalmente y se eliminan al terminar cada operación. El gateway no persiste los bytes originales.
- La percepción se encola para el runtime. /v1/chat solo responde conversacionalmente; no ejecuta herramientas ni aprueba tareas.

## Preparación

1. Inicia el gateway local en 127.0.0.1:8090.
2. Configura servicios locales Whisper y TTS; para visión, configura también el modelo VISION.
3. Instala FFmpeg para Windows y confirma que ffmpeg.exe esté en PATH.
4. Lista los micrófonos disponibles:

```powershell
ffmpeg -list_devices true -f dshow -i dummy
```

## Uso

Desde la raíz del repositorio:

```powershell
# Micrófono, respuesta conversacional y reproducción por voz
.\apps\terry-windows\terry.ps1 -Mode listen

# Captura visual periódica (cada 30 segundos)
.\apps\terry-windows\terry.ps1 -Mode watch -ScreenIntervalSeconds 30

# Micrófono y pantalla (pantalla cada 30 segundos)
.\apps\terry-windows\terry.ps1 -Mode run -CaptureScreen -ScreenIntervalSeconds 30

# Elegir micrófono y duración
.\apps\terry-windows\terry.ps1 -Mode listen -AudioDevice "Microphone (USB Audio Device)" -ListenSeconds 8

# Token introducido manualmente, sin guardarlo en disco
$env:TERRY_SECURE_TOKEN = Read-Host "Token Terry"
.\apps\terry-windows\terry.ps1 -Mode listen
```

La captura usa el escritorio virtual completo. No uses watch en escritorios con información sensible sin revisar antes qué aparece en pantalla.
