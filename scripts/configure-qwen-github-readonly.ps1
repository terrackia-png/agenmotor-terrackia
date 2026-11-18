$ErrorActionPreference = "Stop"
$repo = "terrackia-png/agenmotor-terrackia"
$branch = "feat/qwen-kaggle-remote-constructor"
$encodedBranch = [Uri]::EscapeDataString($branch)
$secretDir = Join-Path $env:LOCALAPPDATA "Terrackia"
$secretFile = Join-Path $secretDir "github-readonly-token.dpapi"
New-Item -ItemType Directory -Force -Path $secretDir | Out-Null

Write-Host "Configurar acceso de SOLO LECTURA de Qwen al repositorio Terrackia."
Write-Host "En GitHub creá un Fine-grained personal access token:"
Write-Host "  Repository access: Only select repositories -> agenmotor-terrackia"
Write-Host "  Repository permissions: Contents = Read-only; Metadata = Read-only"
Write-Host "  No otorgues Contents write, Administration, Actions ni acceso a otros repositorios."
$secureToken = Read-Host "Pegá el token fine-grained (no se mostrará)" -AsSecureString
$ptr = [IntPtr]::Zero
try {
    $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureToken)
    $token = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
    $headers = @{
        Authorization = "Bearer $token"
        Accept = "application/vnd.github+json"
        "X-GitHub-Api-Version" = "2022-11-28"
        "User-Agent" = "Terrackia-Agenmotor-Qwen-Builder"
    }
    $branchInfo = Invoke-RestMethod -Uri "https://api.github.com/repos/$repo/branches/$branch" -Headers $headers -TimeoutSec 20
    if (-not $branchInfo.commit.sha) { throw "GitHub no devolvió el commit de la rama." }
    $encrypted = ConvertFrom-SecureString -SecureString $secureToken
    Set-Content -Path $secretFile -Value $encrypted -Encoding ASCII
    $acl = Get-Acl $secretFile
    $acl.SetAccessRuleProtection($true, $false)
    $identity = [System.Security.Principal.WindowsIdentity]::GetCurrent().Name
    $rule = New-Object System.Security.AccessControl.FileSystemAccessRule($identity, "FullControl", "Allow")
    $acl.SetAccessRule($rule)
    Set-Acl -Path $secretFile -AclObject $acl
    Write-Host ""
    Write-Host "GITHUB_READONLY_OK"
    Write-Host "Repositorio: $repo"
    Write-Host "Rama: $branch"
    Write-Host "Token validado y guardado cifrado con DPAPI para este usuario de Windows."
    Write-Host "Qwen podrá leer el árbol y archivos del repositorio; no podrá escribir ni publicar en GitHub."
}
finally {
    if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
    $token = $null
    $secureToken = $null
}
