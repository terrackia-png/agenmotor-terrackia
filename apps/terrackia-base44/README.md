# Terrackia Base44 UI (aislada)

Esta carpeta contiene una interfaz React/Vite independiente. No modifica las dependencias ni los scripts raíz de Agenmotor.

## Requisitos y ejecución

- Node.js 20 o superior.
- Desde esta carpeta: `npm install`.
- Terminal 1: `npm run bridge` (API local en 127.0.0.1:8787).
- Terminal 2: `npm run dev` (UI en 127.0.0.1:5173).
- Build aislado: `npm run build`.

## API local

- `GET /api/health`
- `GET/POST /api/tasks`
- `GET /api/approvals`
- `POST /api/agent-runs` crea una solicitud pendiente de aprobación.
- `POST /api/approvals/:id/approve` o `/reject`.

Las tareas y aprobaciones se guardan en `data/state.json`. El puente solo escucha en loopback y limita CORS a los dos orígenes locales de Vite. No contiene operaciones financieras ni de publicación externa.

## Conexión con Agenmotor

El puente no presupone que Agenmotor ya exponga un endpoint HTTP de ejecución. Para habilitar la ejecución, configurar `AGENMOTOR_RUN_URL` con la URL **local real y previamente verificada** del adaptador de Agenmotor. Solo acepta HTTP sobre loopback. Hasta entonces, la UI permite crear tareas y registrar solicitudes, pero no afirma que los agentes se hayan ejecutado.

## Separación

- No se copian `.git`, `node_modules`, `dist`, `.env.local` ni el identificador privado `base44/.app.jsonc`.
- La configuración y las dependencias de esta aplicación son propias de esta carpeta.
- La importación completa de los 164 archivos originales del ZIP se realizará en una fase de sincronización de fuentes; este primer commit establece una base ejecutable y aislada, no reemplaza la aplicación original completa.
