import { useState, useEffect, useRef, useCallback } from "react";
import { base44 } from "@/api/base44Client";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { useToast } from "@/components/ui/use-toast";
import {
  Hammer, Send, Loader2, CheckCircle, XCircle, Sparkles, RotateCcw,
  FileCode, Terminal, Wifi, WifiOff, ShieldCheck, RefreshCw
} from "lucide-react";

const QWEN_URL = "http://127.0.0.1:8080";

const SYSTEM_RULES = [
  "Sos Qwen3-Coder, el único constructor de código de Terrackia.",
  "TERRY es asesor; JARVIS coordina. No reemplaces esos roles.",
  "Presupuesto cero. No agregues servicios pagos, suscripciones ni dependencias nuevas.",
  "No cambies autenticación, RLS, secretos, credenciales, pagos, transferencias, retiros ni publicación externa.",
  "No inventes archivos ni fragmentos actuales. old_text debe copiarse exactamente del contexto recibido.",
  "Proponé el menor cambio posible y devolvé JSON válido, sin Markdown ni texto fuera del JSON.",
].join("\n");

function unwrap(result) {
  return result?.data ?? result ?? {};
}

function extractJson(raw) {
  const text = String(raw || "").replace(/```json/gi, "").replace(/```/g, "").trim();
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end <= start) throw new Error("Qwen no devolvió un objeto JSON válido.");
  return JSON.parse(text.slice(start, end + 1));
}

async function readQwenModel() {
  const response = await fetch(`${QWEN_URL}/v1/models`, { method: "GET", cache: "no-store" });
  if (!response.ok) throw new Error(`Qwen respondió HTTP ${response.status}.`);
  const payload = await response.json();
  const model = payload?.data?.[0]?.id;
  if (!model) throw new Error("Qwen está activo, pero no publicó un modelo en /v1/models.");
  return model;
}

