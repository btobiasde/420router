import { describe, expect, it } from "vitest";
import { validateRule, RULE_NAME_MAX } from "../../src/lib/insights/rules.js";

describe("validateRule", () => {
  it("accepts a plain upgrade rule and trims input", () => {
    expect(validateRule({ from: "  claude-opus-5 ", to: " cc/claude-opus-5-5 " })).toEqual({
      ok: true,
      rule: { from: "claude-opus-5", to: "cc/claude-opus-5-5" },
    });
  });

  it("accepts prefixed sources and thinking suffixes", () => {
    expect(validateRule({ from: "cc/claude-opus-5", to: "cc/claude-opus-5-5(high)" }).ok).toBe(true);
  });

  it("requires both fields", () => {
    expect(validateRule({ to: "cc/x" })).toMatchObject({ ok: false, field: "from" });
    expect(validateRule({ from: "x" })).toMatchObject({ ok: false, field: "to" });
    expect(validateRule(null)).toMatchObject({ ok: false });
  });

  it("requires provider/model as target", () => {
    expect(validateRule({ from: "a", to: "claude-opus-5-5" })).toMatchObject({ ok: false, field: "to" });
    expect(validateRule({ from: "a", to: "/claude" })).toMatchObject({ ok: false, field: "to" });
    expect(validateRule({ from: "a", to: "cc/" })).toMatchObject({ ok: false, field: "to" });
  });

  it("rejects self-references", () => {
    expect(validateRule({ from: "cc/x", to: "cc/x" })).toMatchObject({ ok: false, field: "to" });
  });

  it("rejects unsafe characters", () => {
    for (const bad of ["a b", "a\"b", "a<script>", "a;b", "a\nb", "a`b"]) {
      expect(validateRule({ from: bad, to: "cc/x" }).ok).toBe(false);
      expect(validateRule({ from: "x", to: `cc/${bad}` }).ok).toBe(false);
    }
  });

  it("caps the length", () => {
    const long = "a".repeat(RULE_NAME_MAX + 1);
    expect(validateRule({ from: long, to: "cc/x" })).toMatchObject({ ok: false, field: "from" });
  });

  it("rejects chains in both directions", () => {
    const existing = [{ from: "claude-opus-5", to: "cc/claude-opus-5-5" }];
    expect(validateRule({ from: "opus", to: "cc/claude-opus-5" }, existing)).toMatchObject({ ok: false, field: "to" });
    expect(validateRule({ from: "claude-opus-5-5", to: "cc/claude-fable-5-2" }, existing)).toMatchObject({ ok: false, field: "from" });
  });

  it("allows replacing an existing rule's own target", () => {
    const existing = [{ from: "claude-opus-5", to: "cc/claude-opus-5-5" }];
    expect(validateRule({ from: "claude-opus-5", to: "cc/claude-fable-5-2" }, existing).ok).toBe(true);
  });
});
