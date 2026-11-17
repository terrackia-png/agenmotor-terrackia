[CmdletBinding()]
param(
    [string]$ModelPath = "C:\llama.cpp\models\Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf",
    [string]$ServerPath = "C:\llama.cpp\build\bin\llama-server.exe",
    [ValidateRange(24576, 131072)]
    [int]$ContextSize = 32768,
    [ValidateRange(1, 65535)]
    [int]$Port = 8080,
    [ValidateRange(0, 999)]
    [int]$GpuLayers = 0
)

$ErrorActionPreference = "Stop"

if (-not (Test-Path -LiteralPath $ServerPath -PathType Leaf)) {
    throw "No se encuentra llama-server.exe: $ServerPath"
}
if (-not (Test-Path -LiteralPath $ModelPath -PathType Leaf)) {
    throw "No se encuentra el modelo GGUF: $ModelPath"
}

$listener = Get-NetTCPConnection -LocalPort $Port -State Listen -ErrorAction SilentlyContinue |
    Select-Object -First 1
if ($listener) {
    throw "El puerto $Port ya está ocupado (PID $($listener.OwningProcess)). No se detuvo ningún proceso. Cerrá manualmente el servidor anterior y volvé a ejecutar."
}

Write-Host "Iniciando Qwen local"
Write-Host "Modelo: $ModelPath"
Write-Host "Contexto total: $ContextSize tokens"
Write-Host "Slots paralelos: 1"
Write-Host "GPU layers: $GpuLayers"
Write-Host "Endpoint: http://127.0.0.1:$Port"
Write-Host "No se configuran proveedores pagos ni se modifica ninguna clave."

& $ServerPath -m $ModelPath -c $ContextSize -np 1 -ngl $GpuLayers --host 127.0.0.1 --port $Port
