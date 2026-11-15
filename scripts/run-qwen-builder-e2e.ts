import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { ulid } from "ulid";
import { createDatabase } from "../src/state/database.js";
import { QwenBuilderExecutor } from "../src/builder/qwen-builder-executor.js";
import { QwenBuilderService } from "../src/builder/qwen-builder-service.js";
import { SqliteBuilderQueue } from "../src/builder/sqlite-builder-queue.js";

async function main() {
  if (process.env.TERRACKIA_LOCAL_ONLY !== "true") {
    throw new Error("Set TERRACKIA_LOCAL_ONLY=true; cloud inference is forbidden.");
  }
  if (process.env.QWEN_BASE_URL && !process.env.QWEN_BASE_URL.startsWith("http://127.0.0.1:")) {
    throw new Error("QWEN_BASE_URL must point to loopback.");
  }
  const healthUrl = (process.env.QWEN_BASE_URL || "http://127.0.0.1:8080/v1").replace(/\/v1\/?$/, "") + "/health";
  const health = await fetch(healthUrl);
  if (!health.ok) throw new Error(`Local Qwen health check failed: HTTP ${health.status}`);

  // Use a disposable, isolated SQLite database: the E2E must not require or
  // modify the user's existing Agenmotor profile or production database.
  const tempDbDir = fs.mkdtempSync(path.join(os.tmpdir(), "terrackia-qwen-e2e-"));
  const dbPath = path.join(tempDbDir, "e2e.sqlite");
  const db = createDatabase(dbPath);
  const missionId = `qwen-e2e-goal-${ulid()}`;
  const taskId = `qwen-e2e-task-${ulid()}`;
  const artifactRelative = path.join("qwen-e2e-artifacts", `constructor-proof-${Date.now()}.md`).replace(/\\/g, "/");
  const artifactAbsolute = path.resolve(process.cwd(), artifactRelative);
  const now = new Date().toISOString();

  try {
    db.raw.prepare(`
      INSERT INTO goals (id, title, description, status, created_at)
      VALUES (?, ?, ?, 'active', ?)
    `).run(missionId, "Qwen constructor E2E", "Real local end-to-end proof of the Qwen Terrackia constructor", now);

    db.raw.prepare(`
      INSERT INTO task_graph
        (id, goal_id, title, description, status, execution_scope, dependencies, priority, retry_count, created_at)
      VALUES (?, ?, ?, ?, 'pending', 'local_write', '[]', 100, 0, ?)
    `).run(
      taskId, missionId, "Create and verify a real local artifact",
      [
        "Create a Markdown proof artifact at " + artifactRelative + ".",
        "Include the exact task ID " + taskId + " and a short explanation that Qwen3-Coder created this file during a local E2E test.",
        "Write the file, read it back, and run the allowlisted command: ls " + artifactRelative + ".",
        "Do not modify any other files.",
      ].join("\n"),
      now,
    );

    const queue = new SqliteBuilderQueue(db.raw, taskId);
    const builder = new QwenBuilderService(
      queue,
      new QwenBuilderExecutor({ db: db.raw }),
      {
        workspace: process.cwd(),
        instructionFile: process.env.TERRACKIA_QWEN_BUILDER_INSTRUCTION_FILE || "INSTRUCCION_QWEN_BUILDER.md",
        localOnly: true,
        maxIterationsPerTask: 3,
      },
    );
    await builder.initialize();
    await builder.runUntilIdle();

    const task = db.raw.prepare("SELECT status, result FROM task_graph WHERE id = ?").get(taskId) as {status:string;result:string|null}|undefined;
    const checkpoint = db.raw.prepare("SELECT status, checkpoint_json FROM qwen_builder_checkpoints WHERE task_id = ?").get(taskId) as {status:string;checkpoint_json:string}|undefined;
    if (task?.status !== "completed") {
      throw new Error(`E2E FAILED: task status is ${task?.status ?? "missing"}; checkpoint=${checkpoint?.status ?? "missing"}`);
    }
    if (checkpoint?.status !== "completed") throw new Error("E2E FAILED: checkpoint is not completed.");
    if (!fs.existsSync(artifactAbsolute)) throw new Error("E2E FAILED: Qwen artifact does not exist on disk.");
    const artifact = fs.readFileSync(artifactAbsolute, "utf8");
    if (!artifact.includes(taskId)) throw new Error("E2E FAILED: artifact does not contain the exact task ID.");
    // The canonical task graph stores TaskResult at the outer level.
    // Qwen's structured result (including independent verification) is in TaskResult.output.
    const taskResult = JSON.parse(task.result || "{}") as {
      success?: boolean;
      output?: string;
    };
    if (taskResult.success !== true || typeof taskResult.output !== "string") {
      throw new Error("E2E FAILED: canonical task result is missing or unsuccessful.");
    }
    const parsed = JSON.parse(taskResult.output) as {
      verification?: { passed?: boolean; details?: string };
    };
    const savedCheckpoint = JSON.parse(checkpoint.checkpoint_json) as {
      verification?: { passed?: boolean; details?: string };
    };
    if (parsed.verification?.passed !== true) {
      throw new Error("E2E FAILED: independent verification was not recorded in the task result.");
    }
    if (savedCheckpoint.verification?.passed !== true) {
      throw new Error("E2E FAILED: independent verification was not recorded in the checkpoint.");
    }

    console.log(JSON.stringify({
      result: "PASS",
      modelEndpoint: healthUrl,
      database: dbPath,
      missionId,
      taskId,
      taskStatus: task.status,
      checkpointStatus: checkpoint.status,
      artifact: artifactAbsolute,
      artifactBytes: Buffer.byteLength(artifact, "utf8"),
      verification: parsed.verification,
    }, null, 2));
  } finally {
    db.close();
    fs.rmSync(tempDbDir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error("QWEN BUILDER E2E FAILED:", error instanceof Error ? error.stack : String(error));
  process.exitCode = 1;
});
