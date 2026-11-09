param(
  [string]$QwenBaseUrl = "http://127.0.0.1:8080",
  [string]$AssistantBaseUrl = "http://127.0.0.1:8090",
  [int]$TimeoutSeconds = 180
)

$ErrorActionPreference = "Stop"

function Assert-LoopbackUrl([string]$Value, [string]$Label) {
  $uri = [Uri]$Value
  if ($uri.Scheme -ne "http" -or $uri.Host -notin @("127.0.0.1", "localhost", "::1")) {
    throw "$Label must use local HTTP loopback only."
  }
}

Assert-LoopbackUrl $QwenBaseUrl "QwenBaseUrl"
Assert-LoopbackUrl $AssistantBaseUrl "AssistantBaseUrl"

$QwenBaseUrl = $QwenBaseUrl.TrimEnd("/")
$AssistantBaseUrl = $AssistantBaseUrl.TrimEnd("/")
$tokenPointer = [IntPtr]::Zero
$plainToken = $null

try {
  Write-Host "[1/4] Checking llama.cpp/Qwen health..."
  $qwenHealth = Invoke-RestMethod -Uri "$QwenBaseUrl/health" -Method Get -TimeoutSec 5
  if ($qwenHealth.status -ne "ok") {
    throw "Qwen health endpoint did not return status=ok."
  }

  $models = Invoke-RestMethod -Uri "$QwenBaseUrl/v1/models" -Method Get -TimeoutSec 5
  if (-not $models.data -or $models.data.Count -lt 1) {
    throw "Qwen OpenAI-compatible endpoint returned no models."
  }
  Write-Host "Qwen model endpoint: OK"

  Write-Host "[2/4] Checking local JARVIS gateway..."
  $assistantHealth = Invoke-RestMethod -Uri "$AssistantBaseUrl/health" -Method Get -TimeoutSec 5
  if ($assistantHealth.status -ne "ok" -or -not $assistantHealth.capabilities.localOnly) {
    throw "JARVIS gateway is not healthy in local-only mode."
  }

  $secureToken = Read-Host "Enter the local JARVIS/Assistant API token" -AsSecureString
  $tokenPointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
  $plainToken = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($tokenPointer)
  $headers = @{ Authorization = "Bearer $plainToken" }

  Write-Host "[3/4] Finding an active goal and queuing a safe internal task..."
  $goalsResponse = Invoke-RestMethod -Uri "$AssistantBaseUrl/v1/goals" -Headers $headers -Method Get -TimeoutSec 10
  $goal = $goalsResponse.goals | Select-Object -First 1
  if (-not $goal) {
    throw "No active goal exists. Create an active Terrackia goal before running this smoke test."
  }

  $stamp = Get-Date -Format "yyyyMMdd-HHmmss"
  $payload = @{
    goalId = $goal.id
    title = "Local Qwen worker smoke test $stamp"
    agentRole = "generalist"
    metadata = @{
      description = "Use read_file to inspect src/orchestration/local-worker-security.ts. In the final output, quote the exact identifier resolveWorkerFilePath and explain the fixed safe-command allowlist. Do not modify files or attempt external actions."
    }
  }
  $json = $payload | ConvertTo-Json -Depth 8
  $body = [Text.Encoding]::UTF8.GetBytes($json)
  $created = Invoke-RestMethod -Uri "$AssistantBaseUrl/v1/tasks" -Headers $headers -Method Post -ContentType "application/json; charset=utf-8" -Body $body -TimeoutSec 10
  if ($created.status -ne "queued" -or -not $created.taskId) {
    throw "Internal task was not queued automatically. Gateway response: $($created | ConvertTo-Json -Depth 5 -Compress)"
  }
  Write-Host "Queued task: $($created.taskId)"

  Write-Host "[4/4] Waiting for Qwen-backed worker completion..."
  $deadline = (Get-Date).AddSeconds($TimeoutSeconds)
  $completedTask = $null
  do {
    Start-Sleep -Seconds 2
    $taskResponse = Invoke-RestMethod -Uri "$AssistantBaseUrl/v1/tasks/$($created.taskId)" -Headers $headers -Method Get -TimeoutSec 10
    $completedTask = $taskResponse.task
    if ($completedTask.status -eq "failed" -or $completedTask.status -eq "cancelled") {
      throw "Worker task ended with status '$($completedTask.status)'."
    }
    if ($completedTask.status -eq "completed") { break }
  } while ((Get-Date) -lt $deadline)

  if (-not $completedTask -or $completedTask.status -ne "completed") {
    throw "Worker did not complete within $TimeoutSeconds seconds. Last status: $($completedTask.status)"
  }

  $result = $completedTask.result
  if ($result -is [string]) { $result = $result | ConvertFrom-Json }
  if (-not $result.output -or $result.output -notmatch "resolveWorkerFilePath") {
    throw "Task completed, but its output does not prove that the requested source file was read. Inspect task $($created.taskId)."
  }

  Write-Host ""
  Write-Host "PASS: Qwen endpoint, JARVIS gateway, automatic task queue, worker assignment, read_file tool, and task completion verified."
  Write-Host "Task ID: $($created.taskId)"
  Write-Host "Worker output:"
  Write-Host $result.output
}
finally {
  if ($tokenPointer -ne [IntPtr]::Zero) {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($tokenPointer)
  }
  $plainToken = $null
}
