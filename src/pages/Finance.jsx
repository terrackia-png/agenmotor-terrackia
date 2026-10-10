import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Wallet, Loader2, Plus, Calculator, Ban, TrendingUp, TrendingDown } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";

const typeLabels = { income: "Ingreso", expense: "Gasto", reconciliation: "Conciliación", report: "Reporte" };
const typeColors = { income: "text-green-700 bg-green-50", expense: "text-red-700 bg-red-50", reconciliation: "text-blue-700 bg-blue-50", report: "text-purple-700 bg-purple-50" };

export default function Finance() {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [reconciling, setReconciling] = useState(false);
  const [filterType, setFilterType] = useState("all");
  const [form, setForm] = useState({ type: "income", amount: "", currency: "USD", source: "", platform: "", date: "", description: "", category: "" });
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const query = filterType !== "all" ? { type: filterType } : {};
      const { items } = await base44.entities.FinancialRecord.filter(query, {
        sort: "-created_date", limit: 50,
        fields: ["type", "amount", "currency", "source", "platform", "date", "description", "category", "reconciliation_status", "notes", "bank_operation_status", "created_date"],
      });
      setRecords(items);
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, [filterType]);

  const create = async () => {
    if (!form.amount || !form.description) return;
    setSaving(true);
    try {
      await base44.entities.FinancialRecord.create({
        ...form,
        amount: Number(form.amount),
        date: form.date || new Date().toISOString().slice(0, 10),
      });
      toast({ title: "Registro creado" });
      setForm({ type: "income", amount: "", currency: "USD", source: "", platform: "", date: "", description: "", category: "" });
      setDialogOpen(false);
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setSaving(false);
  };

  const reconcile = async () => {
    setReconciling(true);
    try {
      const res = await base44.functions.invoke("reconcileFinances", {});
      const s = res.data?.summary;
      toast({ title: "Conciliación completada", description: `Ingresos: ${s?.total_income || 0} | Gastos: ${s?.total_expense || 0} | Neto: ${s?.net_result || 0}` });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.response?.data?.error || e.message, variant: "destructive" });
    }
    setReconciling(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Finanzas</h1>
          <p className="text-muted-foreground mt-1">Conciliación de ingresos, gastos y reportes. Sin operaciones bancarias autónomas.</p>
        </div>
        <div className="flex gap-2">
          <Button onClick={reconcile} disabled={reconciling} variant="outline">
            {reconciling ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Calculator className="w-4 h-4 mr-2" />}
            Conciliar
          </Button>
          <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
            <DialogTrigger asChild>
              <Button className="bg-brand hover:bg-brand/90 text-white"><Plus className="w-4 h-4 mr-2" /> Registrar</Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader><DialogTitle>Registrar movimiento financiero</DialogTitle></DialogHeader>
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label>Tipo</Label>
                    <Select value={form.type} onValueChange={(v) => setForm({ ...form, type: v })}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="income">Ingreso</SelectItem>
                        <SelectItem value="expense">Gasto</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Monto *</Label>
                    <Input type="number" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Moneda</Label><Input value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })} /></div>
                  <div><Label>Fecha</Label><Input type="date" value={form.date} onChange={(e) => setForm({ ...form, date: e.target.value })} /></div>
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <div><Label>Origen</Label><Input value={form.source} onChange={(e) => setForm({ ...form, source: e.target.value })} /></div>
                  <div><Label>Plataforma</Label><Input value={form.platform} onChange={(e) => setForm({ ...form, platform: e.target.value })} /></div>
                </div>
                <div><Label>Descripción *</Label><Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={2} /></div>
                <div><Label>Categoría</Label><Input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} /></div>
              </div>
              <DialogFooter>
                <Button onClick={create} disabled={saving || !form.amount || !form.description}>
                  {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Registrar
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <Card className="border-red-300/60 bg-red-50">
        <CardContent className="p-4 flex items-start gap-3">
          <Ban className="w-5 h-5 text-red-600 mt-0.5 shrink-0" />
          <p className="text-sm text-red-800">
            Los agentes no pueden transferir, retirar, invertir ni disponer del dinero. Solo concilian ingresos, registran gastos y preparan reportes.
            Toda operación bancaria debe ser ejecutada por ti mediante los canales autorizados del banco.
          </p>
        </CardContent>
      </Card>

      <Select value={filterType} onValueChange={setFilterType}>
        <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Todos los tipos</SelectItem>
          {Object.entries(typeLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
        </SelectContent>
      </Select>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
      ) : records.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">Sin registros financieros todavía.</CardContent></Card>
      ) : (
        <div className="grid gap-4">
          {records.map((r) => (
            <Card key={r.id}>
              <CardContent className="p-5">
                <div className="flex items-start gap-4">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${r.type === "income" ? "bg-green-50 text-green-600" : r.type === "expense" ? "bg-red-50 text-red-600" : "bg-blue-50 text-blue-600"}`}>
                    {r.type === "income" ? <TrendingUp className="w-5 h-5" /> : r.type === "expense" ? <TrendingDown className="w-5 h-5" /> : <Calculator className="w-5 h-5" />}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-semibold">{r.description}</h3>
                      <span className={`text-xs px-2 py-0.5 rounded ${typeColors[r.type]}`}>{typeLabels[r.type]}</span>
                      <span className="font-bold">{r.currency} {Number(r.amount).toLocaleString()}</span>
                    </div>
                    <div className="flex items-center gap-4 mt-1 text-xs text-muted-foreground">
                      {r.date && <span>{r.date}</span>}
                      {r.source && <span>Origen: {r.source}</span>}
                      {r.platform && <span>Plataforma: {r.platform}</span>}
                      {r.category && <span>Categoría: {r.category}</span>}
                    </div>
                    {r.notes && <p className="text-xs text-muted-foreground mt-1">{r.notes}</p>}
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