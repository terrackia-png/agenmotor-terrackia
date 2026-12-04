import Database from "better-sqlite3";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QwenBuilderExecutor } from "../../builder/qwen-builder-executor.js";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("Qwen builder remote-only boundary", () => {
  it("requires the authenticated Kaggle HTTPS endpoint and never requires local-only mode", () => {
    const db = new Database(":memory:");
    vi.stubEnv("TERRACKIA_LOCAL_ONLY", "false");
    vi.stubEnv("QWEN_REMOTE_BASE_URL", "");
    vi.stubEnv("QWEN_REMOTE_API_KEY", "test-secret");
    try {
      expect(() => new QwenBuilderExecutor({ db })).toThrow(
        "QWEN_REMOTE_BASE_URL is required for the Kaggle Qwen constructor.",
      );
    } finally {
      db.close();
    }
  });

  it("rejects a local inference URL even when the local-only flag is enabled", () => {
    const db = new Database(":memory:");
    vi.stubEnv("TERRACKIA_LOCAL_ONLY", "true");
    vi.stubEnv("QWEN_REMOTE_BASE_URL", "http://127.0.0.1:8080/v1");
    vi.stubEnv("QWEN_REMOTE_API_KEY", "test-secret");
    try {
      expect(() => new QwenBuilderExecutor({ db })).toThrow(
        "QWEN_REMOTE_BASE_URL must be a public HTTPS hostname without credentials, query, or nonstandard port; local inference is forbidden.",
      );
    } finally {
      db.close();
    }
  });
});
