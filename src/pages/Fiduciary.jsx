import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Landmark, Loader2, Rocket, Scale, FileCheck } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";

const categoryLabels = { legal: "Legal", tax: "Tributario", banking: "Bancario", cost: "Costos", structure: "Estructura", reporting: "Reportes" };
const statusLabels = { researching: "Investigando", drafting: "Borrador", under_review: "En revisión", finalized: "Finalizado" };
const profLabels = { lawyer: "Abogado", accountant: "Contador", fiduciary: "Fiduciario", notary: "Escribano", banker: "Bancario", other: "Otro" };

export default function Fiduciary() {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [running, setRunning] = useState(false);
  const [filterCat, setFilterCat] = useState("all");
  const [decisionDialog, setDecisionDialog] = useState(null);
  const [decision, setDecision] = useState({ professional_type: "lawyer", professional_name: "", professional_decision: "", professional_notes: "" });
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const query = filterCat !== "all" ? { category: filterCat } : {};
      const { items } = await base44.entities.FiduciaryPlan.filter(query, {
        sort: "-created_date", limit: 50,
        fields: ["topic", "category", "jurisdiction", "requirements", "checklist_items", "status", "professional_type", "professional_name", "professional_decision", "professional_notes", "decision_date", "evidence", "agent_name", "created_date"],
      });
      setRecords(items);
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, [filterCat]);

  const runAgent = async () => {
    setRunning(true);
    try {
      const { items: agents } = await base44.entities.Agent.filter({ agent_type: "fiduciary", status: "active" }, { limit: 1, fields: ["id", "name"] });
      if (agents.length === 0) {
        toast({ title: "Sin agente fiduciario", description: "Crea un agente de tipo fiduciario primero.", variant: "destructive" });
        setRunning(false);
        return;
      }
      const res = await base44.functions.invoke("planFiduciary", { agent_id: agents[0].id });
      toast({ title: "Investigación completada", description: `${res.data?.plans || 0} planes generados` });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.response?.data?.error || e.message, variant: "destructive" });
    }
    setRunning(false);
  };

  const saveDecision = async () => {
    if (!decisionDialog) return;
    try {
      await base44.entities.FiduciaryPlan.update(decisionDialog.id, {
        ...decision,
        status: "under_review",
        decision_date: new Date().toISOString().slice(0, 10),
      });
      toast({ title: "Decisión registrada" });
      setDecisionDialog(null);
      setDecision({ professional_type: "lawyer", professional_name: "", professional_decision: "", professional_notes: "" });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Planificación Fiduciaria</h1>
          <p className="text-muted-foreground mt-1">Investigación legal, tributaria y bancaria. Solo investigación — sin constituir entidades ni firmar contratos.</p>
        </div>
        <Button onClick={runAgent} disabled={running} className="bg-brand hover:bg-brand/90 text-white">
          {running ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Rocket className="w-4 h-4 mr-2" />}
          Investigar requisitos
        </Button>
      </div>

      <Card className="border-amber-300/60 bg-amber-50">
        <CardContent className="p-4 flex items-start gap-3">
          <Scale className="w-5 h-5 text-amber-600 mt-0.5 shrink-0" />
          <p className="text-sm text-amber-800">
            Los agentes solo investigan y preparan documentación preliminar. No constituyen entidades, firman contratos, presentan trámites ni abren cuentas.
            Registra las decisiones de tu abogado, contador y fiduciario en cada plan.
          </p>
        </CardContent>
      </Card>

      <Select value={filterCat} onValueChange={setFilterCat}>
        <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Todas las categorías</SelectItem>
          {Object.entries(categoryLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
        </SelectContent>
      </Select>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
      ) : records.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">Sin planes fiduciarios todavía. Ejecuta la investigación para generarlos.</CardContent></Card>
      ) : (
        <div className="grid gap-4">
          {records.map((r) => (
            <Card key={r.id}>
              <CardContent className="p-5">
                <div className="flex items-start gap-4">
                  <div className="w-10 h-10 rounded-xl bg-brand/10 text-brand flex items-center justify-center shrink-0">
                    <Landmark className="w-5 h-5" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-semibold">{r.topic}</h3>
                      <span className="text-xs bg-brand/10 text-brand px-2 py-0.5 rounded">{categoryLabels[r.category]}</span>
                      <span className="text-xs bg-muted px-2 py-0.5 rounded">{statusLabels[r.status]}</span>
                      {r.jurisdiction && <span className="text-xs text-muted-foreground">{r.jurisdiction}</span>}
                    </div>
                    {r.requirements && <p className="text-sm text-muted-foreground mt-1">{r.requirements}</p>}
                    {r.checklist_items && (
                      <div className="mt-2 text-xs text-muted-foreground">
                        <span className="font-medium">Lista de comprobación:</span> {r.checklist_items?.slice(0, 200)}
                      </div>
                    )}
                    {r.professional_decision && (
                      <div className="mt-2 text-xs p-2 rounded bg-muted/50">
                        <span className="font-medium">{profLabels[r.professional_type] || "Profesional"}: {r.professional_name || "N/A"}</span>
                        <p className="mt-0.5">{r.professional_decision}</p>
                      </div>
                    )}
                    {r.status === "researching" && (
                      <Button size="sm" variant="outline" className="mt-3" onClick={() => { setDecisionDialog(r); setDecision({ professional_type: "lawyer", professional_name: "", professional_decision: "", professional_notes: "" }); }}>
                        <FileCheck className="w-3.5 h-3.5 mr-1" /> Registrar decisión profesional
                      </Button>
                    )}
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      <Dialog open={!!decisionDialog} onOpenChange={(o) => !o && setDecisionDialog(null)}>
        <DialogContent>
          <DialogHeader><DialogTitle>Registrar decisión profesional</DialogTitle></DialogHeader>
          {decisionDialog && (
            <div className="space-y-4">
              <p className="text-sm text-muted-foreground">{decisionDialog.topic}</p>
              <div>
                <Label>Tipo de profesional</Label>
                <Select value={decision.professional_type} onValueChange={(v) => setDecision({ ...decision, professional_type: v })}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(profLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div><Label>Nombre del profesional</Label><Input value={decision.professional_name} onChange={(e) => setDecision({ ...decision, professional_name: e.target.value })} /></div>
              <div><Label>Decisión</Label><Textarea value={decision.professional_decision} onChange={(e) => setDecision({ ...decision, professional_decision: e.target.value })} rows={2} /></div>
              <div><Label>Notas</Label><Textarea value={decision.professional_notes} onChange={(e) => setDecision({ ...decision, professional_notes: e.target.value })} rows={2} /></div>
            </div>
          )}
          <DialogFooter>
            <Button onClick={saveDecision} disabled={!decision.professional_decision}>Guardar decisión</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}