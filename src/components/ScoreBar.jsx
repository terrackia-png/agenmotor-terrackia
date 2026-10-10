import { cn } from "@/lib/utils";

export default function ScoreBar({ value, max = 10, label, invert = false }) {
  const pct = Math.min(Math.max((value / max) * 100, 0), 100);
  const effective = invert ? 100 - pct : pct;
  const color = effective >= 70 ? "bg-green-500" : effective >= 40 ? "bg-amber-500" : "bg-red-500";
  return (
    <div className="space-y-1">
      {label && (
        <div className="flex justify-between text-xs">
          <span className="text-muted-foreground">{label}</span>
          <span className="font-medium">{value}/{max}</span>
        </div>
      )}
      <div className="h-1.5 rounded-full bg-muted overflow-hidden">
        <div className={cn("h-full rounded-full transition-all", color)} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}