import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Bot, Search, FileText, Activity, Rocket, Loader2, ArrowRight } from "lucide-react";
import StatCard from "@/components/StatCard";
import SeverityBadge from "@/components/SeverityBadge";
import { useToast } from "@/components/ui/use-toast";
import { timeAgo } from "@/lib/format";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";

export default function Dashboard() {
  const [stats, setStats] = useState({ agents: 0, findings: 0, reports: 0, executions: 0 });
  const [recentFindings, setRecentFindings] = useState([]);
  const [recentExecs, setRecentExecs] = useState([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const [agents, findings, reports, execs, rf, re] = await Promise.all([
        base44.entities.Agent.count({ status: "active" }),
        base44.entities.Finding.count({}),
        base44.entities.Report.count({}),
        base44.entities.ExecutionLog.count({}),
        base44.entities.Finding.filter(
          {},
          { sort: "-created_date", limit: 5, fields: ["title", "summary", "severity", "agent_name", "created_date"] }
        ),
        base44.entities.ExecutionLog.filter(
          {},
          { sort: "-started_at", limit: 5, fields: ["agent_name", "status", "findings_generated", "started_at", "triggered_by"] }
        ),
      ]);
      setStats({ agents, findings, reports, executions: execs });
      setRecentFindings(rf.items || []);
      setRecentExecs(re.items || []);
    } catch (e) {
      toast({ title: "Error al cargar", description: e.message, variant: "destructive" });
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  const runAll = async () => {
    setRunning(true);
    try {
      const res = await base44.functions.invoke("runAllAgents", {});
      const data = res.data;
      toast({ title: "Ejecución completada", description: `${data.total} agentes procesados` });
      load();
    } catch (e) {
      toast({ title: "Error de ejecución", description: e.response?.data?.error || e.message, variant: "destructive" });
    }
    setRunning(false);
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Panel de control</h1>
          <p className="text-muted-foreground mt-1">
            Fábrica autónoma de agentes de investigación y monitoreo.
          </p>
        </div>
        <Button onClick={runAll} disabled={running} className="bg-brand hover:bg-brand/90 text-white">
          {running ? (
            <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Ejecutando...</>
          ) : (
            <><Rocket className="w-4 h-4 mr-2" /> Ejecutar todos los agentes</>
          )}
        </Button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={Bot} label="Agentes activos" value={loading ? "—" : stats.agents} />
        <StatCard icon={Search} label="Hallazgos" value={loading ? "—" : stats.findings} />
        <StatCard icon={FileText} label="Reportes" value={loading ? "—" : stats.reports} />
        <StatCard icon={Activity} label="Ejecuciones" value={loading ? "—" : stats.executions} />
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <CardTitle className="text-base">Hallazgos recientes</CardTitle>
            <Link to="/findings" className="text-sm text-brand hover:underline flex items-center gap-1">
              Ver todos <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </CardHeader>
          <CardContent className="space-y-1">
            {recentFindings.length === 0 ? (
              <p className="text-sm text-muted-foreground py-8 text-center">
                Sin hallazgos todavía. Ejecuta un agente para comenzar.
              </p>
            ) : (
              recentFindings.map((f) => (
                <div key={f.id} className="flex items-start gap-3 py-2.5 border-b last:border-0">
                  <SeverityBadge severity={f.severity} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{f.title}</p>
                    <p className="text-xs text-muted-foreground truncate">
                      {f.agent_name} · {timeAgo(f.created_date)}
                    </p>
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <CardTitle className="text-base">Ejecuciones recientes</CardTitle>
            <Link to="/executions" className="text-sm text-brand hover:underline flex items-center gap-1">
              Ver todas <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </CardHeader>
          <CardContent className="space-y-1">
            {recentExecs.length === 0 ? (
              <p className="text-sm text-muted-foreground py-8 text-center">Sin ejecuciones registradas.</p>
            ) : (
              recentExecs.map((e) => (
                <div key={e.id} className="flex items-center justify-between py-2.5 border-b last:border-0">
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">{e.agent_name}</p>
                    <p className="text-xs text-muted-foreground">{timeAgo(e.started_at)}</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-xs text-muted-foreground">{e.findings_generated} hallazgos</span>
                    <span
                      className={cn(
                        "w-2 h-2 rounded-full",
                        e.status === "success" ? "bg-green-500" : e.status === "error" ? "bg-red-500" : "bg-amber-500"
                      )}
                    />
                  </div>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}