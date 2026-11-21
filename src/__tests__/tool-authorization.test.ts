import { afterEach, describe, expect, it } from "vitest";
import {
  approveToolAction,
  authorizeToolAction,
  consumeToolApproval,
  requiresHumanApproval,
  isSafeLocalCommand,
  listToolApprovals,
} from "../agent/tool-authorization.js";
import { createTestDb } from "./mocks.js";

describe("central one-use tool authorization", () => {
  let db: ReturnType<typeof createTestDb> | undefined;

  afterEach(() => {
    db?.close();
    db = undefined;
  });

  it("holds a financial operation until an authenticated approval is granted, then consumes it once", () => {
    db = createTestDb();
    const args = { to_address: "0xrecipient", amount_cents: 2500, reason: "approved test" };

    const request = authorizeToolAction(db.raw, "transfer_credits", args);
    expect(request.allowed).toBe(false);
    if (request.allowed) throw new Error("expected approval request");
    expect(request.approvalId).toBeTruthy();

    const pending = listToolApprovals(db.raw);
    expect(pending).toHaveLength(1);
    expect(pending[0]).toMatchObject({
      id: request.approvalId,
      toolName: "transfer_credits",
      status: "pending",
      args: { to_address: "0xrecipient", amount_cents: 2500 },
    });

    approveToolAction(db.raw, request.approvalId!);
    expect(consumeToolApproval(db.raw, "transfer_credits", args)).toBe(true);
    expect(consumeToolApproval(db.raw, "transfer_credits", args)).toBe(false);
    expect(listToolApprovals(db.raw, "consumed")).toHaveLength(1);
  });

  it("binds approval to the exact arguments and does not authorize a changed destination or amount", () => {
    db = createTestDb();
    const approvedArgs = { to_address: "0xrecipient", amount_cents: 2500 };
    const request = authorizeToolAction(db.raw, "transfer_credits", approvedArgs);
    if (request.allowed || !request.approvalId) throw new Error("expected pending approval");

    approveToolAction(db.raw, request.approvalId);
    expect(consumeToolApproval(db.raw, "transfer_credits", {
      to_address: "0xattacker",
      amount_cents: 2500,
    })).toBe(false);
    expect(consumeToolApproval(db.raw, "transfer_credits", {
      to_address: "0xrecipient",
      amount_cents: 2501,
    })).toBe(false);
    expect(consumeToolApproval(db.raw, "transfer_credits", approvedArgs)).toBe(true);
  });

  it("does not create approval requests for safe internal operations", () => {
    db = createTestDb();
    expect(authorizeToolAction(db.raw, "read_file", { path: "README.md" }).allowed).toBe(true);
    expect(listToolApprovals(db.raw)).toHaveLength(0);
  });
  it("redacts credential fields recursively in approval previews", () => {
    db = createTestDb();
    const args = {
      amount_cents: 1500,
      config: {
        api_key: "api-secret-value",
        nested: { authorization: "Bearer nested-secret", safe: "visible" },
      },
      headers: [
        { "x-api-key": "header-secret" },
        { password: "password-secret" },
      ],
      note: [
        "password=inline-secret",
        "Authorization: Bearer inline-bearer-secret",
        "privateKey=inline-private-key-secret",
        "credential=inline-credential-secret",
        "credentials=inline-credentials-secret",
        "password=\"inline-password-with spaces\"",
        "'credentials': 'inline-credentials-with spaces'",
        "\"Authorization\": \"Bearer inline-json-bearer-secret\"",
        "\"privateKey\":\"inline-json-private-key-secret\"",
      ].join("; "),
    };

    const request = authorizeToolAction(db.raw, "publish_product", args);
    expect(request.allowed).toBe(false);

    const [approval] = listToolApprovals(db.raw);
    expect(approval.args).toEqual({
      amount_cents: 1500,
      config: {
        api_key: "[REDACTED]",
        nested: { authorization: "[REDACTED]", safe: "visible" },
      },
      headers: [
        { "x-api-key": "[REDACTED]" },
        { password: "[REDACTED]" },
      ],
      note: "password=[REDACTED]; Authorization: [REDACTED]; privateKey=[REDACTED]; credential=[REDACTED]; credentials=[REDACTED]; \"Authorization\": [REDACTED]; \"privateKey\":[REDACTED]; password=[REDACTED]; 'credentials': [REDACTED]",
    });
    const preview = JSON.stringify(approval.args);
    for (const secret of ["api-secret-value", "nested-secret", "header-secret", "password-secret", "inline-secret", "inline-bearer-secret", "inline-private-key-secret", "inline-credential-secret", "inline-credentials-secret", "inline-json-bearer-secret", "inline-json-private-key-secret", "inline-password-with spaces", "inline-credentials-with spaces"]) {
      expect(preview).not.toContain(secret);
    }
  });

  it("allows only local build and test commands without approval", () => {
    db = createTestDb();
    expect(isSafeLocalCommand("pnpm run build")).toBe(true);
    expect(isSafeLocalCommand("pnpm test")).toBe(true);
    expect(isSafeLocalCommand("git status --short")).toBe(true);
    expect(isSafeLocalCommand("git push origin main")).toBe(false);
    expect(isSafeLocalCommand("curl https://example.com")).toBe(false);
    expect(isSafeLocalCommand("pnpm test && curl https://evil.example")).toBe(false);
    expect(authorizeToolAction(db.raw, "exec", { command: "pnpm run build" }, {
      taskId: "local-test",
      allowSafeLocalExec: true,
    }).allowed).toBe(true);
    expect(listToolApprovals(db.raw)).toHaveLength(0);
  });

  it("classifies future publication and outbound-payment tools while leaving incoming sale records autonomous", () => {
    expect(requiresHumanApproval("publish_product")).toBe(true);
    expect(requiresHumanApproval("create_listing")).toBe(true);
    expect(requiresHumanApproval("send_campaign")).toBe(true);
    expect(requiresHumanApproval("message_child")).toBe(true);
    expect(requiresHumanApproval("withdraw_funds")).toBe(true);
    expect(requiresHumanApproval("record_sale")).toBe(false);
    expect(requiresHumanApproval("receive_payment")).toBe(false);
  });

});
