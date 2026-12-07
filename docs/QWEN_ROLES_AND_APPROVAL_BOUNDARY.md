# Frontera de producto: Qwen "cerebro de TERRY" vs. "constructor externo", y aprobación humana

Estado: lo marcado **[implementado]** tiene código y tests en este commit; lo marcado **[diseño]** no está implementado.

## 1. `TERRACKIA_LOCAL_ONLY=true` — comportamiento explícito
**[implementado]** (`src/runtime/local-mode.ts`, `src/index.ts`): la API del asistente solo escucha en `127.0.0.1`; se desactivan registro Conway, servicios en la nube, relay social y pagos; la inferencia es solo Qwen local. Desde este commit además **toda tarea que el Orchestrator derive de una meta nace en `awaiting_approval`** (ver §4).
Con componentes remotos opt-in (relay de Cloudflare, constructor externo) la regla es: **solo conexiones salientes, lista cerrada de destinos, ningún secreto sale, y todo lo que vuelve es entrada no confiable.** El relay no puede aprobar (el token de aprobación nunca sale de la máquina y el conector lo elimina de las respuestas).

## 2. Dos roles distintos de Qwen (no mezclar)
| | **Qwen = cerebro interno de TERRY** | **Qwen = constructor externo** |
|---|---|---|
| Estado | **[implementado]** (inferencia local, `QWEN_LOCAL_SETUP.md`) | **[diseño]** (`ZERO_SPEND_QWEN_AND_CLOSEOUT.md` §2; PR #27 sin integrar) |
| Dónde corre | En tu PC, proceso de Agenmotor | Efímero y remoto (Kaggle/Colab/otra máquina) o local; sin estado propio |
| Qué hace | Clasifica, planifica, resume y coordina dentro del flujo TERRY → Agenmotor | Propone **parches/diffs acotados** sobre una copia aislada del repo |
| Qué NO puede hacer | Ejecutar herramientas sin `authorizeToolAction`; saltarse la aprobación | Escribir en el workspace real, ejecutar comandos con secretos, aplicar el parche, publicar |
| Entrada | Tareas ya validadas | Solo tareas **ya aprobadas** (`pending`), con un `git bundle`/clon superficial de solo lectura |
| Salida | Resultado persistido en SQLite → TERRY | Artefacto: diff unificado + log, con tope de tamaño; se trata como no confiable |
| Aprobaciones | 1 por tarea (token de un solo uso) + las de herramientas sensibles | Las anteriores **más una segunda compuerta humana** para aplicar el diff (`git apply --check`, `gitleaks`, tests locales) |
| Presupuesto | Local, sin costo | Duro por día/tarea; al agotarse la tarea falla, nunca escala a un proveedor de pago |
| Persistencia | SQLite local | Estado de la cola fuera del worker (D1/Queues): reiniciar un worker efímero no pierde trabajos; el worker se reanuda desde caché de pesos/dependencias, sin reinstalar |

Regla de arquitectura: el constructor **no** es una variante del cerebro; tiene otro modelo de confianza. Integrar `src/builder` (#27) solo después de cambiar `write_file` por "generar diff" y de enrutar su `request_approval` al almacén de tokens de un solo uso (plan en `ZERO_SPEND_QWEN_AND_CLOSEOUT.md` §4).

## 3. Un solo runtime por base de datos (fencing)
**[implementado]** `src/runtime/lease.ts`: lease con `owner` + `epoch` monótono. Un segundo runtime vivo es **rechazado y el proceso termina** (no solo se omite la recuperación). Un runtime congelado (SIGSTOP, suspensión) cuyo lease fue tomado por otro conserva un `epoch` viejo: `assertHeld()` lanza `LeaseLostError` antes de asignar/lanzar nada, el heartbeat no puede recuperarlo, y el proceso sale. `Orchestrator.tick()` re-lanza `LeaseLostError` **sin** marcar la meta como fallida ni guardar estado.
Cobertura: la lógica de lease/fence/orchestrator tiene tests unitarios (con mutación); el `process.exit(1)` del arranque en `src/index.ts` (segundo runtime rechazado / lease perdido) **no** tiene test automático ni se ejecutó con dos procesos reales. **[pendiente]** prueba de dos procesos.
Alcance honesto: el fencing protege el Orchestrator (asignación, spawn, recuperación). Un worker local ya lanzado por el runtime congelado es un hilo del mismo proceso y se detiene con él; no hay workers fuera de proceso en este modo. Una carrera entre el `assertHeld()` y la escritura siguiente es posible solo dentro de la misma milésima de segundo en que otro runtime toma el lease; SQLite serializa las escrituras, pero la comprobación no está dentro de la misma transacción que cada UPDATE de tarea. **[pendiente]** moverla a esas transacciones si se quiere eliminar esa ventana.

## 4. Meta activa sin tareas y `awaiting_approval`
Comportamiento del Orchestrator (`requireApprovalForDerivedTasks`, activado cuando `TERRACKIA_LOCAL_ONLY=true`):
1. Meta activa **con** tareas (las enviadas por TERRY): no hay inferencia; ejecuta solo las tareas `pending`, que ya pasaron por aprobación humana.
2. Meta activa **sin** tareas (p. ej. `goal_local_default` en una base nueva): el Orchestrator puede clasificar y planificar con Qwen local, pero **todas las tareas derivadas se crean en `awaiting_approval`**: no se asignan, no se lanzan workers, no se ejecuta nada. La "auto-revisión" del plan (`mode: "auto"`, umbral de costo) **no** libera tareas: solo decide si re-planifica.
3. Un humano las libera una por una por el canal de aprobación: `POST /v1/tasks/:id/approval-token` (token de ámbito de aprobación; emite el primer token de un solo uso y el relay nunca lo ve) y luego `approve` con ese token. Un token usado, vencido o reemitido no sirve.
4. Con el flag apagado (fuera de modo local) se conserva el comportamiento original (tareas derivadas `pending`). El flag no debilita ningún otro control: `authorizeToolAction` sigue exigiendo aprobación para herramientas sensibles.
Tests: `orchestrator.test.ts` ("goal without tasks + human approval", 4 casos, con mutación verificada).
