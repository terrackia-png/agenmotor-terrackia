import { describe, expect, it } from "vitest";
import { INVALID_TOOL_ARGUMENTS, invalidToolArgumentsMessage, parseToolArguments } from "../agent/tool-args.js";

describe("parseToolArguments", () => {
  it("no arguments is valid: tools without parameters keep working", () => {
    for (const raw of [undefined, null, "", "   ", "null", "{}"]) {
      expect(parseToolArguments(raw)).toEqual({ ok: true, args: {} });
    }
  });

  it("a JSON object (string or already parsed) is valid", () => {
    expect(parseToolArguments('{"task_id":"t1","output":"hecho"}')).toEqual({ ok: true, args: { task_id: "t1", output: "hecho" } });
    expect(parseToolArguments({ path: "a.txt" })).toEqual({ ok: true, args: { path: "a.txt" } });
  });

  it("broken JSON or a non-object is rejected with the reason", () => {
    for (const raw of ['{"task_id": "t1", "output": "a med', "{bad}", "[1,2]", "3", '"texto"', "true", [1], 7]) {
      const parsed = parseToolArguments(raw);
      expect(parsed.ok).toBe(false);
      expect((parsed as { error: string }).error.length).toBeGreaterThan(0);
    }
    expect((parseToolArguments("[1]") as { error: string }).error).toMatch(/array/);
    expect((parseToolArguments("{bad") as { error: string }).error).toMatch(/^invalid JSON/);
  });

  it("the message tells the model the tool did not run and how to correct it", () => {
    const msg = invalidToolArgumentsMessage("write_file", "invalid JSON (x)");
    expect(msg.startsWith(INVALID_TOOL_ARGUMENTS)).toBe(true);
    expect(msg).toContain("'write_file'");
    expect(msg).toContain("NOT executed");
  });
});
