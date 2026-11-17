import { useEffect, useMemo, useState } from "react";
import {
  Activity, ArrowUp, Blocks, Check, ChevronDown, CircleAlert, Clock3,
  Code2, FolderKanban, Gauge, Hammer, LayoutDashboard, LoaderCircle,
  LockKeyhole, Plus, Settings2, ShieldCheck, Sparkles, TerminalSquare,
  X,
} from "lucide-react";

const initialHealth = { qwen: false, agenmotor: false, mode: "Comprobando servicios locales" };

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "content-type": "application/json", ...(options.headers || {}) },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "No se pudo completar la solicitud");
  return payload;
}

function StatusDot({ active }) {
  return <span className={`status-dot ${active ? "online" : ""}`} />;
}

function App() {
  const [health, setHealth] = useState(initialHealth);
  const [prompt, setPrompt] = useState("");
  const [project, setProject] = useState("TERRACKIA");
  const [missions, setMissions] = useState([]);
  const [selected, setSelected] = useState(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [tab, setTab] = useState("constructor");

  async function refreshHealth() {
    try { setHealth(await api("/api/health")); }
    catch { setHealth(initialHealth); }
  }

  useEffect(() => {
    refreshHealth();
    const timer = setInterval(refreshHealth, 5000);
    return () => clearInterval(timer);
  }, []);

  useEffect(() => {
    const timer = setInterval(async () => {
      const active = missions.filter((m) => ["awaiting_approval", "pending", "running"].includes(m.status));
      if (!active.length) return;
      const updates = await Promise.all(active.map(async (m) => {
        try { return { id: m.id, ...(await api(`/api/missions/${encodeURIComponent(m.id)}`)) }; }
        catch { return null; }
      }));
      setMissions((current) => current.map((m) => {
        const update = updates.find((u) => u?.id === m.id);
        return update ? { ...m, ...update } : m;
      }));
    }, 4000);
    return () => clearInterval(timer);
  }, [missions]);

  const pending = useMemo(() => missions.filter((m) => m.status === "awaiting_approval"), [missions]);

  async function createMission() {
    if (!prompt.trim() || busy) return;
    setBusy(true); setNotice("");
    try {
      const result = await api("/api/missions", {
        method: "POST",
        body: JSON.stringify({ title: prompt.trim().split("\n")[0].slice(0, 100), prompt: prompt.trim(), project }),
      });
      const mission = { ...result, createdAt: new Date().toISOString() };
      setMissions((current) => [mission, ...current]);
      setSelected(mission.id);
      setPrompt("");
      setNotice("Misión creada. La ejecución local_write espera tu aprobación.");
    } catch (error) { setNotice(error.message); }
    finally { setBusy(false); }
  }

  async function decide(id, decision) {
    setBusy(true); setNotice("");
    try {
      const result = await api(`/api/missions/${encodeURIComponent(id)}/${decision}`, { method: "POST", body: "{}" });
      setMissions((current) => current.map((m) => m.id === id ? { ...m, status: result.status || (decision === "approve" ? "pending" : "rejected") } : m));
      setNotice(decision === "approve" ? "Aprobación enviada a Agenmotor." : "Misión rechazada.");
    } catch (error) { setNotice(error.message); }
    finally { setBusy(false); }
  }

  const activeMission = missions.find((m) => m.id === selected);

  return <div className="app-shell">
    <aside className="sidebar">
      <div className="brand"><div className="brand-mark"><Blocks size={21} /></div><div><b>QWEN</b><span>CONSTRUCTOR</span></div></div>
      <div className="workspace-switch"><span className="workspace-icon">T</span><div><small>WORKSPACE</small><strong>Terrackia Lab</strong></div><ChevronDown size={15}/></div>
      <div className="nav-label">CONSTRUCTOR</div>
      <button className={tab === "constructor" ? "nav-item active" : "nav-item"} onClick={() => setTab("constructor")}><Hammer size={17}/> Constructor</button>
      <button className={tab === "projects" ? "nav-item active" : "nav-item"} onClick={() => setTab("projects")}><FolderKanban size={17}/> Proyectos <span className="nav-count">1</span></button>
      <button className={tab === "activity" ? "nav-item active" : "nav-item"} onClick={() => setTab("activity")}><Activity size={17}/> Actividad</button>
      <div className="nav-label second">SISTEMA</div>
      <button className={tab === "runtime" ? "nav-item active" : "nav-item"} onClick={() => setTab("runtime")}><Gauge size={17}/> Runtime local</button>
      <button className={tab === "settings" ? "nav-item active" : "nav-item"} onClick={() => setTab("settings")}><Settings2 size={17}/> Configuración</button>
      <div className="sidebar-bottom">
        <div className="local-card"><div className="local-card-head"><ShieldCheck size={16}/><b>Modo local protegido</b></div><p>Sin servicios cloud. Las escrituras requieren aprobación humana.</p><div className="local-foot"><StatusDot active={health.qwen && health.agenmotor}/>{health.qwen && health.agenmotor ? "Servicios conectados" : "Esperando servicios"}</div></div>
        <div className="profile"><div className="avatar">Q</div><div><b>Qwen local</b><small>Constructor autónomo</small></div><span className="profile-menu">···</span></div>
      </div>
    </aside>

    <main className="main">
      <header className="topbar"><div className="breadcrumbs">Terrackia Lab <span>/</span> <b>{tab === "constructor" ? "Constructor" : tab[0].toUpperCase() + tab.slice(1)}</b></div><div className="top-actions"><span className="runtime-pill"><StatusDot active={health.qwen}/> Qwen local</span><span className="runtime-pill"><StatusDot active={health.agenmotor}/> Agenmotor</span><div className="top-avatar">V</div></div></header>

      {tab === "constructor" && <section className="content">
        <div className="page-heading"><div><div className="eyebrow"><Sparkles size={14}/> ENTORNO DE CONSTRUCCIÓN</div><h1>¿Qué construimos hoy?</h1><p>Describí el cambio o la funcionalidad. Qwen planifica y construye dentro del workspace autorizado.</p></div><button className="project-select" onClick={() => setProject(project === "TERRACKIA" ? "Nuevo proyecto" : "TERRACKIA")}><span className="project-dot"/> {project} <ChevronDown size={15}/></button></div>
        <div className="composer">
          <div className="composer-top"><span className="composer-icon"><Code2 size={18}/></span><div><b>Nueva misión de construcción</b><small>Qwen3-Coder · ejecución local · workspace aislado</small></div><span className="scope-tag"><LockKeyhole size={12}/> LOCAL WRITE</span></div>
          <textarea value={prompt} onChange={(e) => setPrompt(e.target.value)} placeholder="Ej.: Construí una pantalla de gestión de proyectos para TERRACKIA, con listado, estados y filtros. Conservá el diseño actual y agregá pruebas..." rows={5}/>
          <div className="composer-bottom"><div className="composer-hints"><span><TerminalSquare size={13}/> Archivos y código</span><span><ShieldCheck size={13}/> Aprobación requerida</span></div><button className="submit-btn" onClick={createMission} disabled={!prompt.trim() || busy}>{busy ? <LoaderCircle className="spin" size={16}/> : <ArrowUp size={17}/>} Crear misión</button></div>
        </div>

        <div className="section-row"><div><h2>Actividad reciente</h2><p>Misiones enviadas al runtime local</p></div><button className="text-button" onClick={() => setTab("activity")}>Ver actividad <span>→</span></button></div>
        {notice && <div className="notice"><CircleAlert size={16}/>{notice}<button onClick={() => setNotice("")}><X size={14}/></button></div>}
        {missions.length === 0 ? <div className="empty-state"><div className="empty-icon"><Hammer size={22}/></div><b>Tu espacio de construcción está listo</b><p>Creá tu primera misión para que Qwen trabaje sobre el proyecto seleccionado.</p></div> : <div className="mission-list">{missions.slice(0,5).map((m) => <MissionRow key={m.id} mission={m} selected={selected === m.id} onSelect={() => setSelected(m.id)}/>)}</div>}
        {activeMission && <MissionDetail mission={activeMission} busy={busy} onApprove={() => decide(activeMission.id, "approve")} onReject={() => decide(activeMission.id, "reject")}/>}
      </section>}

      {tab === "projects" && <section className="content"><div className="page-heading"><div><div className="eyebrow"><FolderKanban size={14}/> WORKSPACES</div><h1>Proyectos</h1><p>Los proyectos que Qwen puede construir y mantener.</p></div></div><div className="project-card"><div className="project-card-icon">T</div><div><b>TERRACKIA</b><p>Producto principal · workspace local</p><small>Constructor: Qwen · Asesor interno: TERRY</small></div><span className="project-status">Activo</span></div><div className="empty-state compact"><p>La creación de nuevos workspaces se habilitará después de validar el aislamiento de rutas y permisos.</p></div></section>}

      {tab === "activity" && <section className="content"><div className="page-heading"><div><div className="eyebrow"><Activity size={14}/> HISTORIAL</div><h1>Actividad</h1><p>Seguimiento de las misiones iniciadas desde este constructor.</p></div></div>{missions.length ? <div className="mission-list">{missions.map((m) => <MissionRow key={m.id} mission={m} selected={selected === m.id} onSelect={() => {setSelected(m.id);setTab("constructor");}}/>)}</div> : <div className="empty-state"><Clock3 size={24}/><b>Sin actividad todavía</b><p>Las misiones aparecerán acá cuando envíes la primera.</p></div>}</section>}

      {tab === "runtime" && <section className="content"><div className="page-heading"><div><div className="eyebrow"><Gauge size={14}/> ESTADO DEL SISTEMA</div><h1>Runtime local</h1><p>Conexiones verificadas desde el equipo donde corre Qwen Constructor.</p></div><button className="outline-btn" onClick={refreshHealth}>Actualizar estado</button></div><div className="runtime-grid"><RuntimeCard title="Qwen · llama.cpp" active={health.qwen} detail="http://127.0.0.1:8080/health" /><RuntimeCard title="Agenmotor · Terry Bridge" active={health.agenmotor} detail="http://127.0.0.1:8788/health" /></div><div className="security-note"><ShieldCheck size={19}/><div><b>Protecciones activas</b><p>El constructor no tiene permisos para pagos, publicaciones ni operaciones externas. Las misiones local_write requieren aprobación humana de un solo uso.</p></div></div></section>}

      {tab === "settings" && <section className="content"><div className="page-heading"><div><div className="eyebrow"><Settings2 size={14}/> PREFERENCIAS</div><h1>Configuración</h1><p>Parámetros de conexión del constructor independiente.</p></div></div><div className="settings-card"><div><b>Modelo de construcción</b><p>Qwen3-Coder-30B-A3B-Instruct-Q4_K_M.gguf</p></div><span className="read-only">Solo lectura</span></div><div className="settings-card"><div><b>Endpoint local</b><p>http://127.0.0.1:8080/v1</p></div><span className="read-only">Loopback</span></div><div className="settings-card"><div><b>Workspace</b><p>agenmotor-terrackia · rama de trabajo aislada</p></div><span className="read-only">Protegido</span></div></section>}
    </main>
  </div>;
}

function MissionRow({ mission, selected, onSelect }) {
  const status = mission.status || "awaiting_approval";
  const labels = { awaiting_approval: "Requiere aprobación", pending: "En cola", running: "Construyendo", blocked: "Bloqueada", completed: "Completada", failed: "Fallida", rejected: "Rechazada" };
  return <button className={`mission-row ${selected ? "selected" : ""}`} onClick={onSelect}><div className="mission-file"><Code2 size={17}/></div><div className="mission-copy"><b>{mission.title || "Nueva misión"}</b><small>{mission.project || "TERRACKIA"} · {mission.id?.slice(0,8) || "local"}</small></div><span className={`mission-status ${status}`}>{labels[status] || status}</span><ChevronDown size={15} className="row-chevron"/></button>;
}

function MissionDetail({ mission, busy, onApprove, onReject }) {
  const resultText = mission.result == null ? "" : typeof mission.result === "string" ? mission.result : JSON.stringify(mission.result, null, 2);
  return <div className="detail-panel"><div className="detail-head"><div><small>DETALLE DE MISIÓN</small><b>{mission.title}</b></div><span className="scope-tag"><LockKeyhole size={12}/> LOCAL WRITE</span></div><p>{mission.prompt || mission.description || "Misión enviada al runtime local."}</p>{mission.status === "awaiting_approval" && <div className="approval-actions"><span><ShieldCheck size={15}/> Tu autorización es necesaria antes de ejecutar.</span><div><button className="reject-btn" onClick={onReject} disabled={busy}>Rechazar</button><button className="approve-btn" onClick={onApprove} disabled={busy}><Check size={15}/> Aprobar y ejecutar</button></div></div>}{mission.status === "blocked" && <div className="notice"><CircleAlert size={16}/> La tarea quedó bloqueada y requiere revisión. No se reanudará automáticamente.</div>}{resultText && <div className="mission-result"><b>Resultado del runtime</b><pre>{resultText}</pre></div>}</div>;
}

function RuntimeCard({ title, active, detail }) {
  return <div className="runtime-card"><div className="runtime-card-icon"><Activity size={19}/></div><div><b>{title}</b><p>{detail}</p></div><span className={`connection ${active ? "connected" : ""}`}><StatusDot active={active}/>{active ? "Conectado" : "Sin conexión"}</span></div>;
}

export default App;
