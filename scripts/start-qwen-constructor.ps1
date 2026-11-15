$ErrorActionPreference = "Stop"
$AppDir = Join-Path $PSScriptRoot "..\apps\qwen-constructor"
$AppDir = [System.IO.Path]::GetFullPath($AppDir)
$LogDir = Join-Path $env:LOCALAPPDATA "Terrackia\logs"
$OutLog = Join-Path $LogDir "qwen-constructor.out.log"
$ErrLog = Join-Path $LogDir "qwen-constructor.err.log"

foreach ($command in @("node", "npm")) {
  if (-not (Get-Command $command -ErrorAction SilentlyContinue)) { throw "Falta el comando requerido: $command" }
}
if (-not (Test-Path (Join-Path $AppDir "package.json"))) { throw "No encuentro la aplicación independiente: $AppDir" }

Push-Location $AppDir
try {
  npm install --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw "No se pudieron instalar las dependencias del constructor." }
  npm run build
  if ($LASTEXITCODE -ne 0) { throw "Falló la compilación de Qwen Constructor." }
} finally { Pop-Location }

$existing = Get-NetTCPConnection -LocalPort 4179 -State Listen -ErrorAction SilentlyContinue
if ($existing) { throw "El puerto 4179 ya está ocupado. No iniciaré una segunda instancia." }
New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
$proc = Start-Process -FilePath (Get-Command node).Source -ArgumentList @("server.mjs") -WorkingDirectory $AppDir -RedirectStandardOutput $OutLog -RedirectStandardError $ErrLog -PassThru -WindowStyle Hidden
Start-Sleep -Seconds 2
if ($proc.HasExited) {
  Get-Content $ErrLog -Tail 40 -ErrorAction SilentlyContinue
  throw "Qwen Constructor terminó durante el arranque."
}
try {
  $response = Invoke-RestMethod -Uri "http://127.0.0.1:4179/api/health" -TimeoutSec 5
} catch {
  Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
  Get-Content $ErrLog -Tail 40 -ErrorAction SilentlyContinue
  throw "La interfaz local no confirmó health."
}
Write-Host "QWEN CONSTRUCTOR INICIADO. PID=$($proc.Id)"
Write-Host "Interfaz: http://127.0.0.1:4179"
Write-Host "Qwen conectado: $($response.qwen)"
Write-Host "Agenmotor conectado: $($response.agenmotor)"
Write-Host "Salida: $OutLog"
Write-Host "Errores: $ErrLog"
