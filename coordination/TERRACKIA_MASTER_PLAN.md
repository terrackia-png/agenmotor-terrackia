# TERRACKIA_MASTER_PLAN

> Estado: borrador operativo de coordinación. No sustituye la arquitectura canónica ni autoriza implementación. La evidencia debe agregarse antes de marcar componentes como terminados.

## 1. Misión
Construir Terrackia como sistema personal que identifica, evalúa y desarrolla oportunidades de productos digitales con potencial de generar ingresos, manteniendo gasto cero hasta la primera venta.

## 2. Arquitectura objetivo
`Usuaria ↔ TERRY (Qwen como cerebro) → Agenmotor → Workers/agentes → resultados → Agenmotor → TERRY → usuaria`

- **TERRY:** interfaz/agente que percibe solicitudes, planifica, delega, supervisa, evalúa y conversa.
- **Qwen:** modelo de razonamiento previsto como cerebro de TERRY; no confundir con el experimento de usar Qwen como constructor del repositorio.
- **Agenmotor:** runtime/puente de ejecución, contratos de tareas, persistencia, colas, checkpoints, recuperación y entrega de resultados.
- **Workers:** ejecutan tareas delimitadas y devuelven resultados estructurados.
- **Interfaz:** presenta estados y resultados reales; no simula capacidades inexistentes.

## 3. Criterio de finalización del primer hito
El circuito se considera demostrado únicamente cuando una prueba reproducible verifica:
1. TERRY recibe una solicitud.
2. Qwen participa en la planificación mediante el contrato de inferencia definido.
3. TERRY crea/delega una tarea en Agenmotor.
4. Agenmotor persiste la tarea y aplica estados/transiciones válidos.
5. Un worker ejecuta la tarea y devuelve un resultado.
6. Agenmotor registra resultado/errores y TERRY lo recupera.
7. TERRY evalúa y explica el resultado.
8. Se prueban fallos, interrupción/recuperación y límites de aprobación.
9. La evidencia identifica comandos, entorno, fecha, resultado y artefactos de prueba.

No declarar completado por documentación, mocks aislados o código sin prueba E2E.

## 4. Restricciones no negociables
- Gasto cero hasta la primera venta.
- Mantener ejecución local como política predeterminada: `TERRACKIA_LOCAL_ONLY=true`.
- Mantener aprobación humana para pagos, transferencias, gastos, publicaciones, ventas y acciones externas que comprometan a la responsable.
- Las tareas internas de investigación/desarrollo pueden avanzar sin pedir aprobación por cada paso, dentro de los permisos y límites existentes.
- No desplegar producción ni contratar infraestructura.
- No fusionar PR ni alterar permisos financieros/seguridad sin autorización.
- No crear cuentas, aceptar términos ni contactar terceros sin autorización.
- Respetar licencias; no presentar código de terceros como propio ni copiarlo sin revisar sus condiciones.
- No eludir términos de servicio, robots.txt, CAPTCHA, bloqueos ni límites de acceso.
- No guardar secretos, tokens ni datos personales en los documentos de coordinación.

## 5. Etapas de construcción
| Etapa | Objetivo | Criterio de salida |
|---|---|---|
| E0. Inventario | Comparar estado real de GitHub y PC, PR, ramas, docs y pruebas | Informe con hechos, evidencia, diferencias y bloqueos |
| E1. Base canónica | Confirmar identidad, límites, contratos y decisiones | Arquitectura única documentada y revisada |
| E2. Agenmotor | Verificar API, persistencia, estados, workers y recuperación | Pruebas reproducibles de ejecución y recuperación |
| E3. TERRY | Completar ciclo perceive/plan/delegate/monitor/evaluate/respond | TERRY puede dirigir una tarea real |
| E4. Qwen + E2E | Integrar inferencia y probar circuito completo | Prueba E2E reproducible con resultados y fallos |
| E5. Oportunidades | Investigación, evaluación y desarrollo de productos digitales | Flujo comercial interno validado; publicación/venta siguen bajo aprobación humana |
| E6. Interfaz | Conectar UI a endpoints reales | Pantallas muestran datos y estados reales |

## 6. Estado inicial
A la creación de este documento, las etapas anteriores **no se declaran verificadas por este archivo**. La información histórica compartida por la responsable sirve como contexto y debe contrastarse con el repositorio, los entornos y las ejecuciones actuales.

Cada afirmación de estado debe etiquetarse:
- **VERIFICADO:** evidencia directa y reproducible.
- **REPORTADO:** informado por una herramienta/persona, sin verificación independiente.
- **PENDIENTE:** no inspeccionado o no ejecutado.
- **FALLIDO:** prueba ejecutada con resultado negativo.
- **BLOQUEADO:** depende de una decisión, permiso o requisito externo.

## 7. Equipo y responsabilidades
- **ChatGPT:** coordinación técnica, lectura y mantenimiento de documentos de coordinación en GitHub cuando el conector lo permita; no fusiona PR ni modifica código sin autorización específica.
- **Claude Code:** inspección e implementación local en el PC; solo modifica código cuando la tarea lo autorice expresamente; informa evidencia.
- **Claude Web:** auditor independiente; no se presupone acceso al repositorio ni capacidad de escritura.
- **Gemini:** inspección visual de páginas/interfaz; no se presupone acceso a GitHub.
- **Qwen:** modelo de razonamiento de TERRY; recibe contexto mediante la integración de TERRY, no necesita acceso directo a GitHub.
- **Responsable humana:** autoridad final sobre decisiones, cambios sensibles, gastos, publicación, venta y merges.

## 8. Próximo paso
Completar E0 en modo solo lectura. Consolidar el informe de Claude Code (estado local) con la revisión de GitHub (estado remoto). No iniciar implementación hasta reconciliar diferencias, PR y dependencias.

## 9. Historial
- Documento inicial creado en la rama `docs/terrackia-coordination-hub`.
