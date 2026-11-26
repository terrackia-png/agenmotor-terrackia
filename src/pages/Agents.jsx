import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Bot, Plus, Play, Pause, Pencil, Trash2, Loader2, Clock, Copy, Sparkles } from "lucide-react";
import AgentForm from "@/components/AgentForm";
import { useToast } from "@/components/ui/use-toast";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

const scheduleLabels = { hourly: "Cada hora", daily: "Diario", weekly: "Semanal" };
const typeLabels = {
  research: "Investigación", business_discovery: "Negocios", product_lab: "Productos",
  monetization: "Monetización", monitoring: "Monitoreo",
};
const typeColors = {
  research: "bg-blue-100 text-blue-700", business_discovery: "bg-purple-100 text-purple-700",
  product_lab: "bg-indigo-100 text-indigo-700", monetization: "bg-green-100 text-green-700",
  monitoring: "bg-cyan-100 text-cyan-700",
};

export default function Agents() {
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState(null);
  const [saving, setSaving] = useState(false);
  const [runningId, setRunningId] = useState(null);
  const [proposing, setProposing] = useState(false);
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const res = await base44.entities.Agent.filter({}, { sort: "-created_date", limit: 50 });
      setAgents(res.items || []);
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  const openCreate = () => {
    setEditing(null);
    setFormOpen(true);
  };
  const openEdit = (agent) => {
    setEditing(agent);
    setFormOpen(true);
  };
  const clone = (agent) => {
    setEditing({ ...agent, id: null, name: `Copia de ${agent.name}` });
    setFormOpen(true);
  };

  const save = async (data) => {
    setSaving(true);
    try {
      if (editing && editing.id) {
        await base44.entities.Agent.update(editing.id, data);
        toast({ title: "Agente actualizado" });
      } else {
        await base44.entities.Agent.create(data);
        toast({ title: "Agente creado" });
      }
      setFormOpen(false);
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setSaving(false);
  };

  const toggle = async (agent) => {
    try {
      await base44.entities.Agent.update(agent.id, {
        status: agent.status === "active" ? "paused" : "active",
      });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const remove = async (agent) => {
    if (!window.confirm(`¿Eliminar el agente "${agent.name}"?`)) return;
    try {
      await base44.entities.Agent.delete(agent.id);
      toast({ title: "Agente eliminado" });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const run = async (agent) => {
    setRunningId(agent.id);
    try {
      const fnName = agent.agent_type === "business_discovery" ? "discoverOpportunities"
        : agent.agent_type === "product_lab" ? "developProduct"
        : agent.agent_type === "monetization" ? "planMonetization"
        : "runAgent";
      const res = await base44.functions.invoke(fnName, { agent_id: agent.id });
      const data = res.data;
      if (data.status === "success") {
        const count = data.findings || data.opportunities || data.products || data.strategies || 0;
        toast({ title: "Ejecución completada", description: `${count} resultados generados` });
      } else {
        toast({ title: "Ejecución con error", description: data.error, variant: "destructive" });
      }
      load();
    } catch (e) {
      toast({ title: "Error", description: e.response?.data?.error || e.message, variant: "destructive" });
    }
    setRunningId(null);
  };

  const propose = async () => {
    setProposing(true);
    try {
      const res = await base44.functions.invoke("proposeAgents", {});
      toast({ title: "Agentes propuestos", description: `${res.data.proposed} enviados a aprobación` });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.response?.data?.error || e.message, variant: "destructive" });
    }
    setProposing(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Agentes</h1>
          <p className="text-muted-foreground mt-1">Crea y gestiona agentes autónomos de investigación.</p>
        </div>
        <div className="flex gap-2">
          <Button onClick={propose} disabled={proposing} variant="outline">
            {proposing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
            Proponer agentes
          </Button>
          <Button onClick={openCreate} className="bg-brand hover:bg-brand/90 text-white">
            <Plus className="w-4 h-4 mr-2" /> Nuevo agente
          </Button>
        </div>
      </div>

      {loading ? (
        <div className="py-20 text-center">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" />
        </div>
      ) : agents.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <Bot className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
            <p className="text-muted-foreground">No hay agentes todavía. Crea el primero para empezar a monitorear.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {agents.map((agent) => (
            <Card key={agent.id} className="border-border/60 shadow-sm">
              <CardContent className="p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-3 min-w-0">
                    <div
                      className={cn(
                        "w-10 h-10 rounded-xl flex items-center justify-center shrink-0",
                        agent.status === "active" ? "bg-brand/10 text-brand" : "bg-muted text-muted-foreground"
                      )}
                    >
                      <Bot className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-semibold truncate flex items-center gap-2">
                        {agent.name}
                        {agent.proposed && (
                          <span className="inline-flex items-center rounded-md bg-amber-100 text-amber-700 px-1.5 py-0.5 text-xs font-semibold">
                            Propuesto
                          </span>
                        )}
                      </h3>
                      <p className="text-sm text-muted-foreground line-clamp-2">{agent.topic}</p>
                    </div>
                  </div>
                  <div className="flex flex-col items-end gap-1 shrink-0">
                    {agent.agent_type && (
                      <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold", typeColors[agent.agent_type] || "bg-muted")}>
                        {typeLabels[agent.agent_type] || agent.agent_type}
                      </span>
                    )}
                    <Badge variant={agent.status === "active" ? "default" : "secondary"}>
                      {agent.status === "active" ? "Activo" : "Pausado"}
                    </Badge>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5" /> {scheduleLabels[agent.schedule] || agent.schedule}
                  </span>
                  <span>Últ. ejecución: {agent.last_run ? timeAgo(agent.last_run) : "—"}</span>
                  <span>Máx. {agent.max_findings_per_run} hallazgos</span>
                </div>

                <div className="flex items-center gap-2 pt-1 border-t">
                  <Button
                    size="sm"
                    onClick={() => run(agent)}
                    disabled={runningId === agent.id || agent.proposed}
                    className="bg-brand hover:bg-brand/90 text-white h-8"
                  >
                    {runningId === agent.id ? (
                      <Loader2 className="w-3.5 h-3.5 mr-1.5 animate-spin" />
                    ) : (
                      <Play className="w-3.5 h-3.5 mr-1.5" />
                    )}
                    Ejecutar
                  </Button>
                  <Button size="sm" variant="outline" onClick={() => toggle(agent)} className="h-8">
                    {agent.status === "active" ? (
                      <><Pause className="w-3.5 h-3.5 mr-1.5" /> Pausar</>
                    ) : (
                      <><Play className="w-3.5 h-3.5 mr-1.5" /> Activar</>
                    )}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => clone(agent)} className="h-8" title="Duplicar agente">
                    <Copy className="w-3.5 h-3.5" />
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => openEdit(agent)} className="h-8">
                    <Pencil className="w-3.5 h-3.5" />
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => remove(agent)} className="h-8 text-destructive hover:text-destructive">
                    <Trash2 className="w-3.5 h-3.5" />
                  </Button>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <AgentForm
        open={formOpen}
        onClose={() => setFormOpen(false)}
        onSave={save}
        agent={editing}
        saving={saving}
      />
    </div>
  );
}