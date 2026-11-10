$ErrorActionPreference = "Continue"
$StateDir = Join-Path $env:LOCALAPPDATA "Terrackia"
$PidFile = Join-Path $StateDir "runtime-pids.json"
if (-not (Test-Path $PidFile)) {
    Write-Host "No hay procesos de Terrackia registrados para detener."
    exit 0
}
$entries = Get-Content $PidFile -Raw | ConvertFrom-Json
foreach ($entry in $entries) {
    if ($entry.pid) {
        Write-Host ("Deteniendo {0} (PID {1})..." -f $entry.name, $entry.pid)
        & taskkill.exe /PID $entry.pid /T /F 2>$null | Out-Null
    }
}
Remove-Item $PidFile -Force -ErrorAction SilentlyContinue
Write-Host "Procesos iniciados por start-terrackia.ps1 detenidos."
Write-Host "Si Qwen ya estaba activo antes del arranque, permanece activo."
