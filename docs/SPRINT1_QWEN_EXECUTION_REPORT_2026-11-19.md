# Sprint 1 — Informe de ejecución y auditoría de código

**Fecha:** 2026-11-19  
**Rama de trabajo:** `sprint1/qwen-local-only-verification-20261119`  
**Rama base:** `fix/qwen-constructor-dev-api-windows-20261117`  
**PR:** #24 (borrador)  
**Objetivo:** verificar la ruta local Qwen sin gasto externo y preparar pruebas reproducibles.

## Auditoría del código (lectura estática)

| Área | Estado | Evidencia |
|---|---|---|
| Proveedor Qwen local | VERIFIED (código) | `src/inference/provider-registry.ts`: `configureQwenLocalOnly()` fija modelo, endpoint loopback y coste cero |
| Protección contra endpoints externos | VERIFIED (código) | El método rechaza URLs que no sean HTTP loopback |
| Desactivación de proveedores cloud | VERIFIED (código) | El método deshabilita todos los proveedores excepto `local` y deja las tres tiers sin fallback |
| Agente principal | IMPLEMENTED / NOT TESTED runtime | `src/agent/loop.ts` crea `UnifiedInferenceClient` y el bucle principal llama `unifiedInference.chat()` |
| Workers | IMPLEMENTED / NOT TESTED runtime | El adaptador `workerInference` llama a la misma instancia `unifiedInference` |
| Orquestador | IMPLEMENTED / NOT TESTED runtime | `Orchestrator` recibe la misma instancia `unifiedInference` |
| Herramientas y compresión | IMPLEMENTED / NOT TESTED runtime | `toolContext` y `CompressionEngine` reciben adaptadores/instancia derivados de `unifiedInference` |
| Cliente legacy de `src/index.ts` | REVIEW REQUIRED | Se crea `createInferenceClient()` y se pasa a `runAgentLoop`, pero la ruta principal inspeccionada utiliza `unifiedInference`; revisar si el cliente legacy puede retirarse sin romper otros consumidores |
| TERRY | NOT TESTED | El puente HTTP se inicia en `src/index.ts`; falta prueba E2E TERRY → Agenmotor → Qwen → TERRY |
| Servidor llama.cpp / GPU | NOT TESTED | GitHub no puede demostrar estado de Kaggle/Windows, proceso local ni utilización real de GPU |
| Compilación y suite | NOT TESTED | No se ejecutaron typecheck, build ni Vitest en un runtime de proyecto |
| GitHub Actions | NOT VERIFIED | No se observó un run asociado al commit de la rama al momento de esta revisión |

## Cambios realizados en esta rama

1. Rama de trabajo creada sin modificar la rama base.
2. Se añadieron tres pruebas a `src/__tests__/inference/provider-registry.test.ts`:
   - Las tiers reasoning/fast/cheap resuelven únicamente al proveedor local Qwen y coste cero.
   - Se rechazan endpoints remotos/no loopback.
   - Se rechazan URLs mal formadas.
3. Se añadió este informe de ejecución.
4. No se modificó el runtime de producción.
5. No se añadieron secretos, claves, pagos ni integraciones externas.

## Hallazgo técnico que requiere seguimiento

La ruta de ejecución inspeccionada dentro de `runAgentLoop` utiliza `UnifiedInferenceClient` para el agente principal, workers y orquestador. En paralelo, `src/index.ts` todavía construye un cliente legacy con `createInferenceClient()` y lo entrega en las opciones de `runAgentLoop`. En la inspección estática de `src/agent/loop.ts`, la propiedad `options.inference` no aparece consumida. No eliminar el cliente legacy hasta revisar todos los usos, pruebas y tipos en el repositorio.

## Próximas acciones

1. Ejecutar `pnpm install --frozen-lockfile` y `pnpm typecheck`.
2. Ejecutar `pnpm exec vitest run src/__tests__/inference/provider-registry.test.ts`.
3. Ejecutar build y suite pertinente.
4. Revisar la creación legacy de inferencia y decidir si se elimina o se documenta.
5. Ejecutar una prueba real contra `QWEN_BASE_URL`: `/v1/models` y chat completions.
6. Probar principal, workers y orquestador con identificación del modelo/proveedor en cada respuesta.
7. Completar E2E TERRY → Agenmotor → Qwen → TERRY.
8. Verificar aprobación humana y bloqueos Zero-Spend.

## Criterio de cierre

No declarar Sprint 1 completado hasta obtener evidencia de inferencia real por todos los consumidores, flujo E2E desde TERRY y controles de aprobación. Un test unitario, compilación o `/health` por sí solos no son suficientes.
