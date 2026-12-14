import { afterEach, describe, expect, it } from "vitest";
import { consumePerceptionContext, queuePerception } from "../assistant/perception.js";
import { getUnconsumedWakeEvents } from "../state/database.js";
import { createTestDb } from "./mocks.js";

describe("Terry local perception bridge", () => {
  let db: ReturnType<typeof createTestDb> | undefined;

  afterEach(() => {
    db?.close();
    db = undefined;
  });

  it("queues a bounded audio summary and signals the runtime", () => {
    db = createTestDb();
    const context = queuePerception(db, "audio", "Turn left at the next street.", {
      language: "en",
      filename: "capture.wav",
    });

    expect(context.source).toBe("audio");
    expect(context.text).toBe("Turn left at the next street.");
    expect(getUnconsumedWakeEvents(db.raw)).toHaveLength(1);
    expect(getUnconsumedWakeEvents(db.raw)[0]).toMatchObject({
      source: "terry_perception",
      reason: "audio perception ready",
    });
    expect(consumePerceptionContext(db)).toMatchObject({
      source: "audio",
      text: "Turn left at the next street.",
    });
    expect(consumePerceptionContext(db)).toBeUndefined();
  });

  it("coalesces bursts to the newest visual summary without retaining image bytes", () => {
    db = createTestDb();
    queuePerception(db, "vision", "A person is standing near a doorway.");
    queuePerception(db, "vision", "The doorway is now open.");

    expect(getUnconsumedWakeEvents(db.raw)).toHaveLength(1);
    expect(consumePerceptionContext(db)?.text).toBe("The doorway is now open.");
    expect(getUnconsumedWakeEvents(db.raw)).toHaveLength(0);
    expect(db.getKV("terry_perception_latest")).toBeUndefined();
  });

  it("rejects empty or oversized sensory summaries", () => {
    db = createTestDb();
    expect(() => queuePerception(db!, "audio", "  ")).toThrow("PERCEPTION_EMPTY_CONTEXT");
    expect(() => queuePerception(db!, "vision", "x".repeat(6_001))).toThrow("PERCEPTION_CONTEXT_TOO_LARGE");
    expect(consumePerceptionContext(db)).toBeUndefined();
  });

  it("consumes a queued observation from the legacy storage key", () => {
    db = createTestDb();
    db.setKV("jarvis_perception_latest", JSON.stringify({
      source: "audio", text: "legacy audio context", capturedAt: new Date().toISOString(),
    }));
    db.raw.prepare("INSERT INTO wake_events (source, reason, payload, created_at) VALUES (?, ?, ?, datetime('now'))")
      .run("jarvis_perception", "legacy perception ready", "{}");
    expect(consumePerceptionContext(db)?.text).toBe("legacy audio context");
    expect(db.getKV("jarvis_perception_latest")).toBeUndefined();
    const wake = db.raw.prepare("SELECT consumed_at FROM wake_events WHERE source='jarvis_perception'").get() as {consumed_at:string|null};
    expect(wake.consumed_at).not.toBeNull();
  });

  it("drops malformed persisted perception context safely", () => {
    db = createTestDb();
    db.setKV("terry_perception_latest", JSON.stringify({ source: "camera", text: "bad" }));
    expect(consumePerceptionContext(db)).toBeUndefined();
  });
});
