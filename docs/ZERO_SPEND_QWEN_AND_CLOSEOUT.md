# Qwen en Zero-Spend, integración controlada y checklist de cierre

Estado: **diseño y plan**, no implementado. Lo marcado "verificado" tiene evidencia en `docs/INTEGRATION_AUDIT_2026-12-07.md`. Las cifras de planes gratuitos cambian: confirmarlas antes de depender de ellas.

## 1. Definición propuesta de `TERRACKIA_LOCAL_ONLY=true` con constructor remoto
1. Agenmotor **no escucha** fuera de loopback y **ningún secreto sale** de la máquina.
2. Todo componente remoto es **solo saliente** y está en una lista cerrada (relay Cloudflare, cola de trabajos, endpoint del constructor).
3. La salida de un constructor remoto es **entrada no confiable**: solo puede ser un artefacto (parche + log). Nunca ejecuta nada con secretos ni escribe en el workspace.
4. Aplicar un parche es una operación sensible: exige aprobación humana propia (segunda compuerta, distinta de la aprobación de la tarea).
5. Presupuesto duro por día y por tarea (tokens, iteraciones, tiempo); al agotarse, la tarea falla, no escala a un proveedor de pago.

## 2. Diseño Zero-Spend: worker que *tira* de una cola y devuelve parches
```
Agenmotor (local) --salida--> cola de trabajos (D1/Queues, gratis)  <--salida-- worker efímero (Kaggle/Colab/PC)
      ^                                                                              |
      '------ salida: lee resultado (parche+log) <-- almacén de resultados <----------'
revisión humana del diff -> git apply --check -> tests locales -> aplicar (aprobación 2)
```
- **Estado fuera del worker**: máquina de estados del trabajo (`queued → claimed → patch_ready → approved → applied | failed`) con lease y heartbeat. Si el worker muere, otro reclama el trabajo al caducar el lease. Reiniciar no pierde nada.
- **Sin reinstalar**: el worker arranca con un script idempotente que reutiliza artefactos cacheados fuera de la sesión: pesos GGUF y ruedas de pip en un dataset privado (Kaggle Dataset o Hugging Face Hub), repo como `git bundle`/clon superficial de solo lectura.
- **Salida = parche**: formato diff unificado + log de pruebas, con tope de tamaño. Antes de aplicar: `gitleaks` sobre el parche y `git apply --check`.
- **Modelos sin costo (de menor a mayor dependencia externa)**:
  1. Qwen pequeño cuantizado en tu PC con llama.cpp/Ollama (coherente con LOCAL_ONLY; ya existe `configureQwenLocalOnly` en el stack).
  2. Cloudflare Workers AI, cuota gratuita de **10 000 neuronas/día** que se reinicia a las 00:00 UTC; algunos modelos exigen el plan de pago (changelog 2026-07-28), así que hay que comprobar cuál Qwen está disponible en el plan gratuito. Solo para tareas pequeñas.
  3. GPU gratuita efímera (Kaggle/Colab) como worker *pull* (solo saliente). Las políticas de uso aceptable de Kaggle prohíben abusar de recursos (incluye "server farming"); servir un endpoint público desde el notebook es zona gris, y un worker que consulta una cola es más seguro. No verifiqué los términos completos.
- **Router**: un único cliente con presupuesto en 0 USD para proveedores de pago, de modo que un fallo nunca escale a uno pago.

## 3. Componentes open source a reutilizar (en vez de reescribir)
| Necesidad | Componente | Nota |
|---|---|---|
| Agente que edita y produce commits/diffs | Aider (Apache 2.0) | Formatos `diff`/`udiff`/`whole`, soporta Ollama y endpoints OpenAI-compatibles; usar sin auto-commit y exportar el diff |
| Servir Qwen local | llama.cpp / Ollama | Ya hay documentación `QWEN_LOCAL_SETUP.md` |
| Router/presupuesto de modelos | LiteLLM (proxy) o el `ProviderRegistry` existente | Presupuesto 0 para pagos |
| Cola/estado remotos gratuitos | Cloudflare D1 + Queues/Workflows | Verificar cuotas vigentes |
| Contratos compartidos | Zod | Reemplaza copias de regex entre ramas |
| Secretos en parches/repo | gitleaks | Antes de aplicar cualquier parche |
| Calidad de workflows | actionlint, zizmor | Cuando Actions vuelva a ejecutar |
| Identidad humana de la consola de aprobación | Cloudflare Access + `jose` | Reemplaza el bearer |
| Cache de artefactos | `huggingface_hub` / Kaggle Datasets | Pesos y ruedas |

