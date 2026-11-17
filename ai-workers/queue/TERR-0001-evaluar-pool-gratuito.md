---
task_id: TERR-0001
status: draft
priority: high
requested_by: project-owner
coordinator: qwen-constructor
worker_targets:
  - code-reviewer
  - architecture-analyst
  - test-engineer
  - gpu-researcher
budget_usd: 0
---

# Evaluar proveedores gratuitos para el pool IA + GPU

## Objetivo
Preparar una comparación verificable de proveedores/modelos con cuota gratuita y opciones de GPU temporal para Terrackia, sin habilitar servicios ni generar gastos.

## Preguntas
1. ¿Qué proveedores ofrecen API compatible con OpenAI y cuota gratuita vigente?
2. ¿Qué límites, rate limits, políticas de datos y retención aplican?
3. ¿Cuáles admiten tool calling y qué modelos/capacidades?
4. ¿Qué opciones de GPU temporal existen y qué cuotas reales tienen?
5. ¿Hay proyectos mantenidos para inferencia distribuida entre dispositivos? ¿Qué hardware/red requieren?
6. ¿Qué se puede integrar de forma segura en el provider registry actual de Agenmotor?

## Alcance permitido
- Solo investigación, revisión de documentación oficial y propuestas técnicas.
- No instalar dependencias, no crear cuentas, no activar trials, no habilitar facturación.
- No modificar código de runtime ni configuración de producción.
- No solicitar ni manejar credenciales.

## Entregable por worker
Usar el formato de `protocol/WORKER_CONTRACT.md` y guardar la respuesta en `inbox/TERR-0001/<worker-id>.md`.

## Criterios de aceptación
- Fuentes oficiales enlazadas y fecha de consulta.
- Diferenciar plan realmente gratuito de créditos promocionales o trial.
- Cuotas y restricciones explícitas; si no se pueden confirmar, marcar "no verificado".
- Recomendación de integración y riesgos.
- No afirmar que se suman VRAMs si solo hay balanceo de trabajos.

## Estado
Borrador preparado. No se puede despachar hasta conectar al menos un worker real mediante un adaptador seguro.
