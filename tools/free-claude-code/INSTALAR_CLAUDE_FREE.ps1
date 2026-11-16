#requires -Version 5.1
<#
.SYNOPSIS
  Instala Free Claude Code y crea un acceso directo para abrir Claude Code
  directamente en el repositorio Agenmotor-Terrackia.
.DESCRIPTION
  Usa el instalador oficial de Free Claude Code que está versionado en este
  repositorio. El instalador solicita confirmación interactiva. Elegí instalar
  Claude Code y respondé No a los demás agentes/opciones que no quieras.
  No activa modos de permisos inseguros ni evita las confirmaciones del agente.
#>

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"

$RepoPath = Join-Path $HOME "Documents\GitHub\agenmotor-terrackia"
$InstallerUrl = "https://raw.githubusercontent.com/terrackia-png/agenmotor-terrackia/chore/vendor-free-claude-code/tools/free-claude-code/scripts/install.ps1"
$AppFolder = Join-Path $env:LOCALAPPDATA "Terrackia\ClaudeFree"
$LauncherPath = Join-Path $AppFolder "Abrir-Claude-Free.cmd"
$DesktopShortcut = Join-Path ([Environment]::GetFolderPath("Desktop")) "CLAUDE FREE - TERRACKIA.lnk"
$StartMenuFolder = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
$StartMenuShortcut = Join-Path $StartMenuFolder "CLAUDE FREE - TERRACKIA.lnk"

Write-Host ""
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host "       INSTALADOR CLAUDE FREE - TERRACKIA"
Write-Host "===============================================" -ForegroundColor Cyan
Write-Host ""

if (-not (Test-Path -LiteralPath $RepoPath -PathType Container)) {
    throw "No encuentro el repositorio local: $RepoPath. Cloná primero terrackia-png/agenmotor-terrackia en Documents\GitHub."
}

Write-Host "Repositorio de trabajo: $RepoPath"
Write-Host ""
Write-Host "IMPORTANTE: Free Claude Code es un proxy/puente para proveedores."
Write-Host "No incluye una cuenta Claude ni garantiza uso gratuito del modelo."
Write-Host "Vas a tener que elegir y configurar un proveedor permitido en su panel."
Write-Host ""
Write-Host "El instalador pregunta qué agentes querés instalar."
Write-Host "Elegí SI para Claude Code; NO para los demás si no los necesitás."
Write-Host "No habilites opciones pagas ni agregues claves que no quieras usar."
Write-Host ""
$confirm = Read-Host "¿Continuar con la instalación? (S/N)"
if ($confirm -notmatch '^(s|si|sí|y|yes)$') {
    Write-Host "Cancelado. No se realizaron cambios."
    return
}

Write-Host ""
Write-Host "Descargando el instalador versionado desde GitHub..." -ForegroundColor Cyan
$installerText = Invoke-RestMethod -Uri $InstallerUrl -TimeoutSec 45
if ($installerText -isnot [string] -or
    $installerText -notmatch 'function Invoke-SelectedReleaseInstaller' -or
    $installerText -notmatch 'Free Claude Code') {
    throw "El instalador descargado no superó la comprobación básica de contenido. No se ejecutó."
}

Write-Host "Ejecutando el instalador. Seguí las preguntas en pantalla..." -ForegroundColor Cyan
$installerBlock = [scriptblock]::Create($installerText)
& $installerBlock

if ($LASTEXITCODE -and $LASTEXITCODE -ne 0) {
    throw "El instalador de Free Claude Code terminó con código $LASTEXITCODE."
}

# uv instala los comandos de herramientas en ~/.local/bin por defecto.
$binCandidates = @(
    (Join-Path $HOME ".local\bin"),
    $env:UV_TOOL_BIN_DIR,
    (Join-Path $env:APPDATA "Python\Scripts"),
    (Join-Path $env:APPDATA "npm")
) | Where-Object { -not [string]::IsNullOrWhiteSpace($_) }

foreach ($bin in $binCandidates) {
    if (Test-Path -LiteralPath $bin -PathType Container -and
        (($env:Path -split ';') -notcontains $bin)) {
        $env:Path = "$bin;$env:Path"
    }
}

$claudeCommand = Get-Command "fcc-claude" -CommandType Application -ErrorAction SilentlyContinue
if (-not $claudeCommand) {
    $uv = Get-Command "uv" -CommandType Application -ErrorAction SilentlyContinue
    if ($uv) {
        $uvBin = (& $uv.Source tool dir --bin 2>$null | Select-Object -First 1)
        if ($uvBin -and (Test-Path -LiteralPath $uvBin -PathType Container)) {
            $env:Path = "$uvBin;$env:Path"
            $claudeCommand = Get-Command "fcc-claude" -CommandType Application -ErrorAction SilentlyContinue
        }
    }
}

if (-not $claudeCommand) {
    Write-Warning "No pude localizar fcc-claude en esta sesión. Cerrá y abrí PowerShell, ejecutá fcc-claude y volvé a correr este script para crear los accesos directos."
    return
}

New-Item -ItemType Directory -Path $AppFolder -Force | Out-Null

$cmdText = @"
@echo off
setlocal
set "PATH=%USERPROFILE%\.local\bin;%APPDATA%\Python\Scripts;%APPDATA%\npm;%PATH%"
cd /d "$RepoPath"
where fcc-claude >nul 2>nul
if errorlevel 1 (
  echo No se encuentra fcc-claude. Cerrá esta ventana, abrí PowerShell y ejecutá: fcc-doctor
  pause
  exit /b 1
)
echo Iniciando Claude Code en Agenmotor-Terrackia...
echo El agente conserva sus confirmaciones normales de permisos.
fcc-claude
pause
"@
Set-Content -LiteralPath $LauncherPath -Value $cmdText -Encoding ASCII

$wsh = New-Object -ComObject WScript.Shell
foreach ($shortcutPath in @($DesktopShortcut, $StartMenuShortcut)) {
    $parent = Split-Path -Parent $shortcutPath
    New-Item -ItemType Directory -Path $parent -Force | Out-Null
    $shortcut = $wsh.CreateShortcut($shortcutPath)
    $shortcut.TargetPath = $LauncherPath
    $shortcut.WorkingDirectory = $RepoPath
    $shortcut.Description = "Abrir Claude Code Free en Agenmotor-Terrackia"
    $shortcut.IconLocation = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe,0"
    $shortcut.Save()
}

Write-Host ""
Write-Host "INSTALACIÓN Y ACCESOS DIRECTOS PREPARADOS." -ForegroundColor Green
Write-Host "Escritorio: $DesktopShortcut"
Write-Host "Menú Inicio: $StartMenuShortcut"
Write-Host ""
Write-Host "Para fijarlo en la barra de tareas: clic derecho en el acceso directo del Menú Inicio y elegí 'Anclar a la barra de tareas'."
Write-Host "La primera vez, abrí también 'Free Claude Code' para configurar un proveedor en su panel local."
Write-Host "Después usá CLAUDE FREE - TERRACKIA para conversar y programar en el repositorio."
Write-Host ""
Write-Host "No se activaron permisos inseguros ni se configuraron pagos o cuentas."