## 4. Integrar `src/builder` (#27) sin bajar guardrails
No fusionar #27 entero: choca en ~23 archivos con el stack (gateway, bridge, loop, orquestador, index). Plan por pasos pequeños:
1. **Solo `src/builder/*` y sus tests** sobre el stack endurecido; no traer sus versiones de `gateway.ts`, `terry-bridge.ts`, `loop.ts`.
2. El constructor reclama **únicamente tareas ya aprobadas** (`pending`, `execution_scope='local_write'`); nunca `awaiting_approval`.
3. Cambiar `write_file` por **modo parche**: el constructor escribe en un directorio de trabajo aislado, genera el diff y la tarea pasa a `awaiting_approval` (segunda compuerta). La aplicación al repo real es un paso humano.
4. `request_approval` del executor debe crear la aprobación en el mismo almacén de tokens de un solo uso del bridge, con el ámbito `approval` ya separado.
5. Mantener fail-closed de `createRemoteQwenInference` (HTTPS público, sin loopback) y documentar que eso es lo que `LOCAL_ONLY` permite (sección 1).
6. Pruebas: reutilizar las 15 de #27 y añadir E2E con el Orchestrator del stack.

### Base44: adaptación mínima sin despliegue
- No sobrescribir las funciones de la app: su estructura de helpers difiere. Escribir archivos de funciones **despliega** en Base44, así que los cambios los aplica una persona.
- `requireAdmin()` se mantiene; la allowlist `TERRY_ALLOWED_USER_EMAILS` debe ser una condición **adicional** (AND), nunca una alternativa más débil.
- Resuelto en E6.1: la app esperaba `AGENMOTOR_BASE_URL` y `ASSISTANT_API_TOKEN`; el camino único es `TERRY_WORKER_URL` y `TERRY_BRIDGE_TOKEN`. Base44 solo guarda el token del Worker (`TERRY_BRIDGE_TOKEN`). **`ASSISTANT_API_TOKEN` (credencial del gateway local) nunca va en Base44.** Ver `docs/BASE44_RELAY_TEST_DEPLOY.md`.
- Aplicar primero en una rama de Base44 si existe (hoy solo `main`), o hacerlo manualmente con la app en modo de revisión.

## 5. Checklist de cierre con comandos reales
| Bloque | Falta probar | Comando / evidencia |
|---|---|---|
| Base consolidada | Estado verde del stack | `node scripts/validate-ci.mjs` → VERDICT PASSED + `artifacts/ci-evidence.json` |
| Relay / DO | Hibernación y resiliencia | `pnpm run test:cloudflare`; luego `wrangler dev` + prueba manual de reconexión |
| TLS real con Cloudflare | Cadena real, no autofirmada | Conector contra un Worker de pruebas en `*.workers.dev` (sin `NODE_EXTRA_CA_CERTS`) |
| Orchestrator + recuperación | Crash y lease | `node scripts/e2e/local-slice.mjs` (22 aserciones) |
| Meta sin tareas | Decisión sobre tareas derivadas de metas | Test nuevo que exija `awaiting_approval` si se decide así |
| Qwen constructor | Integración #27 por pasos | Tests de `src/builder` + E2E con parche y segunda aprobación |
| Qwen real | Modelo real, tope de tokens, sin fallback pago | E2E manual en tu PC (llama.cpp) o worker pull; registrar tokens y costo 0 |
| Cola/estado remoto | Lease y reclamo tras caída del worker | Prueba que mate el worker a mitad y otro reclame sin duplicar |
| Base44 | Autorización y sanitización | Pruebas de funciones con `requireAdmin` + allowlist; verificar que no se expone `approvalToken` |
| Windows | Runtime y rutas | `pnpm install --frozen-lockfile && node scripts/validate-ci.mjs` en Windows |
| Actions | Causa del arranque fallido | `gh api repos/terrackia-png/agenmotor-terrackia/check-runs/145350778721/annotations` |
| Pagos/publicaciones | Siguen bloqueados | Tests de política financiera (`pnpm run test:financial`) y revisión manual |