async function askQwen(model, messages, maxTokens = 2400) {
  const response = await fetch(`${QWEN_URL}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({
      model,
      messages,
      temperature: 0.1,
      top_p: 0.9,
      max_tokens: maxTokens,
      stream: false
    })
  });
  const raw = await response.text();
  if (!response.ok) throw new Error(`Qwen respondió HTTP ${response.status}: ${raw.slice(0, 400)}`);
  const payload = JSON.parse(raw);
  const answer = payload?.choices?.[0]?.message?.content;
  if (typeof answer !== "string" || !answer.trim()) throw new Error("Qwen devolvió una respuesta vacía.");
  return answer;
}

export default function Builder() {
  const { toast } = useToast();
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [conversationId, setConversationId] = useState(null);
  const [pendingPatch, setPendingPatch] = useState(null);
  const [changes, setChanges] = useState([]);
  const [build, setBuild] = useState(null);
  const [qwenState, setQwenState] = useState("checking");
  const [modelId, setModelId] = useState("");
  const [connectionError, setConnectionError] = useState("");
  const scrollRef = useRef(null);

  const probeQwen = useCallback(async () => {
    setQwenState("checking");
    setConnectionError("");
    try {
      const model = await readQwenModel();
      setModelId(model);
      setQwenState("connected");
      return model;
    } catch (error) {
      setQwenState("offline");
      const message = String(error?.message || error);
      setConnectionError(
        message.includes("Failed to fetch") || message.includes("NetworkError")
          ? "No se pudo acceder a 127.0.0.1:8080. Comprobá que llama-server esté activo y permita el origen de Terrackia por CORS."
          : message
      );
      return null;
    }
  }, []);

  const loadConversation = useCallback(async () => {
    try {
      const { items: convs } = await base44.entities.AgentConversation.filter(
        { agent_id: "qwen-builder", status: "open" },
        { sort: "-created_date", limit: 1 }
      );
      if (!convs.length) return;
      const conv = convs[0];
      setConversationId(conv.id);
      const { items: msgs } = await base44.entities.AgentMessage.filter(
        { conversation_id: conv.id },
        { sort: "created_date", limit: 30, fields: ["role", "content", "created_at"] }
      );
      setMessages(msgs.map((item) => ({
        role: item.role,
        content: item.content,
        created_at: item.created_at
      })));
    } catch (error) {
      console.warn("No se pudo recuperar la conversación Qwen:", error?.message || error);
    }
  }, []);

  useEffect(() => {
    loadConversation();
    probeQwen();
  }, [loadConversation, probeQwen]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages, loading, applying, pendingPatch]);

  const saveMessage = async (convId, role, text) => {
    try {
      await base44.entities.AgentMessage.create({
        conversation_id: convId,
        agent_id: "qwen-builder",
        agent_name: "Qwen Constructor",
        role,
        content: String(text || "").slice(0, 5000),
        message_type: role === "user" ? "question" : "explanation",
        created_at: new Date().toISOString()
      });
      await base44.entities.AgentConversation.update(convId, { last_message_at: new Date().toISOString() });
    } catch (error) {
      console.warn("No se pudo guardar el historial Qwen:", error?.message || error);
    }
  };

  const newSession = async () => {
    if (conversationId) {
      try {
        await base44.entities.AgentConversation.update(conversationId, { status: "archived" });
      } catch {}
    }
    setConversationId(null);
    setMessages([]);
    setPendingPatch(null);
    setChanges([]);
    setBuild(null);
  };

  const send = async (text) => {
    const message = String(text ?? input).trim();
    if (!message || loading || applying) return;
    setInput("");
    setLoading(true);
    setPendingPatch(null);
    setChanges([]);
    setBuild(null);

    const userMessage = { role: "user", content: message, created_at: new Date().toISOString() };
    setMessages((previous) => [...previous, userMessage]);

    let activeConversation = conversationId;
    try {
      if (!activeConversation) {
        const conv = await base44.entities.AgentConversation.create({
          agent_id: "qwen-builder",
          agent_name: "Qwen Constructor",
          title: message.slice(0, 80),
          status: "open"
        });
        activeConversation = conv.id;
        setConversationId(conv.id);
      }
      await saveMessage(activeConversation, "user", message);

      const model = modelId || await probeQwen();
      if (!model) throw new Error(connectionError || "Qwen local no está disponible.");

      const listingResponse = await base44.functions.invoke("qwenBuilder", { operation: "list" });
      const listing = unwrap(listingResponse);
      if (listing.error) throw new Error(listing.error);
      const availableFiles = Array.isArray(listing.files) ? listing.files : [];
      if (!availableFiles.length) throw new Error("Qwen no recibió una lista de archivos permitidos.");

      const history = messages.slice(-4).map((item) => ({
        role: item.role === "assistant" ? "assistant" : "user",
        content: String(item.content || "").slice(0, 900)
      }));
      const planRaw = await askQwen(model, [
        { role: "system", content: SYSTEM_RULES + "\nPrimera fase: seleccioná hasta 5 archivos relevantes. Respondé SOLO JSON: { \"files_to_read\": [\"ruta\"], \"plan\": \"objetivo breve\" }." },
        ...history,
        { role: "user", content: `PEDIDO ACTUAL:\n${message}\n\nARCHIVOS DISPONIBLES:\n${availableFiles.join("\n")}\n\nNo inventes rutas. Si es una consulta sin cambios de código, devolvé files_to_read vacío y explicá el motivo en plan.` }
      ], 650);
      const plan = extractJson(planRaw);
      const selectedPaths = (Array.isArray(plan.files_to_read) ? plan.files_to_read : [])
        .filter((path) => availableFiles.includes(path))
        .slice(0, 5);

      if (!selectedPaths.length) {
        const reply = String(plan.plan || "No se requieren cambios de código para esta consulta.");
        setMessages((previous) => [...previous, { role: "assistant", content: reply, created_at: new Date().toISOString() }]);
        await saveMessage(activeConversation, "assistant", reply);
        return;
      }

      const contextResponse = await base44.functions.invoke("qwenBuilder", {
        operation: "context",
        paths: selectedPaths
      });
      const context = unwrap(contextResponse);
      if (context.error) throw new Error(context.error);
      const files = (context.files || []).filter((file) => typeof file.content === "string");
      if (!files.length) throw new Error("No se pudieron leer los archivos seleccionados.");

      const patchRaw = await askQwen(model, [
        { role: "system", content: SYSTEM_RULES + "\nSegunda fase: generá un patch exacto. Respondé SOLO JSON con esta forma: { \"summary\": \"...\", \"edits\": [{ \"path\": \"...\", \"old_text\": \"fragmento exacto\", \"new_text\": \"reemplazo\" }], \"new_files\": [{ \"path\": \"...\", \"content\": \"archivo completo\" }] }. No uses old_text vacío. No incluyas archivos sin cambios. Máximo 12 edits y 2 archivos nuevos. No modifiques dependencias, autenticación, RLS, secretos ni flujos financieros." },
        { role: "user", content: `PEDIDO:\n${message}\n\nPLAN:\n${String(plan.plan || "")}\n\nARCHIVOS ACTUALES:\n${files.map((file) => `--- ${file.path} ---\n${file.content}`).join("\n\n")}\n\nSi no hay un cambio seguro y preciso, devolvé edits y new_files vacíos y explicá por qué en summary.` }
      ], 3000);
      const patch = extractJson(patchRaw);
      const normalized = {
        summary: String(patch.summary || "Patch propuesto por Qwen."),
        edits: Array.isArray(patch.edits) ? patch.edits.slice(0, 12) : [],
        new_files: Array.isArray(patch.new_files) ? patch.new_files.slice(0, 2) : []
      };
      setPendingPatch(normalized);
      const reply = normalized.summary + (
        normalized.edits.length || normalized.new_files.length
          ? `\n\nPatch preparado: ${normalized.edits.length} edición(es), ${normalized.new_files.length} archivo(s) nuevo(s). Todavía no se aplicó nada.`
          : "\n\nNo se propusieron cambios de código."
      );
      setMessages((previous) => [...previous, { role: "assistant", content: reply, created_at: new Date().toISOString() }]);
      await saveMessage(activeConversation, "assistant", reply);
    } catch (error) {
      const errorMessage = String(error?.message || error);
      setMessages((previous) => [...previous, {
        role: "assistant",
        content: `No se aplicó ningún cambio. Error: ${errorMessage}`,
        created_at: new Date().toISOString()
      }]);
      toast({ variant: "destructive", title: "Qwen no pudo preparar el patch", description: errorMessage.slice(0, 220) });
    } finally {
      setLoading(false);
    }
  };

  const applyPatch = async () => {
    if (!pendingPatch || applying) return;
    setApplying(true);
    setChanges([]);
    setBuild(null);
    try {
      const response = await base44.functions.invoke("qwenBuilder", {
        operation: "apply",
        approved: true,
        edits: pendingPatch.edits,
        new_files: pendingPatch.new_files
      });
      const result = unwrap(response);
      if (result.error) throw new Error(result.error);
      setChanges(result.changes || []);
      setBuild(result.build || null);
      setPendingPatch(null);
      const success = result.ok === true;
      const report = [
        success ? "Qwen aplicó el patch y el build pasó." : "El patch no quedó validado.",
        `Checkpoint previo: ${result.checkpoint_before || "no informado"}`,
        result.checkpoint_after ? `Checkpoint final: ${result.checkpoint_after}` : "No se creó checkpoint final porque el build no confirmó éxito.",
        result.note || "La aplicación no fue publicada."
      ].join("\n");
      setMessages((previous) => [...previous, { role: "assistant", content: report, created_at: new Date().toISOString() }]);
      if (conversationId) await saveMessage(conversationId, "assistant", report);
      toast({
        title: success ? "Patch aplicado y verificado" : "Patch aplicado sin validación completa",
        description: success ? "Build correcto. No se publicó." : "Revisá el resultado y el checkpoint previo.",
        variant: success ? "default" : "destructive"
      });
    } catch (error) {
      const message = String(error?.message || error);
      toast({ variant: "destructive", title: "No se pudo aplicar el patch", description: message.slice(0, 220) });
      setMessages((previous) => [...previous, { role: "assistant", content: `Aplicación bloqueada: ${message}`, created_at: new Date().toISOString() }]);
    } finally {
      setApplying(false);
    }
  };

  const buildOk = build?.exit_code === 0;
  const hasPatch = Boolean(pendingPatch && (pendingPatch.edits.length || pendingPatch.new_files.length));

  return (
    <div className="space-y-4 max-w-4xl mx-auto">
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div>
          <h1 className="text-2xl font-bold flex items-center gap-2">
            <Hammer className="w-7 h-7 text-brand" /> Constructor Qwen de Terrackia
          </h1>
          <p className="text-muted-foreground text-sm mt-1">
            Qwen construye. TERRY asesora. JARVIS coordina. Cada patch requiere aprobación humana.
          </p>
        </div>
        <Button variant="outline" size="sm" onClick={newSession} disabled={loading || applying}>
          <RotateCcw className="w-4 h-4 mr-2" /> Nueva sesión
        </Button>
      </div>

      <Card>
        <CardContent className="p-4 flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3">
            {qwenState === "connected"
              ? <Wifi className="w-5 h-5 text-green-600" />
              : qwenState === "checking"
                ? <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                : <WifiOff className="w-5 h-5 text-amber-600" />}
            <div>
              <p className="font-semibold text-sm">
                {qwenState === "connected" ? "Qwen local conectado" : qwenState === "checking" ? "Comprobando Qwen local…" : "Qwen local no disponible"}
              </p>
              <p className="text-xs text-muted-foreground">
                {modelId || "http://127.0.0.1:8080/v1"}
              </p>
            </div>
          </div>
          <Button size="sm" variant="outline" onClick={probeQwen} disabled={qwenState === "checking"}>
            <RefreshCw className="w-4 h-4 mr-2" /> Comprobar
          </Button>
        </CardContent>
        {connectionError && (
          <div className="px-4 pb-4 text-xs text-amber-700 dark:text-amber-400">
            {connectionError}
          </div>
        )}
      </Card>

      <Card className="flex flex-col h-[55vh]">
        <div ref={scrollRef} className="flex-1 overflow-y-auto p-4 space-y-4">
          {messages.length === 0 && !loading && (
            <div className="text-center py-8 space-y-4">
              <Sparkles className="w-10 h-10 mx-auto text-brand/60" />
              <p className="text-muted-foreground text-sm">
                Pedile a Qwen que audite o repare un módulo. Primero prepara un patch; no modifica archivos hasta tu aprobación.
              </p>
              <div className="flex flex-wrap gap-2 justify-center max-w-lg mx-auto">
                {[
                  "Auditar la integración real entre Qwen, JARVIS y Agenmotor.",
                  "Revisar el control de permisos y las aprobaciones humanas.",
                  "Detectar errores de compilación y proponer una reparación mínima."
                ].map((suggestion) => (
                  <button
                    key={suggestion}
                    onClick={() => send(suggestion)}
                    className="text-xs px-3 py-1.5 rounded-full border border-border bg-muted/50 hover:bg-brand/10 hover:border-brand/30 transition-colors text-muted-foreground hover:text-brand text-left"
                    disabled={loading || applying}
                  >
                    {suggestion}
                  </button>
                ))}
              </div>
            </div>
          )}
          {messages.map((item, index) => (
            <div key={index} className={`flex ${item.role === "user" ? "justify-end" : "justify-start"}`}>
              <div className={`max-w-[90%] rounded-lg px-4 py-2.5 text-sm whitespace-pre-wrap ${
                item.role === "user" ? "bg-brand text-white" : "bg-muted text-foreground border border-border"
              }`}>
                {item.content}
              </div>
            </div>
          ))}
          {(loading || applying) && (
            <div className="flex justify-start">
              <div className="bg-muted border border-border rounded-lg px-4 py-2.5 flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 className="w-4 h-4 animate-spin" />
                {loading ? "Qwen está leyendo y preparando el patch…" : "Aplicando patch aprobado y ejecutando build…"}
              </div>
            </div>
          )}
        </div>
        <div className="border-t p-3 flex gap-2">
          <Textarea
            value={input}
            onChange={(event) => setInput(event.target.value)}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); send(); } }}
            placeholder="Ej.: Qwen, revisá el puente de Agenmotor y proponé una reparación…"
            className="min-h-[44px] max-h-32 resize-none"
            disabled={loading || applying}
          />
          <Button onClick={() => send()} disabled={loading || applying || !input.trim()} size="icon" className="h-auto">
            {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </Button>
        </div>
      </Card>

      {pendingPatch && (
        <Card>
          <CardContent className="pt-5 space-y-3">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-amber-600" />
              <h3 className="font-semibold text-sm">Patch pendiente de tu aprobación</h3>
            </div>
            <p className="text-sm">{pendingPatch.summary}</p>
            <div className="space-y-3">
              {pendingPatch.edits.map((edit, index) => (
                <details key={index} className="rounded border p-3">
                  <summary className="cursor-pointer text-xs font-mono flex items-center gap-2">
                    <FileCode className="w-4 h-4 text-muted-foreground" />
                    {edit.path} — editar
                  </summary>
                  <div className="grid gap-2 mt-3">
                    <div>
                      <p className="text-[11px] font-semibold text-red-600 mb-1">ANTES</p>
                      <pre className="text-xs p-2 rounded bg-muted overflow-x-auto whitespace-pre-wrap max-h-40">{String(edit.old_text || "")}</pre>
                    </div>
                    <div>
                      <p className="text-[11px] font-semibold text-green-700 mb-1">DESPUÉS</p>
                      <pre className="text-xs p-2 rounded bg-muted overflow-x-auto whitespace-pre-wrap max-h-40">{String(edit.new_text || "")}</pre>
                    </div>
                  </div>
                </details>
              ))}
              {pendingPatch.new_files.map((file, index) => (
                <details key={index} className="rounded border p-3">
                  <summary className="cursor-pointer text-xs font-mono flex items-center gap-2">
                    <FileCode className="w-4 h-4 text-muted-foreground" />
                    {file.path} — crear archivo
                  </summary>
                  <pre className="text-xs p-2 rounded bg-muted overflow-x-auto whitespace-pre-wrap max-h-48 mt-3">{String(file.content || "")}</pre>
                </details>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              Se guardará un checkpoint antes del cambio. El sistema ejecutará el build, pero no publicará la aplicación ni realizará acciones externas.
            </p>
            <div className="flex gap-2 flex-wrap">
              <Button onClick={applyPatch} disabled={applying || loading || !hasPatch}>
                {applying && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                Aprobar y aplicar patch
              </Button>
              <Button variant="outline" onClick={() => setPendingPatch(null)} disabled={applying}>
                Rechazar patch
              </Button>
            </div>
          </CardContent>
        </Card>
      )}

      {changes.length > 0 && (
        <Card>
          <CardContent className="pt-5">
            <h3 className="font-semibold text-sm mb-3 flex items-center gap-2">
              <FileCode className="w-4 h-4" /> Archivos modificados ({changes.length})
            </h3>
            <div className="space-y-2">
              {changes.map((change, index) => (
                <div key={index} className={`flex items-start gap-2 p-2.5 rounded-lg text-sm ${
                  change.ok ? "bg-green-50 dark:bg-green-900/20" : "bg-red-50 dark:bg-red-900/20"
                }`}>
                  {change.ok
                    ? <CheckCircle className="w-4 h-4 text-green-600 shrink-0 mt-0.5" />
                    : <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />}
                  <div className="flex-1 min-w-0">
                    <span className="font-mono text-xs">[{change.action}] {change.path}</span>
                    {change.error && <div className="text-xs text-red-600 mt-0.5">{change.error}</div>}
                    {change.diff && <pre className="text-xs text-muted-foreground mt-1 max-h-28 overflow-y-auto whitespace-pre-wrap">{change.diff}</pre>}
                  </div>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {build && (
        <Card>
          <CardContent className="pt-5">
            <h3 className="font-semibold text-sm mb-3 flex items-center gap-2">
              <Terminal className="w-4 h-4" /> Build
              <span className={`ml-2 text-xs px-2 py-0.5 rounded-full ${
                buildOk ? "bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400" : "bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"
              }`}>
                {buildOk ? "PASÓ" : `FALLÓ (exit ${build.exit_code})`}
              </span>
            </h3>
            {build.stderr && (
              <pre className={`text-xs p-3 rounded-lg max-h-48 overflow-y-auto whitespace-pre-wrap ${buildOk ? "bg-muted" : "bg-red-50 dark:bg-red-900/20 text-red-700 dark:text-red-400"}`}>
                {String(build.stderr).slice(0, 1800)}
              </pre>
            )}
            {build.stdout && buildOk && (
              <pre className="text-xs p-3 rounded-lg max-h-32 overflow-y-auto whitespace-pre-wrap bg-muted mt-2">
                {String(build.stdout).slice(-700)}
              </pre>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}