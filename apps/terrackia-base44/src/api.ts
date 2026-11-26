export type TaskStatus = "pending" | "in_progress" | "done" | "failed";
export type ExecutionScope = "local_analysis" | "local_read" | "local_write" | "external" | "financial";
export interface Task {
  id: string; title: string; description: string; status: TaskStatus;
  priority: "low" | "medium" | "high"; executionScope?: ExecutionScope; createdAt: string;
  agenmotorTaskId?: string; result?: string; error?: string;
}
export interface Approval {
  id: string; taskId: string; status: "pending" | "approved" | "rejected" | "completed" | "failed";
  createdAt: string; description: string;
}
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, {
    ...init, headers: { "content-type": "application/json", ...init?.headers }
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
  return body as T;
}
export const api = {
  health: () => request<{ status: string; assistant: string; agentConfigured: boolean; gateway: { coreAvailable: boolean; runtimeConnected: boolean; ledgerPersistence: string; livePaymentsEnabled: boolean } }>("/api/health"),
  tasks: () => request<{ tasks: Task[] }>("/api/tasks"),
  createTask: (title: string, description: string, priority: Task["priority"], executionScope: ExecutionScope) =>
    request<{ task: Task }>("/api/tasks", { method: "POST", body: JSON.stringify({ title, description, priority, executionScope }) }),
  requestRun: (taskId: string) =>
    request<{ approval: Approval; autoQueued?: boolean }>("/api/agent-runs", { method: "POST", body: JSON.stringify({ taskId }) }),
  approvals: () => request<{ approvals: Approval[] }>("/api/approvals"),
  decide: (id: string, decision: "approve" | "reject") =>
    request<{ approval: Approval }>(`/api/approvals/${encodeURIComponent(id)}/${decision}`, { method: "POST" })
};