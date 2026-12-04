import type { AutomatonDatabase } from "../types.js";
import { insertWakeEvent } from "../state/database.js";

export type PerceptionSource = "audio" | "vision";

export interface PerceptionContext {
  source: PerceptionSource;
  text: string;
  capturedAt: string;
  metadata?: Record<string, string>;
}

const MAX_CONTEXT_CHARS = 6_000;
const LATEST_CONTEXT_KEY = "terry_perception_latest";
const LEGACY_CONTEXT_KEY = "jarvis_perception_latest";
const PERCEPTION_WAKE_SOURCE = "terry_perception";

/**
 * Persist a compact sensory summary and wake the local runtime.
 * Raw audio/images are never stored in SQLite; only the bounded text summary is.
 * The latest-summary slot intentionally coalesces bursts to avoid queueing stale frames.
 */
export function queuePerception(
  db: AutomatonDatabase,
  source: PerceptionSource,
  text: string,
  metadata: Record<string, string> = {},
): PerceptionContext {
  const normalized = text.trim();
  if (!normalized) throw new Error("PERCEPTION_EMPTY_CONTEXT");
  if (normalized.length > MAX_CONTEXT_CHARS) {
    throw new Error("PERCEPTION_CONTEXT_TOO_LARGE");
  }

  const context: PerceptionContext = {
    source,
    text: normalized,
    capturedAt: new Date().toISOString(),
    metadata: Object.fromEntries(
      Object.entries(metadata).filter(([key, value]) =>
        /^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(key) && typeof value === "string",
      ).map(([key, value]) => [key, value.slice(0, 120)] as const),
    ),
  };

  db.runTransaction(() => {
    // Coalesce queued frames/audio chunks as well as their wake notifications.
    db.raw.prepare(
      "UPDATE wake_events SET consumed_at = datetime('now') WHERE source IN ('terry_perception', 'jarvis_perception') AND consumed_at IS NULL",
    ).run();
    db.setKV(LATEST_CONTEXT_KEY, JSON.stringify(context));
    insertWakeEvent(db.raw, PERCEPTION_WAKE_SOURCE, `${source} perception ready`, {
      source,
      capturedAt: context.capturedAt,
    });
  });
  return context;
}

/** Consume the latest coalesced sensory context exactly once. */
export function consumePerceptionContext(db: AutomatonDatabase): PerceptionContext | undefined {
  const raw = db.deleteKVReturning(LATEST_CONTEXT_KEY) ?? db.deleteKVReturning(LEGACY_CONTEXT_KEY);
  if (!raw) return undefined;
  db.raw.prepare(
    "UPDATE wake_events SET consumed_at = datetime('now') WHERE source IN ('terry_perception', 'jarvis_perception') AND consumed_at IS NULL",
  ).run();

  try {
    const parsed = JSON.parse(raw) as Partial<PerceptionContext>;
    if ((parsed.source !== "audio" && parsed.source !== "vision")
      || typeof parsed.text !== "string" || !parsed.text.trim()
      || typeof parsed.capturedAt !== "string") return undefined;
    const metadata = parsed.metadata && typeof parsed.metadata === "object"
      ? Object.fromEntries(
        Object.entries(parsed.metadata).filter(([key, value]) =>
          /^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/.test(key) && typeof value === "string",
        ).map(([key, value]) => [key, String(value).slice(0, 120)] as const),
      )
      : {};
    return {
      source: parsed.source,
      text: parsed.text.slice(0, MAX_CONTEXT_CHARS),
      capturedAt: parsed.capturedAt,
      metadata,
    };
  } catch {
    return undefined;
  }
}
