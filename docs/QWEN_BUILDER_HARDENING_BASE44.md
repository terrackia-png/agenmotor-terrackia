# Qwen Builder: hardening inspirado en Base44 y constructores open source

## Qué se incorpora y por qué

Este documento adapta patrones de repositorios públicos al constructor local de Terrackia. No copia código de terceros ni convierte a Agenmotor en Base44.

| Fuente | Patrón útil | Aplicación en Qwen |
|---|---|---|
| [Base44 CLI](https://github.com/base44/cli) | Comandos automatizables, salida JSON limpia, errores estructurados y sincronización explícita | Contratos de salida parseables; distinguir stdout/stderr; errores con código y evidencia. No desplegar en Base44 automáticamente. |
| [Base44 Skills](https://github.com/base44/skills) | Instrucciones reutilizables por rol/tarea y conocimiento específico del entorno | Instrucción versionada `INSTRUCCION_QWEN_BUILDER.md`; reglas por fases y límites claros. |
| [Base44 Apps Examples](https://github.com/base44/apps-examples) | Aplicaciones de referencia y patrones concretos, en vez de generar desde cero sin estructura | Usar ejemplos existentes del repo como referencia; no inventar APIs ni copiar aplicaciones completas sin revisar licencia/compatibilidad. |
| [Aider](https://aider.chat/docs/usage/lint-test.html) | Lint/test después de cambios; corregir a partir de errores reales | Ciclo edit → read-back → test/typecheck → reparación limitada → resultado con evidencia. |
| [LangChain structured output](https://docs.langchain.com/oss/javascript/langchain/structured-output) | Esquemas, parsing y validación de salida; errores no se aceptan como texto libre | Mantener JSON estricto para el veredicto; validar tipos/booleanos y rechazar respuesta incompleta. No agregar LangChain como dependencia por ahora. |
| [LlamaIndex Workflows](https://www.llamaindex.ai/workflows) | Pasos explícitos, estado/checkpoints, pausas y reanudación controlada | Mantener misión/tarea/checkpoint; registrar interrupción y aprobación como estados distintos. No incorporar framework Python a este runtime TypeScript. |
| [Budibase](https://github.com/Budibase/budibase), [Appsmith](https://github.com/appsmithorg/appsmith), [ToolJet](https://github.com/ToolJet/ToolJet) | Separación de componentes, datos, lógica y permisos en apps low-code | Checklist de diseño para apps: modelo de datos, validación backend, permisos, estados UI, pruebas. No adoptar sus stacks completos. |
| [OpenHands](https://github.com/All-Hands-AI/OpenHands) | Ejecución de agente con límites y entorno controlado | Reforzar sandbox/workspace, allowlist, límites de turnos/tiempo y aprobación; jamás dar shell irrestrito. |

## Decisiones de arquitectura

- **No agregar dependencias** LangChain, LlamaIndex, Budibase, Appsmith, ToolJet u OpenHands al runtime sólo por inspiración. Su costo/complexidad no se justifica para el alcance actual.
- Base44 CLI/SDK son para proyectos en la plataforma Base44; sólo se usarán si existe una misión explícita de integración con esa plataforma y aprobación para autenticación/deploy.
- El constructor continúa local-first, con inferencia Qwen y proveedores cloud deshabilitados en configuración local.
- Qwen propone y ejecuta dentro del workspace permitido; políticas y permisos pertenecen al runtime, no al prompt.
- Un veredicto `verificationPassed=true` no basta por sí solo: el executor debe exigir read-back, comando exitoso y ausencia de errores (controles ya presentes en el executor).
- Las tareas sin veredicto JSON válido, con error de herramienta o sin prueba ejecutada quedan **no verificadas**.

## Checklist de aceptación para fortalecer Qwen

- [ ] Instrucción versionada y presente en el workspace configurado.
- [ ] Test de contrato JSON: válido, malformado, campos ausentes y boolean falso.
- [ ] Test de read-back mismatch y error de herramienta.
- [ ] Test que impide completar sin comando de verificación exitoso.
- [ ] Test de aprobación: tarea queda `awaiting_approval`, no `completed`.
- [ ] Tests de recuperación de reinicio/checkpoint.
- [ ] Límites de iteraciones, tool turns y timeout.
- [ ] Verificación del path/sandbox y protección de archivos sensibles.
- [ ] Evidencia de uso real de Qwen local (endpoint/modelo), separada de tests con fetch mock.
- [ ] E2E en workspace temporal: misión inocua, cambios esperados, diff y pruebas; sin publicación ni movimientos financieros.

## Fuentes consultadas
- Base44 GitHub: https://github.com/base44
- Base44 CLI: https://github.com/base44/cli
- Base44 Skills: https://github.com/base44/skills
- Base44 Apps Examples: https://github.com/base44/apps-examples
- Aider test/lint: https://aider.chat/docs/usage/lint-test.html
- LangChain structured output: https://docs.langchain.com/oss/javascript/langchain/structured-output
- LlamaIndex Workflows: https://www.llamaindex.ai/workflows
- Budibase: https://github.com/Budibase/budibase
- Appsmith: https://github.com/appsmithorg/appsmith
- ToolJet: https://github.com/ToolJet/ToolJet
- OpenHands: https://github.com/All-Hands-AI/OpenHands
