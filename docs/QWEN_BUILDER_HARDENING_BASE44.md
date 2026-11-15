# Qwen Builder: hardening inspirado en Base44 y constructores open source

## Objetivo
Qwen es el constructor autónomo de Terrackia: debe entregar aplicaciones completas y funcionales, no sólo backend o fragmentos de código. TERRY permanece como asesor; JARVIS como interfaz/orquestador.

## Patrones de referencia
| Fuente | Patrón | Uso en Qwen |
|---|---|---|
| Base44 CLI | comandos, salida estructurada, sincronización explícita | JSON estricto, errores con código/evidencia; nunca deploy automático |
| Base44 Skills | instrucciones reutilizables | Skills versionadas por rol/tarea |
| Base44 examples | apps de referencia | patrones concretos, revisar licencia/compatibilidad |
| Aider | editar → lint/test → reparar | ciclo de verificación limitado |
| LangChain | structured output | validar schema; rechazar texto o JSON incompleto |
| LlamaIndex Workflows | estados/checkpoints/reanudación | persistir progreso y pausas |
| Budibase/Appsmith/ToolJet | separar UI, datos, lógica y permisos | CRUD, permisos, validación y estados coherentes |
| OpenHands | sandbox y límites | workspace aislado, allowlist y aprobación |

No sumar frameworks completos ni dependencias sólo por inspiración. Base44 CLI/SDK sólo se usan cuando la misión explícitamente integra Base44 y el usuario autoriza autenticación/deploy.

## Frontend: estándar obligatorio inspirado en Base44
Qwen debe generar UI excelente y terminada, con diseño visual y experiencia de usuario como parte esencial de cada app:
- Aplicaciones completas, responsive (mobile/tablet/desktop), no páginas placeholder.
- Design system consistente: tipografía, escala, spacing, tokens de color, bordes, sombras y componentes reutilizables.
- Jerarquía visual clara, whitespace intencional, contraste legible, CTA evidente y estética cuidada sin saturación.
- Componentes con estados: loading, empty, error, success, disabled, validación y feedback.
- Navegación, formularios, tablas, filtros, diálogos y botones deben funcionar realmente; prohibidos controles decorativos sin acción.
- Accesibilidad: HTML semántico, labels, teclado, focus visible, contraste y reduced motion.
- Microcopy útil, datos realistas; no lorem ipsum ni dashboards genéricos vacíos.
- Respetar branding, logos y restricciones expresas del usuario; no inventar marcas ni imágenes personales.
- Mantener consistencia entre páginas; evitar estilos duplicados y hacks aislados.
- Revisar la UI existente antes de rediseñar para evitar regresiones.

### Visual QA obligatorio
- [ ] Sin overflow horizontal en móvil; adaptación tablet/desktop.
- [ ] Objetivo principal visible y comprensible rápidamente.
- [ ] Cada control interactivo ejecuta acción y comunica resultado.
- [ ] Formularios validan y muestran errores por campo.
- [ ] Loading/empty/error/success implementados.
- [ ] Flujo usable con teclado y focus visible.
- [ ] Contraste y estructura semántica razonables.
- [ ] Errores de consola/build resueltos o reportados.
- [ ] Preview revisado después de construir; evidencia visual cuando sea posible.

## Ciclo de construcción
1. Entender misión y criterios de aceptación.
2. Inspeccionar repo, rutas, UI, contratos, datos y dependencias.
3. Plan breve, archivos y pruebas esperadas.
4. Implementar backend, modelo de datos, frontend e integración como unidad coherente.
5. Ejecutar typecheck, tests y build pertinentes.
6. Abrir preview y hacer QA visual/funcional; corregir y repetir.
7. Read-back de archivos; reportar evidencia, límites y acciones que requieren aprobación.
8. Checkpoint y cierre seguro.

## Robustez y seguridad
- JSON de salida validado por schema; rechazar malformed/partial.
- Paths confinados al workspace; prevenir traversal y escrituras fuera de sandbox.
- Permisos mínimos; comandos allowlisted, nunca ejecutar shell arbitrario propuesto por el modelo.
- Aprobación humana para deploy/publicación, credenciales, gasto, finanzas, borrados irreversibles e integraciones externas.
- Checkpoint antes de cambios riesgosos; intentos de reparación limitados; logs reproducibles.
- Distinguir tests mock de inferencia Qwen real.
- No marcar completed si no hay read-back, comando exitoso y evidencia.

## Criterio de aceptación Qwen
- [ ] Contrato JSON: válido, malformado, campos ausentes, false.
- [ ] Tests read-back mismatch, error de herramienta y comando fallido.
- [ ] Impedir completion sin verificación exitosa.
- [ ] Aprobación deja misión en awaiting_approval.
- [ ] Recuperación de checkpoint/reinicio.
- [ ] Límites de iteraciones, tool turns y timeout.
- [ ] Sandbox y protección de archivos sensibles.
- [ ] Evidencia de modelo Qwen local real separada de fetch mock.
- [ ] E2E inocuo en workspace temporal con diff y tests.
- [ ] Frontend: preview responsive, estados, interacción y accesibilidad revisados.

## Informe de cierre
Goal; archivos/rutas; entidades y funciones; páginas/componentes UI; responsive/visual QA; comandos y resultados; gaps/aprobaciones; veredicto: verified / partially verified / failed.

## Fuentes
- https://github.com/base44/cli
- https://github.com/base44/skills
- https://github.com/base44/apps-examples
- https://aider.chat/docs/usage/lint-test.html
- https://docs.langchain.com/oss/javascript/langchain/structured-output
- https://www.llamaindex.ai/workflows
- https://github.com/Budibase/budibase
- https://github.com/appsmithorg/appsmith
- https://github.com/ToolJet/ToolJet
- https://github.com/All-Hands-AI/OpenHands
