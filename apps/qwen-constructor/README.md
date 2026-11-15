# Qwen Constructor independiente

Aplicación web local e independiente de Base44. Es la interfaz externa del constructor Qwen; TERRACKIA sigue siendo el producto que se construye y TERRY conserva su rol de asesor/puente interno.

## Desarrollo

Desde la raíz del repositorio:

```powershell
npm --prefix apps/qwen-constructor install
npm --prefix apps/qwen-constructor run dev
```

Abrir http://127.0.0.1:4178. En desarrollo, Vite envía /api al puente local del puerto 4179, por lo que también debe estar iniciado.

## Ejecución local

Compilar y ejecutar:

```powershell
npm --prefix apps/qwen-constructor run build
npm --prefix apps/qwen-constructor start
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
