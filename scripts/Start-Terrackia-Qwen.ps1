[CmdletBinding()]
param(
    [string]$LlamaServerPath = "C:\llama.cpp\build\bin\llama-server.exe",
    [string]$QwenModelPath = "C:\llama.cpp\models\Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf",
    [int]$WorkerTimeoutSeconds = 240
)

$ErrorActionPreference = "Stop"
$RepoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$Starter = Join-Path $PSScriptRoot "start-terrackia.ps1"
$QwenBaseUrl = "http://127.0.0.1:8080/v1"
$TerryBaseUrl = "http://127.0.0.1:8788"
$StateHome = if ($env:AGENMOTOR_HOME) { $env:AGENMOTOR_HOME } else { Join-Path $HOME ".agenmotor" }
$TokenPath = Join-Path $StateHome "terry-secure-token"

function Write-Step([string]$Message) {
    Write-Host ""
    Write-Host ("== " + $Message + " ==") -ForegroundColor Cyan
}

function Invoke-JsonPost([string]$Url, [hashtable]$Body, [hashtable]$Headers = @{}) {
    $json = ConvertTo-Json -InputObject $Body -Depth 12 -Compress
    $bytes = [Text.Encoding]::UTF8.GetBytes($json)
    return Invoke-RestMethod -Method Post -Uri $Url -Headers $Headers -ContentType "application/json; charset=utf-8" -Body $bytes -TimeoutSec 90
}

function Get-TaskOutput($TaskResult) {
    if ($null -eq $TaskResult) { return "" }
    if ($TaskResult -is [string]) {
        try { $TaskResult = $TaskResult | ConvertFrom-Json } catch { return $TaskResult }
    }
    return [string]$TaskResult.output
}

try {
    if (-not (Test-Path $Starter)) { throw "No existe el iniciador: $Starter" }

    Write-Step "Iniciando Qwen, Agenmotor y consola local"
    & $Starter -LlamaServerPath $LlamaServerPath -QwenModelPath $QwenModelPath -SkipBrowser

    Write-Step "Comprobando que el modelo Qwen responde"
    $models = Invoke-RestMethod -Uri "$QwenBaseUrl/models" -TimeoutSec 10
    $expectedName = [IO.Path]::GetFileName($QwenModelPath)
    $modelIds = @($models.data | ForEach-Object { [string]$_.id })
    $modelId = $modelIds | Where-Object { $_ -like ("*" + $expectedName + "*") } | Select-Object -First 1
    if (-not $modelId) { throw "Qwen no anuncia el modelo esperado '$expectedName'." }

    $qwenReply = Invoke-JsonPost "$QwenBaseUrl/chat/completions" @{
        model = $modelId
        messages = @(
            @{ role = "system"; content = "Responde exactamente con el texto solicitado, sin explicaciones." },
            @{ role = "user"; content = "Escribe exactamente QWEN_DIRECT_OK" }
        )
        max_tokens = 32
        temperature = 0
        stream = $false
    }
    $directText = [string]$qwenReply.choices[0].message.content
    if ($directText -notmatch "QWEN_DIRECT_OK") {
        throw "Qwen respondió, pero no superó la prueba de inferencia directa. Respuesta: $directText"
    }
    Write-Host "OK: llama.cpp responde con el modelo esperado." -ForegroundColor Green

    Write-Step "Comprobando el runtime Terry/Agenmotor"
    $health = Invoke-RestMethod -Uri "$TerryBaseUrl/health" -TimeoutSec 10
    if ($health.status -ne "ok" -or $health.mode -ne "local-only") {
        throw "El runtime no confirmó modo local-only."
    }
    if (-not (Test-Path $TokenPath)) {
        $legacyToken = Join-Path $HOME ".automaton\terry-secure-token"
        if (Test-Path $legacyToken) { $TokenPath = $legacyToken }
    }
    if (-not (Test-Path $TokenPath)) {
        throw "No se encontró el token Terry en $TokenPath. No se crea ni se muestra ningún token."
    }
    $token = (Get-Content -Raw -Path $TokenPath).Trim()
    if (-not $token) { throw "El archivo de token Terry está vacío." }
    $headers = @{ Authorization = "Bearer $token" }

    Write-Step "Probando el orquestador y un worker local con Qwen"
    $marker = "QWEN_WORKER_OK"
    $task = Invoke-JsonPost "$TerryBaseUrl/v1/tasks" @{
        title = "Verificación local Qwen " + [Guid]::NewGuid().ToString("N")
        description = "Prueba técnica no destructiva. Usa tu modelo local Qwen y devuelve exactamente el marcador $marker. No modifiques archivos, no instales paquetes, no accedas a la red y no invoques herramientas."
        executionScope = "local_analysis"
        priority = "high"
    } $headers

    if ($task.approval -ne "not_required" -or -not $task.taskId) {
        throw "La prueba no entró como tarea local de análisis sin acciones externas. Estado: $($task.status)"
    }

    $deadline = (Get-Date).AddSeconds($WorkerTimeoutSeconds)
    $finalTask = $null
    do {
        Start-Sleep -Seconds 3
        $finalTask = Invoke-RestMethod -Method Get -Uri "$TerryBaseUrl/v1/tasks/$($task.taskId)" -Headers $headers -TimeoutSec 10
        if ($finalTask.status -in @("completed", "failed", "cancelled")) { break }
    } while ((Get-Date) -lt $deadline)

    if ($finalTask.status -ne "completed") {
        $details = ConvertTo-Json -InputObject $finalTask -Depth 8
        throw "El worker no completó la tarea. Estado: $($finalTask.status). Detalle: $details"
    }
    $workerOutput = Get-TaskOutput $finalTask.result
    if ($workerOutput -notmatch [regex]::Escape($marker)) {
        throw "La tarea terminó, pero el resultado no contiene el marcador esperado. Resultado: $workerOutput"
    }

    Write-Host ""
    Write-Host "VERIFICACIÓN COMPLETA" -ForegroundColor Green
    Write-Host "Qwen directo:       OK"
    Write-Host "Runtime local:      OK"
    Write-Host "Orquestador/worker: OK"
    Write-Host ("Tarea de prueba:    " + $task.taskId)
    Write-Host "No se realizaron escrituras de archivos, pagos ni publicaciones."
    Write-Host "Consola: http://127.0.0.1:5173"
    Start-Process "http://127.0.0.1:5173"
}
catch {
    Write-Host ""
    Write-Host ("VERIFICACIÓN INCOMPLETA: " + $_.Exception.Message) -ForegroundColor Red
    Write-Host ("Revisá los registros en: " + "$env:LOCALAPPDATA\Terrackia\logs")
    exit 1
}
