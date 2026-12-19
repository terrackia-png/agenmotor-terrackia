# Terrackia

Terrackia es una plataforma de agentes que corre **en local y con gasto cero**. Un agente principal, **TERRY**, entiende lo que el usuario necesita, decide qué hacer y delega la ejecución en **Agenmotor**, el runtime que gestiona la cola de tareas, los workers y el estado. Las tareas internas corren solas; la aprobación humana se exige solo antes de acciones protegidas: pagos, transferencias, egresos, publicación, ventas, liberación de productos y otras acciones externas sensibles.

GitHub es la fuente de verdad. Las reglas canónicas están en [`AGENTS.md`](AGENTS.md) y en el [Terrackia Charter](constitution.md).

## Componentes

| Componente | Rol |
|---|---|
| **TERRY** | Agente principal. Percibe, decide, delega y evalúa. No escribe archivos ni ejecuta herramientas por su cuenta. |
| **Agenmotor** | Runtime: cola, workers, SQLite, lease, checkpoints, recuperación, aprobaciones y devolución de resultados a TERRY. |
| **Workers** | Ejecutan una tarea acotada cada uno y devuelven el resultado a Agenmotor. |
| **Qwen3-30B-A3B** | Cerebro **previsto** de TERRY (familia general). La variante (la original con `<think>` o la Instruct-2507) se elige con la prueba E-8. Perfil por defecto: **brain-local**, llama.cpp en la PC, solo CPU (`-ngl 0`), en loopback. |
| **AutoML** | Predicción: TERRY la pide como tarea a Agenmotor, un worker consulta el modelo y el resultado vuelve por Agenmotor a TERRY. Según la descripción de la herramienta, el modelo es LightGBM. No decide ni ejecuta acciones. |
| **Claude Code** | Constructor del proyecto: escribe, prueba y mantiene el código con PR y aprobación humana. Fuera del circuito. |
| **Persona** | Aprueba solo las acciones protegidas. Las tareas internas no requieren aprobación una por una. |
| **Base44** | Solo interfaz de usuario. No guarda la verdad del sistema. |

Circuito objetivo:

```
TERRY -> Agenmotor -> Workers -> resultado -> TERRY
```

Kaggle se usa **solo para pruebas y evaluación del modelo**, nunca como servicio permanente (su política de uso prohíbe el "server farming").

## Estado real por componente

Cada componente tiene un solo estado: `documentado` (descrito, sin código en `main`), `implementado` (hay código en `main`), `probado` (validado con tests locales) u `operativo` (con evidencia en la PC real o en Kaggle, con el modelo real).

Estado al 2026-12-13, rama `main`:

