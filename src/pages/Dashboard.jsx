import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Bot, Search, FileText, Activity, Rocket, Loader2, ArrowRight, Lightbulb, Package, ListTodo, DollarSign, ClipboardCheck, Sparkles, Copyright, Plug, Landmark, Wallet, PiggyBank } from "lucide-react";
import StatCard from "@/components/StatCard";
import SeverityBadge from "@/components/SeverityBadge";
import { useToast } from "@/components/ui/use-toast";
import { timeAgo } from "@/lib/format";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";

export default function Dashboard() {
  const [stats, setStats] = useState({
    agents: 0, findings: 0, reports: 0, executions: 0,
    opportunities: 0, products: 0, tasks: 0, revenue: 0, approvals: 0,
    ip: 0, integrations: 0, fiduciary: 0, finance: 0, budget: 0,
  });
  const [recentFindings, setRecentFindings] = useState([]);
  const [recentOpps, setRecentOpps] = useState([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [proposing, setProposing] = useState(false);
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const [agents, findings, reports, execs, opps, prods, tasks, rev, approvals, ip, integ, fid, fin, bud, rf, ro] = await Promise.all([
        base44.entities.Agent.count({ status: "active", proposed: { $ne: true } }),
        base44.entities.Finding.count({}),
        base44.entities.Report.count({}),
        base44.entities.ExecutionLog.count({}),
        base44.entities.Opportunity.count({}),
        base44.entities.Product.count({}),
        base44.entities.Task.count({ status: "pending" }),
        base44.entities.Revenue.count({ type: "confirmed" }),
        base44.entities.Approval.count({ status: "pending" }),
        base44.entities.IntellectualProperty.count({}),
        base44.entities.IntegrationReview.count({ status: "pending" }),
        base44.entities.FiduciaryPlan.count({}),
        base44.entities.FinancialRecord.count({}),
        base44.entities.BudgetControl.count({ status: "pending" }),
        base44.entities.Finding.filter({}, { sort: "-created_date", limit: 5, fields: ["title", "summary", "severity", "agent_name", "created_date"] }),
        base44.entities.Opportunity.filter({}, { sort: "-overall_score", limit: 5, fields: ["title", "overall_score", "priority", "agent_name", "created_date"] }),
      ]);
      setStats({ agents, findings, reports, executions: execs, opportunities: opps, products: prods, tasks, revenue: rev, approvals, ip, integrations: integ, fiduciary: fid, finance: fin, budget: bud });
      setRecentFindings(rf.items || []);
      setRecentOpps(ro.items || []);
    } catch (e) {
      toast({ title: "Error al cargar", description: e.message, variant: "destructive" });
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const runAll = async () => {
    setRunning(true);
    try {
      const res = await base44.functions.invoke("runAllAgents", {});
      toast({ title: "Ejecución completada", description: `${res.data.total} agentes procesados` });
      load();
    } catch (e) {
      toast({ title: "Error de ejecución", description: e.response?.data?.error || e.message, variant: "destructive" });
    }
    setRunning(false);
  };

  const propose = async () => {
    setProposing(true);
    try {
      const res = await base44.functions.invoke("proposeAgents", {});
      toast({ title: "Agentes propuestos", description: `${res.data.proposed} nuevos agentes enviados a aprobación` });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.response?.data?.error || e.message, variant: "destructive" });
    }
    setProposing(false);
  };

  const priorityStyles = {
    high: "bg-red-100 text-red-700", medium: "bg-amber-100 text-amber-700", low: "bg-blue-100 text-blue-700",
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Centro de operaciones</h1>
          <p className="text-muted-foreground mt-1">
            Terry coordina la fábrica de agentes, los negocios digitales y la operación de Terrackia.
          </p>
        </div>
        <div className="flex gap-2">
          <Button onClick={propose} disabled={proposing} variant="outline">
            {proposing ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Sparkles className="w-4 h-4 mr-2" />}
            Proponer agentes
          </Button>
          <Button onClick={runAll} disabled={running} className="bg-brand hover:bg-brand/90 text-white">
            {running ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Rocket className="w-4 h-4 mr-2" />}
            Ejecutar todos
          </Button>
        </div>
      </div>

      {stats.approvals > 0 && (
        <Link to="/approvals" className="block">
          <Card className="border-amber-300/60 bg-amber-50 hover:bg-amber-100/80 transition-colors">
            <CardContent className="p-4 flex items-center gap-3">
              <ClipboardCheck className="w-5 h-5 text-amber-600" />
              <span className="font-medium text-amber-800">{stats.approvals} aprobaciones pendientes requieren tu atención</span>
              <ArrowRight className="w-4 h-4 text-amber-600 ml-auto" />
            </CardContent>
          </Card>
        </Link>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={Bot} label="Agentes activos" value={loading ? "—" : stats.agents} />
        <StatCard icon={Lightbulb} label="Oportunidades" value={loading ? "—" : stats.opportunities} />
        <StatCard icon={Package} label="Productos" value={loading ? "—" : stats.products} />
        <StatCard icon={ListTodo} label="Tareas pendientes" value={loading ? "—" : stats.tasks} />
        <StatCard icon={Search} label="Hallazgos" value={loading ? "—" : stats.findings} />
        <StatCard icon={DollarSign} label="Ingresos confirmados" value={loading ? "—" : stats.revenue} />
        <StatCard icon={ClipboardCheck} label="Aprobaciones" value={loading ? "—" : stats.approvals} />
        <StatCard icon={Activity} label="Ejecuciones" value={loading ? "—" : stats.executions} />
      </div>

      <div>
        <h2 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider mb-3">Gobernanza y Confidencialidad</h2>
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
          <StatCard icon={Copyright} label="Propiedad Intelectual" value={loading ? "—" : stats.ip} />
          <StatCard icon={Plug} label="Integraciones pendientes" value={loading ? "—" : stats.integrations} />
          <StatCard icon={Landmark} label="Planes fiduciarios" value={loading ? "—" : stats.fiduciary} />
          <StatCard icon={Wallet} label="Registros financieros" value={loading ? "—" : stats.finance} />
          <StatCard icon={PiggyBank} label="Presupuesto pendiente" value={loading ? "—" : stats.budget} />
        </div>
      </div>

      <div className="grid lg:grid-cols-2 gap-6">
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <CardTitle className="text-base">Oportunidades priorizadas</CardTitle>
            <Link to="/opportunities" className="text-sm text-brand hover:underline flex items-center gap-1">
              Ver todas <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </CardHeader>
          <CardContent className="space-y-1">
            {recentOpps.length === 0 ? (
              <p className="text-sm text-muted-foreground py-8 text-center">Sin oportunidades todavía.</p>
            ) : (
              recentOpps.map((o) => (
                <div key={o.id} className="flex items-center gap-3 py-2.5 border-b last:border-0">
                  <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold", priorityStyles[o.priority])}>
                    {o.priority}
                  </span>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{o.title}</p>
                    <p className="text-xs text-muted-foreground truncate">{o.agent_name} · {timeAgo(o.created_date)}</p>
                  </div>
                  <span className="text-sm font-bold text-brand shrink-0">{Math.round(o.overall_score || 0)}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0 pb-3">
            <CardTitle className="text-base">Hallazgos recientes</CardTitle>
            <Link to="/findings" className="text-sm text-brand hover:underline flex items-center gap-1">
              Ver todos <ArrowRight className="w-3.5 h-3.5" />
            </Link>
          </CardHeader>
          <CardContent className="space-y-1">
            {recentFindings.length === 0 ? (
              <p className="text-sm text-muted-foreground py-8 text-center">Sin hallazgos todavía.</p>
            ) : (
              recentFindings.map((f) => (
                <div key={f.id} className="flex items-start gap-3 py-2.5 border-b last:border-0">
                  <SeverityBadge severity={f.severity} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-medium truncate">{f.title}</p>
                    <p className="text-xs text-muted-foreground truncate">{f.agent_name} · {timeAgo(f.created_date)}</p>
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