import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Ban, Eye, Gauge, Lock, ScrollText, CheckCircle2, ShieldCheck, ClipboardCheck } from "lucide-react";

const limits = [
  {
    icon: Ban,
    title: "Sin pagos ni retiros autónomos",
    desc: "Ninguna capacidad de pago, transferencia o retiro está conectada. Los agentes no pueden mover dinero, ni siquiera ante instrucciones explícitas.",
  },
  {
    icon: Eye,
    title: "Acceso externo de solo lectura",
    desc: "Los agentes investigan fuentes públicas mediante búsqueda web. No pueden escribir, modificar ni eliminar datos en sistemas externos.",
  },
  {
    icon: Gauge,
    title: "Salida acotada",
    desc: "Máximo 20 hallazgos por ejecución (techo duro), con límite configurable por agente. Evita consumos descontrolados de recursos.",
  },
  {
    icon: Lock,
    title: "Ejecución solo para administradores",
    desc: "Crear, editar, ejecutar y eliminar agentes requiere rol de administrador. Ningún usuario estándar puede disparar la fábrica.",
  },
  {
    icon: ScrollText,
    title: "Trazabilidad completa",
    desc: "Cada ejecución genera un registro de auditoría con estado, duración, hallazgos producidos y errores. Nada ocurre sin dejar huella.",
  },
  {
    icon: ClipboardCheck,
    title: "Aprobación humana obligatoria",
    desc: "Los hallazgos que sugieren decisiones financieras, legales o tributarias se marcan para revisión humana. El agente no puede ejecutarlos; solo los señala para aprobación.",
  },
];

export default function Security() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Seguridad</h1>
        <p className="text-muted-foreground mt-1">
          Límites de seguridad de la fábrica autónoma — aplicados por diseño, no por configuración.
        </p>
      </div>

      <Card className="border-brand/30 bg-brand/5">
        <CardContent className="p-5 flex items-start gap-4">
          <div className="w-11 h-11 rounded-xl bg-brand/15 text-brand flex items-center justify-center shrink-0">
            <ShieldCheck className="w-6 h-6" />
          </div>
          <div>
            <h2 className="font-semibold">La fábrica no puede mover dinero</h2>
            <p className="text-sm text-muted-foreground mt-1">
              Por diseño, Terrackia no integra pasarelas de pago, billeteras ni APIs financieras.
              Los agentes operan exclusivamente sobre información pública y datos internos de la app.
              No existe ruta de código que permita un pago o retiro autónomo.
            </p>
          </div>
        </CardContent>
      </Card>

      <div className="grid md:grid-cols-2 gap-4">
        {limits.map((limit) => (
          <Card key={limit.title} className="border-border/60 shadow-sm">
            <CardContent className="p-5">
              <div className="flex items-start gap-3.5">
                <div className="w-10 h-10 rounded-xl bg-muted text-foreground flex items-center justify-center shrink-0">
                  <limit.icon className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-semibold flex items-center gap-2">
                    {limit.title}
                    <CheckCircle2 className="w-4 h-4 text-brand" />
                  </h3>
                  <p className="text-sm text-muted-foreground mt-1 leading-relaxed">{limit.desc}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Stack de herramientas gratuitas</CardTitle>
          <CardDescription>
            Presupuesto: cero pesos. Todo el stack opera sin costos fijos.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2.5 text-sm">
          {[
            ["Motor de agentes", "Funciones backend + InvokeLLM con búsqueda web (incluido en el plan)"],
            ["Base de datos", "Entidades Base44 (sin servidor que mantener)"],
            ["Panel visual", "React + Tailwind, sin código diario para operar"],
            ["Autenticación y roles", "Auth Base44 con rol administrador integrado"],
            ["Trazabilidad", "Registros de ejecución persistentes en la app"],
          ].map(([k, v]) => (
            <div key={k} className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-brand mt-0.5 shrink-0" />
              <span><span className="font-medium">{k}:</span> <span className="text-muted-foreground">{v}</span></span>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}