| Componente | Estado | Evidencia / nota |
|---|---|---|
| Terrackia Charter ([`constitution.md`](constitution.md)) | documentado | El runtime todavía trae un texto de respaldo heredado en `src/agent/system-prompt.ts`. |
| Reglas para agentes ([`AGENTS.md`](AGENTS.md)) | documentado | — |
| TERRY (agente principal) | documentado | No hay código de TERRY en `main`; está en ramas con PR abiertos. |
| Circuito TERRY → Agenmotor → Workers → TERRY | documentado | Sin implementación de punta a punta en `main`. |
| Agenmotor: estado en SQLite | probado | `data-layer`, `database-transactions` y `database-search-wildcard` pasan en local. |
| Agenmotor: orquestación y cola de tareas | probado | Los tests de `orchestrator`, `task-graph`, `planner`, `plan-mode` y `messaging` pasan en local. |
| Agenmotor: lease, checkpoints y recuperación | implementado | Hay código en `src/state/`, pero sin tests específicos. |
| Agenmotor: motor de políticas y aprobaciones | probado | `policy-engine`, `authority-rules` y `financial` pasan en local. |
| Agenmotor: protección de rutas y comandos | implementado | 19 tests fallan en local, en Windows: `command-injection` (5), `skills-hardening` (12), `path-protection` (1) y `heartbeat` (1). |
| Workers locales (`src/orchestration/local-worker.ts`) | implementado | Sin tests. |
| Configuración del cerebro por rol (`TERRY_BRAIN_BASE_URL`, `TERRY_BRAIN_MODEL`) | probado | `brain-config`, `qwen-local-only` y `provider-registry` pasan en local. Arranque estricto comprobado contra `llama-server` en loopback con un modelo de prueba (E3.1). |
| Cerebro brain-local (llama.cpp + Qwen3-30B-A3B) | operativo | Prueba E-6 VERIFICADA el 15/12/2026 en la PC de referencia con Qwen3-30B-A3B-Instruct-2507 (Q4_K_M), solo en 127.0.0.1. |
| Cerebro brain-kaggle (solo pruebas) | probado | Perfil `TERRY_BRAIN_PROFILE=kaggle`, apagado por defecto y sin URL configurada (E3.4). `brain-config` y `brain-kaggle` pasan en local, con fetch simulado y sin red real. Nunca se conectó a una sesión real de Kaggle (E-7 pendiente). Ver `docs/CONNECT_QWEN_KAGGLE_TO_AGENMOTOR.md`. |
| Rechazo de proveedores pagos (gasto cero) | probado | Al arrancar, el runtime se niega a iniciar si `inference-providers.json` habilita un proveedor pago (OpenAI, Anthropic, OpenRouter, Groq, Together, etc., por id, por host o por costo mayor que 0) o si `automaton.json` guarda una clave paga. Las claves pagas que solo están en el entorno se ignoran con un aviso (E3.5). `zero-spend` pasa en local y la prueba E-9 (`scripts/e2e/zero-spend-e9.mjs`) pasa con el runtime real y un perfil temporal. |
| AutoML (cliente) | implementado | Solo existe el cliente (`src/integrations/automl-client.ts`, herramienta `automl_predict`). El servicio no está ubicado, ni en el repo ni en la PC de referencia, y el circuito TERRY → Agenmotor → Worker → AutoML no se probó. Se verifica en E5. |
| Base44 (interfaz) | documentado | No hay integración en `main`. |
| CI (GitHub Actions) | implementado | Corre, pero falla por dos causas que vienen de `main`, no de E1: `build-and-test` por los 12 errores "Unterminated string literal" de `src/conway/inference.ts`, y `security-audit` porque `pnpm audit --audit-level=high` encuentra vulnerabilidades (ya no lleva `\|\| true`). Los jobs con Node 20 terminaron cancelados. |

Descartado el 12/12/2026: constructor Qwen3-Coder; Claude Code construye el proyecto.

Problemas conocidos en `main`:
- `pnpm run typecheck` falla por 12 errores de sintaxis en `src/conway/inference.ts`: hay un `.join("\n")` partido en dos líneas.
- La suite de tests local no termina: un worker de vitest se cierra inesperadamente y la corrida se cuelga.

> La CI de GitHub Actions corre, pero hoy falla por esas dos causas heredadas de `main`. Mientras no pase, "probado" significa validado **en local**, no en CI.

## Cómo arrancar en local (Windows)

Requisitos: Node.js 20 o superior (la CI usa Node 22), pnpm 10 (`corepack enable`), y llama.cpp (`winget install ggml.llamacpp`). No hace falta ningún servicio pago.

**1. Instalar y validar el runtime**

```powershell
pnpm install --frozen-lockfile
pnpm run typecheck
pnpm test
```

**2. Levantar el cerebro local (brain-local)**

Descargá un GGUF de Qwen3-30B-A3B (por ejemplo Q4_K_M, unos 18,6 GB; la variante, original o Instruct-2507, se elige con la prueba E-8) y levantalo **solo en loopback**, con el alias `terry-brain`:

```powershell
llama-server -m C:\llama.cpp\models\Qwen3-30B-A3B-Instruct-2507-Q4_K_M.gguf `
  --alias terry-brain --jinja `
  --host 127.0.0.1 --port 8080 -ngl 0 -c 32768 `
  --api-key-file C:\terrackia\secrets\qwen-local.key
