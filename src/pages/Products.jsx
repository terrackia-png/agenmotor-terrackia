import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Rocket, Loader2, Check, X, Package, FlaskConical } from "lucide-react";
import ApprovalBadge from "@/components/ApprovalBadge";
import { useToast } from "@/components/ui/use-toast";
import { Link } from "react-router-dom";
import { cn } from "@/lib/utils";

const typeLabels = {
  web_app: "App web", micro_saas: "Micro-SaaS", tool: "Herramienta", knowledge_base: "Base de conocimiento",
  report: "Informe", template: "Plantilla", subscription: "Suscripción", service: "Servicio", monitor: "Monitor",
};
const statusLabels = {
  proposed: "Propuesto", approved: "Aprobado", in_development: "En desarrollo", testing: "Pruebas",
  completed: "Completado", paused: "Pausado", archived: "Archivado", rejected: "Rechazado",
};
const statusColors = {
  proposed: "bg-slate-100 text-slate-700", approved: "bg-green-100 text-green-700",
  in_development: "bg-blue-100 text-blue-700", testing: "bg-amber-100 text-amber-700",
  completed: "bg-brand/15 text-brand", paused: "bg-muted text-muted-foreground", rejected: "bg-red-100 text-red-700",
};

export default function Products() {
  const [products, setProducts] = useState([]);
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [actingId, setActingId] = useState(null);
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const query = {};
      if (typeFilter !== "all") query.product_type = typeFilter;
      if (statusFilter !== "all") query.status = statusFilter;
      if (search.trim()) query.name = { $regex: search.trim(), $options: "i" };

      const [pres, ares] = await Promise.all([
        base44.entities.Product.filter(query, { sort: "-created_date", limit: 50 }),
        base44.entities.Agent.filter({ agent_type: "product_lab" }, { limit: 10, fields: ["name"] }),
      ]);
      setProducts(pres.items || []);
      setAgents(ares.items || []);
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setLoading(false);
  };

  useEffect(() => {
    const t = setTimeout(load, search ? 350 : 0);
    return () => clearTimeout(t);
  }, [typeFilter, statusFilter, search]);

  const runLab = async () => {
    if (agents.length === 0) {
      toast({ title: "Sin agente", description: "Crea un agente de tipo product_lab primero", variant: "destructive" });
      return;
    }
    setRunning(true);
    try {
      const res = await base44.functions.invoke("developProduct", { agent_id: agents[0].id });
      const data = res.data;
      if (data.status === "success") {
        toast({ title: "Laboratorio ejecutado", description: `${data.products} productos, ${data.tasks} tareas generadas` });
      } else {
        toast({ title: "Error", description: data.error, variant: "destructive" });
      }
      load();
    } catch (e) {
      toast({ title: "Error", description: e.response?.data?.error || e.message, variant: "destructive" });
    }
    setRunning(false);
  };

  const setDecision = async (p, decision) => {
    setActingId(p.id);
    try {
      await base44.functions.invoke("resolveApproval", { approval_id: null, decision, notes: "" });
      const status = decision === "approved" ? "approved" : "rejected";
      await base44.entities.Product.update(p.id, {
        status,
        approval_status: decision,
      });
      toast({ title: decision === "approved" ? "Producto aprobado" : "Producto rechazado" });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setActingId(null);
  };

  const updateProgress = async (p, progress) => {
    try {
      const status = progress >= 100 ? "completed" : progress > 0 ? "in_development" : p.status;
      await base44.entities.Product.update(p.id, { progress, status });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Laboratorio de productos</h1>
          <p className="text-muted-foreground mt-1">Productos digitales propuestos y desarrollados por los agentes.</p>
        </div>
        <Button onClick={runLab} disabled={running} className="bg-brand hover:bg-brand/90 text-white">
          {running ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <FlaskConical className="w-4 h-4 mr-2" />}
          Generar productos
        </Button>
      </div>

      <div className="flex flex-col sm:flex-row gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar productos..." />
        </div>
        <Select value={typeFilter} onValueChange={setTypeFilter}>
          <SelectTrigger className="sm:w-44"><SelectValue placeholder="Tipo" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todo tipo</SelectItem>
            {Object.entries(typeLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
          </SelectContent>
        </Select>
        <Select value={statusFilter} onValueChange={setStatusFilter}>
          <SelectTrigger className="sm:w-40"><SelectValue placeholder="Estado" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todo estado</SelectItem>
            {Object.entries(statusLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="py-20 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" /></div>
      ) : products.length === 0 ? (
        <Card><CardContent className="py-16 text-center">
          <Package className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
          <p className="text-muted-foreground">No hay productos todavía. Ejecuta el laboratorio para comenzar.</p>
        </CardContent></Card>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {products.map((p) => (
            <Card key={p.id} className="border-border/60 shadow-sm">
              <CardContent className="p-5 space-y-3">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="font-semibold truncate">{p.name}</h3>
                    <p className="text-xs text-muted-foreground mt-0.5">{typeLabels[p.product_type] || p.product_type}</p>
                  </div>
                  <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold shrink-0", statusColors[p.status] || "bg-muted")}>
                    {statusLabels[p.status] || p.status}
                  </span>
                </div>

                <p className="text-sm text-muted-foreground leading-relaxed line-clamp-3">{p.description}</p>

                {p.deliverables && (
                  <div className="text-sm">
                    <span className="font-medium">Entregables: </span>
                    <span className="text-muted-foreground">{p.deliverables}</span>
                  </div>
                )}

                {(p.estimated_cost || p.estimated_time) && (
                  <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                    {p.estimated_cost && <span>Costo: <strong>{p.estimated_cost}</strong></span>}
                    {p.estimated_time && <span>Tiempo: <strong>{p.estimated_time}</strong></span>}
                  </div>
                )}

                {p.reuse_notes && (
                  <p className="text-sm text-muted-foreground/80 italic pl-3 border-l-2 border-border">
                    Reutilizar: {p.reuse_notes}
                  </p>
                )}

                {(p.status === "in_development" || p.status === "testing" || p.status === "approved") && (
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-muted-foreground">Progreso</span>
                      <span className="font-medium">{p.progress || 0}%</span>
                    </div>
                    <input
                      type="range" min={0} max={100} value={p.progress || 0}
                      onChange={(e) => updateProgress(p, Number(e.target.value))}
                      className="w-full h-1.5 accent-brand cursor-pointer"
                    />
                  </div>
                )}

                <div className="flex items-center gap-2 pt-2 border-t">
                  {p.status === "proposed" && (
                    <>
                      <Button size="sm" className="h-8 bg-brand hover:bg-brand/90 text-white" disabled={actingId === p.id}
                        onClick={() => setDecision(p, "approved")}>
                        <Check className="w-3.5 h-3.5 mr-1.5" /> Aprobar
                      </Button>
                      <Button size="sm" variant="outline" className="h-8 text-destructive" disabled={actingId === p.id}
                        onClick={() => setDecision(p, "rejected")}>
                        <X className="w-3.5 h-3.5 mr-1.5" /> Rechazar
                      </Button>
                    </>
                  )}
                  {p.approval_status && <ApprovalBadge status={p.approval_status} />}
                  <Link to="/tasks" className="ml-auto text-xs text-brand hover:underline">Ver tareas →</Link>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}