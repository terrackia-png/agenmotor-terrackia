import { createClientFromRequest } from "npm:@base44/sdk@0.8.52";
import { requireAdmin } from "../../shared/paymentProviders.ts";
import { listAppFiles, readFiles, editFile, writeFile, runCommand, createCheckpoint } from "../../shared/sandboxBridge.ts";

const MAX_CONTEXT_FILES = 5;
const MAX_EDITS = 12;
const MAX_NEW_FILES = 2;
const MAX_FILE_CHARS = 5000;
const MAX_TOTAL_CONTEXT = 18000;
const PROTECTED_PATHS = new Set([
  "base44/shared/actionGuardrails.ts",
  "base44/shared/paymentProviders.ts",
  "base44/shared/sandboxBridge.ts",
  "base44/shared/agenmotorContract.ts",
]);
const PROTECTED_PREFIXES = [
  "base44/functions/qwenBuilder/",
  "base44/functions/builderAgent/",
  "base44/functions/agenmotorBridge/",
  "base44/functions/transferTRT/",
  "base44/functions/managePaymentDestinations/",
  "base44/functions/createCheckoutSession/",
  "base44/functions/verifyPurchase/",
  "base44/functions/stripeWebhook/",
  "base44/functions/salesWebhook/",
  "base44/functions/cityTopUp/",
  "base44/functions/cityExchangeVic/",
  "base44/functions/cityBuy/",
  "base44/functions/reconcileFinances/",
  "base44/functions/resolveApproval/",
  "base44/functions/evaluateAction/",
  "base44/functions/auditAgentPermissions/",
];

function allowedPath(value: unknown): string | null {
  const path = String(value || "").replace(/\\/g, "/").trim();
  if (!path || path.startsWith("/") || path.includes("..") || path.includes("\0")) return null;
  if (PROTECTED_PATHS.has(path) || PROTECTED_PREFIXES.some((prefix) => path.startsWith(prefix))) return null;
  if (!/^(src|base44\/(shared|functions))\//.test(path)) return null;
  if (/(^|\/)(\.env[^/]*|secrets?|credentials?)(\/|$)/i.test(path)) return null;
  if (!/\.(jsx?|tsx?|css|jsonc?)$/i.test(path)) return null;
  return path;
}

function normalizeEdits(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_EDITS).map((item: any) => ({
    path: allowedPath(item?.path),
    old_text: String(item?.old_text ?? ""),
    new_text: String(item?.new_text ?? ""),
  }));
}

function normalizeNewFiles(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.slice(0, MAX_NEW_FILES).map((item: any) => ({
    path: allowedPath(item?.path),
    content: String(item?.content ?? ""),
  }));
}

