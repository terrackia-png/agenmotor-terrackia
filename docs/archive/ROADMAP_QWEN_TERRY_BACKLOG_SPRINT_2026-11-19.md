> **Archivado en E1 (2026-12-11). Documento reemplazado; se conserva solo como historial.**
> Reemplazado por: [`AGENTS.md`](../../AGENTS.md) (roles, circuito, perfiles brain-local / brain-kaggle y reglas), [`README.md`](../../README.md) (estado real por componente) y [`docs/prompts/`](../prompts/) (prompt del cerebro de TERRY; el constructor Qwen se descartó el 12/12/2026).
> Decisión vigente: el cerebro por defecto de TERRY es brain-local (llama.cpp en la PC, solo CPU, `-ngl 0`); Kaggle queda solo para pruebas y evaluación del modelo. No uses este documento como instrucción.

# Terrackia — Backlog y Sprint de Qwen / Agenmotor

**Fecha:** 2026-11-19  
**Repositorio:** `terrackia-png/agenmotor-terrackia`  
**Componente de interacción:** TERRY (nombre vigente; reemplaza el nombre anterior JARVIS).  
**Objetivo:** integrar Qwen como motor de inferencia de Agenmotor y demostrar su uso real por el agente principal, los workers y el orquestador, manteniendo aprobación humana y protecciones Zero-Spend.

> Este documento es un plan de trabajo. Los estados reflejan antecedentes y contexto disponibles, no una auditoría ejecutada en este commit. Ninguna tarea se considera VERIFIED sin evidencia reproducible.

## 1. Arquitectura objetivo

1. **TERRY:** interfaz de usuario, recepción de instrucciones y coordinación. No realiza escrituras directas en el host ni acciones externas por cuenta propia.
2. **Agenmotor:** motor de ejecución, bucle ReAct, herramientas y aplicación de permisos.
3. **Qwen3-Coder-30B GGUF:** motor de inferencia servido mediante llama.cpp y API compatible con OpenAI.
4. **Consumidores que deben validarse:** agente principal, workers y orquestador.
5. **Gobernanza:** aprobación humana explícita para acciones sensibles; tokens de aprobación de un solo uso; herramientas aisladas y registro de operaciones.

## 2. Contexto técnico conocido — requiere revalidación

- En Windows se informó un servidor llama.cpp local en `http://127.0.0.1:8080`, con modelo Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf y endpoints compatibles con `/v1/models` y chat. Se reportó funcionamiento previo, CPU-only (`-ngl 0`), alrededor de 15,5 tokens/s en una prueba.
- En Kaggle se trabajó con CUDA 13 y dos Tesla T4; se buscaba preservar modelo, compilación CUDA, configuración y notebooks para evitar descargas y compilaciones repetidas. El estado actual de GPU, binarios y servidor no está confirmado.
- Agenmotor v0.2.1 usa TypeScript y pnpm. Se identificaron `InferenceRouter`, `UnifiedInferenceClient`, `workerInference` y `src/inference/provider-registry.ts` como puntos relevantes para auditar.
- Se reportó que `workerInference` envolvía la inferencia principal y que el proveedor por defecto podía priorizar OpenAI. Debe verificarse en el código actual antes de modificarlo.
- No asumir que TERRY, Qwen, workers u orquestador están integrados hasta completar pruebas end-to-end.

## 3. Backlog priorizado

Estados permitidos: **VERIFIED**, **BLOCKED**, **NOT TESTED**. El estado inicial de las tareas nuevas es NOT TESTED salvo que se indique lo contrario.

### EPIC QW — Infraestructura Qwen

| ID | Tarea | Prioridad | Estado inicial |
|---|---|---:|---|
| QW-01 | Inventariar y preservar modelo GGUF y configuración | P0 | NOT TESTED |
| QW-02 | Localizar y validar binarios llama.cpp/CUDA existentes | P0 | NOT TESTED |
| QW-03 | Detectar automáticamente las GPU disponibles en Kaggle | P0 | NOT TESTED |
| QW-04 | Crear arranque idempotente: no duplicar servidores | P0 | NOT TESTED |
| QW-05 | Verificar backend CUDA y capas realmente descargadas a GPU | P0 | NOT TESTED |
| QW-06 | Comprobar `/health` y `/v1/models` | P0 | NOT TESTED |
| QW-07 | Ejecutar una petición real de chat y registrar latencia/tokens | P0 | NOT TESTED |
| QW-08 | Evitar descargas/recompilaciones cuando los artefactos sean válidos | P0 | NOT TESTED |

