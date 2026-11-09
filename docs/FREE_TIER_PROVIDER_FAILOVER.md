# Free-tier cloud inference failover

Agenmotor can run local-first and fall back across explicitly enabled OpenAI-compatible providers.

## Start modes

- `pnpm run build && node ./dist/index.js --run-local`: local Qwen only; cloud providers remain disabled.
- `pnpm run build && node ./dist/index.js --run-cloud`: local-first runtime with optional free-tier cloud failover. This mode still uses the local-only safety boundary: no Conway registration, remote sandbox, social relay, wallet operations, or payments.

## Enable free-tier providers

Set provider keys as environment variables (never commit them):

- `GEMINI_API_KEY` for Google AI Studio.
- `GROQ_API_KEY` for Groq.

The built-in provider catalog contains Gemini Flash-Lite and Groq GPT-OSS 20B. Both are disabled unless `--run-cloud` is selected and a valid key is present. The registry also requires `freeTierOnly: true` and zero input/output token prices for every model before enabling a cloud provider.

Optional config file: `~/.automaton/inference-providers.json` (Windows: `%USERPROFILE%\.automaton\inference-providers.json`):

```json
{
  "providers": [
    { "id": "gemini", "enabled": true, "freeTierOnly": true },
    { "id": "groq", "enabled": true, "freeTierOnly": true }
  ]
}
```

The local Qwen provider is retained automatically if a custom provider list omits it. Provider order is local first, then enabled free-tier providers by priority.

## Safety and limits

- No paid provider is enabled by this mode. The runtime rejects cloud providers that are not marked free-tier or whose configured model prices are non-zero.
- This is a configuration guard, not a guarantee about a vendor's billing account. Keep Gemini projects on the Free tier with billing disabled, and keep Groq on its Free plan. Do not add a payment method or enable paid usage for these API projects.
- Free quotas can change, be exhausted, or be unavailable by region. HTTP quota, authentication, model, and network failures move to the next provider; transient failures receive bounded retries and the circuit breaker temporarily disables repeatedly failing providers.
- If all providers fail, the request errors and the persisted task/state is left for retry. Provider failover does not approve or execute agent tools.
- Do not send personal, health, financial, confidential, or otherwise sensitive data to free-tier cloud endpoints. Google's free-tier pricing terms state that submitted content may be used to improve products. Use local Qwen for sensitive workloads until an approved data-processing arrangement exists.
- Kaggle and Colab are not API endpoints. Their temporary notebook GPUs require a separate worker/bridge and are not included in automatic request failover.

## References

- [Gemini API pricing and free tier](https://ai.google.dev/gemini-api/docs/pricing)
- [Gemini OpenAI compatibility](https://ai.google.dev/gemini-api/docs/openai)
- [Groq supported models](https://console.groq.com/docs/models)
- [Groq rate limits](https://console.groq.com/docs/rate-limits)
