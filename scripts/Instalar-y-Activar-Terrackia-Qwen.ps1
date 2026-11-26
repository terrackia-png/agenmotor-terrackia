[CmdletBinding()]
param(
    [string]$LlamaServerPath = "C:\llama.cpp\build\bin\llama-server.exe",
    [string]$QwenModelPath = "C:\llama.cpp\models\Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf",
    [int]$WorkerTimeoutSeconds = 300,
    [switch]$NoBrowser,
    [string]$RepoRootPath = ""
)

$ErrorActionPreference = "Stop"
$RepoRoot = if ($RepoRootPath) { (Resolve-Path $RepoRootPath).Path } else { (Resolve-Path (Join-Path $PSScriptRoot "..")).Path }

function Invoke-Git([string[]]$GitArgs) {
    & git -C $RepoRoot @GitArgs
    if ($LASTEXITCODE -ne 0) { throw ("Git command failed: git " + ($GitArgs -join " ")) }
}

# Always run the reviewed integration branch. Never switch branches over local edits.
if (-not (Get-Command git.exe -ErrorAction SilentlyContinue)) { throw "Git no está instalado o no está en PATH." }
$branch = (& git -C $RepoRoot branch --show-current).Trim()
if ($LASTEXITCODE -ne 0) { throw "La carpeta indicada no es un repositorio Git: $RepoRoot" }
$changes = @(& git -C $RepoRoot status --porcelain)
if ($LASTEXITCODE -ne 0) { throw "No se pudo comprobar el estado del repositorio." }
if ($changes.Count -gt 0) {
    throw "Hay cambios locales sin guardar. No los voy a sobrescribir. Guardalos/commitealos y volvé a ejecutar el instalador."
}
Invoke-Git @("fetch", "origin", "integracion-zip-noviembre")
if ($branch -ne "integracion-zip-noviembre") {
    $localBranch = & git -C $RepoRoot show-ref --verify --quiet "refs/heads/integracion-zip-noviembre"
    if ($LASTEXITCODE -eq 0) {
        Invoke-Git @("switch", "integracion-zip-noviembre")
    } else {
        Invoke-Git @("switch", "--track", "-c", "integracion-zip-noviembre", "origin/integracion-zip-noviembre")
    }
}
Invoke-Git @("pull", "--ff-only", "origin", "integracion-zip-noviembre")
$Starter = Join-Path $RepoRoot "scripts\start-terrackia.ps1"
$QwenBaseUrl = "http://127.0.0.1:8080/v1"
$TerryBaseUrl = "http://127.0.0.1:8788"
$HomeDir = if ($env:HOME) { $env:HOME } else { $env:USERPROFILE }
$StateHome = if ($env:AGENMOTOR_HOME) { $env:AGENMOTOR_HOME } else { Join-Path $HomeDir ".agenmotor" }
$TokenPath = Join-Path $StateHome "terry-secure-token"

function Write-Step([string]$Message) {
    Write-Host ""
    Write-Host ("== " + $Message + " ==") -ForegroundColor Cyan
}

function Invoke-JsonPost([string]$Url, [hashtable]$Body, [hashtable]$Headers = @{}) {
    $json = ConvertTo-Json -InputObject $Body -Depth 12 -Compress
    $bytes = [Text.Encoding]::UTF8.GetBytes($json)
    return Invoke-RestMethod -Method Post -Uri $Url -Headers $Headers -ContentType "application/json; charset=utf-8" -Body $bytes -TimeoutSec 180
}

function Get-TaskOutput($TaskResult) {
    if ($null -eq $TaskResult) { return "" }
    if ($TaskResult -is [string]) {
        try { $TaskResult = $TaskResult | ConvertFrom-Json } catch { return $TaskResult }
    }
    return [string]$TaskResult.output
}