### EPIC AG — Integración Agenmotor

| ID | Tarea | Prioridad | Estado inicial |
|---|---|---:|---|
| AG-01 | Auditar `ProviderRegistry` y proveedor por defecto | P0 | NOT TESTED |
| AG-02 | Auditar `createInferenceClient` y configuración de endpoint | P0 | NOT TESTED |
| AG-03 | Auditar `InferenceRouter` y `UnifiedInferenceClient` | P0 | NOT TESTED |
| AG-04 | Conectar y probar el agente principal con Qwen | P0 | NOT TESTED |
| AG-05 | Conectar y probar workers con Qwen | P0 | NOT TESTED |
| AG-06 | Conectar y probar el orquestador con Qwen | P0 | NOT TESTED |
| AG-07 | Verificar mediante logs/trazas qué modelo atendió cada llamada | P0 | NOT TESTED |

### EPIC TE — TERRY

| ID | Tarea | Prioridad | Estado inicial |
|---|---|---:|---|
| TE-01 | Verificar el flujo TERRY → Agenmotor | P0 | NOT TESTED |
| TE-02 | Verificar recepción y correlación de instrucciones | P0 | NOT TESTED |
| TE-03 | Verificar respuesta real de Qwen hacia TERRY | P0 | NOT TESTED |
| TE-04 | Mantener TERRY como interfaz/orquestador, sin escrituras directas no autorizadas | P0 | NOT TESTED |
| TE-05 | Actualizar documentación y nombres: usar TERRY, no el nombre anterior | P1 | IN PROGRESS |

### EPIC SEC — Seguridad y Zero-Spend

| ID | Tarea | Prioridad | Estado inicial |
|---|---|---:|---|
| SEC-01 | Verificar aprobación humana antes de acciones sensibles | P0 | NOT TESTED |
| SEC-02 | Verificar tokens de aprobación de un solo uso | P0 | NOT TESTED |
| SEC-03 | Bloquear transferencias, fondeos y movimientos financieros | P0 | NOT TESTED |
| SEC-04 | Bloquear publicaciones, contrataciones y acciones externas sin autorización | P0 | NOT TESTED |
| SEC-05 | Restringir herramientas y escrituras a entornos permitidos | P0 | NOT TESTED |
| SEC-06 | Registrar decisiones, aprobaciones, herramientas y resultados | P0 | NOT TESTED |

### EPIC OPS — Persistencia y operación

| ID | Tarea | Prioridad | Estado inicial |
|---|---|---:|---|
| OPS-01 | Documentar un único arranque diario | P0 | NOT TESTED |
| OPS-02 | Preservar modelos, binarios, configuración y notebooks | P0 | NOT TESTED |
| OPS-03 | Crear verificación automática de salud del entorno | P0 | NOT TESTED |
| OPS-04 | Evitar reinstalaciones y diagnósticos repetidos | P0 | NOT TESTED |
| OPS-05 | Crear prueba integral automatizada | P0 | NOT TESTED |
| OPS-06 | Emitir informe breve con evidencia, bloqueos y próximo comando | P1 | NOT TESTED |

## 4. Sprint 1 — Qwen operativo e integrado

**Duración prevista:** cinco jornadas de trabajo.  
**Meta:** demostrar una instrucción completa desde TERRY, procesada por Agenmotor y atendida por Qwen, con trazabilidad de los componentes participantes.

### Jornada 1 — Inventario y persistencia
- [ ] Detectar entorno disponible (Windows/Kaggle) sin reinstalar.
- [ ] Localizar modelo, binarios, configuración y artefactos.
- [ ] En Kaggle, verificar disponibilidad de las dos Tesla T4.
- [ ] Comprobar compatibilidad CUDA/SM 75 y backend compilado.
- [ ] Identificar qué debe preservarse y dónde.
- [ ] Definir arranque idempotente y recuperación ante interrupciones.

