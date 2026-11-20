# Connect Kaggle Qwen to Agenmotor

Agenmotor now supports the Kaggle llama.cpp OpenAI-compatible endpoint through these process environment variables:

- `QWEN_BASE_URL`: the current Kaggle Cloudflare URL ending in `/v1`.
- `QWEN_API_KEY`: the value of Kaggle Secret `QWEN_REMOTE_API_KEY`.
- `QWEN_MODEL`: `qwen3-30b-a3b`.

Do not commit the URL or API key. The Cloudflare URL changes whenever the Kaggle session restarts.

## Windows PowerShell

Run these commands in the Agenmotor repository after updating the local checkout to the commit containing the Qwen changes:

```powershell
$env:QWEN_BASE_URL = "https://YOUR-CURRENT-KAGGLE-TUNNEL.trycloudflare.com/v1"
$env:QWEN_MODEL = "qwen3-30b-a3b"

$secure = Read-Host "Pegá el valor de QWEN_REMOTE_API_KEY (no se mostrará)" -AsSecureString
$ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
try {
    $env:QWEN_API_KEY = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
} finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr)
}

pnpm dev
```

The environment variables apply only to that PowerShell session and child process. Repeat them after a new terminal or Kaggle session. Never paste the API key into chat, source files, or GitHub.

## Routing and safety

- The main inference client routes model IDs beginning with `qwen` to `QWEN_BASE_URL`.
- The local worker adapter uses the main inference client.
- The unified inference registry routes reasoning, fast, and cheap tiers exclusively to Qwen when both Qwen environment variables are present; it does not fall back to paid providers.
- This is configuration/code support, not proof of a successful Agenmotor runtime call. Verify by sending a simple chat through Agenmotor and confirming the response model is `qwen3-30b-a3b`.
