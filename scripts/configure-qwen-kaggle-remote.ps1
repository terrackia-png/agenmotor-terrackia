$ErrorActionPreference = "Stop"

Write-Host "Terrackia - conectar Agenmotor con Qwen remoto en Kaggle"
Write-Host "Este script NO instala ni inicia Qwen en Windows."
Write-Host ""

$rawUrl = Read-Host "Pegá la URL HTTPS pública que mostró Kaggle"
$uri = $null
if (-not [Uri]::TryCreate($rawUrl, [UriKind]::Absolute, [ref]$uri) -or $uri.Scheme -ne "https") {
    throw "La URL debe ser HTTPS."
}
[System.Net.IPAddress]$parsedIp = $null
if ([System.Net.IPAddress]::TryParse($uri.Host, [ref]$parsedIp)) {
    throw "Usá el hostname HTTPS del túnel, no una dirección IP."
}
if ($uri.UserInfo -or $uri.Query -or $uri.Fragment -or ($uri.Port -ne 443)) {
    throw "La URL no puede incluir credenciales, query, fragmento ni puerto no estándar."
}

$baseUrl = $uri.GetLeftPart([UriPartial]::Path).TrimEnd("/")
if ($baseUrl.EndsWith("/v1")) { $baseUrl = $baseUrl.Substring(0, $baseUrl.Length - 3) }
$secureKey = Read-Host "Pegá la clave QWEN_REMOTE_API_KEY de Kaggle" -AsSecureString
$bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureKey)
try {
    $apiKey = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    if ([string]::IsNullOrWhiteSpace($apiKey) -or $apiKey.Length -lt 32) {
        throw "La clave debe tener al menos 32 caracteres."
    }

    $headers = @{ Authorization = "Bearer $apiKey" }
    $models = Invoke-RestMethod -Uri "$baseUrl/v1/models" -Headers $headers -Method Get -TimeoutSec 20
    if (-not $models.data -or $models.data.Count -lt 1) {
        throw "El endpoint respondió, pero no anunció ningún modelo."
    }

    $secretDir = Join-Path $env:LOCALAPPDATA "Terrackia"
    New-Item -ItemType Directory -Force -Path $secretDir | Out-Null
    $secretFile = Join-Path $secretDir "qwen-remote-api-key.dpapi"
    Set-Content -Path $secretFile -Value (ConvertFrom-SecureString -SecureString $secureKey) -Encoding ASCII
    $acl = Get-Acl $secretFile
    $acl.SetAccessRuleProtection($true, $false)
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($identity, "FullControl", "Allow")
    $acl.SetAccessRule($rule)
    Set-Acl -Path $secretFile -AclObject $acl

    [Environment]::SetEnvironmentVariable("QWEN_REMOTE_BASE_URL", $baseUrl, "User")
    [Environment]::SetEnvironmentVariable("QWEN_REMOTE_API_KEY", $null, "User")
    [Environment]::SetEnvironmentVariable("QWEN_MODEL", "Qwen3-Coder-30B-A3B-Instruct", "User")
    [Environment]::SetEnvironmentVariable("TERRACKIA_QWEN_BUILDER_ENABLED", "true", "User")
    [Environment]::SetEnvironmentVariable("TERRACKIA_LOCAL_ONLY", $null, "User")
    [Environment]::SetEnvironmentVariable("QWEN_BASE_URL", $null, "User")

    $env:QWEN_REMOTE_BASE_URL = $baseUrl
    $env:QWEN_REMOTE_API_KEY = $apiKey
    $env:QWEN_MODEL = "Qwen3-Coder-30B-A3B-Instruct"
    $env:TERRACKIA_QWEN_BUILDER_ENABLED = "true"
    Remove-Item Env:TERRACKIA_LOCAL_ONLY -ErrorAction SilentlyContinue
    Remove-Item Env:QWEN_BASE_URL -ErrorAction SilentlyContinue

    Write-Host ""
    Write-Host "Conexión validada: $($models.data.Count) modelo(s) anunciado(s)."
    Write-Host "Variables guardadas para el usuario actual. Reiniciá Agenmotor para aplicarlas."
    Write-Host "La clave quedó cifrada con DPAPI en el perfil de Windows; no se guarda en el repositorio ni en variables persistentes."
}
finally {
    if ($bstr -ne [IntPtr]::Zero) {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
    }
    $apiKey = $null
}
