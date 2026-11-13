"use strict";

// Process boundary for native SQLite/V8 failures on Windows.
// A fatal addon assertion cannot be caught in-process; the supervisor stays
// alive and restarts only after the crashed child has fully exited.
const { spawn } = require("node:child_process");
const path = require("node:path");

const entry = path.join(__dirname, "dist", "index.js");
const childArgs = process.argv.slice(2);
const maxRestarts = Number.parseInt(process.env.TERRACKIA_MAX_RUNTIME_RESTARTS || "3", 10);
const restartDelayMs = Number.parseInt(process.env.TERRACKIA_RUNTIME_RESTART_DELAY_MS || "8000", 10);
let child = null;
let stopping = false;
let restartCount = 0;

function stop(signal) {
  if (stopping) return;
  stopping = true;
  if (child && child.exitCode === null && child.signalCode === null) {
    try { child.kill(signal); } catch (error) {
      process.stderr.write(`[supervisor] No se pudo enviar ${signal} al runtime: ${error.message}\n`);
    }
  }
}

process.on("SIGINT", () => stop("SIGINT"));
process.on("SIGTERM", () => stop("SIGTERM"));

function launch() {
  if (stopping) return;
  process.stdout.write(`[supervisor] Iniciando Agenmotor ${entry} (intento ${restartCount + 1})\n`);
  child = spawn(process.execPath, [entry, ...childArgs], {
    cwd: __dirname,
    env: process.env,
    stdio: "inherit",
    windowsHide: true,
  });

  child.once("error", (error) => {
    process.stderr.write(`[supervisor] No se pudo iniciar Agenmotor: ${error.stack || error.message}\n`);
  });

  child.once("exit", (code, signal) => {
    child = null;
    if (stopping) {
      process.exitCode = 0;
      return;
    }
    if (code === 0) {
      process.stdout.write("[supervisor] Agenmotor terminó normalmente.\n");
      process.exitCode = 0;
      return;
    }
    process.stderr.write(`[supervisor] Runtime finalizó inesperadamente (code=${code}, signal=${signal || "none"}).\n`);
    if (restartCount >= maxRestarts) {
      process.stderr.write(`[supervisor] Límite de ${maxRestarts} reinicios alcanzado; se detiene para evitar un bucle sobre SQLite.\n`);
      process.exitCode = 1;
      return;
    }
    restartCount += 1;
    process.stderr.write(`[supervisor] Reinicio controlado ${restartCount}/${maxRestarts} en ${restartDelayMs}ms. No se inicia otro hijo hasta confirmar la salida del anterior.\n`);
    setTimeout(launch, restartDelayMs).unref?.();
  });
}

if (!Number.isSafeInteger(maxRestarts) || maxRestarts < 0 || maxRestarts > 10) {
  throw new Error("TERRACKIA_MAX_RUNTIME_RESTARTS debe ser un entero entre 0 y 10.");
}
if (!Number.isSafeInteger(restartDelayMs) || restartDelayMs < 1000 || restartDelayMs > 120000) {
  throw new Error("TERRACKIA_RUNTIME_RESTART_DELAY_MS debe estar entre 1000 y 120000.");
}

launch();
