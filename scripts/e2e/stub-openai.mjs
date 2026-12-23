/**
 * Reply helper for the scripted OpenAI-compatible stubs of the E2E slices.
 *
 * llama-server answers a request with "stream": true as Server-Sent Events (chat.completion.chunk
 * objects, then "data: [DONE]"); the stubs must do the same, or the client reads an empty stream.
 * Requests without "stream": true (the driver's own probes) keep the plain JSON answer.
 *
 * replyChat(res, status, completion, requestBody, { cut }):
 *   - status != 200 or no stream requested -> JSON body, unchanged behaviour.
 *   - stream requested -> SSE: role chunk, content and tool-call arguments split across chunks,
 *     finish_reason chunk, usage chunk when stream_options.include_usage, then [DONE].
 *   - cut: "socket" -> sends the first half of the chunks and destroys the connection (server crash
 *     mid-answer); "end" -> sends the first half and ends the response cleanly, with no
 *     finish_reason and no [DONE] (a proxy or server that closes early).
 */
const sse = (res, obj) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
const halves = (s) => { const t = String(s ?? ""); const m = Math.ceil(t.length / 2); return t.length > 1 ? [t.slice(0, m), t.slice(m)] : [t]; };

export function streamChunks(completion, requestBody) {
  const choice = completion.choices?.[0] ?? {};
  const msg = choice.message ?? {};
  const base = { id: completion.id, object: "chat.completion.chunk", created: completion.created, model: completion.model };
  const chunk = (delta, finish = null) => ({ ...base, choices: [{ index: 0, delta, finish_reason: finish }] });
  const out = [chunk({ role: "assistant", content: null })];
  if (typeof msg.content === "string" && msg.content.length > 0) for (const p of halves(msg.content)) out.push(chunk({ content: p }));
  (msg.tool_calls ?? []).forEach((tc, index) => {
    out.push(chunk({ tool_calls: [{ index, id: tc.id, type: "function", function: { name: tc.function.name, arguments: "" } }] }));
    for (const p of halves(tc.function.arguments)) out.push(chunk({ tool_calls: [{ index, function: { arguments: p } }] }));
  });
  out.push(chunk({}, choice.finish_reason ?? "stop"));
  if (requestBody?.stream_options?.include_usage && completion.usage) out.push({ ...base, choices: [], usage: completion.usage });
  return out;
}

export function replyChat(res, status, completion, requestBody, { cut } = {}) {
  if (status !== 200 || requestBody?.stream !== true || completion?.object !== "chat.completion") {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(completion));
    return;
  }
  res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
  const chunks = streamChunks(completion, requestBody);
  if (cut) {
    // Keep the role chunk and the first half of the answer chunks (content, tool-call header and
    // arguments); never the finish_reason chunk nor the usage chunk.
    const finishAt = chunks.findIndex((c) => c.choices?.[0]?.finish_reason);
    const keep = 1 + Math.max(1, Math.ceil((finishAt - 1) / 2));
    for (const c of chunks.slice(0, keep)) sse(res, c);
    if (cut === "socket") setTimeout(() => res.socket?.destroy(), 50);
    else res.end();
    return;
  }
  for (const c of chunks) sse(res, c);
  res.write("data: [DONE]\n\n");
  res.end();
}
