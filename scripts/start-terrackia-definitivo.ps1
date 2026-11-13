[CmdletBinding()]
param([string]$LlamaServerPath="C:\llama.cpp\build\bin\llama-server.exe",[string]$QwenModelPath="C:\llama.cpp\models\Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf",[switch]$SkipBrowser)
$ErrorActionPreference="Stop"
$RepoRoot=(Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$StateDir=Join-Path $env:LOCALAPPDATA "Terrackia"
$LogDir=Join-Path $StateDir "logs"
New-Item -ItemType Directory -Force -Path $StateDir,$LogDir | Out-Null
function Log([string]$m){$s="[$(Get-Date -Format 'HH:mm:ss')] $m";Write-Host $s;Add-Content (Join-Path $LogDir "start-terrackia.log") $s -Encoding UTF8}
function Http([string]$u){try{$r=Invoke-WebRequest -Uri $u -UseBasicParsing -TimeoutSec 3;return ($r.StatusCode -ge 200 -and $r.StatusCode -lt 300)}catch{return $false}}
function Tail([string]$p){if(Test-Path $p){return ((Get-Content $p -Tail 80 -ErrorAction SilentlyContinue)-join [Environment]::NewLine)};return "(sin archivo)"}
try{
 Log "Inicio definitivo Terrackia/Agenmotor"
 $Node=(Get-Command node.exe -ErrorAction Stop).Source
 $nv=(& $Node --version).Trim()
 $major=[int]((& $Node -p "process.versions.node.split('.')[0]").Trim())
 if($major -ne 24){throw "Se requiere Node 24.x; detectado $nv"}
 Log "Node $nv"
 $cp=Get-Command corepack.cmd -ErrorAction SilentlyContinue
 if($cp){$Pnpm=$cp.Source;$PnpmArgs=@("pnpm")}else{$Pnpm=(Get-Command pnpm.cmd -ErrorAction Stop).Source;$PnpmArgs=@()}
 Push-Location $RepoRoot
 try{
  $sv="";try{$sv=(& $Node -p "require('./node_modules/better-sqlite3/package.json').version" 2>$null).Trim()}catch{}
  if(!(Test-Path ".\node_modules\.bin\tsc.cmd") -or $sv -ne "12.11.1"){
   Log "Instalando dependencias congeladas"
   & $Pnpm @PnpmArgs install --frozen-lockfile
   if($LASTEXITCODE -ne 0){throw "Falló pnpm install"}
  }
  $sv=(& $Node -p "require('./node_modules/better-sqlite3/package.json').version").Trim()
  if($sv -ne "12.11.1"){throw "better-sqlite3 debe ser 12.11.1; detectado $sv"}
  Log "SQLite nativo $sv OK"
  Log "Compilando Agenmotor"
  & $Pnpm @PnpmArgs run build
  if($LASTEXITCODE -ne 0){throw "Falló pnpm run build"}
  if(!(Test-Path ".\dist\index.js")){throw "No existe dist\index.js después de compilar"}
  if(!(Http "http://127.0.0.1:8080/health")){
   if(!(Test-Path $LlamaServerPath)){throw "No existe llama-server.exe: $LlamaServerPath"}
   if(!(Test-Path $QwenModelPath)){throw "No existe modelo Qwen: $QwenModelPath"}
   Start-Process $LlamaServerPath -ArgumentList @("-m",$QwenModelPath,"--host","127.0.0.1","--port","8080","-c","8192","-ngl","0","--jinja") -WorkingDirectory $RepoRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $LogDir "Qwen.out.log") -RedirectStandardError (Join-Path $LogDir "Qwen.err.log") | Out-Null
   $qd=(Get-Date).AddMinutes(3);while((Get-Date)-lt $qd -and !(Http "http://127.0.0.1:8080/health")){Start-Sleep 2}
   if(!(Http "http://127.0.0.1:8080/health")){throw "Qwen no respondió en puerto 8080"}
  }
  $models=Invoke-RestMethod "http://127.0.0.1:8080/v1/models" -TimeoutSec 8
  $expected=[IO.Path]::GetFileName($QwenModelPath)
  $modelId=@($models.data|ForEach-Object{[string]$_.id}|Where-Object{$_ -like "*$expected*"}|Select-Object -First 1)
  if($modelId.Count -eq 0){throw "Qwen no anuncia el modelo esperado $expected"}
  Log "Qwen validado: $modelId"
  $env:TERRACKIA_LOCAL_ONLY="true";$env:QWEN_BASE_URL="http://127.0.0.1:8080/v1";$env:QWEN_MODEL=$QwenModelPath;$env:TERRY_HTTP_PORT="8788"
  $env:AGENMOTOR_BOOTSTRAP_LOG=Join-Path $LogDir "Agenmotor-bootstrap.log"
  if(!(Http "http://127.0.0.1:8788/health")){
   $listener=Get-NetTCPConnection -LocalPort 8788 -State Listen -ErrorAction SilentlyContinue|Select-Object -First 1
   if($listener){throw "Puerto 8788 ocupado por PID $($listener.OwningProcess), no se cerrará automáticamente"}
   $out=Join-Path $LogDir "Agenmotor-runtime.out.log";$err=Join-Path $LogDir "Agenmotor-runtime.err.log"
   $boot=Join-Path $RepoRoot "scripts\run-agenmotor.cjs"
   if(!(Test-Path $boot)){throw "Falta scripts\run-agenmotor.cjs"}
   Log "Lanzando Agenmotor con captura de fallos"
   $p=Start-Process $Node -ArgumentList @("--trace-uncaught","--trace-warnings",$boot) -WorkingDirectory $RepoRoot -WindowStyle Hidden -PassThru -RedirectStandardOutput $out -RedirectStandardError $err
   Log "PID Agenmotor $($p.Id)"
   $deadline=(Get-Date).AddSeconds(120);$ok=$false
   while((Get-Date)-lt $deadline){
    if(Http "http://127.0.0.1:8788/health"){$ok=$true;break}
    if(!(Get-Process -Id $p.Id -ErrorAction SilentlyContinue)){break}
    Start-Sleep 2
   }
   if(!$ok){
    $msg="Agenmotor no abrió el puerto 8788. STDOUT: "+(Tail $out)+" STDERR: "+(Tail $err)+" BOOTSTRAP: "+(Tail (Join-Path $LogDir "Agenmotor-bootstrap.log"))
    throw $msg
   }
  }else{Log "Terry ya estaba activo"}
  Log "Agenmotor/Terry saludable en 8788"
  if(!(Http "http://127.0.0.1:8787/api/health") -and (Test-Path ".\apps\terrackia-base44\bridge\server.mjs")){
   Start-Process $Node -ArgumentList @("apps/terrackia-base44/bridge/server.mjs") -WorkingDirectory $RepoRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $LogDir "ApprovalBridge.out.log") -RedirectStandardError (Join-Path $LogDir "ApprovalBridge.err.log") | Out-Null
  }
  if(!(Http "http://127.0.0.1:5173/") -and (Test-Path ".\apps\terrackia-base44\package.json")){
   $npm=(Get-Command npm.cmd -ErrorAction Stop).Source
   Start-Process $npm -ArgumentList @("--prefix","apps/terrackia-base44","run","dev","--","--host","127.0.0.1","--port","5173","--strictPort") -WorkingDirectory $RepoRoot -WindowStyle Hidden -RedirectStandardOutput (Join-Path $LogDir "ApprovalUI.out.log") -RedirectStandardError (Join-Path $LogDir "ApprovalUI.err.log") | Out-Null
  }
  Log "TERRACKIA LOCAL ACTIVA"
  Write-Host "Qwen:      http://127.0.0.1:8080"
  Write-Host "Agenmotor: http://127.0.0.1:8788/health"
  Write-Host "Consola:   http://127.0.0.1:5173"
  Write-Host "Logs:      $LogDir"
  if(!$SkipBrowser -and (Http "http://127.0.0.1:5173/")){Start-Process "http://127.0.0.1:5173/"}
 }finally{Pop-Location}
}catch{
 Write-Host ("ERROR: "+$_.Exception.Message) -ForegroundColor Red
 Write-Host ("Logs: "+$LogDir) -ForegroundColor Yellow
 throw
}