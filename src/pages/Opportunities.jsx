import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Rocket, Loader2, Check, X, ExternalLink, TrendingUp, Lightbulb } from "lucide-react";
import ScoreBar from "@/components/ScoreBar";
import { useToast } from "@/components/ui/use-toast";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

const priorityStyles = {
  high: "bg-red-100 text-red-700 border-red-200",
  medium: "bg-amber-100 text-amber-700 border-amber-200",
  low: "bg-blue-100 text-blue-700 border-blue-200",
};
const costLabels = { low: "Bajo", medium: "Medio", high: "Alto" };
const riskLabels = { low: "Bajo", medium: "Medio", high: "Alto" };

export default function Opportunities() {
  const [opportunities, setOpportunities] = useState([]);
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [actingId, setActingId] = useState(null);
  const [priorityFilter, setPriorityFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const query = {};
      if (priorityFilter !== "all") query.priority = priorityFilter;
      if (statusFilter !== "all") query.status = statusFilter;
      if (search.trim()) query.title = { $regex: search.trim(), $options: "i" };

      const [ores, ares] = await Promise.all([
        base44.entities.Opportunity.filter(query, { sort: "-overall_score", limit: 50 }),
        base44.entities.Agent.filter({ agent_type: "business_discovery" }, { limit: 10, fields: ["name"] }),
      ]);
      setOpportunities(ores.items || []);
      setAgents(ares.items || []);
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setLoading(false);
  };

  useEffect(() => {
    const t = setTimeout(load, search ? 350 : 0);
    return () => clearTimeout(t);
  }, [priorityFilter, statusFilter, search]);

  const runDiscovery = async () => {
    if (agents.length === 0) {
      toast({ title: "Sin agente", description: "Crea un agente de tipo business_discovery primero", variant: "destructive" });
      return;
    }
    setRunning(true);
    try {
      const res = await base44.functions.invoke("discoverOpportunities", { agent_id: agents[0].id });
      const data = res.data;
      if (data.status === "success") {
        toast({ title: "Descubrimiento completado", description: `${data.opportunities} oportunidades generadas` });
      } else {
        toast({ title: "Error", description: data.error, variant: "destructive" });
      }
      load();
    } catch (e) {
      toast({ title: "Error", description: e.response?.data?.error || e.message, variant: "destructive" });
    }
    setRunning(false);
  };

  const setDecision = async (opp, status) => {
    setActingId(opp.id);
    try {
      await base44.entities.Opportunity.update(opp.id, { status });
      toast({ title: status === "approved" ? "Oportunidad aprobada" : "Oportunidad rechazada" });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setActingId(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Oportunidades de negocio</h1>
          <p className="text-muted-foreground mt-1">Negocios digitales descubiertos y priorizados por los agentes.</p>
        </div>
        <Button onClick={runDiscovery} disabled={running} className="bg-brand hover:bg-brand/90 text-white">
          {running ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Rocket className="w-4 h-4 mr-2" />}
          Descubrir oportunidades
        </Button>
      </div>

      <div className="flex flex-col sm:flex-row gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar oportunidades..." />
        </div>
        <Select value={priorityFilter} onValueChange={setPriorityFilter}>
          <SelectTrigger className="sm:w-40"><SelectValue placeholder="Prioridad" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toda prioridad</SelectItem>
            <SelectItem value="high">Alta</SelectItem>
            <SelectItem value="medium">Media</SelectItem>
            <SelectItem value="low">Baja</SelectItem>
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="sm:w-40"><SelectValue placeholder="Estado" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todo estado</SelectItem>
            <SelectItem value="discovered">Descubierta</SelectItem>
            <SelectItem value="approved">Aprobada</SelectItem>
            <SelectItem value="rejected">Rechazada</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="py-20 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" /></div>
      ) : opportunities.length === 0 ? (
        <Card><CardContent className="py-16 text-center">
          <Lightbulb className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
          <p className="text-muted-foreground">No hay oportunidades todavía. Ejecuta un agente de descubrimiento para comenzar.</p>
        </CardContent></Card>
      ) : (
        <div className="space-y-4">
          {opportunities.map((o) => (
            <Card key={o.id} className="border-border/60 shadow-sm">
              <CardContent className="p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 mb-1">
                      <span className={cn("inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold", priorityStyles[o.priority])}>
                        {o.priority}
                      </span>
                      <span className="text-xs text-muted-foreground">{o.agent_name}</span>
                      {o.consulted_at && <span className="text-xs text-muted-foreground">{timeAgo(o.consulted_at)}</span>}
                    </div>
                    <h3 className="font-semibold">{o.title}</h3>
                    <p className="text-sm text-muted-foreground mt-1 leading-relaxed">{o.description}</p>
                  </div>
                  <div className="text-center shrink-0">
                    <div className="text-2xl font-bold text-brand">{Math.round(o.overall_score || 0)}</div>
                    <div className="text-xs text-muted-foreground">puntaje</div>
                  </div>
                </div>

                <div className="grid sm:grid-cols-2 gap-x-6 gap-y-2 pt-2 border-t">
                  <ScoreBar label="Ingresos recurrentes" value={o.recurring_revenue_potential || 0} max={10} />
                  <ScoreBar label="Automatización" value={o.automation_level || 0} max={10} />
                  <ScoreBar label="Independencia de clientes" value={o.customer_dependency || 0} max={10} invert />
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    <span>Costo inicial: <strong>{costLabels[o.startup_cost]}</strong></span>
                    <span>Mantenimiento: <strong>{costLabels[o.maintenance_cost]}</strong></span>
                    <span>Competencia: <strong>{o.competition_level}</strong></span>
                    <span>Riesgo legal: <strong>{riskLabels[o.legal_risk]}</strong></span>
                    <span>Riesgo fiscal: <strong>{riskLabels[o.tax_risk]}</strong></span>
                  </div>
                </div>

                {o.business_model && (
                  <div className="flex items-center gap-2 text-sm">
                    <TrendingUp className="w-4 h-4 text-brand" />
                    <span className="font-medium">{o.business_model}</span>
                    {o.development_time && <span className="text-muted-foreground">· {o.development_time}</span>}
                  </div>
                )}

                {o.differentiation && (
                  <p className="text-sm text-muted-foreground/80 italic pl-3 border-l-2 border-border">{o.differentiation}</p>
                )}

                {o.source_urls && (
                  <a href={o.source_urls.split(",")[0].trim()} target="_blank" rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-brand hover:underline">
                    <ExternalLink className="w-3 h-3" /> Ver fuente
                  </a>
                )}

                {o.status === "discovered" && (
                  <div className="flex items-center gap-2 pt-2 border-t">
                    <Button size="sm" className="h-8 bg-brand hover:bg-brand/90 text-white" disabled={actingId === o.id}
                      onClick={() => setDecision(o, "approved")}>
                      <Check className="w-3.5 h-3.5 mr-1.5" /> Aprobar
                    </Button>
                    <Button size="sm" variant="outline" className="h-8 text-destructive" disabled={actingId === o.id}
                      onClick={() => setDecision(o, "rejected")}>
                      <X className="w-3.5 h-3.5 mr-1.5" /> Rechazar
                    </Button>
                  </div>
                )}
                {o.status !== "discovered" && (
                  <div className="pt-2 border-t">
                    <Badge variant={o.status === "approved" ? "default" : "secondary"}>
                      {o.status === "approved" ? "Aprobada" : "Rechazada"}
                    </Badge>
                  </div>
                )}
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}