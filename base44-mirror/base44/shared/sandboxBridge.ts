import { secrets } from "base44:runtime";

const BASE_URL = "https://app.base44.com/api/apps";

function getCredentials() {
  const appId = secrets.get("BASE44_APP_ID");
  const apiKey = secrets.get("BASE44_PERSONAL_API_KEY");
  if (!appId) throw new Error("BASE44_APP_ID no configurado (debería ser automático).");
  if (!apiKey) throw new Error("BASE44_PERSONAL_API_KEY no configurado. Obtené tu token de acceso personal en la página 'API' del dashboard de Base44 (necesitás un token con full_access) y guardalo en la página 'Secrets'.");
  return { appId, apiKey };
}

export async function readFiles(paths: string[]) {
  const { appId, apiKey } = getCredentials();
  const res = await fetch(`${BASE_URL}/${appId}/sandbox-bridge/read_file`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ paths }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`read_file ${res.status}: ${text.slice(0, 500)}`);
  }
  const data = await res.json();
  return data.files;
}

export async function writeFile(path: string, content: string, overwrite = true) {
  const { appId, apiKey } = getCredentials();
  const res = await fetch(`${BASE_URL}/${appId}/sandbox-bridge/write_file`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ path, content, overwrite }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`write_file ${res.status}: ${text.slice(0, 500)}`);
  }
  return await res.json();
}

export async function editFile(path: string, edits: { old_text: string; new_text: string }[], dryRun = false) {
  const { appId, apiKey } = getCredentials();
  const res = await fetch(`${BASE_URL}/${appId}/sandbox-bridge/edit_file`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ path, edits, dry_run: dryRun }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`edit_file ${res.status}: ${text.slice(0, 500)}`);
  }
  return await res.json();
}

export async function runCommand(command: string, cwd?: string, timeoutMs = 120000) {
  const { appId, apiKey } = getCredentials();
  const res = await fetch(`${BASE_URL}/${appId}/sandbox-bridge/run_command`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ command, cwd, timeout_ms: timeoutMs }),
    signal: AbortSignal.timeout(timeoutMs + 10000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`run_command ${res.status}: ${text.slice(0, 500)}`);
  }
  return await res.json();
}

export async function createCheckpoint(name: string) {
  const { appId, apiKey } = getCredentials();
  const res = await fetch(`${BASE_URL}/${appId}/sandbox-bridge/create_checkpoint`, {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name }),
    signal: AbortSignal.timeout(30000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => res.statusText);
    throw new Error(`create_checkpoint ${res.status}: ${text.slice(0, 500)}`);
  }
  return await res.json();
}

export async function listAppFiles(max = 120) {
  const result = await runCommand(
    "find src base44 index.html tailwind.config.js -type f 2>/dev/null | grep -vE '(node_modules|dist|\\.d\\.ts$)' | grep -E '\\.(jsx|ts|js|json|jsonc|css|html)$' | head -" + max
  );
  return result.stdout.trim().split("\n").filter(Boolean);
}