import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { PiggyBank, Loader2, Plus, Check, X, DollarSign } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";

const categoryLabels = { infrastructure: "Infraestructura", service: "Servicio", tool: "Herramienta", integration: "Integración", other: "Otro" };
const statusLabels = { pending: "Pendiente", approved: "Aprobado", rejected: "Rechazado", active: "Activo", cancelled: "Cancelado" };
const statusColors = { pending: "text-amber-700 bg-amber-50", approved: "text-green-700 bg-green-50", rejected: "text-red-700 bg-red-50", active: "text-blue-700 bg-blue-50", cancelled: "text-muted-foreground bg-muted" };

export default function Budget() {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [filterStatus, setFilterStatus] = useState("all");
  const [form, setForm] = useState({ item: "", category: "other", estimated_cost: "", is_paid_service: false, justification: "" });
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const query = filterStatus !== "all" ? { status: filterStatus } : {};
      const { items } = await base44.entities.BudgetControl.filter(query, {
        sort: "-created_date", limit: 50,
        fields: ["item", "category", "estimated_cost", "actual_cost", "is_paid_service", "status", "approved_by", "justification", "created_date"],
      });
      setRecords(items);
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, [filterStatus]);

  const create = async () => {
    if (!form.item) return;
    setSaving(true);
    try {
      await base44.entities.BudgetControl.create({
        ...form,
        estimated_cost: Number(form.estimated_cost) || 0,
        status: "pending",
      });
      toast({ title: "Ítem creado" });
      setForm({ item: "", category: "other", estimated_cost: "", is_paid_service: false, justification: "" });
      setDialogOpen(false);
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setSaving(false);
  };

  const approve = async (id) => {
    try {
      await base44.entities.BudgetControl.update(id, { status: "approved", approved_at: new Date().toISOString() });
      toast({ title: "Ítem aprobado" });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const reject = async (id) => {
    try {
      await base44.entities.BudgetControl.update(id, { status: "rejected" });
      toast({ title: "Ítem rechazado" });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Presupuesto</h1>
          <p className="text-muted-foreground mt-1">Control de gastos. Presupuesto inicial: cero pesos.</p>
        </div>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button className="bg-brand hover:bg-brand/90 text-white"><Plus className="w-4 h-4 mr-2" /> Nuevo ítem</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Registrar ítem de presupuesto</DialogTitle></DialogHeader>
            <div className="space-y-4">
              <div><Label>Ítem *</Label><Input value={form.item} onChange={(e) => setForm({ ...form, item: e.target.value })} /></div>
              <div>
                <Label>Categoría</Label>
                <Select value={form.category} onValueChange={(v) => setForm({ ...form, category: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(categoryLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label>Costo estimado (USD)</Label><Input type="number" value={form.estimated_cost} onChange={(e) => setForm({ ...form, estimated_cost: e.target.value })} /></div>
              <div className="flex items-center gap-2">
                <input type="checkbox" id="paid" checked={form.is_paid_service} onChange={(e) => setForm({ ...form, is_paid_service: e.target.checked })} className="rounded" />
                <Label htmlFor="paid">Servicio pago (requiere aprobación)</Label>
              </div>
              <div><Label>Justificación</Label><Textarea value={form.justification} onChange={(e) => setForm({ ...form, justification: e.target.value })} rows={2} /></div>
            </div>
            <DialogFooter>
              <Button onClick={create} disabled={saving || !form.item}>
                {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Registrar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-4 flex items-start gap-3">
          <PiggyBank className="w-5 h-5 text-brand mt-0.5 shrink-0" />
          <p className="text-sm text-muted-foreground">
            Presupuesto inicial: <span className="font-semibold text-foreground">cero pesos</span>. No se contratan servicios ni se activan funciones pagas sin aprobación explícita.
            Estas restricciones son inmutables — ningún agente puede modificarlas.
          </p>
        </CardContent>
      </Card>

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
        <Card><CardContent className="p-8 text-center text-muted-foreground">Sin ítems de presupuesto todavía.</CardContent></Card>
      ) : (
        <div className="grid gap-4">
          {records.map((r) => (
            <Card key={r.id}>
              <CardContent className="p-5">
                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 rounded-xl bg-brand/10 text-brand flex items-center justify-center shrink-0">
                    <DollarSign className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-semibold">{r.item}</h3>
                      <span className="text-xs bg-muted px-2 py-0.5 rounded">{categoryLabels[r.category]}</span>
                      <span className={`text-xs px-2 py-0.5 rounded ${statusColors[r.status]}`}>{statusLabels[r.status]}</span>
                      {r.is_paid_service && <span className="text-xs bg-orange-50 text-orange-700 px-2 py-0.5 rounded">Servicio pago</span>}
                    </div>
                    <div className="flex items-center gap-4 mt-1 text-xs text-muted-foreground">
                      <span>Costo estimado: ${r.estimated_cost || 0}</span>
                      {r.actual_cost > 0 && <span>Costo real: ${r.actual_cost}</span>}
                    </div>
                    {r.justification && <p className="text-xs text-muted-foreground mt-1">{r.justification}</p>}
                    {r.status === "pending" && (
                      <div className="flex gap-2 mt-3">
                        <Button size="sm" variant="outline" onClick={() => approve(r.id)} className="text-green-600 hover:text-green-700">
                          <Check className="w-3.5 h-3.5 mr-1" /> Aprobar
                        </Button>
                        <Button size="sm" variant="outline" onClick={() => reject(r.id)} className="text-red-600 hover:text-red-700">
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