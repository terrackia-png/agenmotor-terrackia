[CmdletBinding()]
param(
    [string]$LlamaServerPath = "C:\llama.cpp\build\bin\llama-server.exe",
    [string]$QwenModelPath = "C:\llama.cpp\models\Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf",
    [switch]$SkipBrowser
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$StateDir = Join-Path $env:LOCALAPPDATA "Terrackia"
$LogDir = Join-Path $StateDir "logs"
$PidFile = Join-Path $StateDir "runtime-pids.json"
New-Item -ItemType Directory -Force -Path $StateDir, $LogDir | Out-Null
$script:ManagedProcesses = @()

function Save-ManagedProcesses {
    $script:ManagedProcesses | ConvertTo-Json -Depth 3 | Set-Content -Path $PidFile -Encoding UTF8
}

function Test-HttpEndpoint([string]$Url) {
    try {
        $response = Invoke-WebRequest -Uri $Url -UseBasicParsing -TimeoutSec 3
        return ($response.StatusCode -ge 200 -and $response.StatusCode -lt 300)
    } catch {
        return $false
    }
}

function Write-PortDiagnostics([string]$Url, [string]$ServiceName) {
    try {
        $uri = [Uri]$Url
        $port = $uri.Port
        $matches = @(netstat.exe -ano -p tcp 2>$null | Select-String (":{0}\s" -f $port))
        $message = "[DIAGNOSTICO] {0} / TCP {1}:{2}" -f $ServiceName, $uri.Host, $port
        Write-Warning $message
        if ($matches.Count -gt 0) {
            $matches | ForEach-Object {
                $line = $_.Line.Trim()
                Write-Warning ("[PUERTO] " + $line)
                $pidText = ($line -split "\s+")[-1]
                $owner = Get-Process -Id ([int]$pidText) -ErrorAction SilentlyContinue
                if ($owner) { Write-Warning ("[PROCESO] PID {0}: {1}" -f $owner.Id, $owner.ProcessName) }
            }
        } else {
            Write-Warning "[PUERTO] netstat no informa un listener TCP para ese puerto."
        }
        Add-Content -Path (Join-Path $LogDir "startup-diagnostics.log") -Value ("{0} {1} {2}" -f (Get-Date -Format o), $message, ($matches.Line -join " | ")) -Encoding UTF8
    } catch {
        Write-Warning ("No se pudo obtener diagnóstico del puerto para {0}: {1}" -f $Url, $_.Exception.Message)
    }
}

function Wait-HttpEndpoint([string]$Url, [int]$TimeoutSeconds = 90, [string]$ServiceName = "servicio") {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    $delaySeconds = 1
    $attempt = 0
    Write-Host ("Esperando {0} en {1} (timeout: {2}s)..." -f $ServiceName, $Url, $TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        $attempt++
        if (Test-HttpEndpoint $Url) {
            Write-Host ("[OK] {0} respondió después de {1} intento(s)." -f $ServiceName, $attempt)
            return $true
        }
        $remaining = [int][Math]::Ceiling(($deadline - (Get-Date)).TotalSeconds)
        if ($remaining -le 0) { break }
        $wait = [Math]::Min($delaySeconds, $remaining)
        Write-Host ("[{0}] {1} aún inicia; nuevo intento en {2}s." -f $attempt, $ServiceName, $wait)
        Start-Sleep -Seconds $wait
        $delaySeconds = [Math]::Min(10, $delaySeconds * 2)
    }
    Write-Warning ("Timeout esperando {0}: {1}" -f $ServiceName, $Url)
    Write-PortDiagnostics $Url $ServiceName
    return $false
}

function Start-ManagedProcess([string]$Name, [string]$FilePath, [string[]]$Arguments, [string]$WorkingDirectory) {
    $safeName = $Name -replace '[^a-zA-Z0-9_-]', '_'
    $stdout = Join-Path $LogDir ($safeName + ".out.log")
    $stderr = Join-Path $LogDir ($safeName + ".err.log")
    $process = Start-Process -FilePath $FilePath -ArgumentList $Arguments -WorkingDirectory $WorkingDirectory -WindowStyle Hidden -PassThru -RedirectStandardOutput $stdout -RedirectStandardError $stderr
    $script:ManagedProcesses += [pscustomobject]@{ name = $Name; pid = $process.Id }
    Save-ManagedProcesses
    Write-Host ("Iniciado: {0} (PID {1})" -f $Name, $process.Id)
    return $process.Id
}

$Node = (Get-Command node.exe -ErrorAction Stop).Source
$NodeMajor = [int]((& $Node -p "process.versions.node.split('.')[0]").Trim())
if ($NodeMajor -lt 20) { throw "Agenmotor requiere Node.js 20 o superior. Detectado: $(& $Node --version)" }
$Npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$Base44Command = Get-Command base44.cmd -ErrorAction SilentlyContinue
$DenoCommand = Get-Command deno.exe -ErrorAction SilentlyContinue
$Base44Linked = Test-Path (Join-Path $RepoRoot "base44\.app.jsonc")

$HomeDir = if ($env:HOME) { $env:HOME } else { $env:USERPROFILE }
if (-not $env:AGENMOTOR_HOME) {
    $env:AGENMOTOR_HOME = Join-Path $HomeDir ".agenmotor"
}
$CorepackCommand = Get-Command corepack.cmd -ErrorAction SilentlyContinue
if ($CorepackCommand) {
    $Pnpm = $CorepackCommand.Source
    $PnpmPrefix = @("pnpm")
} else {
    $Pnpm = (Get-Command pnpm.cmd -ErrorAction Stop).Source
    $PnpmPrefix = @()
}

Push-Location $RepoRoot
try {
    $InstalledSqliteVersion = ""
    try {
        $InstalledSqliteVersion = (& $Node -p "require('./node_modules/better-sqlite3/package.json').version" 2>$null).Trim()
    } catch {
        $InstalledSqliteVersion = ""
    }
    $NeedsAgenmotorInstall = -not (Test-Path (Join-Path $RepoRoot "node_modules\.bin\tsx.cmd")) -or ($InstalledSqliteVersion -ne "12.11.1")
    if ($NeedsAgenmotorInstall) {
        Write-Host "Instalando/actualizando dependencias Agenmotor (better-sqlite3 12.11.1)..."
        & $Pnpm @PnpmPrefix install --frozen-lockfile
        if ($LASTEXITCODE -ne 0) { throw "Falló pnpm install --frozen-lockfile." }
    }
    $InstalledSqliteVersion = (& $Node -p "require('./node_modules/better-sqlite3/package.json').version").Trim()
    if ($InstalledSqliteVersion -ne "12.11.1") {
        throw "Versión SQLite incorrecta: $InstalledSqliteVersion. Se requiere better-sqlite3 12.11.1."
    }
    if (-not (Test-Path (Join-Path $RepoRoot "apps\terrackia-base44\node_modules\.bin\vite.cmd"))) {
        Write-Host "Instalando consola local de aprobaciones..."
        & $Npm --prefix "apps/terrackia-base44" install --no-audit --no-fund
        if ($LASTEXITCODE -ne 0) { throw "Falló la instalación de la consola local." }
    }
    if ($Base44Command -and $DenoCommand -and $Base44Linked) {
        if (-not (Test-Path (Join-Path $RepoRoot "apps\terrackia-base44-web\node_modules\.bin\vite.cmd"))) {
            Write-Host "Instalando interfaz web Base44..."
            & $Npm --prefix "apps/terrackia-base44-web" install --no-audit --no-fund
            if ($LASTEXITCODE -ne 0) { throw "Falló la instalación de la interfaz Base44." }
        }
    } else {
        Write-Host "Base44 web omitido: requiere Deno, Base44 CLI y base44 link previo."
    }

    Write-Host "Compilando Agenmotor..."
    & $Pnpm @PnpmPrefix run build
    if ($LASTEXITCODE -ne 0) { throw "Falló la compilación de Agenmotor; revisá la salida anterior." }

    if (-not (Test-HttpEndpoint "http://127.0.0.1:8080/health")) {
        Write-PortDiagnostics "http://127.0.0.1:8080/health" "Qwen llama-server antes del arranque"
        if (-not (Test-Path $LlamaServerPath)) { throw "No existe llama-server.exe: $LlamaServerPath" }
        if (-not (Test-Path $QwenModelPath)) { throw "No existe el modelo Qwen: $QwenModelPath" }
        Start-ManagedProcess "Qwen-llama-server" $LlamaServerPath @("-m", $QwenModelPath, "--host", "127.0.0.1", "--port", "8080", "-c", "8192", "-ngl", "0", "--jinja") $RepoRoot
        if (-not (Wait-HttpEndpoint "http://127.0.0.1:8080/health" 360 "Qwen llama-server")) {
            throw "Qwen no respondió en el puerto 8080 dentro de 360 segundos."
        }
    }

    # Verify that port 8080 is serving the requested Qwen model, not a different local model.
    $models = Invoke-RestMethod -Uri "http://127.0.0.1:8080/v1/models" -TimeoutSec 5
    $expectedModelName = [System.IO.Path]::GetFileName($QwenModelPath)
    $modelIds = @($models.data | ForEach-Object { [string]$_.id })
    $modelId = $modelIds | Where-Object { $_ -like ("*" + $expectedModelName + "*") } | Select-Object -First 1
    if (-not $modelId) {
        Write-Warning ("[QWEN] El puerto 8080 está saludable, pero /v1/models no anuncia el archivo esperado '{0}'. Modelos detectados: {1}. Se continúa y Agenmotor reportará el desacople." -f $expectedModelName, ($modelIds -join ", "))
        $modelId = $expectedModelName
    } else {
        Write-Host ("[QWEN] Modelo configurado detectado: {0}" -f $modelId)
    }

    # Probe completion diagnostically. A healthy local endpoint remains usable
    # even if the advertised model id differs from the configured filename.
    try {
        $chatBody = @{
            model = $modelId
            messages = @(@{ role = "user"; content = "Responde exactamente QWEN_LOCAL_OK." })
            max_tokens = 32
            stream = $false
        } | ConvertTo-Json -Depth 8 -Compress
        $chatBytes = [System.Text.Encoding]::UTF8.GetBytes($chatBody)
        $chatResponse = Invoke-RestMethod -Uri "http://127.0.0.1:8080/v1/chat/completions" -Method Post -ContentType "application/json; charset=utf-8" -Body $chatBytes -TimeoutSec 180
        $chatText = [string]$chatResponse.choices[0].message.content
        if ([string]::IsNullOrWhiteSpace($chatText)) {
            Write-Warning "[QWEN] Health disponible, pero la prueba de inferencia devolvió contenido vacío."
        } else {
            Write-Host ("[QWEN] Inferencia local respondió: {0}" -f ($chatText -replace "\s+", " ").Trim())
        }
    } catch {
        Write-Warning ("[QWEN] El endpoint está saludable, pero falló la prueba de inferencia: {0}. Se continúa el arranque para diagnóstico." -f $_.Exception.Message)
    }

    # Native V8/better-sqlite3 cleanup hooks cannot be safely disabled by an env flag.
    # Keep SQLite lifecycle intact; never advertise a bypass that does not exist.
    Write-Host "[SQLITE] Modo local: ciclo de vida nativo estándar; sin bypass de hooks V8."
    $env:TERRACKIA_LOCAL_ONLY = "true"
    $env:TERRY_TOKEN_FILE = Join-Path $env:AGENMOTOR_HOME "terry-secure-token"
    $env:TERRACKIA_QWEN_BUILDER_ENABLED = "true"
    $env:TERRACKIA_QWEN_BUILDER_WORKSPACE = $RepoRoot
    $env:TERRACKIA_QWEN_BUILDER_INSTRUCTION_FILE = "INSTRUCCION_QWEN_BUILDER.md"
    $env:QWEN_BASE_URL = "http://127.0.0.1:8080/v1"
    $env:QWEN_MODEL = $QwenModelPath
    # Enable the Qwen constructor against the same Terrackia SQLite database.
    $env:TERRACKIA_QWEN_BUILDER_ENABLED = "true"
    $env:TERRACKIA_QWEN_BUILDER_WORKSPACE = $RepoRoot
    $env:TERRACKIA_QWEN_BUILDER_INSTRUCTION_FILE = "INSTRUCCION_QWEN_BUILDER.md"
    $env:TERRY_HTTP_PORT = "8788"

    $AgenmotorReady = Test-HttpEndpoint "http://127.0.0.1:8788/health"
    $AgenmotorPid = $null
    if (-not $AgenmotorReady) {
        Write-PortDiagnostics "http://127.0.0.1:8788/health" "Agenmotor/Terry API antes del arranque"
        $SupervisorPath = Join-Path $RepoRoot "run-terrackia.cjs"
        if (-not (Test-Path $SupervisorPath)) { throw "No se encontró el supervisor local: $SupervisorPath" }
        $AgenmotorPid = Start-ManagedProcess "Agenmotor-supervisor" $Node @("run-terrackia.cjs", "--run-local") $RepoRoot
        # Do not block the approval console on a native SQLite startup failure.
        $AgenmotorReady = Wait-HttpEndpoint "http://127.0.0.1:8788/health" 90 "Agenmotor/Terry API"
        if (-not $AgenmotorReady) {
            $supervisorProcess = Get-Process -Id $AgenmotorPid -ErrorAction SilentlyContinue
            if ($supervisorProcess) {
                Write-Warning "Agenmotor está aislado bajo supervisor (PID $AgenmotorPid); 8788 todavía no está saludable."
                Write-Warning "La consola de aprobaciones se iniciará igualmente. Revisar Agenmotor-supervisor.out.log y .err.log."
            } else {
                Write-Warning "El supervisor de Agenmotor terminó. La consola se iniciará igualmente para diagnóstico; Qwen no debe recibir tareas hasta recuperar 8788."
            }
        }
    }

    if ($AgenmotorReady) {
        Write-Host "Verificando integridad y migraciones de SQLite..."
        & $Node (Join-Path $RepoRoot "scripts\verify-runtime-db.cjs")
        if ($LASTEXITCODE -ne 0) { throw "La base SQLite no superó la verificación de persistencia." }
    } else {
        Write-Warning "Verificación SQLite diferida: no se abre una conexión paralela al runtime supervisado."
    }

    if (-not (Test-HttpEndpoint "http://127.0.0.1:8787/api/health")) {
        Start-ManagedProcess "Terrackia-approval-bridge" $Node @("apps/terrackia-base44/bridge/server.mjs") $RepoRoot
        if (-not (Wait-HttpEndpoint "http://127.0.0.1:8787/api/health" 45)) {
            throw "El puente local de aprobaciones no respondió en el puerto 8787."
        }
    }

    if (-not (Test-HttpEndpoint "http://127.0.0.1:5173/")) {
        Write-PortDiagnostics "http://127.0.0.1:5173/" "Consola de aprobaciones antes del arranque"
        Start-ManagedProcess "Terrackia-approval-ui" $Npm @("--prefix", "apps/terrackia-base44", "run", "dev", "--", "--host", "127.0.0.1", "--port", "5173", "--strictPort") $RepoRoot
        if (-not (Wait-HttpEndpoint "http://127.0.0.1:5173/" 180 "Consola de aprobaciones")) {
            throw "La consola de aprobaciones no respondió en el puerto 5173."
        }
    }

    if (-not (Test-HttpEndpoint "http://127.0.0.1:5174/")) {
        if ($Base44Command -and $DenoCommand -and $Base44Linked) {
            Start-ManagedProcess "Terrackia-Base44-dev" $Base44Command.Source @("dev") $RepoRoot
            if (-not (Wait-HttpEndpoint "http://127.0.0.1:5174/" 120)) {
                Write-Warning "Base44 dev no levantó el frontend; revisá los logs y la sesión CLI."
            }
        } else {
            Write-Warning "Base44 dev se omite: requiere Deno, Base44 CLI instalado, base44 login y base44 link. La consola local de aprobaciones sigue disponible."
        }
    }

    $QwenReady = Test-HttpEndpoint "http://127.0.0.1:8080/health"
    $AgenmotorReady = Test-HttpEndpoint "http://127.0.0.1:8788/health"
    $ApprovalUiReady = Test-HttpEndpoint "http://127.0.0.1:5173/"

    # Start the independent Qwen Constructor UI only after the local runtime is healthy.
    # It remains a separate loopback app/process and does not replace the Base44 UI.
    $QwenConstructorReady = Test-HttpEndpoint "http://127.0.0.1:4179/api/health"
    if (-not $QwenConstructorReady -and $AgenmotorReady) {
        $ConstructorScript = Join-Path $RepoRoot "scripts\\start-qwen-constructor.ps1"
        if (Test-Path $ConstructorScript) {
            Write-Host "Iniciando Qwen Constructor independiente..."
            try {
                & powershell.exe -NoProfile -ExecutionPolicy Bypass -File $ConstructorScript
                if ($LASTEXITCODE -ne 0) {
                    Write-Warning "Qwen Constructor no pudo completar su arranque; revisar qwen-constructor.err.log."
                }
            } catch {
                Write-Warning ("No se pudo iniciar Qwen Constructor: " + $_.Exception.Message)
            }
        } else {
            Write-Warning "No se encontró scripts/start-qwen-constructor.ps1."
        }
    }
    $QwenConstructorReady = Test-HttpEndpoint "http://127.0.0.1:4179/api/health"

    Write-Host ""
    Write-Host "=== VERIFICACIÓN DE PUERTOS ==="
    if ($QwenReady) { Write-Host "[OK] 8080 Qwen llama-server" } else { Write-Warning "[NO OK] 8080 Qwen llama-server" }
    if ($AgenmotorReady) { Write-Host "[OK] 8788 Agenmotor/Terry API" } else { Write-Warning "[PENDIENTE] 8788 Agenmotor/Terry API; supervisor/logs activos para diagnóstico" }
    if ($ApprovalUiReady) { Write-Host "[OK] 5173 Consola de aprobaciones" } else { Write-Warning "[NO OK] 5173 Consola de aprobaciones" }

    Save-ManagedProcesses
    Write-Host ""
    Write-Host "TERRACKIA LOCAL ESTÁ ACTIVA"
    Write-Host "Consola de tareas y aprobaciones: http://127.0.0.1:5173"
    if (Test-HttpEndpoint "http://127.0.0.1:5174/") {
        Write-Host "Interfaz web Terrackia Base44:    http://127.0.0.1:5174"
    } else {
        Write-Host "Interfaz Base44: no iniciada (requiere Base44 CLI, Deno y enlace previo)."
    }
    Write-Host "Qwen llama.cpp:                   http://127.0.0.1:8080"
    if ($QwenConstructorReady) { Write-Host "Qwen Constructor independiente: http://127.0.0.1:4179 [OK]" } else { Write-Warning "Qwen Constructor: no iniciado; revisar logs." }
    if ($AgenmotorReady) { Write-Host "Agenmotor/Terry API:    http://127.0.0.1:8788/health [OK]" } else { Write-Warning "Agenmotor/Terry API: inicializando en segundo plano; revisar logs/PID." }
    Write-Host ("Logs: {0}" -f $LogDir)
    if (-not $SkipBrowser) {
        Start-Process -FilePath 'http://127.0.0.1:5173'
        if ($QwenConstructorReady) { Start-Process -FilePath 'http://127.0.0.1:4179' }
        Start-Process -FilePath 'http://127.0.0.1:5174'
    }
}
finally {
    Pop-Location
}
