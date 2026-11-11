# Terrackia Base44 UI (aislada)

Interfaz React/Vite independiente para crear tareas, pedir aprobación humana y seguir la ejecución local de Agenmotor.

## Requisitos y ejecución

- Node.js 20 o superior.
- Agenmotor compilado y su base SQLite inicializada.
- Qwen servido localmente por llama.cpp en `http://127.0.0.1:8080/v1`.
- Desde esta carpeta: `npm install`.
- Terminal 1: iniciar Agenmotor. Su API de Terry escucha solo en `127.0.0.1:8788` y genera automáticamente el secreto local fuera del repositorio.
- Terminal 2: `npm run bridge` (API de la interfaz en `127.0.0.1:8787`).
- Terminal 3: `npm run dev` (UI en `127.0.0.1:5173`).
- Build aislado: `npm run build`.

## Flujo de ejecución

1. La interfaz crea una tarea local.
2. Al solicitar ejecución, crea una aprobación pendiente.
3. Solo al pulsar **Aprobar**, el puente local envía la tarea a Agenmotor con autenticación Bearer.
4. Agenmotor valida la solicitud, crea la tarea en SQLite y consume un token de aprobación aleatorio, hasheado, de un solo uso y con vencimiento.
5. El orquestador procesa la tarea con Qwen local; la interfaz consulta el estado y muestra el resultado.

## API local

- `GET /api/health`
- `GET/POST /api/tasks`
- `GET /api/approvals`
- `POST /api/agent-runs` crea una solicitud pendiente de aprobación.
- `POST /api/approvals/:id/approve` o `/reject`.
- Agenmotor: `POST /v1/tasks` y `GET /v1/tasks/:id`, únicamente en loopback.

Las tareas y aprobaciones del panel se guardan en `data/state.json`. El secreto de máquina se genera en `%USERPROFILE%\.agenmotor\terry-secure-token`; no se muestra al navegador ni se sube a GitHub.

## Límites de seguridad actuales

- No hay pagos, transferencias, top-ups, contratación ni publicación externa.
- Los workers pueden leer archivos, pero la ejecución de comandos y la escritura están bloqueadas.
- Las acciones externas, financieras y de modificación permanecen bloqueadas hasta conectar un flujo de aprobación específico para cada herramienta.
- El puente no escucha en interfaces públicas y solo acepta URLs HTTP de loopback.

Esto habilita el ciclo local de **tarea → aprobación → orquestación → resultado**. No equivale todavía a una venta real ni procesa pagos de Hotmart.


## Terrackia Engine — Fábrica Comercial

La especificación de agentes, fábrica de infoproductos, marketing multimodal, embudos, conversación omnicanal, gateway y criterios de producción está en [`docs/architecture/terrackia-engine-commercial-factory.md`](../../docs/architecture/terrackia-engine-commercial-factory.md). Los perfiles y contratos de agentes están en [`config/terrackia-engine/agent-profiles.json`](../../config/terrackia-engine/agent-profiles.json).

Estos archivos definen la arquitectura objetivo; no significan que proveedores visuales, APIs de mensajería, campañas o pagos reales estén conectados. Consultar el estado de integración y aprobación antes de habilitar operaciones externas.
