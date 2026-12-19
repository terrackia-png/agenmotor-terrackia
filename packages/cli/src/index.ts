#!/usr/bin/env node
/**
 * Agenmotor CLI (formerly "Conway Automaton CLI")
 *
 * Creator-facing CLI for inspecting the local Agenmotor runtime.
 * Usage: agenmotor-cli <command> [args]  (the old CLI name still works as an alias)
 */

const args = process.argv.slice(2);
const command = args[0];

async function main(): Promise<void> {
  switch (command) {
    case "status":
      await import("./commands/status.js");
      break;
    case "logs":
      await import("./commands/logs.js");
      break;
    default:
      console.log(`
Agenmotor CLI - Creator Tools

Usage:
  agenmotor-cli status              Show Agenmotor status
  agenmotor-cli logs [--tail N]     View Agenmotor logs

  The legacy command name "automaton-cli" still works as an alias.
`);
  }
}

main().catch((err) => {
  console.error(`Error: ${err.message}`);
  process.exit(1);
});
