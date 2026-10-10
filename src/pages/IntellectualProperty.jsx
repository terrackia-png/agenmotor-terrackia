import { useState, useEffect } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogFooter } from "@/components/ui/dialog";
import { Plus, Loader2, Copyright, Lock, Eye, Users } from "lucide-react";
import { useToast } from "@/components/ui/use-toast";

const ipTypeLabels = { software: "Software", design: "Diseño", document: "Documento", trademark: "Marca", trade_secret: "Secreto comercial", dataset: "Dataset", model: "Modelo" };
const statusLabels = { draft: "Borrador", registered: "Registrado", versioned: "Versionado", archived: "Archivado" };
const accessConfig = {
  private: { label: "Privado", icon: Lock, color: "text-red-600 bg-red-50" },
  restricted: { label: "Restringido", icon: Eye, color: "text-amber-600 bg-amber-50" },
  team: { label: "Equipo", icon: Users, color: "text-blue-600 bg-blue-50" },
};

export default function IntellectualProperty() {
  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [filterType, setFilterType] = useState("all");
  const [form, setForm] = useState({ title: "", ip_type: "software", description: "", author: "", access_level: "private" });
  const { toast } = useToast();

  const load = async () => {
    setLoading(true);
    try {
      const query = filterType !== "all" ? { ip_type: filterType } : {};
      const { items } = await base44.entities.IntellectualProperty.filter(query, {
        sort: "-created_date", limit: 50,
        fields: ["title", "ip_type", "description", "version", "author", "status", "access_level", "registration_date", "created_date"],
      });
      setRecords(items);
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setLoading(false);
  };

  useEffect(() => { load(); }, [filterType]);

  const create = async () => {
    if (!form.title) return;
    setSaving(true);
    try {
      const { items: existing } = await base44.entities.IntellectualProperty.filter(
        { title: form.title }, { limit: 1, fields: ["version"] }
      );
      let version = "1.0.0";
      if (existing.length > 0 && existing[0].version) {
        const parts = existing[0].version.split(".").map(Number);
        parts[2] = (parts[2] || 0) + 1;
        version = parts.join(".");
      }
      await base44.entities.IntellectualProperty.create({
        ...form, version, status: "registered",
        registration_date: new Date().toISOString().slice(0, 10),
      });
      toast({ title: "PI registrada", description: `Versión ${version}` });
      setForm({ title: "", ip_type: "software", description: "", author: "", access_level: "private" });
      setDialogOpen(false);
      load();
    } catch (e) {
      toast({ title: "Error", description: e.message, variant: "destructive" });
    }
    setSaving(false);
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Propiedad Intelectual</h1>
          <p className="text-muted-foreground mt-1">Registro de PI, versiones, autoría y control de accesos.</p>
        </div>
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogTrigger asChild>
            <Button className="bg-brand hover:bg-brand/90 text-white"><Plus className="w-4 h-4 mr-2" /> Registrar PI</Button>
          </DialogTrigger>
          <DialogContent>
            <DialogHeader><DialogTitle>Registrar propiedad intelectual</DialogTitle></DialogHeader>
            <div className="space-y-4">
              <div><Label>Título *</Label><Input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label>Tipo</Label>
                  <Select value={form.ip_type} onValueChange={(v) => setForm({ ...form, ip_type: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(ipTypeLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
                <div>
                  <Label>Nivel de acceso</Label>
                  <Select value={form.access_level} onValueChange={(v) => setForm({ ...form, access_level: v })}>
                    <SelectTrigger><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(accessConfig).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
              <div><Label>Autor</Label><Input value={form.author} onChange={(e) => setForm({ ...form, author: e.target.value })} /></div>
              <div><Label>Descripción</Label><Textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} /></div>
            </div>
            <DialogFooter>
              <Button onClick={create} disabled={saving || !form.title}>
                {saving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />} Registrar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>

      <Select value={filterType} onValueChange={setFilterType}>
        <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value="all">Todos los tipos</SelectItem>
          {Object.entries(ipTypeLabels).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
        </SelectContent>
      </Select>

      {loading ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>
      ) : records.length === 0 ? (
        <Card><CardContent className="p-8 text-center text-muted-foreground">Sin registros de PI todavía.</CardContent></Card>
      ) : (
        <div className="grid gap-4">
          {records.map((r) => {
            const access = accessConfig[r.access_level] || accessConfig.private;
            const AccessIcon = access.icon;
            return (
              <Card key={r.id}>
                <CardContent className="p-5">
                  <div className="flex items-start gap-4">
                    <div className="w-10 h-10 rounded-xl bg-brand/10 text-brand flex items-center justify-center shrink-0">
                      <Copyright className="w-5 h-5" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-semibold">{r.title}</h3>
                        <span className="text-xs font-mono bg-muted px-2 py-0.5 rounded">v{r.version}</span>
                        <span className="text-xs bg-brand/10 text-brand px-2 py-0.5 rounded">{ipTypeLabels[r.ip_type]}</span>
                        <span className="text-xs bg-muted px-2 py-0.5 rounded">{statusLabels[r.status]}</span>
                      </div>
                      {r.description && <p className="text-sm text-muted-foreground mt-1">{r.description}</p>}
                      <div className="flex items-center gap-4 mt-2 text-xs text-muted-foreground">
                        {r.author && <span>Autor: {r.author}</span>}
                        <span className={`flex items-center gap-1 px-1.5 py-0.5 rounded ${access.color}`}><AccessIcon className="w-3 h-3" /> {access.label}</span>
                        {r.registration_date && <span>Registrado: {r.registration_date}</span>}
                      </div>
                    </div>
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}
    </div>
  );
}