**Salida:** inventario con rutas, tamaños, checksums cuando sea posible y estados VERIFIED/BLOCKED/NOT TESTED.

### Jornada 2 — Servidor Qwen
- [ ] Arrancar llama-server sin crear procesos duplicados.
- [ ] Verificar backend y uso efectivo de GPU (no basta con detectar CUDA).
- [ ] Consultar `/health` y `/v1/models`.
- [ ] Enviar una petición real de chat.
- [ ] Registrar modelo, latencia, tokens/s, memoria y errores.

**Salida:** servidor Qwen comprobado con evidencia de inferencia real.

### Jornada 3 — Integración Agenmotor
- [ ] Auditar ProviderRegistry y configuración de proveedor.
- [ ] Auditar createInferenceClient, InferenceRouter y UnifiedInferenceClient.
- [ ] Confirmar que el endpoint y modelo configurados son los de Qwen.
- [ ] Probar agente principal.
- [ ] Probar workers.
- [ ] Probar orquestador.
- [ ] Capturar trazas que demuestren qué proveedor atendió cada llamada.

**Salida:** consumidores de Agenmotor validados individualmente.

### Jornada 4 — Flujo TERRY y herramientas
- [ ] Enviar instrucción desde TERRY.
- [ ] Confirmar recepción en Agenmotor.
- [ ] Confirmar inferencia real de Qwen y respuesta de vuelta a TERRY.
- [ ] Ejecutar prueba inocua de lectura.
- [ ] Ejecutar escritura de archivo de prueba en sandbox controlado, con autorización cuando corresponda.
- [ ] Verificar que una acción sensible queda bloqueada o pendiente de aprobación.

**Salida:** flujo end-to-end y control de permisos demostrados.

### Jornada 5 — Regresión y cierre
- [ ] Ejecutar pruebas integrales y regresiones.
- [ ] Verificar agente principal, workers y orquestador.
- [ ] Verificar aprobación humana y token de un solo uso.
- [ ] Verificar bloqueos Zero-Spend.
- [ ] Verificar recuperación y arranque repetible.
- [ ] Documentar evidencias, bloqueos y comandos mínimos.
- [ ] Preparar backlog del Sprint 2.

**Salida:** informe de cierre sin declarar completado lo que no esté probado.

## 5. Criterios de aceptación del Sprint 1

El Sprint solo se cierra como VERIFIED si se demuestra todo lo siguiente:

1. Qwen responde a una petición real de inferencia.
2. Agenmotor utiliza el endpoint y modelo Qwen configurados.
3. El agente principal usa Qwen.
4. Los workers usan Qwen.
5. El orquestador usa Qwen.
6. TERRY puede iniciar y completar el flujo de extremo a extremo.
7. Las trazas permiten identificar el modelo/proveedor de cada llamada.
8. Las acciones sensibles requieren aprobación y los bloqueos de seguridad funcionan.
9. El arranque es repetible sin descargas ni compilaciones innecesarias.

Un servidor que responde a `/health`, una compilación exitosa o una configuración escrita no demuestran por sí solos la integración.

## 6. Fuera de alcance del Sprint 1

- Entrenar o ajustar el modelo.
- Descargar otro modelo por defecto.
- Recompilar llama.cpp si los binarios existentes pasan las verificaciones.
- Migrar toda la arquitectura.
- Agregar proveedores pagos.
- Habilitar transferencias, fondeos o movimientos de dinero.
- Publicar, contratar o modificar sistemas externos sin autorización explícita.

## 7. Formato obligatorio de reporte

Para cada tarea:
- **Estado:** VERIFIED / BLOCKED / NOT TESTED.
- **Evidencia:** comando, salida, log o prueba reproducible.
- **Riesgo/bloqueo:** qué impide avanzar.
- **Próximo paso:** un único comando o acción concreta.

**Regla de trabajo:** priorizar acciones directas y celdas/comandos cortos; no repetir diagnósticos ya aprobados salvo que el entorno haya cambiado. Cero gasto y ninguna acción externa sin aprobación del usuario.
