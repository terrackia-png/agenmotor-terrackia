$ErrorActionPreference = "Stop"

$baseUrl = "http://127.0.0.1:8080"
try {
    $health = Invoke-RestMethod -Uri "$baseUrl/health" -TimeoutSec 5
    if ($health.status -ne "ok") {
        throw "llama.cpp health endpoint did not return status=ok."
    }

    $models = Invoke-RestMethod -Uri "$baseUrl/v1/models" -TimeoutSec 5
    $modelId = $models.data[0].id
    if ([string]::IsNullOrWhiteSpace($modelId)) {
        throw "No model ID was returned by llama.cpp at $baseUrl/v1/models."
    }

    # Send UTF-8 bytes explicitly; Windows PowerShell 5.1 otherwise may corrupt non-ASCII JSON.
    $payload = @{
        model = $modelId
        messages = @(@{ role = "user"; content = "Respond with exactly: QWEN_OK" })
        temperature = 0
        max_tokens = 16
    } | ConvertTo-Json -Depth 8 -Compress
    $body = [System.Text.Encoding]::UTF8.GetBytes($payload)
    $completion = Invoke-RestMethod -Uri "$baseUrl/v1/chat/completions" -Method Post -ContentType "application/json; charset=utf-8" -Body $body -TimeoutSec 120
    $answer = $completion.choices[0].message.content
    if ([string]::IsNullOrWhiteSpace($answer)) {
        throw "llama.cpp returned an empty chat completion."
    }
}
catch {
    Write-Host "Qwen local server is not ready at $baseUrl." -ForegroundColor Red
    Write-Host "Start llama-server in its own terminal, then run this script again."
    Write-Host $_.Exception.Message
    exit 1
}

Write-Host "Qwen server: OK" -ForegroundColor Green
Write-Host "Model: $modelId"
Write-Host "Qwen chat completion: OK ($answer)" -ForegroundColor Green

$env:QWEN_BASE_URL = "$baseUrl/v1"
$env:QWEN_MODEL = $modelId

Write-Host "Building Agenmotor..."
corepack pnpm run build
if ($LASTEXITCODE -ne 0) {
    throw "Agenmotor build failed with exit code $LASTEXITCODE."
}

Write-Host "Starting Agenmotor in local-only mode..." -ForegroundColor Green
node .\dist\index.js --run-local
exit $LASTEXITCODE
