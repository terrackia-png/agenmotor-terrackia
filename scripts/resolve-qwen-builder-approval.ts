import { loadConfig, resolvePath } from "../src/config.js";
import { createDatabase } from "../src/state/database.js";
import { SqliteBuilderQueue } from "../src/builder/sqlite-builder-queue.js";

async function main() {
  const [decision, taskId, ...noteParts] = process.argv.slice(2);
  if (!["approve", "reject", "resume"].includes(decision) || !taskId) {
    throw new Error(
      "Usage: pnpm exec tsx scripts/resolve-qwen-builder-approval.ts <approve|reject|resume> <taskId> [notes]",
    );
  }

  const config = loadConfig();
  if (!config) throw new Error("Agenmotor config not found.");
  const db = createDatabase(resolvePath(config.dbPath));
  try {
    const queue = new SqliteBuilderQueue(db.raw);
    const notes = noteParts.join(" ").slice(0, 500);
    if (decision === "approve") {
      queue.approveTask(taskId, notes);
    } else if (decision === "reject") {
      queue.rejectTask(taskId, notes || "Human approval rejected");
    } else {
      queue.resumeInterruptedTask(taskId, notes || "Remote Kaggle Qwen endpoint verified");
    }

    const task = db.raw.prepare(
      "SELECT id, status, execution_scope FROM task_graph WHERE id = ?",
    ).get(taskId);
    const checkpoint = queue.getCheckpoint(taskId);
    console.log(JSON.stringify({ decision, task, checkpoint }, null, 2));
  } finally {
    db.close();
  }
}

main().catch((error) => {
  console.error("QWEN APPROVAL RESOLUTION FAILED:", error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