try {
    if (-not (Test-Path $Starter)) { throw "Falta scripts\start-terrackia.ps1 en el repositorio." }
    if (-not (Get-Command node.exe -ErrorAction SilentlyContinue)) { throw "Node.js no está instalado o no está en PATH." }
    if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) { throw "npm no está disponible en PATH." }
    if (-not (Test-Path $LlamaServerPath)) { throw "No existe llama-server.exe: $LlamaServerPath" }
    if (-not (Test-Path $QwenModelPath)) { throw "No existe el modelo Qwen: $QwenModelPath" }

    Write-Step "Iniciando Qwen local, Agenmotor, TERRY y consola"
    & $Starter -LlamaServerPath $LlamaServerPath -QwenModelPath $QwenModelPath -SkipBrowser

    Write-Step "Verificando que el modelo Qwen correcto responde"
    $models = Invoke-RestMethod -Uri "$QwenBaseUrl/models" -TimeoutSec 15
    $expectedName = [IO.Path]::GetFileName($QwenModelPath)
    $modelIds = @($models.data | ForEach-Object { [string]$_.id })
    $modelId = $modelIds | Where-Object { $_ -like ("*" + $expectedName + "*") } | Select-Object -First 1
    if (-not $modelId) { throw "El puerto 8080 no anuncia el modelo esperado '$expectedName'. Modelos: $($modelIds -join ', ')" }

    $direct = Invoke-JsonPost "$QwenBaseUrl/chat/completions" @{
        model = $modelId
        messages = @(
            @{ role = "system"; content = "Responde exactamente con el texto solicitado." },
            @{ role = "user"; content = "Escribe exactamente QWEN_DIRECT_OK" }
        )
        max_tokens = 40
        temperature = 0
        stream = $false
    }
    $directText = [string]$direct.choices[0].message.content
    if ($directText -notmatch "QWEN_DIRECT_OK") { throw "La inferencia directa de Qwen no superó la prueba. Respuesta: $directText" }
    Write-Host "OK: Qwen local responde con el GGUF esperado." -ForegroundColor Green

    Write-Step "Verificando TERRY con Qwen como cerebro interno"
    $health = Invoke-RestMethod -Uri "$TerryBaseUrl/health" -TimeoutSec 15
    if ($health.status -ne "ok" -or $health.mode -ne "local-only") {
        throw "TERRY no confirmó el modo local-only."
    }
    if (-not (Test-Path $TokenPath)) {
        $legacyToken = Join-Path $HomeDir ".automaton\terry-secure-token"
        if (Test-Path $legacyToken) { $TokenPath = $legacyToken }
    }
    if (-not (Test-Path $TokenPath)) { throw "No se encontró el token privado de TERRY en $TokenPath." }
    $token = (Get-Content -Raw -Path $TokenPath).Trim()
    if (-not $token) { throw "El token privado de TERRY está vacío." }
    $headers = @{ Authorization = "Bearer $token" }

    # This endpoint creates only an internal reviewable draft. It cannot publish,
    # configure payments, or perform external actions.
    $terryDraft = Invoke-JsonPost "$TerryBaseUrl/v1/research/flowkit-draft" @{} $headers
    if (-not $terryDraft.draft -or $terryDraft.publication -ne "disabled" -or $terryDraft.humanApprovalRequired -ne $true) {
        throw "TERRY no confirmó la generación local de un borrador con publicación deshabilitada."
    }
    Write-Host "OK: TERRY generó un borrador interno usando el proveedor Qwen local; publicación deshabilitada." -ForegroundColor Green

    Write-Step "Verificando el orquestador y un worker con el mismo Qwen"
    $marker = "QWEN_WORKER_OK"
    $task = Invoke-JsonPost "$TerryBaseUrl/v1/tasks" @{
        title = "Verificacion Qwen local " + [Guid]::NewGuid().ToString("N")
        description = "Prueba local no destructiva. Usa Qwen local y devuelve exactamente $marker. No modifiques archivos, no ejecutes comandos, no instales paquetes, no accedas a la red ni invoques herramientas."
        executionScope = "local_analysis"
        priority = "high"
    } $headers

    if ($task.approval -ne "not_required" -or -not $task.taskId) {
        throw "La tarea local de análisis no entró correctamente en la cola. Estado: $($task.status)"
    }

    $deadline = (Get-Date).AddSeconds($WorkerTimeoutSeconds)
    $finalTask = $null
    do {
        Start-Sleep -Seconds 3
        $finalTask = Invoke-RestMethod -Method Get -Uri "$TerryBaseUrl/v1/tasks/$($task.taskId)" -Headers $headers -TimeoutSec 15
        if ($finalTask.status -in @("completed", "failed", "cancelled")) { break }
    } while ((Get-Date) -lt $deadline)

    if ($finalTask.status -ne "completed") {
        throw "El worker no completó la tarea. Estado: $($finalTask.status)."
    }
    $workerOutput = Get-TaskOutput $finalTask.result
    if ($workerOutput -notmatch [regex]::Escape($marker)) {
        throw "El worker terminó sin devolver el marcador esperado. Resultado: $workerOutput"
    }
    Write-Host "OK: orquestador y worker completaron una tarea con Qwen." -ForegroundColor Green

    Write-Host ""
    Write-Host "============================================" -ForegroundColor Green
    Write-Host "TERRACKIA + QWEN: VERIFICACION COMPLETA" -ForegroundColor Green
    Write-Host "Qwen directo:              OK"
    Write-Host "TERRY con cerebro Qwen:    OK"
    Write-Host "Orquestador y worker:      OK"
    Write-Host "Publicacion externa:       DESHABILITADA"
    Write-Host "Pagos y movimientos:       NO EJECUTADOS"
    Write-Host "Escrituras de archivos:    NO EJECUTADAS"
    Write-Host "Consola: http://127.0.0.1:5173"
    Write-Host "Logs: $env:LOCALAPPDATA\Terrackia\logs"
    Write-Host "============================================" -ForegroundColor Green

    if (-not $NoBrowser) { Start-Process "http://127.0.0.1:5173" }
}
catch {
    Write-Host ""
    Write-Host ("ACTIVACION/VERIFICACION INCOMPLETA: " + $_.Exception.Message) -ForegroundColor Red
    Write-Host "No se aprobaron tareas ni se realizaron publicaciones o movimientos financieros."
    Write-Host "Revisá los registros en: $env:LOCALAPPDATA\Terrackia\logs"
    exit 1
}
