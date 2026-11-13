"use strict";
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const logFile = process.env.AGENMOTOR_BOOTSTRAP_LOG ||
  path.join(process.env.LOCALAPPDATA || process.cwd(), "Terrackia", "logs", "Agenmotor-bootstrap.log");
function write(kind, value) {
  try {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    const detail = value instanceof Error ? (value.stack || value.message) : String(value);
    fs.appendFileSync(logFile, new Date().toISOString() + " [" + kind + "] " + detail + "\r\n", "utf8");
  } catch {}
}
process.on("uncaughtExceptionMonitor", (error) => write("uncaughtException", error));
process.on("warning", (warning) => write("warning", warning));
process.on("exit", (code) => write("exit", "code=" + code));
process.on("unhandledRejection", (reason) => {
  write("unhandledRejection", reason);
  setImmediate(() => { throw reason; });
});
const entry = path.resolve(__dirname, "..", "dist", "index.js");
if (!fs.existsSync(entry)) {
  write("startup", "No existe dist/index.js. Ejecutar pnpm run build.");
  process.exit(2);
}
process.argv = [process.execPath, entry, "--run"];
write("startup", "Importando " + entry + " con --run");
import(pathToFileURL(entry).href).catch((error) => {
  write("importFailure", error);
  process.exitCode = 1;
});
