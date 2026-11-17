# Qwen Constructor independiente

Aplicación web local e independiente de Base44. Es la interfaz externa del constructor Qwen; TERRACKIA sigue siendo el producto que se construye y TERRY conserva su rol de asesor/puente interno.

## Desarrollo en Windows PowerShell 5.1

Desde la raíz del repositorio:

```powershell
npm.cmd --prefix apps/qwen-constructor install
npm.cmd --prefix apps/qwen-constructor run dev
```

Abrir http://127.0.0.1:4178. El comando `dev` inicia automáticamente los dos procesos necesarios:

- Vite en 127.0.0.1:4178 para servir la interfaz.
- El puente API en 127.0.0.1:4179 para recibir misiones y reenviarlas a Agenmotor.

Vite reenvía automáticamente las solicitudes `/api` al puente. No hace falta abrir una segunda consola ni iniciar `server.mjs` manualmente. Al cerrar el proceso de desarrollo, ambos servicios se detienen.

Si solo se necesita iniciar Vite para depurar la interfaz, usar `npm.cmd --prefix apps/qwen-constructor run dev:vite`; en ese modo el puente API debe estar iniciado por separado.

## Ejecución local de producción

```powershell
npm.cmd --prefix apps/qwen-constructor run build
npm.cmd --prefix apps/qwen-constructor start
```

Abrir http://127.0.0.1:4179.

## Contrato de seguridad

- El servidor escucha exclusivamente en 127.0.0.1.
- Qwen se comprueba en http://127.0.0.1:8080/health y Agenmotor en http://127.0.0.1:8788/health.
- El token local de TERRY se lee en el servidor; nunca se entrega al navegador.
- Todas las misiones se envían como `local_write` y deben quedar en `awaiting_approval`.
- Aprobar/rechazar consume el token de un solo uso mediante el endpoint local de Agenmotor.
- Los tokens de aprobación se mantienen en memoria durante esta primera versión. No reiniciar el puente mientras haya aprobaciones pendientes; la persistencia segura de estas sesiones queda como siguiente mejora.
- No existe conexión con Base44 SDK, plugin ni frontend. Tampoco se realizan pagos, publicaciones ni acciones externas.
