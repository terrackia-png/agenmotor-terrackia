import { afterEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createDatabase } from "../state/database.js";

let tempDir: string | undefined;

afterEach(() => {
  if (tempDir) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    tempDir = undefined;
  }
});

describe("SQLite native runtime lifecycle", () => {
  it("creates the current schema, persists a value, and closes cleanly", () => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "agenmotor-sqlite-lifecycle-"));
    const dbPath = path.join(tempDir, "state.db");
    const db = createDatabase(dbPath);

    try {
      db.setIdentity("runtime-lifecycle-smoke", "ok");
      expect(db.getIdentity("runtime-lifecycle-smoke")).toBe("ok");

      const schemaVersion = db.raw
        .prepare("SELECT MAX(version) AS version FROM schema_version")
        .get() as { version: number };
      expect(schemaVersion.version).toBeGreaterThanOrEqual(11);
    } finally {
      db.close();
      db.close(); // Public close is idempotent.
    }

    expect(fs.existsSync(dbPath)).toBe(true);
  });
});
