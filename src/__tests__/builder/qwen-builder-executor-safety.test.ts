import { afterEach, describe, expect, it } from "vitest";
import { QwenBuilderExecutor } from "../../builder/qwen-builder-executor.js";

const originalLocalOnly = process.env.TERRACKIA_LOCAL_ONLY;

afterEach(() => {
  if (originalLocalOnly === undefined) {
    delete process.env.TERRACKIA_LOCAL_ONLY;
  } else {
    process.env.TERRACKIA_LOCAL_ONLY = originalLocalOnly;
  }
});

describe("Qwen builder local-only boundary", () => {
  it.each([undefined, "false", "0", ""])(
    "refuses to initialize unless TERRACKIA_LOCAL_ONLY is explicitly true (value: %s)",
    (value) => {
      if (value === undefined) {
        delete process.env.TERRACKIA_LOCAL_ONLY;
      } else {
        process.env.TERRACKIA_LOCAL_ONLY = value;
      }

      expect(
        () => new QwenBuilderExecutor({ db: undefined as never }),
      ).toThrow("QwenBuilderExecutor requires TERRACKIA_LOCAL_ONLY=true");
    },
  );
});
