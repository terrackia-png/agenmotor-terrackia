import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";
import { FileText, Plus, Loader2, Eye } from "lucide-react";
import ReactMarkdown from "react-markdown";
import { timeAgo } from "@/lib/format";
import { useToast } from "@/components/ui/use-toast";

export default function Reports() {
  const [reports, setReports] = useState([]);
  const [agents, setAgents] = useState([]);
  const [loading, setLoading] = useState(true);
  const [genOpen, setGenOpen] = useState(false);
  const [selAgent, setSelAgent] = useState("");
  const [generating, setGenerating] = useState(false);
  const [viewing, setViewing] = useState(null);
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const [rres, ares] = await Promise.all([
        base44.entities.Report.filter({}, { sort: "-created_date", limit: 50 }),
        base44.entities.Agent.filter({}, { limit: 50, fields: ["name"] }),
      ]);
      setReports(rres.items || []);
      setAgents(ares.items || []);
    } catch (e) {
      console.error(e);
    }
    setLoading(false);
  };

  useEffect(() => {
    load();
  }, []);

  const generate = async () => {
    if (!selAgent) return;
    setGenerating(true);
    try {
      await base44.functions.invoke("generateReport", { agent_id: selAgent });
      toast({ title: "Reporte generado" });
      setGenOpen(false);
      setSelAgent("");
      load();
    } catch (e) {
      toast({
        title: "Error al generar",
        description: e.response?.data?.error || e.message,
        variant: "destructive",
      });
    }
    setGenerating(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Reportes</h1>
          <p className="text-muted-foreground mt-1">Síntesis ejecutiva generada a partir de los hallazgos.</p>
        </div>
        <Button onClick={() => setGenOpen(true)} className="bg-brand hover:bg-brand/90 text-white">
          <Plus className="w-4 h-4 mr-2" /> Generar reporte
        </Button>
      </div>

      {loading ? (
        <div className="py-20 text-center">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" />
        </div>
      ) : reports.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <FileText className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
            <p className="text-muted-foreground">No hay reportes todavía. Genera uno a partir de los hallazgos de un agente.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="grid md:grid-cols-2 gap-4">
          {reports.map((r) => (
            <Card key={r.id} className="border-border/60 shadow-sm">
              <CardContent className="p-5 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <h3 className="font-semibold leading-tight">{r.title}</h3>
                  <Badge variant={r.status === "published" ? "default" : "secondary"}>
                    {r.status === "published" ? "Publicado" : "Borrador"}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {r.agent_name} · {r.period} · {timeAgo(r.created_date)}
                </p>
                <Button size="sm" variant="outline" onClick={() => setViewing(r)} className="mt-2 h-8">
                  <Eye className="w-3.5 h-3.5 mr-1.5" /> Ver reporte
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Generate dialog */}
      <Dialog open={genOpen} onOpenChange={(v) => !v && setGenOpen(false)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Generar reporte</DialogTitle>
            <DialogDescription>
              Se compilarán los hallazgos recientes del agente seleccionado en un reporte ejecutivo.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2">
            <Select value={selAgent} onValueChange={setSelAgent}>
              <SelectTrigger><SelectValue placeholder="Selecciona un agente" /></SelectTrigger>
              <SelectContent>
                {agents.map((a) => (
                  <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setGenOpen(false)}>Cancelar</Button>
            <Button
              onClick={generate}
              disabled={generating || !selAgent}
              className="bg-brand hover:bg-brand/90 text-white"
            >
              {generating ? <><Loader2 className="w-4 h-4 mr-2 animate-spin" /> Generando...</> : "Generar"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* View dialog */}
      <Dialog open={!!viewing} onOpenChange={(v) => !v && setViewing(null)}>
        <DialogContent className="max-w-2xl max-h-[85vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{viewing?.title}</DialogTitle>
            <DialogDescription>
              {viewing?.agent_name} · {viewing?.period} · {viewing && timeAgo(viewing.created_date)}
            </DialogDescription>
          </DialogHeader>
          <div className="prose prose-sm max-w-none dark:prose-invert pt-2">
            <ReactMarkdown>{viewing?.content || ""}</ReactMarkdown>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}