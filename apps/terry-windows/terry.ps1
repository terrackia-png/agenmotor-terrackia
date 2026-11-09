[CmdletBinding()]
param(
 [ValidateSet("listen","watch","run")][string]$Mode="run",
 [string]$BaseUrl="http://127.0.0.1:8090",
 [string]$FfmpegPath="ffmpeg",
 [string]$AudioDevice="default",
 [ValidateRange(2,60)][int]$ListenSeconds=6,
 [ValidateRange(5,3600)][int]$ScreenIntervalSeconds=30,
 [switch]$CaptureScreen,
 [switch]$NoSpeech
)
Set-StrictMode -Version Latest
$ErrorActionPreference="Stop"
$uri=[Uri]$BaseUrl
if ($uri.Scheme -ne "http" -or -not [Uri]::IsLoopback($uri)) { throw "Terry solo admite HTTP loopback." }
$BaseUrl=$BaseUrl.TrimEnd("/")
$token=$env:TERRY_SECURE_TOKEN
if (-not $token) { $token=$env:ASSISTANT_API_TOKEN
if (-not $token) { $token=$env:JARVIS_SECURE_TOKEN } }
if (-not $token) {
 $tokenPath=Join-Path $HOME ".automaton\terry-secure-token"
 if (-not (Test-Path $tokenPath)) { $tokenPath=Join-Path $HOME ".automaton\jarvis-secure-token" }
 if (Test-Path $tokenPath) { $token=(Get-Content -Raw $tokenPath).Trim() }
}
$headers=@{}
if ($token) { $headers.Authorization="Bearer $token" }

