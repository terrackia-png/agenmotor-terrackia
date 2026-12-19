# Guía E6.3: Worker de prueba del relay y cambios manuales en Base44

**Estado:** documentado y probado solo en local (dry-run y E-13/E-14 simuladas, ver abajo). No se desplegó ningún Worker, no se creó ningún secreto y no se tocó Base44. El despliegue y E-13/E-14 reales quedan BLOQUEADOS hasta la aprobación de la responsable. Cada bloque marcado **[APROBACIÓN]** lo decide y lo hace la responsable.

**Qué prueba:** E-13 (el relay conecta con la cadena TLS real y el token de aprobación no cruza el relay) y E-14 (rechazo canónico; sin identidad no se aprueba nada).

## Resumen: pasos mínimos de la responsable

Todo lo marcado **[APROBACIÓN]** está BLOQUEADO hasta que la responsable lo apruebe por escrito. Cada paso tiene su verificación y su vuelta atrás.

| # | Paso | Verificación | Vuelta atrás |
|---|---|---|---|
| A | Comprobación local: `node scripts/relay-deploy-dryrun.mjs` (sección 0.1). No usa red. | Última línea `RELAY_DRYRUN_PASSED`, código 0 | Nada que deshacer |
| B | Generar los tres secretos en `C:\terrackia\secrets\relay-prueba\` (sección 1) | `(Get-ChildItem $dir).Name` lista 3 nombres; nada nuevo en `git status` | Borrar la carpeta |
| C | **[APROBACIÓN]** `npx wrangler@4 login`, `whoami`, `deploy --dry-run` (sección 2) | `whoami` muestra la cuenta del plan gratuito; el `--dry-run` termina sin errores | `npx wrangler@4 logout` |
| D | **[APROBACIÓN]** `npx wrangler@4 deploy` + dos `secret put` (sección 2) | `secret list` muestra solo `TERRY_BRIDGE_TOKEN` y `TERRY_AGENT_CONNECTOR_TOKEN`; `GET /v1/tasks` sin token da 401 y `POST .../approve` da 404 | `npx wrangler@4 delete` en `cloudflare/terry-bridge` |
| E | Runtime con el conector, perfil temporal (sección 3) | Línea `TERRY outbound Worker connector started (explicit opt-in enabled).` | Ctrl+C y borrar `$env:TEMP\terrackia-e13` |
| F | **[APROBACIÓN]** E-13 real (sección 4) | Los 5 criterios de la sección 4 | Ctrl+C; el Worker queda en 503 |
| G | **[APROBACIÓN]** Secretos y funciones en Base44 (sección 5) | `sync-base44-shared.mjs --check` dice `in sync` antes de copiar | Restaurar los secretos anteriores en Base44 |
| H | **[APROBACIÓN]** E-14 real (sección 6) | La tabla de la sección 6; nunca `rejected` | Igual que F |
| I | Cierre (sección 7) | Logs `E-13-*.log` y `E-14-*.log` sin tokens | — |

## Qué ya se probó sin desplegar (versión simulada)

| Prueba | Archivo | Qué cubre | Qué NO cubre |
|---|---|---|---|
| E-13 simulada | `src/__tests__/terry-relay-e13-e14-sim.test.ts` | Worker real + Durable Object real (estado falso en memoria) + conector real + gateway real en 127.0.0.1 + SQLite en memoria: 401 con token Base44 incorrecto, conector con credencial incorrecta rechazado, 200/202 `awaiting_approval`, sin `approvalToken` ni hex de 64 en lo relayado, `approve`/`reject`/`approval-token` dan 404 `ROUTE_NOT_ALLOWED`, 503 `AGENMOTOR_CONNECTOR_OFFLINE` al cortar el conector, URL del Worker sin HTTPS rechazada | Cadena TLS real de Cloudflare, runtime workerd por red, WebSocket real |
| E-14 simulada | mismo archivo | Meta inexistente, título vacío, duplicada, conector apagado y usuario no admin terminan en `cancelled`/`blocked` con `taskId: null`; aprobación relayada con todas las credenciales da 403 `HUMAN_IDENTITY_REQUIRED`; `cloudflare-access` sin verificador da 503; la consola local aprueba y registra `local-console`; nunca `rejected` | Login y roles reales de Base44 (el SDK de Base44 no se ejecuta: se usan sus funciones puras `preTaskRejection`, `sanitizeForBrowser`, `isAuthorizedOperator`) |
| Runtime de Workers local | `cloudflare/terry-bridge/test/relay.runtime.test.ts` (`pnpm test:cloudflare`) | Worker y Durable Object en workerd local (miniflare), sin red | Despliegue real |

## 0. Antes de empezar

### Qué hace falta

- Una cuenta de Cloudflare en el plan gratuito (Workers Free). No hace falta tarjeta para lo que sigue. Si en algún paso Cloudflare pide un método de pago o un plan pago, **pará**: queda fuera de gasto cero.
- Node 22 o más nuevo y el repo en la rama que se va a probar, con `pnpm install --frozen-lockfile` hecho.
- `wrangler` **no** está en las dependencias del repo. Usarlo con `npx wrangler@4` es una descarga nueva: **[APROBACIÓN]**.
- Una carpeta para claves **fuera del repo**, por ejemplo `C:\terrackia\secrets\relay-prueba\`. Ningún token va en el repo, en `wrangler.toml`, en la consola ni en capturas.

### Plan gratuito: qué está verificado y con qué fuente

| Necesidad | Estado | Fuente |
|---|---|---|
| Workers en `*.workers.dev` en Workers Free | REPORTADO | Conocimiento general de la plataforma; no se abrió la página de precios en esta tarea (sin red) |
| Durable Objects con SQLite en Workers Free | REPORTADO | `docs/BASE44_TERRY_WORKER_SETUP.md`, que cita https://developers.cloudflare.com/durable-objects/platform/pricing/ (consultado en noviembre de 2026, no hoy) |
| WebSocket Hibernation sin cobro de duración en reposo | REPORTADO | Misma doc, que cita https://developers.cloudflare.com/durable-objects/best-practices/websockets/ |
| Cuotas diarias de Workers Free (solicitudes, CPU, DO) | PENDIENTE | Revisarlas en el panel de Cloudflare (Workers & Pages → Plans) el día del despliegue |
| Cloudflare Access (Zero Trust) gratis para 1 aprobadora | PENDIENTE | No verificado sin red. Además Access no se activa en esta etapa: ver sección 6 |

Antes del paso 2, abrí las dos páginas citadas y confirmá que siguen diciendo lo mismo. Si cambiaron, **pará** y avisá.

### 0.1 Comprobación local (dry-run, sin red)

```powershell
cd <repo>
node scripts/relay-deploy-dryrun.mjs
```

No ejecuta wrangler, `npx` ni nada contra Cloudflare o Base44. Controla:
- `wrangler.toml`: nombre `terry-agenmotor-bridge`, `workers_dev = true`, Durable Object con `new_sqlite_classes`, sin `account_id`, sin rutas o dominio propio, sin `[vars]`, sin bindings extra (KV, R2, D1, colas, IA) y sin nombres de secretos.
- El Worker: solo `GET /v1/goals`, `GET /v1/tasks`, `GET /v1/tasks/<id>` y `POST /v1/tasks`; ninguna ruta de aprobación; usa solo `TERRY_BRIDGE_TOKEN` y `TERRY_AGENT_CONNECTOR_TOKEN`.
- Secretos en el repo (archivos versionados y no ignorados): `.env`, `.dev.vars`, `.pem`, `.key`, claves privadas, hex de 64 caracteres y asignaciones literales de los nombres de secretos. Las coincidencias dentro de tests son fixtures y salen como `AVISO`, sin fallar. Nunca imprime el valor encontrado.
- Que las copias de `base44/functions/*` coinciden con `base44/shared`.

Al final imprime los comandos de la sección 2 **sin ejecutarlos**. Si la última línea no es `RELAY_DRYRUN_PASSED`, **pará**.

No crees `cloudflare/terry-bridge/.dev.vars`: los secretos van solo con `wrangler secret put` desde los archivos de `C:\terrackia\secrets\relay-prueba\`.

## 1. Generar los tres secretos de la prueba (PowerShell)

Se crean en archivos, sin mostrarlos en pantalla:

```powershell
$dir = "C:\terrackia\secrets\relay-prueba"
New-Item -ItemType Directory -Force $dir | Out-Null
function New-Secret($path) {
  $b = New-Object byte[] 32
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  Set-Content -NoNewline -Path $path -Value (-join ($b | ForEach-Object { $_.ToString("x2") }))
}
New-Secret "$dir\TERRY_BRIDGE_TOKEN"            # Worker + Base44
New-Secret "$dir\TERRY_AGENT_CONNECTOR_TOKEN"   # Worker + Agenmotor
New-Secret "$dir\ASSISTANT_APPROVAL_TOKEN"      # solo Agenmotor (consola local)
(Get-ChildItem $dir).Name                       # solo los nombres
```

`ASSISTANT_API_TOKEN` y `TERRY_SECURE_TOKEN` ya existen en el runtime de Agenmotor y **no** se copian a ningún otro lado.

### Mapa único de variables (E6.1)

| Variable | Worker | Agenmotor | Base44 |
|---|---|---|---|
| `TERRY_BRIDGE_TOKEN` | secreto | no | **único secreto de TERRY en Base44** |
| `TERRY_WORKER_URL` | no | sí (no es secreto) | sí (no es secreto) |
| `TERRY_AGENT_CONNECTOR_TOKEN` | secreto | secreto | nunca |
| `ASSISTANT_API_TOKEN` | nunca | secreto | **nunca** |
| `ASSISTANT_APPROVAL_TOKEN` | nunca | secreto, distinto del anterior | nunca |
| `TERRY_SECURE_TOKEN` | nunca | secreto | nunca |
| `AGENMOTOR_BASE_URL` | — | — | **retirada**: borrarla si existe |

## 2. Desplegar el Worker de prueba **[APROBACIÓN]**

Desde el repo (`cloudflare/terry-bridge/` ya tiene `wrangler.toml` con el Durable Object y su migración; no hay que editarlo):

```powershell
cd <repo>\cloudflare\terry-bridge
npx wrangler@4 login                       # abre el navegador; elegí la cuenta del plan gratuito
npx wrangler@4 whoami                      # confirmá la cuenta
npx wrangler@4 deploy --dry-run            # no publica: solo compila y valida la configuración
```

Si el `--dry-run` pasa:

```powershell
npx wrangler@4 deploy                      # publica terry-agenmotor-bridge.<subdominio>.workers.dev
Get-Content -Raw C:\terrackia\secrets\relay-prueba\TERRY_BRIDGE_TOKEN | npx wrangler@4 secret put TERRY_BRIDGE_TOKEN
Get-Content -Raw C:\terrackia\secrets\relay-prueba\TERRY_AGENT_CONNECTOR_TOKEN | npx wrangler@4 secret put TERRY_AGENT_CONNECTOR_TOKEN
npx wrangler@4 secret list                 # solo nombres
```

Anotá la URL que imprime `deploy` (`https://terry-agenmotor-bridge.<subdominio>.workers.dev`). Es `TERRY_WORKER_URL`; no es secreta.

**Comprobación sin token (no expone nada):**

```powershell
$W = "https://terry-agenmotor-bridge.<subdominio>.workers.dev"
(Invoke-WebRequest "$W/v1/tasks" -SkipHttpErrorCheck).StatusCode                 # 401
(Invoke-WebRequest "$W/v1/tasks/x/approve" -Method Post -SkipHttpErrorCheck).StatusCode  # 404
```

(`-SkipHttpErrorCheck` es de PowerShell 7. En Windows PowerShell 5.1 usá `try { ... } catch { $_.Exception.Response.StatusCode.value__ }`.)

## 3. Conectar Agenmotor al Worker (ventana nueva, perfil temporal)

Igual que en E-6: ventana aparte con perfil temporal, para no tocar la carpeta de datos real (`~/.agenmotor` o la vieja `~/.automaton`).

```powershell
cd <repo>
$tmp = (New-Item -ItemType Directory -Force "$env:TEMP\terrackia-e13").FullName
$env:USERPROFILE = $tmp; $env:HOME = $tmp
$s = "C:\terrackia\secrets\relay-prueba"
$env:TERRY_REMOTE_BRIDGE_ENABLED = "true"
$env:TERRY_WORKER_URL = "https://terry-agenmotor-bridge.<subdominio>.workers.dev"
$env:TERRY_AGENT_CONNECTOR_TOKEN = Get-Content -Raw "$s\TERRY_AGENT_CONNECTOR_TOKEN"
$env:ASSISTANT_APPROVAL_TOKEN = Get-Content -Raw "$s\ASSISTANT_APPROVAL_TOKEN"
# ASSISTANT_API_TOKEN, TERRY_SECURE_TOKEN y TERRY_BRAIN_MODEL: los mismos que usás en local.
# Cadena TLS real: estas dos NO deben estar definidas.
Remove-Item Env:NODE_EXTRA_CA_CERTS, Env:NODE_TLS_REJECT_UNAUTHORIZED -ErrorAction SilentlyContinue
$env:TERRY_APPROVAL_IDENTITY = "local-console"
node dist/index.js --run-local
```

**Esperado:** la línea `TERRY outbound Worker connector started (explicit opt-in enabled).` y ningún aviso `remains disabled`.

## 4. Prueba E-13 (relay real, TLS real, el token de aprobación no cruza)

En otra ventana, con el runtime del paso 3 corriendo y una meta de prueba activa (`<goalId>`):

```powershell
$W = "https://terry-agenmotor-bridge.<subdominio>.workers.dev"
$H = @{ Authorization = "Bearer " + (Get-Content -Raw C:\terrackia\secrets\relay-prueba\TERRY_BRIDGE_TOKEN) }
(Invoke-WebRequest "$W/v1/goals" -Headers $H).StatusCode                                   # 200
$r = Invoke-WebRequest "$W/v1/tasks" -Method Post -Headers $H -ContentType "application/json" `
  -Body '{"goalId":"<goalId>","title":"E-13 prueba del relay"}'
$r.StatusCode                                                                              # 202
$r.Content -match "approvalToken"                                                          # False
$r.Content -match "[a-f0-9]{64}"                                                           # False
($r.Content | ConvertFrom-Json).status                                                     # awaiting_approval
```

E-13 pasa si:
1. El conector arrancó sin `NODE_EXTRA_CA_CERTS` ni `NODE_TLS_REJECT_UNAUTHORIZED` (cadena TLS real de Cloudflare).
2. Las lecturas dan 200 y la creación da 202 con `awaiting_approval`.
3. La respuesta relayada **no** contiene `approvalToken` ni ningún hex de 64 caracteres.
4. `POST $W/v1/tasks/<id>/approve` da 404 (`ROUTE_NOT_ALLOWED`) y la tarea sigue en `awaiting_approval`.
5. Al cortar el runtime (Ctrl+C), `GET $W/v1/tasks` da 503 `AGENMOTOR_CONNECTOR_OFFLINE`.

## 5. Aplicar a mano los cambios en Base44 **[APROBACIÓN]**

Base44 es solo interfaz. No uses el constructor con IA de Base44 (gasta créditos) ni publiques la app. Si editar funciones de backend exige un plan pago o créditos, **pará**: queda fuera de gasto cero.

1. **Secretos** (panel de Base44 → Secrets; el nombre exacto del menú puede variar):
   - Agregar `TERRY_WORKER_URL` = la URL del paso 2.
   - Agregar `TERRY_BRIDGE_TOKEN` = el contenido de `C:\terrackia\secrets\relay-prueba\TERRY_BRIDGE_TOKEN` (copiar y pegar, sin mostrarlo en pantallas compartidas).
   - Si existen `AGENMOTOR_BASE_URL` o `ASSISTANT_API_TOKEN`, **borrarlos**.
   - Opcional: `TERRY_ALLOWED_USER_EMAILS` con tu correo. Se combina con `admin` (AND).
2. **Funciones** (editor de funciones de backend del panel de Base44). Para `agenmotorCreateTask`, `agenmotorGetTask` y `agenmotorListTasks`, reemplazá el contenido de cada archivo por la versión del repo, en `base44/functions/<función>/`:
   - `entry.ts`
   - `terryTasks.ts`
   - `terryValidation.ts`
   - `browser-sanitize.ts`

   Las tres carpetas son copias de `base44/shared/`. Antes de copiar, corré `node scripts/sync-base44-shared.mjs --check`: tiene que decir `in sync`.
   Si la app tiene un helper propio con otra estructura, no lo sobrescribas: aplicá solo estos tres cambios en él (`docs/BASE44_TERRY_WORKER_SETUP.md`):
   - `TERRY_WORKER_URL` y `TERRY_BRIDGE_TOKEN` en lugar de `AGENMOTOR_BASE_URL` y `ASSISTANT_API_TOKEN`;
   - el rechazo canónico con `preTaskRejection`;
   - el AND de `admin` con la lista de correos.
   Guardar una función de backend la despliega en Base44: por eso este paso es de la responsable.
3. **No** agregues rutas de aprobación en Base44. La aprobación sigue en la consola local.

## 6. Prueba E-14 (rechazo canónico; sin identidad no se aprueba nada)

Desde la app de Base44, logueada como admin, con el runtime del paso 3 corriendo:

| Caso | Cómo | Esperado |
|---|---|---|
| Meta inexistente | Crear una tarea con un `goalId` que no existe | HTTP 404 y `{"taskId": null, "status": "cancelled"}`; ninguna tarea nueva en Agenmotor |
| Título vacío | Crear con título vacío | HTTP 400, `INVALID_TASK_INPUT`, `status: "cancelled"` |
| Duplicada | Crear dos veces el mismo título en la misma meta | La segunda da 409 con `status: "cancelled"` |
| Conector apagado | Cortar el runtime y crear | HTTP 503, `AGENMOTOR_CONNECTOR_OFFLINE`, `status: "blocked"` |
| Usuario no admin | Probar con un usuario sin rol admin | HTTP 403, `FORBIDDEN`, `status: "cancelled"` |
| Sin identidad | En la PC: `POST http://127.0.0.1:<puerto>/v1/tasks/<id>/approve` con `ASSISTANT_APPROVAL_TOKEN`, el `approvalToken` correcto y la cabecera `X-Terry-Relay: 1` | HTTP 403 `HUMAN_IDENTITY_REQUIRED`; la tarea sigue en `awaiting_approval` |
| Modo Access sin verificador | Reiniciar el runtime con `TERRY_APPROVAL_IDENTITY=cloudflare-access` e intentar aprobar desde la consola local | HTTP 503 `HUMAN_IDENTITY_VERIFIER_UNAVAILABLE`; nada aprobado |
| Con identidad local | Mismo pedido que "Sin identidad", pero sin la cabecera `X-Terry-Relay` y con `TERRY_APPROVAL_IDENTITY=local-console` | HTTP 200; la tarea pasa a `pending`; el wake event registra `approver.method = "local-console"` |

En ningún caso de la tabla tiene que aparecer el estado `rejected`.

### Cloudflare Access (no se activa en E6)

Diseño previsto para aprobar desde fuera de la PC, **no activado**:
- Una aplicación de Access protege la consola de aprobación.
- Agenmotor verifica `Cf-Access-Jwt-Assertion` con `TERRY_APPROVAL_IDENTITY=cloudflare-access`, `TERRY_ACCESS_TEAM_DOMAIN`, `TERRY_ACCESS_AUD` y `TERRY_APPROVER_EMAILS`.
- Falta decidir dos cosas:
  1. agregar `jose` (descarga nueva);
  2. de dónde salen las claves de firma de Access. Bajarlas de `https://<equipo>.cloudflareaccess.com/cdn-cgi/access/certs` es uso de red y requiere la política de fuentes externas (DECISIONES 8). La otra opción es un archivo JWKS local.

Hasta entonces, ese modo no aprueba nada.

## 7. Cerrar la prueba

1. Ctrl+C en el runtime y cerrar su ventana. Borrar `$env:TEMP\terrackia-e13`.
2. Si la prueba terminó: `npx wrangler@4 delete` en `cloudflare/terry-bridge`, o dejar el Worker sin conector (responde 503).
3. Para volver a la integración directa, revertir los secretos de Base44. Para dejar el relay, rotar `TERRY_BRIDGE_TOKEN` (paso 1 y `secret put`).
4. Guardar la salida de los pasos 2, 4 y 6 en `C:\terrackia\logs\E-13-*.log` y `E-14-*.log`, sin tokens.
