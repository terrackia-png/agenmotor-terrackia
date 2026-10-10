import { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "@/components/ui/select";

const empty = {
  name: "",
  description: "",
  agent_type: "research",
  topic: "",
  keywords: "",
  sources: "",
  system_prompt: "",
  tools: "",
  limits: "",
  schedule: "daily",
  max_findings_per_run: 10,
  status: "active",
};

const typeLabels = {
  research: "Investigación",
  business_discovery: "Descubrimiento de negocios",
  product_lab: "Laboratorio de productos",
  monetization: "Monetización",
  monitoring: "Monitoreo",
  fiduciary: "Planificación fiduciaria",
};

export default function AgentForm({ open, onClose, onSave, agent, saving }) {
  const [form, setForm] = useState(empty);

  useEffect(() => {
    if (agent) setForm({ ...empty, ...agent });
    else setForm(empty);
  }, [agent, open]);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const submit = () => {
    onSave({
      name: form.name.trim(),
      description: form.description.trim(),
      agent_type: form.agent_type,
      topic: form.topic.trim(),
      keywords: form.keywords.trim(),
      sources: form.sources.trim(),
      system_prompt: form.system_prompt.trim(),
      tools: form.tools.trim(),
      limits: form.limits.trim(),
      schedule: form.schedule,
      max_findings_per_run: Number(form.max_findings_per_run) || 10,
      status: form.status,
    });
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-w-lg max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{agent ? "Editar agente" : "Nuevo agente"}</DialogTitle>
          <DialogDescription>
            Configura el agente autónomo de investigación y monitoreo.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label>Nombre *</Label>
            <Input value={form.name} onChange={(e) => set("name", e.target.value)} placeholder="Ej. Monitor de competencia" />
          </div>

          <div className="space-y-1.5">
            <Label>Descripción</Label>
            <Textarea value={form.description} onChange={(e) => set("description", e.target.value)} rows={2} placeholder="Qué hace este agente" />
          </div>

          <div className="space-y-1.5">
            <Label>Tipo de agente</Label>
            <Select value={form.agent_type} onValueChange={(v) => set("agent_type", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {Object.entries(typeLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Tema a investigar *</Label>
            <Input value={form.topic} onChange={(e) => set("topic", e.target.value)} placeholder="Ej. Inteligencia artificial en salud" />
          </div>

          <div className="space-y-1.5">
            <Label>Palabras clave</Label>
            <Input value={form.keywords} onChange={(e) => set("keywords", e.target.value)} placeholder="comparativas, coma, separadas" />
          </div>

          <div className="space-y-1.5">
            <Label>Fuentes de interés</Label>
            <Textarea value={form.sources} onChange={(e) => set("sources", e.target.value)} rows={2} placeholder="Sitios, dominios o tipos de fuente a priorizar" />
          </div>

          <div className="space-y-1.5">
            <Label>Instrucciones de análisis</Label>
            <Textarea value={form.system_prompt} onChange={(e) => set("system_prompt", e.target.value)} rows={3} placeholder="Indicaciones especiales para el análisis" />
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Herramientas autorizadas</Label>
              <Input value={form.tools} onChange={(e) => set("tools", e.target.value)} placeholder="Ej. Búsqueda web de solo lectura" />
            </div>
            <div className="space-y-1.5">
              <Label>Límites de actuación</Label>
              <Input value={form.limits} onChange={(e) => set("limits", e.target.value)} placeholder="Ej. Sin pagos ni decisiones financieras" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <Label>Frecuencia</Label>
              <Select value={form.schedule} onValueChange={(v) => set("schedule", v)}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="hourly">Cada hora</SelectItem>
                  <SelectItem value="daily">Diario</SelectItem>
                  <SelectItem value="weekly">Semanal</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Máx. hallazgos</Label>
              <Input type="number" min={1} max={20} value={form.max_findings_per_run} onChange={(e) => set("max_findings_per_run", e.target.value)} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label>Estado</Label>
            <Select value={form.status} onValueChange={(v) => set("status", v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Activo</SelectItem>
                <SelectItem value="paused">Pausado</SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancelar</Button>
          <Button
            onClick={submit}
            disabled={saving || !form.name.trim() || !form.topic.trim()}
            className="bg-brand hover:bg-brand/90 text-white"
          >
            {saving ? "Guardando..." : "Guardar"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}