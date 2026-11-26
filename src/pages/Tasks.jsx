import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from "@/components/ui/select";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from "@/components/ui/dialog";
import { Loader2, Plus, CheckCircle2, XCircle, Clock, AlertCircle, ListTodo } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";
import { cn } from "@/lib/utils";

const columns = [
  { key: "pending", label: "Pendientes", icon: Clock, color: "text-slate-500" },
  { key: "in_progress", label: "En curso", icon: Loader2, color: "text-blue-500" },
  { key: "done", label: "Completadas", icon: CheckCircle2, color: "text-green-500" },
  { key: "failed", label: "Fallidas", icon: XCircle, color: "text-red-500" },
];
const priorityColors = { high: "border-l-red-500", medium: "border-l-amber-500", low: "border-l-blue-500" };

export default function Tasks() {
  const [tasks, setTasks] = useState([]);
  const [products, setProducts] = useState([]);
  const [loading, setLoading] = useState(true);
  const [formOpen, setFormOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState({ title: "", description: "", product_id: "", priority: "medium", deliverable: "" });
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const [tres, pres] = await Promise.all([
        base44.entities.Task.filter({}, { sort: "-created_date", limit: 100 }),
        base44.entities.Product.filter({}, { limit: 50, fields: ["name"] }),
      ]);
      setTasks(tres.items || []);
      setProducts(pres.items || []);
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const set = (k, v) => setForm((f) => ({ ...f, [k]: v }));

  const save = async () => {
    if (!form.title.trim()) return;
    setSaving(true);
    try {
      const product = products.find((p) => p.id === form.product_id);
      await base44.entities.Task.create({
        title: form.title.trim(),
        description: form.description.trim(),
        product_id: form.product_id || undefined,
        product_name: product?.name || "",
        status: "pending",
        priority: form.priority,
        deliverable: form.deliverable.trim(),
      });
      toast({ title: "Tarea creada" });
      setForm({ title: "", description: "", product_id: "", priority: "medium", deliverable: "" });
      setFormOpen(false);
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setSaving(false);
  };

  const updateStatus = async (task, status) => {
    try {
      await base44.entities.Task.update(task.id, { status });
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const remove = async (task) => {
    if (!window.confirm("¿Eliminar esta tarea?")) return;
    try {
      await base44.entities.Task.delete(task.id);
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
  };

  const byStatus = (status) => tasks.filter((t) => t.status === status);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Tareas</h1>
          <p className="text-muted-foreground mt-1">Tareas de proyectos y agentes, organizadas por estado.</p>
        </div>
        <Button onClick={() => setFormOpen(true)} className="bg-brand hover:bg-brand/90 text-white">
          <Plus className="w-4 h-4 mr-2" /> Nueva tarea
        </Button>
      </div>

      {loading ? (
        <div className="py-20 text-center"><Loader2 className="w-6 h-6 animate-spin mx-auto text-muted-foreground" /></div>
      ) : tasks.length === 0 ? (
        <Card><CardContent className="py-16 text-center">
          <ListTodo className="w-10 h-10 mx-auto text-muted-foreground mb-3" />
          <p className="text-muted-foreground">No hay tareas todavía. Crea una o ejecuta el laboratorio de productos.</p>
        </CardContent></Card>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {columns.map((col) => {
            const items = byStatus(col.key);
            return (
              <div key={col.key} className="space-y-3">
                <div className="flex items-center gap-2 px-1">
                  <col.icon className={cn("w-4 h-4", col.color)} />
                  <span className="font-medium text-sm">{col.label}</span>
                  <span className="text-xs text-muted-foreground ml-auto">{items.length}</span>
                </div>
                <div className="space-y-2">
                  {items.length === 0 ? (
                    <p className="text-xs text-muted-foreground text-center py-8 border border-dashed rounded-lg">—</p>
                  ) : (
                    items.map((t) => (
                      <Card key={t.id} className={cn("border-l-4 shadow-sm", priorityColors[t.priority] || "border-l-amber-500")}>
                        <CardContent className="p-3 space-y-2">
                          <div>
                            <p className="text-sm font-medium leading-tight">{t.title}</p>
                            {t.product_name && <p className="text-xs text-muted-foreground mt-0.5">{t.product_name}</p>}
                          </div>
                          {t.description && <p className="text-xs text-muted-foreground line-clamp-2">{t.description}</p>}
                          {t.deliverable && <p className="text-xs text-brand">→ {t.deliverable}</p>}
                          {t.error_message && (
                            <p className="text-xs text-red-600 flex items-start gap-1">
                              <AlertCircle className="w-3 h-3 mt-0.5 shrink-0" /> {t.error_message}
                            </p>
                          )}
                          <div className="flex items-center gap-1 pt-1 border-t">
                            {t.status !== "done" && (
                              <Button size="sm" variant="ghost" className="h-6 px-2 text-xs text-green-600"
                                onClick={() => updateStatus(t, "done")}>
                                <CheckCircle2 className="w-3 h-3 mr-1" /> Listo
                              </Button>
                            )}
                            {t.status === "in_progress" && (
                              <Button size="sm" variant="ghost" className="h-6 px-2 text-xs text-red-600"
                                onClick={() => updateStatus(t, "failed")}>
                                <XCircle className="w-3 h-3 mr-1" /> Falló
                              </Button>
                            )}
                            {t.status === "pending" && (
                              <Button size="sm" variant="ghost" className="h-6 px-2 text-xs text-blue-600"
                                onClick={() => updateStatus(t, "in_progress")}>
                                Iniciar
                              </Button>
                            )}
                            <Button size="sm" variant="ghost" className="h-6 px-2 text-xs text-muted-foreground ml-auto"
                              onClick={() => remove(t)}>Eliminar</Button>
                          </div>
                        </CardContent>
                      </Card>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      <Dialog open={formOpen} onOpenChange={(v) => !v && setFormOpen(false)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Nueva tarea</DialogTitle>
            <DialogDescription>Crea una tarea manual para un producto o proyecto.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <Label>Título *</Label>
              <Input value={form.title} onChange={(e) => set("title", e.target.value)} placeholder="Ej. Diseñar landing page" />
            </div>
            <div className="space-y-1.5">
              <Label>Descripción</Label>
              <Textarea value={form.description} onChange={(e) => set("description", e.target.value)} rows={2} />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <Label>Producto</Label>
                <Select value={form.product_id} onValueChange={(v) => set("product_id", v)}>
                  <SelectTrigger><SelectValue placeholder="Sin producto" /></SelectTrigger>
                  <SelectContent>
                    {products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label>Prioridad</Label>
                <Select value={form.priority} onValueChange={(v) => set("priority", v)}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">Baja</SelectItem>
                    <SelectItem value="medium">Media</SelectItem>
                    <SelectItem value="high">Alta</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label>Entregable</Label>
              <Input value={form.deliverable} onChange={(e) => set("deliverable", e.target.value)} placeholder="Qué produce esta tarea" />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setFormOpen(false)}>Cancelar</Button>
            <Button onClick={save} disabled={saving || !form.title.trim()} className="bg-brand hover:bg-brand/90 text-white">
              {saving ? "Guardando..." : "Crear"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}