import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const config = {
  verified: "bg-green-100 text-green-700 border-green-200",
  hypothesis: "bg-purple-100 text-purple-700 border-purple-200",
  unverified: "bg-gray-100 text-gray-600 border-gray-200",
};

const labels = { verified: "Verificado", hypothesis: "Hipótesis", unverified: "Sin verificar" };

export default function ValidationBadge({ status }) {
  return (
    <Badge variant="outline" className={cn("font-medium border", config[status] || config.unverified)}>
      {labels[status] || status || "Sin verificar"}
    </Badge>
  );
}