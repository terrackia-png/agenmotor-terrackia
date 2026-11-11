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

function Wait-HttpEndpoint([string]$Url, [int]$TimeoutSeconds = 90) {
    $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
    while ((Get-Date) -lt $deadline) {
        if (Test-HttpEndpoint $Url) { return $true }
        Start-Sleep -Seconds 2
    }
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
}

$Node = (Get-Command node.exe -ErrorAction Stop).Source
$Npm = (Get-Command npm.cmd -ErrorAction Stop).Source
$Base44Command = Get-Command base44.cmd -ErrorAction SilentlyContinue
$DenoCommand = Get-Command deno.exe -ErrorAction SilentlyContinue
$Base44Linked = Test-Path (Join-Path $RepoRoot "base44\.app.jsonc")

$HomeDir = if ($env:HOME) { $env:HOME } else { $env:USERPROFILE }
if (-not $env:AGENMOTOR_HOME -and -not $env:AUTOMATON_HOME) {
    $PrimaryAgenmotorDir = Join-Path $HomeDir ".agenmotor"
    $LegacyAutomatonDir = Join-Path $HomeDir ".automaton"
    if (Test-Path (Join-Path $PrimaryAgenmotorDir "automaton.json")) {
        $env:AGENMOTOR_HOME = $PrimaryAgenmotorDir
    } elseif (Test-Path (Join-Path $LegacyAutomatonDir "automaton.json")) {
        $env:AGENMOTOR_HOME = $LegacyAutomatonDir
    } else {
        $env:AGENMOTOR_HOME = $PrimaryAgenmotorDir
    }
}
if (-not $env:AGENMOTOR_HOME) { $env:AGENMOTOR_HOME = $env:AUTOMATON_HOME }
$env:AUTOMATON_HOME = $env:AGENMOTOR_HOME # compatibility for legacy internal modules
if (-not (Test-Path (Join-Path $env:AGENMOTOR_HOME "automaton.json"))) {
    throw ("No se encontró la configuración de Agenmotor: " + (Join-Path $env:AGENMOTOR_HOME "automaton.json") + ". Completá el asistente inicial una sola vez y volvé a ejecutar este script.")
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
    if (-not (Test-Path (Join-Path $RepoRoot "node_modules\.bin\tsx.cmd"))) {
        Write-Host "Instalando dependencias Agenmotor..."
        & $Pnpm @PnpmPrefix install --frozen-lockfile
        if ($LASTEXITCODE -ne 0) { throw "Falló pnpm install." }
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
        if (-not (Test-Path $LlamaServerPath)) { throw "No existe llama-server.exe: $LlamaServerPath" }
        if (-not (Test-Path $QwenModelPath)) { throw "No existe el modelo Qwen: $QwenModelPath" }
        Start-ManagedProcess "Qwen-llama-server" $LlamaServerPath @("-m", $QwenModelPath, "--host", "127.0.0.1", "--port", "8080", "-c", "8192", "-ngl", "0", "--jinja") $RepoRoot
        if (-not (Wait-HttpEndpoint "http://127.0.0.1:8080/health" 180)) {
            throw "Qwen no respondió en el puerto 8080 dentro de 180 segundos."
        }
    }

    # Verify that port 8080 is serving the requested Qwen model, not a different local model.
    $models = Invoke-RestMethod -Uri "http://127.0.0.1:8080/v1/models" -TimeoutSec 5
    $expectedModelName = [System.IO.Path]::GetFileName($QwenModelPath)
    $modelIds = @($models.data | ForEach-Object { [string]$_.id })
    if (-not ($modelIds | Where-Object { $_ -like ("*" + $expectedModelName + "*") })) {
        throw "El servidor del puerto 8080 no anuncia el modelo esperado: $expectedModelName"
    }

    $env:TERRACKIA_LOCAL_ONLY = "true"
    $env:QWEN_BASE_URL = "http://127.0.0.1:8080/v1"
    $env:QWEN_MODEL = $QwenModelPath
    $env:TERRY_HTTP_PORT = "8788"

    if (-not (Test-HttpEndpoint "http://127.0.0.1:8788/health")) {
        Start-ManagedProcess "Agenmotor-runtime" $Node @("dist/index.js", "--run") $RepoRoot
        if (-not (Wait-HttpEndpoint "http://127.0.0.1:8788/health" 120)) {
            throw "Agenmotor no levantó su API local en el puerto 8788."
        }
    }

    if (-not (Test-HttpEndpoint "http://127.0.0.1:8787/api/health")) {
        Start-ManagedProcess "Terrackia-approval-bridge" $Node @("apps/terrackia-base44/bridge/server.mjs") $RepoRoot
        if (-not (Wait-HttpEndpoint "http://127.0.0.1:8787/api/health" 45)) {
            throw "El puente local de aprobaciones no respondió en el puerto 8787."
        }
    }

    if (-not (Test-HttpEndpoint "http://127.0.0.1:5173/")) {
        Start-ManagedProcess "Terrackia-approval-ui" $Npm @("--prefix", "apps/terrackia-base44", "run", "dev", "--", "--host", "127.0.0.1", "--port", "5173", "--strictPort") $RepoRoot
        if (-not (Wait-HttpEndpoint "http://127.0.0.1:5173/" 60)) {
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
    Write-Host "Terry API:             http://127.0.0.1:8788/health"
    Write-Host ("Logs: {0}" -f $LogDir)
    if (-not $SkipBrowser) {
        Start-Process "http://127.0.0.1:5173"
        Start-Process "http://127.0.0.1:5174"
    }
}
finally {
    Pop-Location
}
