$ErrorActionPreference = "Stop"
$Repo = Join-Path $HOME "Documents\GitHub\agenmotor-terrackia"
$Branch = "feat/qwen-constructor-independent-ui"
$Worktree = Join-Path $HOME "Documents\GitHub\agenmotor-qwen-constructor-runtime"
$LogDir = Join-Path $env:LOCALAPPDATA "Terrackia\logs"
$OutLog = Join-Path $LogDir "qwen-builder-runtime.out.log"
$ErrLog = Join-Path $LogDir "qwen-builder-runtime.err.log"

function Require-Command([string]$Name) {
  if (-not (Get-Command $Name -ErrorAction SilentlyContinue)) { throw "Falta el comando requerido: $Name" }
}
Require-Command "git"
Require-Command "pnpm"

if (-not (Test-Path (Join-Path $Repo ".git"))) { throw "No encuentro el repositorio base: $Repo" }
$health = Invoke-RestMethod -Uri "http://127.0.0.1:8080/health" -TimeoutSec 5
if ($health.status -ne "ok") { throw "Qwen local no informa status=ok." }

git -C $Repo fetch origin $Branch
if ($LASTEXITCODE -ne 0) { throw "git fetch falló." }

if (Test-Path (Join-Path $Worktree ".git")) {
  $worktreeChanges = git -C $Worktree status --porcelain
  if ($worktreeChanges) { throw "El worktree de runtime tiene cambios locales; no los voy a sobrescribir." }
  $current = git -C $Worktree branch --show-current
  if ($current) { throw "El worktree de runtime debe permanecer detached para no duplicar la rama activa del repositorio principal." }
  git -C $Worktree checkout --detach "origin/$Branch"
  if ($LASTEXITCODE -ne 0) { throw "No se pudo actualizar el worktree detached desde origin/$Branch." }
} else {
  # The target branch is normally checked out in $Repo. A detached worktree
  # avoids Git's 'branch is already checked out' refusal and leaves that
  # working tree (including uncommitted user files) untouched.
  git -C $Repo worktree add --detach $Worktree "origin/$Branch"
  if ($LASTEXITCODE -ne 0) { throw "No se pudo crear el worktree detached aislado." }
}

Push-Location $Worktree
try {
  $env:TERRACKIA_LOCAL_ONLY = "true"
  $env:TERRACKIA_QWEN_BUILDER_ENABLED = "true"
  $env:QWEN_BASE_URL = "http://127.0.0.1:8080/v1"
  $env:QWEN_MODEL = "Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf"
  $env:TERRACKIA_QWEN_BUILDER_WORKSPACE = $Worktree
  $env:TERRACKIA_WORKSPACE_ROOT = $Worktree
  $env:TERRACKIA_QWEN_BUILDER_INSTRUCTION_FILE = "INSTRUCCION_QWEN_BUILDER.md"

  pnpm install --frozen-lockfile
  if ($LASTEXITCODE -ne 0) { throw "pnpm install falló." }
  pnpm run typecheck
  if ($LASTEXITCODE -ne 0) { throw "TypeScript typecheck falló." }
  pnpm run build
  if ($LASTEXITCODE -ne 0) { throw "El build completo falló." }
  pnpm test
  if ($LASTEXITCODE -ne 0) { throw "La suite completa de pruebas falló." }
  pnpm exec vitest run src/__tests__/builder/qwen-builder-approval-state.test.ts src/__tests__/builder/qwen-builder-executor-safety.test.ts
  if ($LASTEXITCODE -ne 0) { throw "La prueba de ciclo de aprobación falló." }

  pnpm exec tsx scripts/run-qwen-builder-e2e.ts
  if ($LASTEXITCODE -ne 0) { throw "La misión E2E real con Qwen falló. No iniciaré el runtime." }

  New-Item -ItemType Directory -Force -Path $LogDir | Out-Null
  $existing = Get-NetTCPConnection -LocalPort 8788 -State Listen -ErrorAction SilentlyContinue
  if ($existing) { throw "El puerto 8788 ya está ocupado; no iniciaré una segunda instancia de Agenmotor." }
  $pnpmCmd = (Get-Command "pnpm.cmd" -ErrorAction SilentlyContinue).Source
  if (-not $pnpmCmd) { throw "No encuentro pnpm.cmd en PATH." }
  $proc = Start-Process -FilePath $pnpmCmd -ArgumentList @("exec", "tsx", "src/index.ts", "--run") -WorkingDirectory $Worktree -RedirectStandardOutput $OutLog -RedirectStandardError $ErrLog -PassThru -WindowStyle Hidden
  Start-Sleep -Seconds 12
  if ($proc.HasExited) { Get-Content $ErrLog -Tail 60 -ErrorAction SilentlyContinue; throw "Agenmotor terminó durante el arranque. Revisar $ErrLog" }
  try {
    $gateway = Invoke-RestMethod -Uri "http://127.0.0.1:8788/health" -TimeoutSec 5
  } catch {
    Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
    Get-Content $ErrLog -Tail 60 -ErrorAction SilentlyContinue
    throw "Agenmotor no confirmó health en 8788. No se declara operativo."
  }
  Write-Host "QWEN BUILDER + AGENMOTOR INICIADOS. PID=$($proc.Id)"
  Write-Host "Salida: $OutLog"
  Write-Host "Errores: $ErrLog"

  $uiLauncher = Join-Path $Worktree "scripts\start-qwen-constructor.ps1"
  if (-not (Test-Path $uiLauncher)) { throw "No encuentro el launcher independiente de Qwen Constructor: $uiLauncher" }
  & $uiLauncher
  if ($LASTEXITCODE -ne 0) { throw "No se pudo iniciar la interfaz independiente de Qwen Constructor." }
} finally {
  Pop-Location
}
