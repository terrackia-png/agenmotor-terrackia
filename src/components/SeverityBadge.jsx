import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const config = {
  info: "bg-blue-100 text-blue-700 border-blue-200",
  warning: "bg-amber-100 text-amber-700 border-amber-200",
  critical: "bg-red-100 text-red-700 border-red-200",
};

const labels = { info: "Info", warning: "Advertencia", critical: "Crítico" };

export default function SeverityBadge({ severity }) {
  return (
    <Badge variant="outline" className={cn("font-medium border", config[severity] || config.info)}>
      {labels[severity] || severity}
    </Badge>
  );
}