import type BetterSqlite3 from "better-sqlite3";
import { completeTask as completeGraphTask, failTask as failGraphTask } from "../orchestration/task-graph.js";
import type {
  BuilderCheckpoint,
  BuilderQueue,
  BuilderTask,
} from "./qwen-builder-service.js";

type DatabaseType = BetterSqlite3.Database;

interface TaskRow {
  id: string;
  goal_id: string;
  title: string;
  description: string;
  status: string;
  retry_count: number;
}

interface CheckpointRow {
  checkpoint_json: string;
}

export class SqliteBuilderQueue implements BuilderQueue {
  constructor(private readonly db: DatabaseType, private readonly onlyTaskId?: string) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS qwen_builder_checkpoints (
        task_id TEXT PRIMARY KEY,
        mission_id TEXT NOT NULL,
        status TEXT NOT NULL,
        iteration INTEGER NOT NULL DEFAULT 0,
        checkpoint_json TEXT NOT NULL,
        updated_at TEXT NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_qwen_builder_checkpoint_status
      ON qwen_builder_checkpoints(status, updated_at);
    `);
  }

  async recoverInterrupted(): Promise<void> {
    const interrupted = this.db.prepare(`
      SELECT task_id, mission_id, checkpoint_json
      FROM qwen_builder_checkpoints
      WHERE status = 'running'
    `).all() as Array<{
      task_id: string;
      mission_id: string;
      checkpoint_json: string;
    }>;

    const recover = this.db.transaction(() => {
      for (const row of interrupted) {
        const checkpoint = JSON.parse(row.checkpoint_json) as BuilderCheckpoint;
        checkpoint.status = "interrupted";
        checkpoint.lastObservation =
          "Proceso interrumpido por reinicio. Requiere revision antes de reanudar.";
        checkpoint.updatedAt = new Date().toISOString();

        this.db.prepare(`
          UPDATE qwen_builder_checkpoints
          SET status = 'interrupted',
              checkpoint_json = ?,
              updated_at = ?
          WHERE task_id = ?
        `).run(JSON.stringify(checkpoint), checkpoint.updatedAt, row.task_id);

        this.db.prepare(`
          UPDATE task_graph
          SET status = 'blocked'
          WHERE id = ? AND status = 'running'
        `).run(row.task_id);
      }
    });

    recover();
  }

  async nextTask(): Promise<BuilderTask | null> {
    const claim = this.db.transaction((): BuilderTask | null => {
      const row = this.db.prepare(`
        SELECT t.id, t.goal_id, t.title, t.description, t.status, t.retry_count
        FROM task_graph t
        INNER JOIN goals g ON g.id = t.goal_id
        WHERE t.status = 'pending'
          AND g.status = 'active'
          AND t.execution_scope = 'local_write'
          AND (? IS NULL OR t.id = ?)
          AND NOT EXISTS (
            SELECT 1
            FROM json_each(COALESCE(NULLIF(t.dependencies, ''), '[]')) dep
            LEFT JOIN task_graph d ON d.id = dep.value
            WHERE d.status IS NULL OR d.status != 'completed'
          )
        ORDER BY t.priority DESC, t.created_at ASC
        LIMIT 1
      `).get(this.onlyTaskId ?? null, this.onlyTaskId ?? null) as TaskRow | undefined;

      if (!row) return null;

      const now = new Date().toISOString();
      const changed = this.db.prepare(`
        UPDATE task_graph
        SET status = 'running',
            started_at = COALESCE(started_at, ?)
        WHERE id = ? AND status = 'pending'
      `).run(now, row.id);

      if (changed.changes !== 1) return null;

      return {
        id: row.id,
        missionId: row.goal_id,
        title: row.title,
        status: "running",
        attempts: row.retry_count ?? 0,
        payload: row.description,
      };
    });

    return claim();
  }

  async saveCheckpoint(checkpoint: BuilderCheckpoint): Promise<void> {
    this.db.prepare(`
      INSERT INTO qwen_builder_checkpoints
        (task_id, mission_id, status, iteration, checkpoint_json, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
      ON CONFLICT(task_id) DO UPDATE SET
        mission_id = excluded.mission_id,
        status = excluded.status,
        iteration = excluded.iteration,
        checkpoint_json = excluded.checkpoint_json,
        updated_at = excluded.updated_at
    `).run(
      checkpoint.taskId,
      checkpoint.missionId,
      checkpoint.status,
      checkpoint.iteration,
      JSON.stringify(checkpoint),
      checkpoint.updatedAt,
    );
  }

  async awaitApproval(checkpoint: BuilderCheckpoint): Promise<void> {
    const update = this.db.transaction(() => {
      const task = this.db.prepare(`
        UPDATE task_graph
        SET status = 'blocked',
            result = ?
        WHERE id = ? AND status = 'running'
      `).run(JSON.stringify({
        status: "awaiting_approval",
        reason: checkpoint.lastObservation ?? "Human approval required",
      }), checkpoint.taskId);

      if (task.changes !== 1) {
        throw new Error(`Builder cannot pause task ${checkpoint.taskId}: task is not running`);
      }

      this.db.prepare(`
        INSERT INTO qwen_builder_checkpoints
          (task_id, mission_id, status, iteration, checkpoint_json, updated_at)
        VALUES (?, ?, 'awaiting_approval', ?, ?, ?)
        ON CONFLICT(task_id) DO UPDATE SET
          status = 'awaiting_approval',
          iteration = excluded.iteration,
          checkpoint_json = excluded.checkpoint_json,
          updated_at = excluded.updated_at
      `).run(
        checkpoint.taskId,
        checkpoint.missionId,
        checkpoint.iteration,
        JSON.stringify(checkpoint),
        checkpoint.updatedAt,
      );
    });
    update();
  }

  async completeTask(taskId: string, resultJson: string): Promise<void> {
    const now = new Date().toISOString();
    const complete = this.db.transaction(() => {
      const task = this.db.prepare(
        "SELECT status FROM task_graph WHERE id = ?",
      ).get(taskId) as { status: string } | undefined;
      if (!task || task.status !== "running") {
        throw new Error(`Builder cannot complete task ${taskId}: task is not running`);
      }

      // Reuse the canonical task-graph transition so dependents are unblocked
      // and the parent goal status is refreshed exactly like worker completion.
      completeGraphTask(this.db, taskId, {
        success: true,
        output: resultJson,
        artifacts: [],
        costCents: 0,
        duration: 0,
      });

      this.db.prepare(`
        UPDATE qwen_builder_checkpoints
        SET status = 'completed', updated_at = ?
        WHERE task_id = ?
      `).run(now, taskId);
    });

    complete();
  }

  async failTask(taskId: string, error: string): Promise<void> {
    const now = new Date().toISOString();
    const fail = this.db.transaction(() => {
      const task = this.db.prepare(
        "SELECT status FROM task_graph WHERE id = ?",
      ).get(taskId) as { status: string } | undefined;
      if (!task || task.status !== "running") {
        throw new Error(`Builder cannot fail task ${taskId}: task is not running`);
      }

      // Keep failure propagation and goal lifecycle consistent with workers.
      failGraphTask(this.db, taskId, error, false);

      this.db.prepare(`
        UPDATE qwen_builder_checkpoints
        SET status = 'failed', updated_at = ?
        WHERE task_id = ?
      `).run(now, taskId);
    });

    fail();
  }

  async interruptTask(taskId: string): Promise<void> {
    const timestamp = new Date().toISOString();
    const update = this.db.transaction(() => {
      this.db.prepare(`
        UPDATE task_graph SET status = 'blocked'
        WHERE id = ? AND status = 'running'
      `).run(taskId);

      const row = this.db.prepare(`
        SELECT checkpoint_json FROM qwen_builder_checkpoints WHERE task_id = ?
      `).get(taskId) as CheckpointRow | undefined;
      if (row) {
        const checkpoint = JSON.parse(row.checkpoint_json) as BuilderCheckpoint;
        checkpoint.status = "interrupted";
        checkpoint.updatedAt = timestamp;
        this.db.prepare(`
          UPDATE qwen_builder_checkpoints
          SET status = 'interrupted', checkpoint_json = ?, updated_at = ?
          WHERE task_id = ?
        `).run(JSON.stringify(checkpoint), timestamp, taskId);
      }
    });

    update();
  }

  /** Explicit human approval is the only transition from a paused checkpoint back to the runnable queue. */
  approveTask(taskId: string, notes = ""): void {
    const now = new Date().toISOString();
    const approve = this.db.transaction(() => {
      const row = this.db.prepare(`
        SELECT checkpoint_json FROM qwen_builder_checkpoints
        WHERE task_id = ? AND status = 'awaiting_approval'
      `).get(taskId) as CheckpointRow | undefined;
      if (!row) throw new Error(`Task ${taskId} has no pending Qwen approval`);
      const task = this.db.prepare(`
        UPDATE task_graph SET status = 'pending', result = NULL
        WHERE id = ? AND status = 'blocked' AND execution_scope = 'local_write'
      `).run(taskId);
      if (task.changes !== 1) throw new Error(`Task ${taskId} is not a blocked Qwen local_write task`);
      const checkpoint = JSON.parse(row.checkpoint_json) as BuilderCheckpoint;
      checkpoint.status = "queued";
      checkpoint.lastObservation = [checkpoint.lastObservation, `Human approval granted${notes.trim() ? `: ${notes.trim().slice(0, 500)}` : ""}. Resume from the saved checkpoint.`].filter(Boolean).join("\n");
      checkpoint.updatedAt = now;
      this.db.prepare(`
        UPDATE qwen_builder_checkpoints
        SET status = 'queued', checkpoint_json = ?, updated_at = ?
        WHERE task_id = ?
      `).run(JSON.stringify(checkpoint), now, taskId);
    });
    approve();
  }

  /** Resume an interrupted task only after an operator confirms the remote model is healthy. */
  resumeInterruptedTask(taskId: string, notes = ""): void {
    const now = new Date().toISOString();
    const resume = this.db.transaction(() => {
      const row = this.db.prepare(`
        SELECT checkpoint_json FROM qwen_builder_checkpoints
        WHERE task_id = ? AND status = 'interrupted'
      `).get(taskId) as CheckpointRow | undefined;
      if (!row) throw new Error(`Task ${taskId} has no interrupted Qwen checkpoint`);

      const task = this.db.prepare(`
        UPDATE task_graph SET status = 'pending', result = NULL
        WHERE id = ? AND status = 'blocked' AND execution_scope = 'local_write'
      `).run(taskId);
      if (task.changes !== 1) throw new Error(`Task ${taskId} is not a blocked Qwen local_write task`);

      const checkpoint = JSON.parse(row.checkpoint_json) as BuilderCheckpoint;
      checkpoint.status = "queued";
      checkpoint.lastObservation = [
        checkpoint.lastObservation,
        `Operator resumed after checking Kaggle Qwen endpoint${notes.trim() ? `: ${notes.trim().slice(0, 500)}` : ""}. Continue from saved checkpoint.`,
      ].filter(Boolean).join("\n");
      checkpoint.updatedAt = now;
      this.db.prepare(`
        UPDATE qwen_builder_checkpoints
        SET status = 'queued', checkpoint_json = ?, updated_at = ?
        WHERE task_id = ?
      `).run(JSON.stringify(checkpoint), now, taskId);
    });
    resume();
  }

  /** A rejected approval is terminal and propagates through the canonical task graph. */
  rejectTask(taskId: string, reason = "Human approval rejected"): void {
    const now = new Date().toISOString();
    const reject = this.db.transaction(() => {
      const row = this.db.prepare(`
        SELECT checkpoint_json FROM qwen_builder_checkpoints
        WHERE task_id = ? AND status = 'awaiting_approval'
      `).get(taskId) as CheckpointRow | undefined;
      if (!row) throw new Error(`Task ${taskId} has no pending Qwen approval`);
      const checkpoint = JSON.parse(row.checkpoint_json) as BuilderCheckpoint;
      failGraphTask(this.db, taskId, reason, false);
      checkpoint.status = "failed";
      checkpoint.lastObservation = reason;
      checkpoint.updatedAt = now;
      this.db.prepare(`
        UPDATE qwen_builder_checkpoints
        SET status = 'failed', checkpoint_json = ?, updated_at = ?
        WHERE task_id = ?
      `).run(JSON.stringify(checkpoint), now, taskId);
    });
    reject();
  }

  getCheckpoint(taskId: string): BuilderCheckpoint | null {
    const row = this.db.prepare(`
      SELECT checkpoint_json
      FROM qwen_builder_checkpoints
      WHERE task_id = ?
    `).get(taskId) as CheckpointRow | undefined;

    return row ? (JSON.parse(row.checkpoint_json) as BuilderCheckpoint) : null;
  }
}
