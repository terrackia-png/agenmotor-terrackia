import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import {
  Table,
  TableHeader,
  TableBody,
  TableHead,
  TableRow,
  TableCell,
} from "@/components/ui/table";
import { Activity, Loader2 } from "lucide-react";
import { formatDate, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

const statusConfig = {
  success: { label: "Éxito", dot: "bg-green-500", text: "text-green-600" },
  error: { label: "Error", dot: "bg-red-500", text: "text-red-600" },
  running: { label: "En curso", dot: "bg-amber-500", text: "text-amber-600" },
};

const triggerLabels = { manual: "Manual", scheduled: "Programado", batch: "Lote" };

export default function Executions() {
  const [logs, setLogs] = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    (async () => {
      try {
        const res = await base44.entities.ExecutionLog.filter(
          {},
          { sort: "-started_at", limit: 50 }
        );
        setLogs(res.items || []);
      } catch (e) {
        console.error(e);
      }
      setLoading(false);
    })();
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Ejecuciones</h1>
        <p className="text-muted-foreground mt-1">Trazabilidad completa de cada ejecución de la fábrica.</p>
      </div>

      {loading ? (
        <div className="py-20 text-center">
          <Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" />
        </div>
      ) : logs.length === 0 ? (
        <Card>
          <CardContent className="py-16 text-center">
            <Activity className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
            <p className="text-muted-foreground">No hay ejecuciones registradas todavía.</p>
          </CardContent>
        </Card>
      ) : (
        <Card className="border-border/60 shadow-sm">
          <CardContent className="p-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Agente</TableHead>
                  <TableHead>Estado</TableHead>
                  <TableHead>Disparo</TableHead>
                  <TableHead className="text-right">Hallazgos</TableHead>
                  <TableHead>Inicio</TableHead>
                  <TableHead>Duración</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {logs.map((log) => {
                  const cfg = statusConfig[log.status] || statusConfig.running;
                  const start = log.started_at ? new Date(log.started_at) : null;
                  const end = log.finished_at ? new Date(log.finished_at) : null;
                  const duration = start && end ? `${Math.round((end - start) / 1000)}s` : "—";
                  return (
                    <TableRow key={log.id}>
                      <TableCell className="font-medium">{log.agent_name}</TableCell>
                      <TableCell>
                        <span className="flex items-center gap-2">
                          <span className={cn("w-2 h-2 rounded-full", cfg.dot)} />
                          <span className={cn("text-sm", cfg.text)}>{cfg.label}</span>
                        </span>
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {triggerLabels[log.triggered_by] || log.triggered_by}
                      </TableCell>
                      <TableCell className="text-right text-sm">{log.findings_generated}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">
                        {log.started_at ? timeAgo(log.started_at) : "—"}
                      </TableCell>
                      <TableCell className="text-sm text-muted-foreground">{duration}</TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
    </div>
  );
}