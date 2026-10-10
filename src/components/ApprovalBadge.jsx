import { cn } from "@/lib/utils";

const styles = {
  pending: "bg-amber-100 text-amber-700 border-amber-200",
  approved: "bg-green-100 text-green-700 border-green-200",
  rejected: "bg-red-100 text-red-700 border-red-200",
};
const labels = { pending: "Pendiente", approved: "Aprobado", rejected: "Rechazado" };

export default function ApprovalBadge({ status }) {
  if (!status) return null;
  return (
    <span className={cn("inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold", styles[status] || styles.pending)}>
      {labels[status] || status}
    </span>
  );
}