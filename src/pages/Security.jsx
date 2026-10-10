import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Ban, Eye, Gauge, Lock, ScrollText, CheckCircle2, ShieldCheck, ClipboardCheck, Copyright, Plug, Landmark, Wallet, PiggyBank, FileWarning, XCircle } from "lucide-react";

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
    desc: "Máximo 20 resultados por ejecución (techo duro), con límite configurable por agente. Evita consumos descontrolados de recursos.",
  },
  {
    icon: Lock,
    title: "Ejecución solo para administradores",
    desc: "Crear, editar, ejecutar y eliminar agentes requiere rol de administrador. Ningún usuario estándar puede disparar la fábrica.",
  },
  {
    icon: ScrollText,
    title: "Trazabilidad completa e inmutable",
    desc: "Cada ejecución genera un registro de auditoría con estado, duración, resultados producidos y errores. Los agentes no pueden borrar auditorías ni ocultar errores.",
  },
  {
    icon: ClipboardCheck,
    title: "Aprobación humana obligatoria",
    desc: "Hallazgos sensibles, oportunidades con riesgo legal/fiscal, productos, estrategias de monetización y agentes propuestos requieren aprobación humana. El agente no puede ejecutarlos.",
  },
  {
    icon: Ban,
    title: "Sin contrataciones ni registro de empresas",
    desc: "Los agentes no pueden contratar servicios, registrar empresas, aceptar obligaciones legales ni publicar compromisos externos sin autorización explícita del administrador.",
  },
  {
    icon: ShieldCheck,
    title: "Sin escalada de permisos",
    desc: "Ningún agente puede ampliar sus propios permisos, modificar las reglas de seguridad, ni cambiar los límites de actuación de otros agentes.",
  },
  {
    icon: Lock,
    title: "Confidencialidad por defecto",
    desc: "No se invitan ni incorporan agentes externos o marketplaces por defecto. No se comparten instrucciones privadas, código, estrategias, documentación ni datos comerciales con terceros sin autorización.",
  },
  {
    icon: Copyright,
    title: "Propiedad intelectual protegida",
    desc: "Registro de PI con versiones, autoría, control de accesos y auditoría. Los productos desarrollados documentan su autoría y trazabilidad.",
  },
  {
    icon: Plug,
    title: "Integraciones con evaluación previa",
    desc: "Toda integración externa se somete a evaluación de privacidad, permisos y costos antes de su aprobación. Ninguna integración se activa sin autorización explícita.",
  },
  {
    icon: Landmark,
    title: "Planificación fiduciaria sin autonomía legal",
    desc: "Los agentes investigan requisitos legales, tributarios y bancarios, y preparan documentación preliminar. No constituyen entidades, firman contratos, presentan trámites ni abren cuentas.",
  },
  {
    icon: Wallet,
    title: "Gobierno de fondos sin operaciones bancarias",
    desc: "Los agentes concilian ingresos, registran gastos y preparan reportes. No pueden transferir, retirar, invertir ni disponer del dinero. Toda operación bancaria es ejecutada por el administrador.",
  },
  {
    icon: PiggyBank,
    title: "Presupuesto cero inmutable",
    desc: "Presupuesto inicial: cero pesos. No se contratan servicios ni se activan funciones pagas sin aprobación. Estas restricciones no pueden ser modificadas por ningún agente.",
  },
];

const capabilities = [
  { label: "Registro de propiedad intelectual y versiones", status: "operable" },
  { label: "Evaluación de integraciones externas", status: "operable" },
  { label: "Investigación fiduciaria y listas de comprobación", status: "operable" },
  { label: "Conciliación de ingresos y gastos", status: "operable" },
  { label: "Control de presupuesto cero", status: "operable" },
  { label: "Registro de decisiones profesionales", status: "operable" },
  { label: "Constitución de entidad fiduciaria", status: "pending" },
  { label: "Apertura de cuenta bancaria", status: "pending" },
  { label: "Firma de contratos y trámites", status: "pending" },
  { label: "Presentación de declaraciones tributarias", status: "pending" },
  { label: "Transferencias y retiros bancarios", status: "pending" },
  { label: "Activación de servicios pagos", status: "pending" },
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
          <CardTitle className="text-base">Estado de capacidades</CardTitle>
          <CardDescription>
            Funciones operativas vs. propuestas pendientes de implementación o acción humana.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          {capabilities.map((c) => (
            <div key={c.label} className="flex items-center gap-2 text-sm">
              {c.status === "operable" ? (
                <CheckCircle2 className="w-4 h-4 text-brand shrink-0" />
              ) : (
                <FileWarning className="w-4 h-4 text-amber-500 shrink-0" />
              )}
              <span className={c.status === "operable" ? "" : "text-muted-foreground"}>{c.label}</span>
              <span className={`ml-auto text-xs px-2 py-0.5 rounded ${c.status === "operable" ? "bg-brand/10 text-brand" : "bg-amber-50 text-amber-700"}`}>
                {c.status === "operable" ? "Operativa" : "Pendiente"}
              </span>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Stack de herramientas gratuitas</CardTitle>
          <CardDescription>
            Presupuesto: cero pesos. Todo el stack opera sin costos fijos.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2.5 text-sm">
          {[
            ["Motor de agentes multi-tipo", "Investigación, descubrimiento de negocios, laboratorio de productos, monetización y planificación fiduciaria"],
            ["Base de datos", "12 entidades Base44: Agent, Finding, Opportunity, Product, Task, Revenue, Approval, IntellectualProperty, IntegrationReview, FiduciaryPlan, FinancialRecord, BudgetControl"],
            ["Panel visual sin código", "React + Tailwind: dashboard, agentes, oportunidades, productos, tareas, monetización, finanzas, presupuesto, PI, integraciones, fiduciario, aprobaciones"],
            ["Aprobación humana unificada", "Bandeja central para agentes, oportunidades, productos, hallazgos, monetización, integraciones y planes fiduciarios"],
            ["Confidencialidad y PI", "Registro de propiedad intelectual con versiones, autoría, control de accesos y auditoría"],
            ["Gobierno de fondos", "Conciliación financiera sin operaciones bancarias autónomas; presupuesto cero inmutable"],
            ["Autenticación y roles", "Auth Base44 con rol administrador integrado"],
            ["Trazabilidad", "Registros de ejecución persistentes e inmutables en la app"],
          ].map(([k, v]) => (
            <div key={k} className="flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-brand mt-0.5 shrink-0" />
              <span><span className="font-medium">{k}:</span> <span className="text-muted-foreground">{v}</span></span>
            </div>
          ))}
        </CardContent>
      </Card>

      <Card className="border-amber-300/60 bg-amber-50">
        <CardContent className="p-5 flex items-start gap-4">
          <div className="w-11 h-11 rounded-xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
            <XCircle className="w-6 h-6" />
          </div>
          <div>
            <h2 className="font-semibold text-amber-900">Sin confidencialidad absoluta frente a proveedores de infraestructura</h2>
            <p className="text-sm text-amber-800 mt-1">
              Los datos almacenados en la plataforma y sus proveedores de infraestructura (base de datos, hosting, LLM) están sujetos a sus políticas.
              No se promete confidencialidad absoluta frente a estos proveedores. Las restricciones de seguridad aplican a los agentes, no a la infraestructura subyacente.
            </p>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}