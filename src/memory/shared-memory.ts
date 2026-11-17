/**
 * Shared project memory backed by Supabase PostgREST.
 *
 * The service-role key must stay in the runtime environment and must never
 * be exposed to browser/client code, logs, prompts, or repository files.
 * Local SQLite remains the source of truth when this adapter is not configured.
 */

export type SharedMemoryKind =
  | "fact"
  | "decision"
  | "procedure"
  | "task"
  | "artifact"
  | "summary"
  | "observation";

export interface SharedMemoryRecord {
  id: string;
  projectId: string;
  agentId: string;
  kind: SharedMemoryKind;
  key: string;
  content: string;
  source: string;
  confidence: number;
  metadata: Record<string, unknown>;
  createdAt: string;
  expiresAt: string | null;
}

export interface SharedMemoryWrite {
  projectId: string;
  agentId: string;
  kind: SharedMemoryKind;
  key: string;
  content: string;
  source: string;
  confidence?: number;
  metadata?: Record<string, unknown>;
  expiresAt?: string | null;
}

export interface SharedMemoryStore {
  write(record: SharedMemoryWrite): Promise<SharedMemoryRecord>;
  search(projectId: string, query: string, limit?: number): Promise<SharedMemoryRecord[]>;
  deleteExpired(projectId: string): Promise<number>;
}

type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;

interface SupabaseMemoryOptions {
  url: string;
  serviceRoleKey: string;
  fetcher?: FetchLike;
}

interface SupabaseMemoryRow {
  id: string;
  project_id: string;
  agent_id: string;
  kind: SharedMemoryKind;
  memory_key: string;
  content: string;
  source: string;
  confidence: number;
  metadata: Record<string, unknown> | null;
  created_at: string;
  expires_at: string | null;
}

const MEMORY_KINDS = new Set<SharedMemoryKind>([
  "fact", "decision", "procedure", "task", "artifact", "summary", "observation",
]);

export function createSupabaseSharedMemoryStore(options: SupabaseMemoryOptions): SharedMemoryStore {
  const baseUrl = options.url.replace(/\/+$/, "");
  const fetcher = options.fetcher ?? fetch;

  if (!baseUrl || !options.serviceRoleKey) {
    throw new Error("Shared memory requires a Supabase URL and service-role key");
  }
  const parsedUrl = new URL(baseUrl);
  if (parsedUrl.protocol !== "https:" && parsedUrl.hostname !== "localhost" && parsedUrl.hostname !== "127.0.0.1") {
    throw new Error("Shared memory endpoint must use HTTPS");
  }

  const request = async (path: string, init: RequestInit = {}): Promise<Response> => {
    const response = await fetcher(`${baseUrl}/rest/v1/${path}`, {
      ...init,
      headers: {
        apikey: options.serviceRoleKey,
        Authorization: `Bearer ${options.serviceRoleKey}`,
        "Content-Type": "application/json",
        ...init.headers,
      },
    });
    if (!response.ok) {
      // Never include response bodies: providers may echo submitted data.
      throw new Error(`Shared memory request failed (HTTP ${response.status})`);
    }
    return response;
  };

  return {
    async write(input) {
      validateWrite(input);
      const response = await request("agent_memory?on_conflict=project_id,memory_key", {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=representation" },
        body: JSON.stringify({
          project_id: input.projectId,
          agent_id: input.agentId,
          kind: input.kind,
          memory_key: input.key,
          content: input.content,
          source: input.source,
          confidence: input.confidence ?? 1,
          metadata: input.metadata ?? {},
          expires_at: input.expiresAt ?? null,
        }),
      });
      const rows = await response.json() as SupabaseMemoryRow[];
      if (!Array.isArray(rows) || !rows[0]) {
        throw new Error("Shared memory write returned no record");
      }
      return fromRow(rows[0]);
    },

    async search(projectId, query, limit = 20) {
      if (!projectId.trim()) throw new Error("projectId is required");
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new Error("Shared memory limit must be between 1 and 100");
      }
      const response = await request("rpc/search_agent_memory", {
        method: "POST",
        body: JSON.stringify({
          p_project_id: projectId,
          p_query: query.slice(0, 500),
          p_limit: limit,
        }),
      });
      const rows = await response.json() as SupabaseMemoryRow[];
      if (!Array.isArray(rows)) throw new Error("Shared memory search returned an invalid response");
      return rows.map(fromRow);
    },

    async deleteExpired(projectId) {
      if (!projectId.trim()) throw new Error("projectId is required");
      const response = await request(
        `agent_memory?project_id=eq.${encodeURIComponent(projectId)}&expires_at=not.is.null&expires_at=lt.${encodeURIComponent(new Date().toISOString())}`,
        { method: "DELETE", headers: { Prefer: "return=representation" } },
      );
      const rows = await response.json() as unknown[];
      return Array.isArray(rows) ? rows.length : 0;
    },
  };
}

function validateWrite(input: SharedMemoryWrite): void {
  if (!input.projectId.trim() || !input.agentId.trim() || !input.key.trim() || !input.source.trim()) {
    throw new Error("projectId, agentId, key, and source are required");
  }
  if (!MEMORY_KINDS.has(input.kind)) throw new Error("Unsupported shared memory kind");
  if (!input.content.trim()) throw new Error("Shared memory content cannot be empty");
  if (input.content.length > 50_000) throw new Error("Shared memory content exceeds 50000 characters");
  const confidence = input.confidence ?? 1;
  if (!Number.isFinite(confidence) || confidence < 0 || confidence > 1) {
    throw new Error("Shared memory confidence must be between 0 and 1");
  }
}

function fromRow(row: SupabaseMemoryRow): SharedMemoryRecord {
  return {
    id: row.id,
    projectId: row.project_id,
    agentId: row.agent_id,
    kind: row.kind,
    key: row.memory_key,
    content: row.content,
    source: row.source,
    confidence: row.confidence,
    metadata: row.metadata ?? {},
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}
