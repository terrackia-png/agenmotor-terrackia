/**
 * Tool-call arguments from the brain: a tool only runs with a valid JSON object.
 *
 * - No arguments (empty or blank string, "null", undefined/null, or an object already parsed)
 *   is fine: tools without parameters keep working.
 * - Anything else that is not a JSON object (broken JSON, an array, a number, a string) is
 *   rejected: the tool does NOT run and the model gets INVALID_TOOL_ARGUMENTS to correct the call.
 */
export type ParsedToolArguments =
  | { ok: true; args: Record<string, unknown> }
  | { ok: false; error: string };

export const INVALID_TOOL_ARGUMENTS = "INVALID_TOOL_ARGUMENTS";

export function parseToolArguments(raw: unknown): ParsedToolArguments {
  if (raw === undefined || raw === null) return { ok: true, args: {} };
  if (typeof raw === "object") {
    return Array.isArray(raw)
      ? { ok: false, error: "arguments must be a JSON object, got an array" }
      : { ok: true, args: raw as Record<string, unknown> };
  }
  if (typeof raw !== "string") return { ok: false, error: `arguments must be a JSON object, got ${typeof raw}` };
  if (raw.trim() === "") return { ok: true, args: {} };
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch (error) {
    return { ok: false, error: `invalid JSON (${error instanceof Error ? error.message : String(error)})` };
  }
  if (value === null) return { ok: true, args: {} };
  if (typeof value !== "object" || Array.isArray(value)) {
    return { ok: false, error: `arguments must be a JSON object, got ${Array.isArray(value) ? "an array" : typeof value}` };
  }
  return { ok: true, args: value as Record<string, unknown> };
}

/** The tool result the model reads when its call was rejected. */
export function invalidToolArgumentsMessage(toolName: string, error: string): string {
  return `${INVALID_TOOL_ARGUMENTS}: the arguments for '${toolName}' are not valid: ${error}. ` +
    "The tool was NOT executed. Call it again with its arguments as one valid JSON object.";
}
