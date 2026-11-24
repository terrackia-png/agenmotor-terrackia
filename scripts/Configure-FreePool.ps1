# Configure only allowlisted free-tier provider credentials.
# Values are never printed or written to the repository.
# User-level Windows environment variables are stored in HKCU and are readable
# by processes running as this Windows user. Use accounts with billing disabled.

$ErrorActionPreference = "Stop"

function Set-SecureUserEnvironmentVariable {
    param(
        [Parameter(Mandatory = $true)][string]$Name,
        [Parameter(Mandatory = $true)][Security.SecureString]$SecureValue
    )

    if ($SecureValue.Length -eq 0) { return $false }

    $pointer = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($SecureValue)
    try {
        $plainValue = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($pointer)
        [Environment]::SetEnvironmentVariable($Name, $plainValue, "User")
        Set-Item -Path "Env:$Name" -Value $plainValue
        return $true
    }
    finally {
        [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($pointer)
        $plainValue = $null
    }
}

Write-Host "TERRACKIA — configuración local del pool gratuito"
Write-Host "No pegues claves en GitHub ni en ChatGPT."
Write-Host "Usá únicamente cuentas Free con facturación desactivada."
Write-Host ""

$groq = Read-Host "Groq API key (Enter para omitir)" -AsSecureString
if (Set-SecureUserEnvironmentVariable -Name "GROQ_API_KEY" -SecureValue $groq) {
    Write-Host "[OK] Groq configurado."
} else {
    Write-Host "[SKIP] Groq sin cambios."
}

$gemini = Read-Host "Google AI Studio API key (Enter para omitir)" -AsSecureString
if (Set-SecureUserEnvironmentVariable -Name "GEMINI_API_KEY" -SecureValue $gemini) {
    Write-Host "[OK] Gemini configurado."
} else {
    Write-Host "[SKIP] Gemini sin cambios."
}

$cloudflare = Read-Host "Cloudflare Workers AI API token (Enter para omitir)" -AsSecureString
if ($cloudflare.Length -gt 0) {
    $accountId = Read-Host "Cloudflare Account ID"
    if ([string]::IsNullOrWhiteSpace($accountId)) {
        throw "Cloudflare Account ID es obligatorio si configurás su token."
    }
    [Environment]::SetEnvironmentVariable("CLOUDFLARE_AI_BASE_URL", "https://api.cloudflare.com/client/v4/accounts/$accountId/ai/v1", "User")
    $env:CLOUDFLARE_AI_BASE_URL = "https://api.cloudflare.com/client/v4/accounts/$accountId/ai/v1"
    [void](Set-SecureUserEnvironmentVariable -Name "CLOUDFLARE_API_TOKEN" -SecureValue $cloudflare)
    Write-Host "[OK] Cloudflare configurado."
} else {
    Write-Host "[SKIP] Cloudflare sin cambios."
}

Write-Host ""
Write-Host "Configuración guardada para tu usuario de Windows."
Write-Host "Cerrá y volvé a abrir PowerShell antes de iniciar Agenmotor."
Write-Host "Verificá los proveedores con: automaton --pool-status"
Write-Host "Este script no crea cuentas, no agrega tarjetas y no realiza llamadas de inferencia."
