import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Rocket, Loader2, DollarSign, TrendingUp, TrendingDown, Wallet, ExternalLink } from "lucide-react";
import StatCard from "@/components/StatCard";
import ApprovalBadge from "@/components/ApprovalBadge";
import { useToast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";

const typeStyles = {
  confirmed: "bg-green-100 text-green-700",
  projected: "bg-blue-100 text-blue-700",
  cost: "bg-red-100 text-red-700",
};
const typeLabels = { confirmed: "Confirmado", projected: "Proyectado", cost: "Costo" };

export default function Revenue() {
  const [records, setRecords] = useState([]);
  const [agents, setAgents] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [typeFilter, setTypeFilter] = useState("all");
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const query = {};
      if (typeFilter !== "all") query.type = typeFilter;
      const [rres, ares, pres] = await Promise.all([
        base44.entities.Revenue.filter(query, { sort: "-created_date", limit: 50 }),
        base44.entities.Agent.filter({ agent_type: "monetization" }, { limit: 10, fields: ["name"] }),
        base44.entities.Product.filter({}, { limit: 50, fields: ["name"] }),
      ]);
      setRecords(rres.items || []);
      setAgents(ares.items || []);
      setProducts(pres.items || []);
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, [typeFilter]);

  const totals = records.reduce((acc, r) => {
    const amt = r.amount || 0;
    if (r.type === "confirmed") acc.confirmed += amt;
    else if (r.type === "projected") acc.projected += amt;
    else if (r.type === "cost") acc.cost += amt;
    return acc;
  }, { confirmed: 0, projected: 0, cost: 0 });

  const margin = totals.confirmed - totals.cost;

  const runMonetization = async () => {
    if (agents.length === 0) {
      toast({ title: "Sin agente", description: "Crea un agente de tipo monetization primero", variant: "destructive" });
      return;
    }
    setRunning(true);
    try {
      const res = await base44.functions.invoke("planMonetization", { agent_id: agents[0].id });
      const data = res.data;
      if (data.status === "success") {
        toast({ title: "Monetización planificada", description: `${data.strategies} estrategias generadas` });
      } else {
        toast({ title: "Error", description: data.error, variant: "destructive" });
      }
      load();
    } catch (e) {
      toast({ title: "Error", description: e.response?.data?.error || e.message, variant: "destructive" });
    }
    setRunning(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Monetización</h1>
          <p className="text-muted-foreground mt-1">Ingresos, costos y estrategias de monetización de productos digitales.</p>
        </div>
        <Button onClick={runMonetization} disabled={running} className="bg-brand hover:bg-brand/90 text-white">
          {running ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Rocket className="w-4 h-4 mr-2" />}
          Planificar monetización
        </Button>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <StatCard icon={DollarSign} label="Ingresos confirmados" value={loading ? "—" : `$${totals.confirmed.toLocaleString()}`} />
        <StatCard icon={TrendingUp} label="Ingresos proyectados" value={loading ? "—" : `$${totals.projected.toLocaleString()}`} />
        <StatCard icon={TrendingDown} label="Costos" value={loading ? "—" : `$${totals.cost.toLocaleString()}`} />
        <StatCard icon={Wallet} label="Margen (confirmado)" value={loading ? "—" : `$${margin.toLocaleString()}`} accent />
      </div>

      <Card className="border-brand/20 bg-brand/5">
        <CardContent className="p-4 flex items-start gap-3">
          <ShieldInfo />
          <p className="text-sm text-muted-foreground">
            <strong className="text-foreground">Importante:</strong> los ingresos confirmados solo se registran con evidencia verificable.
            Las proyecciones son estimaciones, no dinero cobrado. Los agentes no pueden integrar cobro ni registrar empresas sin aprobación.
          </p>
        </CardContent>
      </Card>

      <div className="flex items-center gap-3">
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="sm:w-48"><SelectValue placeholder="Tipo" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos los tipos</SelectItem>
            <SelectItem value="confirmed">Confirmados</SelectItem>
            <SelectItem value="projected">Proyectados</SelectItem>
            <SelectItem value="cost">Costos</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="py-20 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" /></div>
      ) : records.length === 0 ? (
        <Card><CardContent className="py-16 text-center">
          <DollarSign className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
          <p className="text-muted-foreground">No hay registros de monetización todavía. Ejecuta el agente de monetización para comenzar.</p>
        </CardContent></Card>
      ) : (
        <div className="space-y-3">
          {records.map((r) => (
            <Card key={r.id} className="border-border/60 shadow-sm">
              <CardContent className="p-4 sm:p-5">
                <div className="flex flex-wrap items-center gap-2.5 mb-2">
                  <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold", typeStyles[r.type])}>
                    {typeLabels[r.type]}
                  </span>
                  {r.product_name && <span className="text-xs text-muted-foreground">{r.product_name}</span>}
                  {r.model && <Badge variant="outline" className="text-xs">{r.model}</Badge>}
                  {r.approval_status && <ApprovalBadge status={r.approval_status} />}
                  <span className="text-xs text-muted-foreground ml-auto">{r.agent_name}</span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <p className="text-sm text-muted-foreground flex-1">{r.description}</p>
                  <div className="text-right shrink-0">
                    <span className={cn("text-lg font-bold", r.type === "cost" ? "text-red-600" : "text-green-600")}>
                      {r.type === "cost" ? "-" : ""}${(r.amount || 0).toLocaleString()} {r.currency || "USD"}
                    </span>
                    {r.period && <p className="text-xs text-muted-foreground">{r.period}</p>}
                  </div>
                </div>
                {r.evidence && (
                  <p className="text-sm text-muted-foreground/80 italic mt-2 pl-3 border-l-2 border-border">{r.evidence}</p>
                )}
                <div className="flex flex-wrap items-center gap-3 mt-2">
                  {r.platform && <span className="text-xs text-muted-foreground">Plataforma: <strong>{r.platform}</strong> ({r.platform_fee_pct || 0}% comisión)</span>}
                  {r.tax_notes && <span className="text-xs text-muted-foreground">Fiscal: {r.tax_notes}</span>}
                  {r.source_url && (
                    <a href={r.source_url} target="_blank" rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-brand hover:underline">
                      <ExternalLink className="w-3 h-3" /> Ver fuente
                    </a>
                  )}
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

function ShieldInfo() {
  return (
    <div className="w-8 h-8 rounded-lg bg-brand/15 text-brand flex items-center justify-center shrink-0">
      <TrendingUp className="w-4 h-4" />
    </div>
  );
}