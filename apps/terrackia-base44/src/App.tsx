import { FormEvent, useEffect, useState } from "react";
import { api, Approval, Task, ExecutionScope } from "./api";

export default function App() {
  const [tasks, setTasks] = useState<Task[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [health, setHealth] = useState("Comprobando núcleo local…");
  const [agentConfigured, setAgentConfigured] = useState(false);
  const [gateway, setGateway] = useState({ coreAvailable: false, runtimeConnected: false, ledgerPersistence: "unavailable", livePaymentsEnabled: false });
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [priority, setPriority] = useState<Task["priority"]>("medium");
  const [executionScope, setExecutionScope] = useState<ExecutionScope>("local_analysis");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  async function refresh() {
    try {
      const [h, t, a] = await Promise.all([api.health(), api.tasks(), api.approvals()]);
      setHealth("Puente local operativo"); setAgentConfigured(h.agentConfigured); setGateway(h.gateway);
      setTasks(t.tasks); setApprovals(a.approvals); setError("");
    } catch (e) { setHealth("Puente local desconectado"); setError((e as Error).message); }
  }
  useEffect(() => {
    void refresh();
    const timer = setInterval(() => { void refresh(); }, 3000);
    return () => clearInterval(timer);
  }, []);

  async function createTask(e: FormEvent) {
    e.preventDefault(); if (!title.trim()) return;
    setBusy(true);
    try { await api.createTask(title.trim(), description.trim(), priority, executionScope); setTitle(""); setDescription(""); await refresh(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function requestRun(task: Task) {
    setBusy(true);
    try { await api.requestRun(task.id); await refresh(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  async function decide(id: string, decision: "approve" | "reject") {
    setBusy(true);
    try { await api.decide(id, decision); await refresh(); }
    catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }

  return <main className="shell">
    <header><div><p className="eyebrow">TERRACKIA · TERRY</p><h1>Centro de control de Terrackia</h1><p className="muted">Terry asesora y gestiona aprobaciones. Qwen es el constructor; Agenmotor coordina los agentes y workers.</p></div>
      <div className="status"><span className={health.includes("operativo") ? "dot good" : "dot"} />{health}</div></header>
    {error && <div className="error" role="alert">{error}</div>}
    <section className="metrics"><article><span>Tareas registradas</span><strong>{tasks.length}</strong></article><article><span>Aprobaciones pendientes</span><strong>{approvals.filter(a => a.status === "pending").length}</strong></article><article><span>Conexión Agenmotor</span><strong>{agentConfigured ? "Conectada" : "Pendiente"}</strong></article><article><span>Gateway</span><strong>{gateway.coreAvailable ? (gateway.runtimeConnected ? "Conectado" : "Núcleo disponible") : "No conectado"}</strong></article></section>
    <section className="panel"><h2>Nueva tarea</h2><form onSubmit={createTask} className="task-form">
      <label>Título<input value={title} onChange={e => setTitle(e.target.value)} required maxLength={180} placeholder="Objetivo concreto" /></label>
      <label>Descripción<textarea value={description} onChange={e => setDescription(e.target.value)} maxLength={2000} rows={2} /></label>
      <label>Prioridad<select value={priority} onChange={e => setPriority(e.target.value as Task["priority"])}><option value="low">Baja</option><option value="medium">Media</option><option value="high">Alta</option></select></label>
      <label>Alcance de ejecución<select value={executionScope} onChange={e => setExecutionScope(e.target.value as ExecutionScope)}><option value="local_analysis">Análisis local automático</option><option value="local_read">Lectura local automática</option><option value="local_write">Escritura local · requiere aprobación</option><option value="external">Acción externa · requiere aprobación</option><option value="financial">Financiero · requiere aprobación</option></select></label>
      <p className="muted">Terry es el asesor y puente de aprobación, no el constructor. Qwen realiza las tareas de construcción local autorizadas. Toda escritura local, acción externa o financiera requiere aprobación humana explícita.</p>
      <button disabled={busy || !title.trim()}>Crear tarea</button>
    </form></section>
    <section className="panel"><div className="section-head"><h2>Tareas</h2><button className="secondary" onClick={() => void refresh()}>Actualizar</button></div>
      {tasks.length === 0 ? <p className="muted">Todavía no hay tareas.</p> : <div className="task-list">{tasks.map(t => <article className="task" key={t.id}><div><strong>{t.title}</strong><p>{t.description || "Sin descripción"}</p><small>{t.status} · prioridad {t.priority} · {t.executionScope === "local_analysis" || t.executionScope === "local_read" ? "local automático" : "aprobación requerida"}</small>{t.result && <p className="task-result">{t.result}</p>}</div><button disabled={busy || !agentConfigured || t.status === "done" || t.status === "in_progress"} onClick={() => void requestRun(t)}>{t.executionScope === "local_analysis" || t.executionScope === "local_read" ? "Ejecutar análisis/lectura" : "Solicitar aprobación"}</button></article>)}</div>}
      {!agentConfigured && <p className="notice">El puente funciona, pero la URL del endpoint de ejecución de Agenmotor todavía no está configurada. Las solicitudes no se ejecutarán hasta conectarlo.</p>}
    </section>
    <section className="panel"><h2>Aprobaciones humanas</h2>{approvals.filter(a => a.status === "pending").length === 0 ? <p className="muted">No hay aprobaciones pendientes.</p> : approvals.filter(a => a.status === "pending").map(a => <article className="task" key={a.id}><div><strong>{a.description}</strong><small>Solicitud {a.id}</small></div><div className="actions"><button disabled={busy} onClick={() => void decide(a.id, "approve")}>Aprobar</button><button className="danger" disabled={busy} onClick={() => void decide(a.id, "reject")}>Rechazar</button></div></article>)}</section>
    <footer>{gateway.coreAvailable ? `Gateway: núcleo disponible · ledger ${gateway.ledgerPersistence} · pagos reales ${gateway.livePaymentsEnabled ? "habilitados" : "desactivados"}.` : "Gateway: núcleo detectado en el repositorio, todavía no conectado al runtime de esta interfaz."} Las acciones financieras externas no se ejecutan desde este panel.</footer>
  </main>;
}