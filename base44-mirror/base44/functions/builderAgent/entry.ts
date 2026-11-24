import { createClientFromRequest } from "npm:@base44/sdk@0.8.52";

export default async function(req: Request): Promise<Response> {
  const base44 = createClientFromRequest(req);
  const user = await base44.auth.me();
  if (!user) return Response.json({ error: "No autorizado." }, { status: 401 });
  if (user.role !== "admin") return Response.json({ error: "Acceso restringido." }, { status: 403 });
  return Response.json({
    error: "Constructor heredado desactivado. La construcción de Terrackia corresponde a Qwen3-Coder local.",
    constructor: "Qwen3-Coder local",
    endpoint: "qwenBuilder",
    no_changes_applied: true
  }, { status: 410 });
}