```

- `--alias terry-brain`: el servidor anuncia ese id en `/v1/models`, así que `TERRY_BRAIN_MODEL` no cambia aunque cambies el archivo GGUF.
- `--jinja`: obligatorio para que llama.cpp acepte las definiciones de herramientas.
- `-ngl 0`: solo CPU. La PC de referencia no tiene GPU dedicada, así que `--n-cpu-moe` no aporta.
- Nunca uses `--host 0.0.0.0` ni lo expongas por un túnel.
- Guardá el archivo de clave **fuera del repo** y no lo subas nunca.

**3. Configurar y verificar el cerebro**

```powershell
$env:TERRY_BRAIN_BASE_URL = "http://127.0.0.1:8080/v1"   # opcional: es el valor por defecto
$env:TERRY_BRAIN_MODEL    = "terry-brain"                # obligatorio: no hay modelo por defecto
$env:QWEN_API_KEY         = Get-Content C:\terrackia\secrets\qwen-local.key
Invoke-RestMethod http://127.0.0.1:8080/v1/models -Headers @{ Authorization = "Bearer $env:QWEN_API_KEY" }
```

- El runtime **no arranca** si falta `TERRY_BRAIN_MODEL`, si el id no figura en `/v1/models`, si la URL no es loopback o si el modelo es un Qwen3-Coder (no es el cerebro de TERRY). Si el servidor todavía no responde, solo avisa.
- Si el archivo detrás del alias (informado por `/props`) no es de la familia 30B-A3B, el runtime avisa pero arranca: sirve como banco de pruebas.
- Los nombres anteriores `QWEN_BASE_URL` y `QWEN_MODEL` siguen funcionando, con un aviso de obsoleto.
- Todas las tareas de inferencia van a ese único servidor local ([`src/inference/brain-config.ts`](src/inference/brain-config.ts), [`src/inference/provider-registry.ts`](src/inference/provider-registry.ts)); no hay ruteo a servicios remotos.

> **Usá `--run-local`.** Desde el retiro de Conway (E7) el arranque ya no pide API key de Conway ni hace registro remoto, pero el modo `--run` (no local) y el asistente `--setup` no están validados para Terrackia: el asistente todavía crea una wallet local y ofrece claves de proveedores pagos, que la regla de gasto cero rechaza al arrancar.

## Estructura del repo

```
AGENTS.md          Reglas canónicas para agentes (leer primero)
constitution.md    Terrackia Charter (protegido)
docs/prompts/      Prompt del cerebro de TERRY (TERRY_BRAIN.md)
docs/archive/      Documentos reemplazados, solo como historial
src/               Runtime (Agenmotor). Los módulos de Conway se retiraron en E7; quedan nombres de compatibilidad
packages/cli/      CLI del creador
scripts/           Scripts de soporte (verificación de Qwen local, etc.)
state/             Tareas y resultados del runner local
```

### Nombres heredados de "Automaton"

El runtime se llamaba "Conway Automaton"; hoy se llama **Agenmotor**, y el asistente JARVIS hoy se llama **TERRY**. El nombre nuevo va primero y el viejo sigue funcionando como alias:

- comandos: `agenmotor` y `agenmotor-cli`; los viejos `automaton`, `conway-automaton` y `automaton-cli` siguen andando;
- paquetes: `@terrackia/agenmotor` y `@terrackia/agenmotor-cli`;
- carpeta de datos: gana la que tiene `state.db` (`~/.agenmotor` si las dos lo tienen). Si ninguna lo tiene, `~/.agenmotor` solo si tiene la configuración; si no, la vieja `~/.automaton`. Así una `~/.agenmotor` vacía o con restos (una config sin base) nunca tapa un perfil existente ni genera una billetera nueva. `agenmotor --status --read-only` muestra el estado sin escribir nada. No se mueve ni se copia nada solo: `agenmotor --migrate-home --dry-run` lista qué se copiaría, y la copia real necesita una orden aparte;
- configuración: `agenmotor.json`; si no existe, se lee el viejo `automaton.json` sin reescribirlo;
- variables: `TERRY_SECURE_TOKEN`; la vieja `JARVIS_SECURE_TOKEN` se acepta con un aviso, y si están las dos gana la nueva y se avisa.

Las tablas, columnas y claves de SQLite conservan los nombres viejos: cambiarlas necesita una migración propia y aprobación.

## Licencia

MIT