export default async function (req: Request): Promise<Response> {
  try {
    const base44 = createClientFromRequest(req);
    await requireAdmin(base44);
    const body = await req.json();
    const operation = String(body.operation || "");

    if (operation === "list") {
      const files = await listAppFiles(240);
      return Response.json({
        files: files.map(allowedPath).filter(Boolean).slice(0, 180),
        constructor: "Qwen3-Coder local",
        writes_require_approval: true,
      });
    }

    if (operation === "context") {
      const paths = Array.isArray(body.paths)
        ? body.paths.map(allowedPath).filter(Boolean).slice(0, MAX_CONTEXT_FILES)
        : [];
      if (!paths.length) return Response.json({ error: "No hay archivos permitidos para leer." }, { status: 400 });
      const results = await readFiles(paths);
      let total = 0;
      const files = (results || []).map((file: any) => {
        if (file.error) return { path: file.path, error: String(file.error.message || file.error) };
        const remaining = Math.max(0, MAX_TOTAL_CONTEXT - total);
        const content = String(file.content || "").slice(0, Math.min(MAX_FILE_CHARS, remaining));
        total += content.length;
        return { path: file.path, content, truncated: content.length < String(file.content || "").length };
      });
      return Response.json({ files, total_chars: total, max_files: MAX_CONTEXT_FILES });
    }

    if (operation === "apply") {
      if (body.approved !== true) return Response.json({ error: "Aprobación humana obligatoria." }, { status: 403 });
      const edits = normalizeEdits(body.edits);
      const newFiles = normalizeNewFiles(body.new_files);
      if (!edits.length && !newFiles.length) return Response.json({ error: "El patch está vacío." }, { status: 400 });
      if (Array.isArray(body.edits) && body.edits.length > MAX_EDITS) return Response.json({ error: "Demasiadas ediciones en un solo lote." }, { status: 400 });
      if (Array.isArray(body.new_files) && body.new_files.length > MAX_NEW_FILES) return Response.json({ error: "Demasiados archivos nuevos en un solo lote." }, { status: 400 });
      if (edits.some((item: any) => !item.path || !item.old_text || item.new_text.length > 50000) ||
          newFiles.some((item: any) => !item.path || !item.content || item.content.length > 50000)) {
        return Response.json({ error: "Patch inválido: ruta no permitida, texto vacío o archivo demasiado grande." }, { status: 400 });
      }

      const grouped = new Map<string, { old_text: string; new_text: string }[]>();
      for (const edit of edits) {
        const list = grouped.get(edit.path!) || [];
        list.push({ old_text: edit.old_text, new_text: edit.new_text });
        grouped.set(edit.path!, list);
      }

      // Preflight all exact edits before changing any file.
      for (const [path, pathEdits] of grouped.entries()) {
        await editFile(path, pathEdits, true);
      }

      // New files must not overwrite existing paths.
      if (newFiles.length) {
        const existing = await readFiles(newFiles.map((item: any) => item.path));
        const collisions = (existing || []).filter((file: any) => !file.error).map((file: any) => file.path);
        if (collisions.length) {
          return Response.json({ error: "Se canceló el patch: ya existen rutas propuestas como archivos nuevos.", collisions }, { status: 409 });
        }
      }

      const before = await createCheckpoint("Qwen: respaldo previo a aplicar patch aprobado");
      const changes: any[] = [];
      for (const [path, pathEdits] of grouped.entries()) {
        try {
          const result = await editFile(path, pathEdits, false);
          changes.push({ path, action: "edited", ok: true, diff: String(result.diff || "").slice(0, 700) });
        } catch (error) {
          changes.push({ path, action: "edited", ok: false, error: String((error as any)?.message || error).slice(0, 300) });
        }
      }
      for (const file of newFiles) {
        try {
          const result = await writeFile(file.path!, file.content, false);
          changes.push({ path: file.path, action: "created", ok: true, bytes: result.bytes_written || file.content.length });
        } catch (error) {
          changes.push({ path: file.path, action: "created", ok: false, error: String((error as any)?.message || error).slice(0, 300) });
        }
      }

      const allApplied = changes.length > 0 && changes.every((item) => item.ok);
      let build: any = null;
      if (allApplied) {
        try {
          build = await runCommand("npm run build", undefined, 120000);
        } catch (error) {
          build = { exit_code: -1, stdout: "", stderr: String((error as any)?.message || error) };
        }
      }
      let after: any = null;
      if (allApplied && build?.exit_code === 0) {
        after = await createCheckpoint("Qwen: patch aprobado y build correcto");
      }
      return Response.json({
        ok: allApplied && build?.exit_code === 0,
        changes,
        build,
        checkpoint_before: before?.checkpoint_id || null,
        checkpoint_after: after?.checkpoint_id || null,
        note: allApplied && build?.exit_code === 0
          ? "Patch aplicado y build correcto. No se publicó la aplicación."
          : "El patch no quedó validado. El checkpoint previo permite volver al estado anterior. No se publicó la aplicación.",
      });
    }

    return Response.json({ error: "Operación no permitida." }, { status: 400 });
  } catch (error) {
    const message = String((error as any)?.message || error || "Error desconocido");
    return Response.json({ error: message.slice(0, 500) }, { status: message === "ADMIN_REQUIRED" ? 403 : 500 });
  }
}