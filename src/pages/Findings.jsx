import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import { Search, Loader2, ExternalLink, Check, X, Clock, ShieldAlert } from "lucide-react";
import SeverityBadge from "@/components/SeverityBadge";
import ValidationBadge from "@/components/ValidationBadge";
import { useToast } from "@/components/ui/use-toast";
import { timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

const approvalStyles = {
  pending: "bg-amber-100 text-amber-700 border-amber-200",
  approved: "bg-green-100 text-green-700 border-green-200",
  rejected: "bg-red-100 text-red-700 border-red-200",
};
const approvalLabels = { pending: "Pendiente", approved: "Aprobado", rejected: "Rechazado" };

export default function Findings() {
  const [findings, setFindings] = useState([]);
  const [agents, setAgents] = useState([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [actingId, setActingId] = useState(null);
  const [agentFilter, setAgentFilter] = useState("all");
  const [sevFilter, setSevFilter] = useState("all");
  const [valFilter, setValFilter] = useState("all");
  const [approvalFilter, setApprovalFilter] = useState("all");
  const [search, setSearch] = useState("");
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const query = {};
      if (agentFilter !== "all") query.agent_id = agentFilter;
      if (sevFilter !== "all") query.severity = sevFilter;
      if (valFilter !== "all") query.validation_status = valFilter;
      if (approvalFilter !== "all") query.approval_status = approvalFilter;
      if (search.trim()) query.title = { $regex: search.trim(), $options: "i" };

      const [fres, ares, pc] = await Promise.all([
        base44.entities.Finding.filter(query, { sort: "-created_date", limit: 50 }),
        base44.entities.Agent.filter({}, { limit: 50, fields: ["name"] }),
        base44.entities.Finding.count({ approval_status: "pending" }),
      ]);
      setFindings(fres.items || []);
      setAgents(ares.items || []);
      setPendingCount(pc);
    } catch (e) {
      console.error(e);
    }
    setLoading(false);
  };

  useEffect(() => {
    const t = setTimeout(load, search ? 350 : 0);
    return () => clearTimeout(t);
  }, [agentFilter, sevFilter, valFilter, approvalFilter, search]);

  const setApproval = async (finding, status) => {
    setActingId(finding.id);
    try {
      await base44.entities.Finding.update(finding.id, { approval_status: status });
      toast({ title: status === "approved" ? "Hallazgo aprobado" : "Hallazgo rechazado" });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setActingId(null);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Hallazgos</h1>
          <p className="text-muted-foreground mt-1">Inteligencia recopilada por los agentes autónomos.</p>
        </div>
        {pendingCount > 0 && (
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 text-sm font-medium">
            <ShieldAlert className="w-4 h-4" />
            {pendingCount} pendiente{pendingCount !== 1 ? "s" : ""} de aprobación
          </div>
        )}
      </div>

      <div className="flex flex-col sm:flex-row gap-3 flex-wrap">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar hallazgos..."
            className="pl-9"
          />
        </div>
        <Select value={agentFilter} onValueChange={setAgentFilter}>
          <SelectTrigger className="sm:w-44"><SelectValue placeholder="Agente" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Todos los agentes</SelectItem>
            {agents.map((a) => (
              <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={sevFilter} onValueChange={setSevFilter}>
          <SelectTrigger className="sm:w-36"><SelectValue placeholder="Severidad" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toda severidad</SelectItem>
            <SelectItem value="critical">Crítico</SelectItem>
            <SelectItem value="warning">Advertencia</SelectItem>
            <SelectItem value="info">Info</SelectItem>
          </SelectContent>
        </Select>
        <Select value={valFilter} onValueChange={setValFilter}>
          <SelectTrigger className="sm:w-40"><SelectValue placeholder="Validación" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toda validación</SelectItem>
            <SelectItem value="verified">Verificado</SelectItem>
            <SelectItem value="hypothesis">Hipótesis</SelectItem>
            <SelectItem value="unverified">Sin verificar</SelectItem>
          </SelectContent>
        </Select>
        <Select value={approvalFilter} onValueChange={setApprovalFilter}>
          <SelectTrigger className="sm:w-40"><SelectValue placeholder="Aprobación" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Toda aprobación</SelectItem>
            <SelectItem value="pending">Pendiente</SelectItem>
            <SelectItem value="approved">Aprobado</SelectItem>
            <SelectItem value="rejected">Rechazado</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <div className="py-20 text-center">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" />
        </div>
      ) : findings.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <Search className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
            <p className="text-muted-foreground">No se encontraron hallazgos con los filtros actuales.</p>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {findings.map((f) => (
            <Card key={f.id} className={cn("border-border/60 shadow-sm", f.approval_status === "pending" && "border-amber-300/60")}>
              <CardContent className="p-4 sm:p-5">
                <div className="flex flex-wrap items-center gap-2.5 mb-2">
                  <SeverityBadge severity={f.severity} />
                  <ValidationBadge status={f.validation_status} />
                  {f.approval_status && (
                    <span className={cn("inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-xs font-semibold", approvalStyles[f.approval_status])}>
                      {f.approval_status === "pending" && <Clock className="w-3 h-3" />}
                      {approvalLabels[f.approval_status]}
                    </span>
                  )}
                  <span className="text-xs text-muted-foreground">{f.agent_name}</span>
                  {f.consulted_at && (
                    <span className="text-xs text-muted-foreground ml-auto">Consultado: {timeAgo(f.consulted_at)}</span>
                  )}
                </div>
                <h3 className="font-medium mb-1">{f.title}</h3>
                <p className="text-sm text-muted-foreground leading-relaxed">{f.summary}</p>
                {f.evidence && (
                  <p className="text-sm text-muted-foreground/80 italic leading-relaxed mt-2 pl-3 border-l-2 border-border">
                    {f.evidence}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-3 mt-3">
                  {f.source_url && (
                    <a
                      href={f.source_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs text-brand hover:underline"
                    >
                      <ExternalLink className="w-3 h-3" /> Ver fuente
                    </a>
                  )}
                  {f.requires_approval && f.approval_status === "pending" && (
                    <div className="flex items-center gap-2 ml-auto">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs"
                        disabled={actingId === f.id}
                        onClick={() => setApproval(f, "approved")}
                      >
                        <Check className="w-3 h-3 mr-1" /> Aprobar
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 text-xs text-destructive hover:text-destructive"
                        disabled={actingId === f.id}
                        onClick={() => setApproval(f, "rejected")}
                      >
                        <X className="w-3 h-3 mr-1" /> Rechazar
                      </Button>
                    </div>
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