function Invoke-TerryJson([string]$Path,[hashtable]$Body) {
 $json=ConvertTo-Json -InputObject $Body -Depth 8 -Compress
 return Invoke-RestMethod -Method Post -Uri "$BaseUrl$Path" -Headers $headers -ContentType "application/json; charset=utf-8" -Body ([Text.Encoding]::UTF8.GetBytes($json)) -TimeoutSec 90
}
function Get-TerryAudio {
 $ffmpeg=Get-Command $FfmpegPath -ErrorAction SilentlyContinue
 if (-not $ffmpeg) { throw "No se encontró ffmpeg. Instálalo o indica -FfmpegPath." }
 $wav=Join-Path ([IO.Path]::GetTempPath()) ("terry-mic-"+[Guid]::NewGuid().ToString("N")+".wav")
 try {
  Write-Host "Escuchando $ListenSeconds segundos..." -ForegroundColor Cyan
  & $ffmpeg.Source -hide_banner -loglevel error -y -f dshow -i "audio=$AudioDevice" -t $ListenSeconds -ac 1 -ar 16000 -c:a pcm_s16le $wav
  if ($LASTEXITCODE -ne 0 -or -not (Test-Path $wav)) { throw "Falló la captura. Comprueba -AudioDevice y permisos de micrófono." }
  $bytes=[IO.File]::ReadAllBytes($wav)
  if ($bytes.Length -gt 20MB) { throw "Grabación mayor a 20 MB." }
  return $bytes
 } finally { Remove-Item $wav -Force -ErrorAction SilentlyContinue }
}
function Send-TerryAudio {
 $bytes=Get-TerryAudio
 $result=Invoke-TerryJson "/v1/perception/audio" @{audioBase64=[Convert]::ToBase64String($bytes);mimeType="audio/wav";filename="terry-microphone.wav";language="es"}
 Write-Host ("Transcripción: "+$result.text) -ForegroundColor Gray
 if (-not $NoSpeech -and $result.text) {
  $answer=Invoke-TerryJson "/v1/chat" @{sessionId="terry-windows";messages=@(@{role="user";content=[string]$result.text})}
  if ($answer.text) { Speak-Terry ([string]$answer.text) }
 }
}
function Get-TerryScreenshot {
 Add-Type -AssemblyName System.Drawing
 Add-Type -AssemblyName System.Windows.Forms
 $bounds=[System.Windows.Forms.SystemInformation]::VirtualScreen
 $scale=[Math]::Min(1.0,1280.0/[Math]::Max($bounds.Width,$bounds.Height))
 $width=[Math]::Max(1,[int]($bounds.Width*$scale)); $height=[Math]::Max(1,[int]($bounds.Height*$scale))
 $bitmap=New-Object System.Drawing.Bitmap($bounds.Width,$bounds.Height)
 $graphics=[System.Drawing.Graphics]::FromImage($bitmap)
 $stream=New-Object IO.MemoryStream
 try {
  $graphics.CopyFromScreen($bounds.Left,$bounds.Top,0,0,$bounds.Size)
  $scaled=New-Object Drawing.Bitmap($width,$height)
  $scaledGraphics=[Drawing.Graphics]::FromImage($scaled)
  try {
   $scaledGraphics.DrawImage($bitmap,0,0,$width,$height)
   $jpeg=[System.Drawing.Imaging.ImageCodecInfo]::GetImageEncoders() | Where-Object {$_.MimeType -eq "image/jpeg"} | Select-Object -First 1
   $parameters=New-Object System.Drawing.Imaging.EncoderParameters(1)
   $parameters.Param[0]=New-Object System.Drawing.Imaging.EncoderParameter([System.Drawing.Imaging.Encoder]::Quality,[long]65)
   $scaled.Save($stream,$jpeg,$parameters)
   return $stream.ToArray()
  } finally { $scaledGraphics.Dispose(); $scaled.Dispose() }
 } finally { $stream.Dispose(); $graphics.Dispose(); $bitmap.Dispose() }
}
function Send-TerryScreenshot {
 $bytes=Get-TerryScreenshot
 $result=Invoke-TerryJson "/v1/perception/screenshot" @{imageBase64=[Convert]::ToBase64String($bytes);mimeType="image/jpeg";prompt="Resume lo visible y señala solo información relevante para la tarea activa."}
 Write-Host ("Observación visual enviada. "+$result.text) -ForegroundColor DarkGray
}
function Speak-Terry([string]$Text) {
 $temp=Join-Path ([IO.Path]::GetTempPath()) ("terry-tts-"+[Guid]::NewGuid().ToString("N")+".wav")
 $client=New-Object System.Net.Http.HttpClient
 try {
  if ($token) { $client.DefaultRequestHeaders.Authorization=New-Object System.Net.Http.Headers.AuthenticationHeaderValue("Bearer",$token) }
  $json=ConvertTo-Json @{text=$Text;voice="default"} -Compress
  $content=New-Object System.Net.Http.StringContent($json,[Text.Encoding]::UTF8,"application/json")
  $response=$client.PostAsync("$BaseUrl/v1/speech",$content).GetAwaiter().GetResult()
  if (-not $response.IsSuccessStatusCode) { throw "TTS local HTTP $([int]$response.StatusCode)." }
  $audio=$response.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
  [IO.File]::WriteAllBytes($temp,$audio)
  $player=New-Object System.Media.SoundPlayer($temp)
  $player.PlaySync()
  $player.Dispose()
 } finally { $client.Dispose(); Remove-Item $temp -Force -ErrorAction SilentlyContinue }
}
$health=Invoke-RestMethod -Method Get -Uri "$BaseUrl/health" -TimeoutSec 5
if ($health.status -ne "ok") { throw "terry-bridge no está saludable." }
Write-Host "Terry Windows conectado a $BaseUrl" -ForegroundColor Green
if (-not $token) { Write-Host "Sin token local: solo funcionará si el gateway no exige token en loopback." -ForegroundColor Yellow }
if ($Mode -eq "listen") { Send-TerryAudio }
elseif ($Mode -eq "watch") {
 Write-Host "Captura visual activa. Ctrl+C para detener."
 while ($true) { Send-TerryScreenshot; Start-Sleep -Seconds $ScreenIntervalSeconds }
} else {
 $nextScreen=[DateTime]::UtcNow
 Write-Host "Modo Terry activo. Micrófono por ciclos; pantalla solo con -CaptureScreen. Ctrl+C para detener."
 while ($true) {
  Send-TerryAudio
  if ($CaptureScreen -and [DateTime]::UtcNow -ge $nextScreen) { Send-TerryScreenshot; $nextScreen=[DateTime]::UtcNow.AddSeconds($ScreenIntervalSeconds) }
 }
}
