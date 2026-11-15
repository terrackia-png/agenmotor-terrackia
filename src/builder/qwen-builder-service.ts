import fs from "node:fs/promises";
import path from "node:path";

export type BuilderTaskStatus =
  | "queued"
  | "running"
  | "awaiting_approval"
  | "completed"
  | "failed"
  | "interrupted";

export interface BuilderTask {
  id: string;
  missionId: string;
  title: string;
  status: BuilderTaskStatus;
  attempts: number;
  payload?: string;
}

export interface BuilderCheckpoint {
  missionId: string;
  taskId: string;
  status: BuilderTaskStatus;
  iteration: number;
  lastAction?: string;
  lastObservation?: string;
  verification?: {
    passed: boolean;
    details: string;
  };
  updatedAt: string;
}

export interface BuilderQueue {
  recoverInterrupted(): Promise<void>;
  nextTask(): Promise<BuilderTask | null>;
  saveCheckpoint(checkpoint: BuilderCheckpoint): Promise<void>;
  completeTask(taskId: string, result: string): Promise<void>;
  failTask(taskId: string, error: string): Promise<void>;
  interruptTask(taskId: string): Promise<void>;
}

export interface BuilderExecutor {
  execute(input: {
    instruction: string;
    task: BuilderTask;
    checkpoint?: BuilderCheckpoint;
  }): Promise<{
    observation: string;
    verificationPassed: boolean;
    verificationDetails: string;
    awaitingApproval?: boolean;
  }>;
}

export interface QwenBuilderConfig {
  workspace: string;
  instructionFile?: string;
  localOnly: boolean;
  maxIterationsPerTask: number;
}

export class QwenBuilderService {
  private running = false;
  private awaitingApproval = false;
  private instruction = "";

  constructor(
    private readonly queue: BuilderQueue,
    private readonly executor: BuilderExecutor,
    private readonly config: QwenBuilderConfig,
  ) {}

  private get instructionPath(): string {
    return path.resolve(
      this.config.workspace,
      this.config.instructionFile ?? "INSTRUCCION_QWEN_BUILDER.md",
    );
  }

  async initialize(): Promise<void> {
    if (!this.config.localOnly || process.env.TERRACKIA_LOCAL_ONLY === "false") {
      throw new Error("Qwen Builder requires TERRACKIA_LOCAL_ONLY=true");
    }
    this.instruction = await fs.readFile(this.instructionPath, "utf8");
    if (!this.instruction.trim()) {
      throw new Error("Builder instruction is empty");
    }
    await this.queue.recoverInterrupted();
  }

  async runOnce(): Promise<boolean> {
    if (this.running) {
      throw new Error("Builder already running");
    }
    this.running = true;
    this.awaitingApproval = false;
    try {
      const task = await this.queue.nextTask();
      if (!task) return false;

      const checkpoint: BuilderCheckpoint = {
        missionId: task.missionId,
        taskId: task.id,
        status: "running",
        iteration: 0,
        updatedAt: new Date().toISOString(),
      };
      await this.queue.saveCheckpoint(checkpoint);

      try {
        for (let iteration = 1; iteration <= this.config.maxIterationsPerTask; iteration++) {
          checkpoint.iteration = iteration;
          const result = await this.executor.execute({
            instruction: this.instruction,
            task,
            checkpoint,
          });
          checkpoint.lastObservation = result.observation;
          checkpoint.updatedAt = new Date().toISOString();

          if (result.awaitingApproval) {
            checkpoint.status = "awaiting_approval";
            checkpoint.verification = {
              passed: false,
              details: result.verificationDetails,
            };
            await this.queue.saveCheckpoint(checkpoint);
            this.awaitingApproval = true;
            return true;
          }

          checkpoint.verification = {
            passed: result.verificationPassed,
            details: result.verificationDetails,
          };

          if (result.verificationPassed) {
            checkpoint.status = "completed";
            await this.queue.saveCheckpoint(checkpoint);
            await this.queue.completeTask(
              task.id,
              JSON.stringify({
                observation: result.observation,
                verification: checkpoint.verification,
                iteration,
                completedAt: checkpoint.updatedAt,
              }),
            );
            return true;
          }

          checkpoint.lastAction = "Verification failed; retry required";
          await this.queue.saveCheckpoint(checkpoint);
        }
        throw new Error("Maximum builder iterations exceeded");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        checkpoint.status = "failed";
        checkpoint.lastObservation = message;
        checkpoint.updatedAt = new Date().toISOString();
        await this.queue.saveCheckpoint(checkpoint);
        await this.queue.failTask(task.id, message);
        throw error;
      }
    } finally {
      this.running = false;
    }
  }

  async runUntilIdle(): Promise<void> {
    for (;;) {
      const processed = await this.runOnce();
      if (!processed || this.awaitingApproval) break;
    }
  }

  async stop(): Promise<void> {
    if (!this.running) return;
    // The active tool call is not forcibly cancelled. The current task
    // will finish its iteration and persist its checkpoint safely.
    await Promise.resolve();
  }
}
