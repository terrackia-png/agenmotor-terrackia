import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Plus, Loader2, Plug, Check, X, Eye } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";

const serviceTypeLabels = { api: "API", saas: "SaaS", marketplace: "Marketplace", agent_platform: "Plataforma de agentes", infrastructure: "Infraestructura", other: "Otro" };
const statusLabels = { pending: "Pendiente", under_review: "En evaluación", approved: "Aprobada", rejected: "Rechazada" };
const riskColors = { low: "text-green-700 bg-green-50", medium: "text-amber-700 bg-amber-50", high: "text-orange-700 bg-orange-50", critical: "text-red-700 bg-red-50" };

export default function Integrations() {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [evaluating, setEvaluating] = useState(false);
  const [filterStatus, setFilterStatus] = useState("all");
  const [form, setForm] = useState({ service_name: "", purpose: "", service_type: "api", permissions_requested: "" });
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const query = filterStatus !== "all" ? { status: filterStatus } : {};
      const { items } = await base44.entities.IntegrationReview.filter(query, {
        sort: "-created_date", limit: 50,
        fields: ["service_name", "service_type", "purpose", "privacy_assessment", "data_shared", "cost_assessment", "monthly_cost", "risk_level", "status", "notes", "created_date"],
      });
      setRecords(items);
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, [filterStatus]);

  const evaluate = async () => {
    if (!form.service_name || !form.purpose) return;
    setEvaluating(true);
    try {
      const res = await base44.functions.invoke("evaluateIntegration", form);
      toast({ title: "Evaluación completada", description: `Recomendación: ${res.data?.recommendation || "N/A"}` });
      setForm({ service_name: "", purpose: "", service_type: "api", permissions_requested: "" });
      setDialogOpen(false);
      load();
    } catch (e) {
      toast({ title: "Error", description: e.response?.data?.error || e.message, variant: "destructive" });
    }
    setEvaluating(false);
  };

  const updateStatus = async (id, status) => {
    try {
      await base44.entities.IntegrationReview.update(id, { status, reviewed_at: new Date().toISOString() });
      toast({ title: `Integración ${statusLabels[status]}` });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Integraciones</h1>
          <p className="text-muted-foreground mt-1">Evaluación de privacidad, permisos y costos de servicios externos.</p>
        </div>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button className="bg-brand hover:bg-brand/90 text-white"><Plus className="w-4 h-4 mr-2" /> Evaluar servicio</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Evaluar integración externa</DialogTitle></DialogHeader>
            <div className="space-y-4">
              <div><Label>Servicio *</Label><Input value={form.service_name} onChange={(e) => setForm({ ...form, service_name: e.target.value })} placeholder="Ej: OpenAI API" /></div>
              <div>
                <Label>Tipo de servicio</Label>
                <Select value={form.service_type} onValueChange={(v) => setForm({ ...form, service_type: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(serviceTypeLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label>Propósito *</Label><Textarea value={form.purpose} onChange={(e) => setForm({ ...form, purpose: e.target.value })} rows={2} placeholder="¿Para qué se usaría?" /></div>
              <div><Label>Permisos solicitados</Label><Textarea value={form.permissions_requested} onChange={(e) => setForm({ ...form, permissions_requested: e.target.value })} rows={2} placeholder="¿Qué accesos necesita?" /></div>
            </div>
            <DialogFooter>
              <Button onClick={evaluate} disabled={evaluating || !form.service_name || !form.purpose}>
                {evaluating && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Evaluar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <Select value={filterStatus} onValueChange={setFilterStatus}>
        <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Todos los estados</SelectItem>
          {Object.entries(statusLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
        </SelectContent>
      </Select>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
      ) : records.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">Sin evaluaciones de integración todavía.</CardContent></Card>
      ) : (
        <div className="grid gap-4">
          {records.map((r) => (
            <Card key={r.id}>
              <CardContent className="p-5">
                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 rounded-xl bg-brand/10 text-brand flex items-center justify-center shrink-0">
                    <Plug className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-semibold">{r.service_name}</h3>
                      <span className="text-xs bg-muted px-2 py-0.5 rounded">{serviceTypeLabels[r.service_type]}</span>
                      <span className={`text-xs px-2 py-0.5 rounded ${riskColors[r.risk_level] || riskColors.medium}`}>Riesgo: {r.risk_level}</span>
                      <span className="text-xs bg-muted px-2 py-0.5 rounded">{statusLabels[r.status]}</span>
                      {r.monthly_cost > 0 && <span className="text-xs bg-orange-50 text-orange-700 px-2 py-0.5 rounded">${r.monthly_cost}/mes</span>}
                    </div>
                    <p className="text-sm text-muted-foreground mt-1">{r.purpose}</p>
                    {r.privacy_assessment && (
                      <div className="mt-2 text-xs text-muted-foreground space-y-1">
                        <p className="flex items-start gap-1"><Eye className="w-3 h-3 mt-0.5 shrink-0" /> {r.privacy_assessment?.slice(0, 200)}</p>
                        {r.data_shared && <p><span className="font-medium">Datos compartidos:</span> {r.data_shared?.slice(0, 150)}</p>}
                      </div>
                    )}
                    {(r.status === "under_review" || r.status === "pending") && (
                      <div className="flex gap-2 mt-3">
                        <Button size="sm" variant="outline" onClick={() => updateStatus(r.id, "approved")} className="text-green-600 hover:text-green-700">
                          <Check className="w-3.5 h-3.5 mr-1" /> Aprobar
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => updateStatus(r.id, "rejected")} className="text-red-600 hover:text-red-700">
                          <X className="w-3.5 h-3.5 mr-1" /> Rechazar
                        </Button>
                      </div>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}