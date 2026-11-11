import { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import { LayoutDashboard, Bot, Search, FileText, Activity, Shield, Rocket, LogOut, Menu, X, Lightbulb, Package, ListTodo, ClipboardCheck, DollarSign, Wallet, PiggyBank, Copyright, Plug, Landmark } from "lucide-react";
import { base44 } from "@/api/base44Client";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

const navItems = [
  { to: "/", label: "Dashboard", icon: LayoutDashboard, end: true },
  { to: "/agents", label: "Agentes", icon: Bot },
  { to: "/opportunities", label: "Oportunidades", icon: Lightbulb },
  { to: "/products", label: "Productos", icon: Package },
  { to: "/tasks", label: "Tareas", icon: ListTodo },
  { to: "/findings", label: "Hallazgos", icon: Search },
  { to: "/revenue", label: "Monetización", icon: DollarSign },
  { to: "/finance", label: "Finanzas", icon: Wallet },
  { to: "/budget", label: "Presupuesto", icon: PiggyBank },
  { to: "/ip", label: "Propiedad Intelectual", icon: Copyright },
  { to: "/integrations", label: "Integraciones", icon: Plug },
  { to: "/fiduciary", label: "Fiduciario", icon: Landmark },
  { to: "/reports", label: "Reportes", icon: FileText },
  { to: "/executions", label: "Ejecuciones", icon: Activity },
  { to: "/approvals", label: "Aprobaciones", icon: ClipboardCheck },
  { to: "/security", label: "Seguridad", icon: Shield },
];

function Brand() {
  return (
    <div className="flex items-center gap-2.5">
      <div className="w-9 h-9 rounded-xl bg-brand flex items-center justify-center shadow-lg shadow-brand/30">
        <Rocket className="w-5 h-5 text-white" />
      </div>
      <div className="leading-tight">
        <div className="font-semibold text-white tracking-tight">Terrackia</div>
        <div className="text-[11px] text-slate-400">Terry · Inteligencia de Terrackia</div>
      </div>
    </div>
  );
}

function NavLinks({ onNavigate }) {
  return (
    <nav className="flex flex-col gap-1">
      {navItems.map((item) => (
        <NavLink
          key={item.to}
          to={item.to}
          end={item.end}
          onClick={onNavigate}
          className={({ isActive }) =>
            cn(
              "flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-all",
              isActive
                ? "bg-brand/15 text-brand font-medium"
                : "text-slate-400 hover:text-white hover:bg-white/5"
            )
          }
        >
          <item.icon className="w-[18px] h-[18px]" />
          {item.label}
        </NavLink>
      ))}
    </nav>
  );
}

export default function FactoryLayout() {
  const [mobileOpen, setMobileOpen] = useState(false);

  const handleLogout = async () => {
    await base44.auth.logout();
  };

  return (
    <div className="min-h-screen bg-muted/30">
      {/* Desktop sidebar */}
      <aside className="hidden lg:flex fixed inset-y-0 left-0 w-64 flex-col bg-slate-950 border-r border-slate-800/60 z-30">
        <div className="px-5 py-6">
          <Brand />
        </div>
        <div className="flex-1 px-3 overflow-y-auto">
          <NavLinks />
        </div>
        <div className="px-3 pb-5">
          <Button
            variant="ghost"
            onClick={handleLogout}
            className="w-full justify-start text-slate-400 hover:text-white hover:bg-white/5"
          >
            <LogOut className="w-4 h-4 mr-3" /> Cerrar sesión
          </Button>
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="lg:hidden sticky top-0 z-30 bg-slate-950 border-b border-slate-800/60 px-4 py-3 flex items-center justify-between">
        <Brand />
        <Button
          variant="ghost"
          size="icon"
          onClick={() => setMobileOpen(!mobileOpen)}
          className="text-white hover:bg-white/10"
        >
          {mobileOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
        </Button>
      </header>

      {/* Mobile menu */}
      {mobileOpen && (
        <div className="lg:hidden fixed inset-0 top-[57px] z-20 bg-slate-950/97 px-3 py-4">
          <NavLinks onNavigate={() => setMobileOpen(false)} />
          <Button
            variant="ghost"
            onClick={handleLogout}
            className="w-full justify-start text-slate-400 hover:text-white hover:bg-white/5 mt-4"
          >
            <LogOut className="w-4 h-4 mr-3" /> Cerrar sesión
          </Button>
        </div>
      )}

      {/* Main content */}
      <main className="lg:pl-64">
        <div className="px-4 sm:px-6 lg:px-10 py-6 lg:py-8 max-w-7xl mx-auto">
          <Outlet />
        </div>
      </main>
    </div>
  );
}