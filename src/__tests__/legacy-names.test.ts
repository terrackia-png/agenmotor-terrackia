/**
 * E2.4: JARVIS -> TERRY. The old token name keeps working with a one-time deprecation warning.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  deprecatedNamesUsed,
  getTerrySecureToken,
  resetDeprecationWarningsForTests,
  warnDeprecatedName,
} from "../runtime/legacy-names.js";

beforeEach(() => resetDeprecationWarningsForTests());
afterEach(() => resetDeprecationWarningsForTests());

describe("getTerrySecureToken", () => {
  it("uses TERRY_SECURE_TOKEN without any deprecation warning", () => {
    expect(getTerrySecureToken({ TERRY_SECURE_TOKEN: "new" })).toBe("new");
    expect(deprecatedNamesUsed()).toEqual([]);
  });

  it("section 15: with both names set, the new one wins and a warning is recorded", () => {
    expect(getTerrySecureToken({ TERRY_SECURE_TOKEN: "new", JARVIS_SECURE_TOKEN: "old" })).toBe("new");
    expect(deprecatedNamesUsed()).toEqual(["JARVIS_SECURE_TOKEN+TERRY_SECURE_TOKEN"]);
  });

  it("falls back to JARVIS_SECURE_TOKEN and records the deprecation", () => {
    expect(getTerrySecureToken({ JARVIS_SECURE_TOKEN: "old" })).toBe("old");
    expect(deprecatedNamesUsed()).toEqual(["JARVIS_SECURE_TOKEN"]);
  });

  it("returns undefined when neither name is set", () => {
    expect(getTerrySecureToken({})).toBeUndefined();
    expect(deprecatedNamesUsed()).toEqual([]);
  });
});

describe("warnDeprecatedName", () => {
  it("warns only once per name", () => {
    expect(warnDeprecatedName("jarvis-secure-token", "terry-secure-token")).toBe(true);
    expect(warnDeprecatedName("jarvis-secure-token", "terry-secure-token")).toBe(false);
    expect(deprecatedNamesUsed()).toEqual(["jarvis-secure-token"]);
  });
});
