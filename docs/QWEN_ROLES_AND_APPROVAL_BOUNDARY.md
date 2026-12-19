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

### 4.1 `AUTONOMY_MODE` (por defecto `supervised`: todo lo anterior queda igual)
Con `AUTONOMY_MODE=autonomous` la aprobación humana deja de estar delante del trabajo **interno** y queda solo delante de las acciones protegidas:
- [implementado] Política como dato (`src/agent/action-policy.ts`): cada herramienta tiene clase `interna_autonoma`, `protegida_publicacion`, `protegida_dinero`, `protegida_sistema` o `prohibida`. Una herramienta sin clasificar se trata como `protegida_sistema`. Una red de seguridad por nombre (pagos, publicación, efectos externos) solo puede endurecer la clase, nunca relajarla.
- [implementado] Las tareas de TERRY y las derivadas se crean `pending` (sin token de aprobación por tarea); una meta completada se reabre.
- [implementado] `awaiting_approval` bloquea solo la acción: una acción protegida se convierte en su propio nodo `protected_action` (`awaiting_approval`, sin reintentos) atado a la acción concreta por `hashToolAction` (argumentos exactos + nodo) con monto, destinatario y hash del contenido visibles para quien aprueba. La tarea de origen sigue. Tras la aprobación la ejecuta un ejecutor determinista con los argumentos exactos aprobados (nunca el modelo); si no hay ejecutor, falla con `NO_DETERMINISTIC_EXECUTOR` sin ejecutar nada. La credencial del relay no puede aprobar.
- [implementado] Planificador de varias metas (`scheduling: "multi"`): una meta que solo espera una aprobación no frena a las demás.
- [implementado] Controles de máquina (`src/orchestration/autonomy-controls.ts`): cuotas (`AUTONOMY_MAX_TASKS_PER_HOUR`=30, `_GOALS_PER_HOUR`=5, `_WORKERS`=2, `_TURNS_PER_TASK`=10, `_DELEGATION_DEPTH`=2, `_REPEATED_TOOL_CALLS`=3), interruptor general y por meta (`POST /v1/autonomy/pause|resume`, `GET /v1/autonomy/status`, solo ámbito de aprobación local; `AUTONOMY_PAUSED=true`), registro de auditoría encadenado por hash (`autonomy_audit`), PolicyEngine + spend-tracker en cada llamada de herramienta de un worker (deny → bloqueada; quarantine → acción protegida), detector de bucles (`LOOP_DETECTED`, sin reintento).
- [implementado] `exec` autónomo con lista ampliada (`pnpm test`, `pnpm run test|build|typecheck|lint`, `pnpm exec vitest run|tsc --noEmit`, `npm test|run …`, `node --check`; sin `install`, `npx`, `dlx` ni metacaracteres de shell), con entorno sin secretos (lista blanca de variables del SO), proxies apuntando a un puerto cerrado de loopback, `npm_config_offline`, límite de memoria de Node y timeout ≤ 120 s. Cualquier otro comando queda como acción protegida y **no se ejecuta**.
- **BLOQUEADO**: el bloqueo de red a nivel de sistema operativo para esos comandos no está implementado ni verificado en Windows (requiere reglas de firewall por proceso con privilegios de administrador). El entorno solo *declara* la red cerrada; un programa que ignore los proxies podría salir a la red.

## 5. Escrituras de archivos de workers: sin bypass
`authorizeToolAction` ya no acepta `allowLocalWrite`: **toda** `write_file` de un worker exige una aprobación humana de un solo uso ligada al path, el contenido y la tarea (`hashToolAction`); cambiar un byte o el path requiere una aprobación nueva. Antes de pedirla se hace un pre-chequeo (fuera del workspace / ruta protegida → `Blocked`, sin molestar a la persona); una aprobación nunca habilita rutas protegidas. El worker se pausa en `awaiting_approval` y no registra artefactos de escrituras que no ocurrieron.

### 5.1 Escrituras en `AUTONOMY_MODE=autonomous`
- [implementado] Una escritura dentro del workspace que pasa el pre-chequeo es trabajo interno: se escribe sin aprobación (mismas protecciones de symlink/junction/hard-link de `writeWorkspaceFileSafely`).
- [implementado] Rutas inmutables (clase `prohibida`): `data/`, `.git/` (en cualquier nivel), `.github/`, `.agenmotor/` y la vieja `.automaton/`, `src/identity/`, `src/terrackia-gateway/`, `src/agent/policy-rules/`, `apps/qwen-constructor/`, `apps/terrackia-base44/`, `.env*`, y los archivos de política/seguridad/configuración (`action-policy.ts`, `protected-actions.ts`, `autonomy-controls.ts`, `tool-authorization.ts`, `policy-engine.ts`, `lease.ts`, `wallet.ts`, `package.json`, `tsconfig.json`, …). Se rechazan con `ACTION_FORBIDDEN`, no se ofrecen para aprobación y el ejecutor de acciones aprobadas también las rechaza.
- En `supervised` nada de esto cambia: toda `write_file` sigue exigiendo aprobación de un solo uso.

## 6. Qué NO se mezcla en este paso (PR #23 / #27)
Este commit no contiene `src/builder`, ni `createRemoteQwenInference`, ni código de Kaggle/constructor remoto. Qwen aquí es solo el **cerebro interno local** (`TERRACKIA_LOCAL_ONLY=true`). La integración selectiva de #23/#27 sigue siendo un paso separado con su propia rama y las condiciones de §2 (solo tareas aprobadas, salida = diff, segunda aprobación para aplicar). Un test (`qwen-separation.test.ts`) falla si aparece `src/builder` o una referencia al cliente remoto en el árbol de runtime.

## 7. Bucle mínimo de supervisión de TERRY — diseño (NO EJECUTADO)
No se implementó: exige tocar el relay/allowlist (`src/terrackia-gateway/`, fuera de alcance por regla) o dar a TERRY rutas nuevas. Diseño propuesto:
1. TERRY (lado relay) consulta cada N minutos solo las rutas ya permitidas: `GET /v1/goals` y `GET /v1/tasks` (sin token de aprobación, sin datos sensibles).
2. Con esa vista resume al humano: tareas `failed` (con motivo, p. ej. `LOOP_DETECTED`, `DELEGATION_DEPTH_EXCEEDED`), metas sin progreso, y nodos `protected_action` en `awaiting_approval` (solo clase, monto y destinatario; nunca el token).
3. Puede proponer nuevas tareas internas con `POST /v1/tasks` (ya permitido, quedan sujetas a cuotas y pausa). No puede aprobar, pausar ni reanudar: eso sigue siendo del ámbito de aprobación local (`/v1/tool-approvals`, `/v1/autonomy/*`).
4. Criterio de aceptación: E2E con el emulador de relay que verifique que el bucle nunca recibe un token y que cualquier intento de aprobar/pausar desde el relay falla.
