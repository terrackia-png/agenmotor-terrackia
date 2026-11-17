import { spawn } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const appDir = dirname(fileURLToPath(import.meta.url));
const viteCli = join(appDir, "node_modules", "vite", "bin", "vite.js");
const children = new Map();
let stopping = false;

function stopAll(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  process.exitCode = exitCode;
  for (const child of children.values()) {
    if (child.exitCode === null && !child.killed) child.kill();
  }
}

function start(name, args) {
  const child = spawn(process.execPath, args, {
    cwd: appDir,
    env: process.env,
    stdio: "inherit",
    windowsHide: true,
  });
  children.set(name, child);
  child.once("error", (error) => {
    console.error(`[${name}] No se pudo iniciar: ${error.message}`);
    stopAll(1);
  });
  child.once("exit", (code, signal) => {
    if (!stopping) {
      console.error(`[${name}] terminó inesperadamente (code=${code}, signal=${signal}).`);
      stopAll(code ?? 1);
    }
  });
  return child;
}

process.once("SIGINT", () => stopAll(130));
process.once("SIGTERM", () => stopAll(143));

console.log("Iniciando API local (4179) y Vite (4178).");
console.log("La API recibe /api y Vite reenvía esas solicitudes al puerto 4179.");
start("Qwen Constructor API", [join(appDir, "server.mjs")]);
start("Qwen Constructor Vite", [viteCli, "--host", "127.0.0.1", "--port", "4178", "--strictPort"]);
