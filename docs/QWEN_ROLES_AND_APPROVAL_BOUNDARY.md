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

## 3. Un solo runtime por base de datos (fencing en dos capas)
**[implementado]** `src/runtime/lease.ts`, `src/runtime/lease-bootstrap.ts` (usado por `src/index.ts` y por el E2E):
1. **Lease** con `owner` + `epoch` monótono. Un segundo runtime vivo se **rechaza**: log, `exit(1)`, no toca ninguna tarea.
2. **Fence en proceso**: `assertHeld()` al inicio de cada `tick()` y antes de lanzar un worker; `LeaseLostError` se re-lanza sin marcar la meta como fallida ni guardar estado. Si el heartbeat detecta la pérdida, el proceso sale con código 1.
3. **Fence en SQLite (cierra la ventana check→write)**: triggers TEMP por conexión sobre `task_graph`, `goals`, `kv` (`orchestrator.%`), `tool_action_approvals` y `terry_approval_tokens` abortan con `LEASE_LOST` cualquier INSERT/UPDATE/DELETE si el lease almacenado ya no tiene el `owner`+`epoch` de esa conexión. La comprobación va dentro de la misma sentencia y SQLite serializa a los escritores, así que una toma de lease no puede intercalarse entre la verificación y la escritura. Un runtime congelado que se reanuda no puede asignar, completar, recuperar, aprobar ni **consumir una aprobación** (no puede ejecutar un efecto aprobado).
Cobertura: tests unitarios deterministas (dos conexiones a un archivo SQLite, takeover simulado, transacción multi-sentencia, caminos de salida con `exit` inyectado y timers falsos) y E2E con **dos procesos reales**: segundo runtime rechazado (exit 1) y runtime congelado con `SIGSTOP` que, al `SIGCONT`, sale con código 1 sin corromper la tarea (omitido en Windows: no hay SIGSTOP).
Residual honesto: el `spawn` de un worker en proceso ocurre antes de la escritura que lo asigna; si el lease se pierde justo entre ambos, se lanza un worker en un proceso que ya está superado. Sus escrituras de BD y de aprobaciones son rechazadas por el fence SQLite y el proceso sale al próximo latido/tick, pero sus lecturas/inferencia local en ese instante no se pueden "deshacer". `src/index.ts` en sí no se ejecutó de punta a punta con dos procesos (sí la misma función de arranque, vía el E2E).

## 4. Meta activa sin tareas y `awaiting_approval`
Comportamiento del Orchestrator (`requireApprovalForDerivedTasks`, activado cuando `TERRACKIA_LOCAL_ONLY=true`):
1. Meta activa **con** tareas (las enviadas por TERRY): no hay inferencia; ejecuta solo las tareas `pending`, que ya pasaron por aprobación humana.
2. Meta activa **sin** tareas (p. ej. `goal_local_default` en una base nueva): el Orchestrator puede clasificar y planificar con Qwen local, pero **todas las tareas derivadas se crean en `awaiting_approval`**: no se asignan, no se lanzan workers, no se ejecuta nada. La "auto-revisión" del plan (`mode: "auto"`, umbral de costo) **no** libera tareas: solo decide si re-planifica.
3. Un humano las libera una por una por el canal de aprobación: `POST /v1/tasks/:id/approval-token` (token de ámbito de aprobación; emite el primer token de un solo uso y el relay nunca lo ve) y luego `approve` con ese token. Un token usado, vencido o reemitido no sirve.
4. Con el flag apagado (fuera de modo local) se conserva el comportamiento original (tareas derivadas `pending`). El flag no debilita ningún otro control: `authorizeToolAction` sigue exigiendo aprobación para herramientas sensibles.
Tests: `orchestrator.test.ts` ("goal without tasks + human approval", 4 casos, con mutación verificada).

## 5. Escrituras de archivos de workers: sin bypass
`authorizeToolAction` ya no acepta `allowLocalWrite`: **toda** `write_file` de un worker exige una aprobación humana de un solo uso ligada al path, el contenido y la tarea (`hashToolAction`); cambiar un byte o el path requiere una aprobación nueva. Antes de pedirla se hace un pre-chequeo (fuera del workspace / ruta protegida → `Blocked`, sin molestar a la persona); una aprobación nunca habilita rutas protegidas. El worker se pausa en `awaiting_approval` y no registra artefactos de escrituras que no ocurrieron.

## 6. Qué NO se mezcla en este paso (PR #23 / #27)
Este commit no contiene `src/builder`, ni `createRemoteQwenInference`, ni código de Kaggle/constructor remoto. Qwen aquí es solo el **cerebro interno local** (`TERRACKIA_LOCAL_ONLY=true`). La integración selectiva de #23/#27 sigue siendo un paso separado con su propia rama y las condiciones de §2 (solo tareas aprobadas, salida = diff, segunda aprobación para aplicar). Un test (`qwen-separation.test.ts`) falla si aparece `src/builder` o una referencia al cliente remoto en el árbol de runtime.
