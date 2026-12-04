$ErrorActionPreference = "Stop"
$secretDir = Join-Path $env:LOCALAPPDATA "Terrackia"
$secretFile = Join-Path $secretDir "qwen-remote-api-key.dpapi"
New-Item -ItemType Directory -Force -Path $secretDir | Out-Null

$bytes = New-Object byte[] 48
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($bytes) } finally { $rng.Dispose() }
$key = [Convert]::ToBase64String($bytes).TrimEnd("=").Replace("+", "-").Replace("/", "_")
$secureKey = ConvertTo-SecureString -String $key -AsPlainText -Force
Set-Content -Path $secretFile -Value (ConvertFrom-SecureString -SecureString $secureKey) -Encoding ASCII

$acl = Get-Acl $secretFile
$acl.SetAccessRuleProtection($true, $false)
$identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
$rule = New-Object System.Security.AccessControl.FileSystemAccessRule($identity, "FullControl", "Allow")
$acl.SetAccessRule($rule)
Set-Acl -Path $secretFile -AclObject $acl

Set-Clipboard -Value $key
$key = $null
$secureKey = $null
[Array]::Clear($bytes, 0, $bytes.Length)

Write-Host "QWEN_KEY_GENERATED"
Write-Host "Clave aleatoria de 48 bytes generada, cifrada con DPAPI y copiada al portapapeles."
Write-Host "Ahora en Kaggle: Add-ons -> Secrets -> Add new secret."
Write-Host "Label: QWEN_REMOTE_API_KEY"
Write-Host "Value: pegá el portapapeles. No la compartas ni la pegues en el notebook."
Write-Host "Después de guardar el secreto, limpiá el portapapeles y ejecutá el notebook."
