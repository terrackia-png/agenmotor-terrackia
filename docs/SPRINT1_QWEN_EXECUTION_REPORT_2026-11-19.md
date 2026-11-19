# Sprint 1 — Informe de ejecución inicial

**Fecha:** 2026-11-19  
**Rama de trabajo:** `sprint1/qwen-local-only-verification-20261119`  
**Rama base:** `fix/qwen-constructor-dev-api-windows-20261117`  
**Objetivo:** verificar la ruta local Qwen sin gasto externo y preparar pruebas reproducibles.

## Resultado de inspección del código

| Área | Estado | Evidencia |
|---|---|---|
| Proveedor Qwen local | VERIFIED (código) | `src/inference/provider-registry.ts`: `configureQwenLocalOnly()` define modelo Qwen, endpoint loopback y coste cero |
| Protección contra endpoints externos | VERIFIED (código) | `configureQwenLocalOnly()` rechaza URLs que no sean HTTP loopback |
| Desactivación de proveedores cloud | VERIFIED (código) | El método deshabilita todos los proveedores excepto `local` |
| Agente principal | IMPLEMENTED / NOT TESTED runtime | `src/index.ts` expone `--run-local`, elimina claves cloud del cliente y fija proveedor local |
| Workers | IMPLEMENTED / NOT TESTED runtime | `src/agent/loop.ts` crea adaptador worker sobre la misma instancia `unifiedInference` |
| Orquestador | IMPLEMENTED / NOT TESTED runtime | `src/agent/loop.ts` recibe `unifiedInference` directamente |
| TERRY | NOT TESTED | El arranque de puente HTTP existe en `src/index.ts`; falta una prueba E2E que demuestre petición TERRY → Agenmotor → Qwen → TERRY |
| Servidor llama.cpp / GPU | NOT TESTED | GitHub no puede demostrar estado de Kaggle, Windows, proceso local ni uso real de GPU |
| Compilación y suite | NOT TESTED | No se ejecutó CI ni se dispuso de un runtime de proyecto en esta sesión |

## Cambios realizados

1. Se creó esta rama de trabajo sin modificar la rama base.
2. Se añadieron tres pruebas a `src/__tests__/inference/provider-registry.test.ts`:
   - Las tres tiers resuelven únicamente al proveedor local Qwen y coste cero.
   - Se rechazan endpoints remotos/no loopback.
   - Se rechazan URLs mal formadas.
3. No se modificó el runtime de producción en esta etapa.
4. No se añadieron secretos, claves, pagos ni integraciones externas.

## Riesgo técnico pendiente

La integración está parcialmente implementada en la rama base, pero todavía no está demostrada en ejecución. La ruta principal usa el cliente local fijado por `--run-local`; el orquestador y los workers comparten `UnifiedInferenceClient` con `configureQwenLocalOnly()`. Deben ejecutarse pruebas de TypeScript/Vitest y pruebas de inferencia real para confirmar compatibilidad de mensajes, tool calls, modelos y trazabilidad.

## Próximas acciones

1. Ejecutar `pnpm typecheck`.
2. Ejecutar `pnpm exec vitest run src/__tests__/inference/provider-registry.test.ts`.
3. Corregir cualquier fallo con evidencia.
4. Ejecutar una prueba real contra `QWEN_BASE_URL` y verificar `/v1/models` + chat.
5. Probar por separado principal, workers y orquestador.
6. Completar el E2E de TERRY.

## Criterio de cierre

No declarar Sprint 1 completado hasta obtener evidencia de inferencia real por todos los consumidores, flujo E2E desde TERRY y controles de aprobación. Un test unitario o `/health` por sí solos no son suficientes.
