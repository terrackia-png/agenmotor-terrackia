import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Loader2, Check, X, ClipboardCheck, ShieldAlert, Bot, Lightbulb, Package, DollarSign, Search } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

const typeIcons = {
  agent: Bot, opportunity: Lightbulb, product: Package, monetization: DollarSign, finding: Search, task: ClipboardCheck,
};
const typeLabels = {
  agent: "Agente", opportunity: "Oportunidad", product: "Producto", monetization: "Monetización", finding: "Hallazgo", task: "Tarea",
};
const riskStyles = {
  low: "bg-blue-100 text-blue-700", medium: "bg-amber-100 text-amber-700",
  high: "bg-orange-100 text-orange-700", critical: "bg-red-100 text-red-700",
};
const riskLabels = { low: "Bajo", medium: "Medio", high: "Alto", critical: "Crítico" };

export default function Approvals() {
  const [approvals, setApprovals] = useState([]);
  const [loading, setLoading] = useState(true);
  const [actingId, setActingId] = useState(null);
  const [typeFilter, setTypeFilter] = useState("pending");
  const [notes, setNotes] = useState({});
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const query = typeFilter === "pending" ? { status: "pending" } : {};
      const res = await base44.entities.Approval.filter(query, { sort: "-created_date", limit: 100 });
      setApprovals(res.items || []);
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, [typeFilter]);

  const resolve = async (a, decision) => {
    setActingId(a.id);
    try {
      await base44.functions.invoke("resolveApproval", {
        approval_id: a.id,
        decision,
        notes: notes[a.id] || "",
      });
      toast({ title: decision === "approved" ? "Aprobado" : "Rechazado" });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.response?.data?.error || e.message, variant: "destructive" });
    }
    setActingId(null);
  };

  const pendingCount = approvals.filter((a) => a.status === "pending").length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Aprobaciones</h1>
          <p className="text-muted-foreground mt-1">Bandeja unificada de solicitudes que requieren revisión humana.</p>
        </div>
        {pendingCount > 0 && (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 text-sm font-medium">
            <ShieldAlert className="w-4 h-4" />
            {pendingCount} pendiente{pendingCount !== 1 ? "s" : ""}
          </div>
        )}
      </div>

      <Select value={typeFilter} onValueChange={setTypeFilter}>
        <SelectTrigger className="sm:w-48"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="pending">Solo pendientes</SelectItem>
          <SelectItem value="all">Todas</SelectItem>
        </SelectContent>
      </Select>

      {loading ? (
        <div className="py-20 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" /></div>
      ) : approvals.length === 0 ? (
        <Card><CardContent className="py-16 text-center">
          <ClipboardCheck className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
          <p className="text-muted-foreground">No hay aprobaciones pendientes. Todo está al día.</p>
        </CardContent></Card>
      ) : (
        <div className="space-y-3">
          {approvals.map((a) => {
            const Icon = typeIcons[a.entity_type] || ClipboardCheck;
            return (
              <Card key={a.id} className={cn("border-border/60 shadow-sm", a.status === "pending" && "border-amber-300/60")}>
                <CardContent className="p-4 sm:p-5">
                  <div className="flex flex-wrap items-center gap-2.5 mb-2">
                    <div className="w-8 h-8 rounded-lg bg-muted flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" />
                    </div>
                    <span className="text-xs font-medium text-muted-foreground">{typeLabels[a.entity_type] || a.entity_type}</span>
                    <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold", riskStyles[a.risk_level])}>
                      Riesgo {riskLabels[a.risk_level]}
                    </span>
                    <span className="text-xs text-muted-foreground ml-auto">{timeAgo(a.created_date)}</span>
                  </div>

                  <h3 className="font-medium mb-1">{a.entity_name || a.request_type}</h3>
                  <p className="text-sm text-muted-foreground leading-relaxed">{a.description}</p>

                  {a.requested_by && (
                    <p className="text-xs text-muted-foreground mt-2">Solicitado por: <strong>{a.requested_by}</strong></p>
                  )}

                  {a.status === "pending" && (
                    <div className="mt-3 pt-3 border-t space-y-3">
                      <Textarea
                        value={notes[a.id] || ""}
                        onChange={(e) => setNotes((n) => ({ ...n, [a.id]: e.target.value }))}
                        placeholder="Notas de resolución (opcional)..."
                        rows={2}
                        className="text-sm"
                      />
                      <div className="flex items-center gap-2">
                        <Button size="sm" className="h-8 bg-brand hover:bg-brand/90 text-white" disabled={actingId === a.id}
                          onClick={() => resolve(a, "approved")}>
                          <Check className="w-3.5 h-3.5 mr-1.5" /> Aprobar
                        </Button>
                        <Button size="sm" variant="outline" className="h-8 text-destructive" disabled={actingId === a.id}
                          onClick={() => resolve(a, "rejected")}>
                          <X className="w-3.5 h-3.5 mr-1.5" /> Rechazar
                        </Button>
                      </div>
                    </div>
                  )}

                  {a.status !== "pending" && (
                    <div className="mt-3 pt-3 border-t flex items-center gap-2">
                      <span className={cn("inline-flex items-center rounded-md px-2 py-0.5 text-xs font-semibold",
                        a.status === "approved" ? "bg-green-100 text-green-700" : "bg-red-100 text-red-700")}>
                        {a.status === "approved" ? "Aprobado" : "Rechazado"}
                      </span>
                      {a.resolution_notes && <span className="text-xs text-muted-foreground">{a.resolution_notes}</span>}
                      {a.resolved_at && <span className="text-xs text-muted-foreground ml-auto">{timeAgo(a.resolved_at)}</span>}
                    </div>
                  )}
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}