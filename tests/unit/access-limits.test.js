import { it } from "vitest";
import assert from "node:assert/strict";
import { denialForUsage, monthStartIso, resolveCaps } from "../../src/lib/access/limits.js";
import { parseProviderLimitText, parseTokenLimit, parseUsername } from "../../src/lib/access/validate.js";

it("resolves and checks access limits", () => {
  const plan = { tokenLimit: 100, providerLimits: { claude: 40 } };

  assert.equal(resolveCaps({ role: "admin", tokenLimit: 0 }, plan), null);

  const inherited = resolveCaps({ role: "user", tokenLimit: null, providerLimits: null }, plan);
  assert.equal(inherited.tokenLimit, 100);
  assert.deepEqual(inherited.providerLimits, { claude: 40 });

  const unlimited = resolveCaps({ role: "user", tokenLimit: -1, providerLimits: {} }, plan);
  assert.equal(unlimited.tokenLimit, null);
  assert.deepEqual(unlimited.providerLimits, {});

  assert.deepEqual(denialForUsage({ tokenLimit: 0, providerLimits: {} }, {}), {
    status: 429,
    message: "Monthly token limit reached",
  });

  const providerBlock = denialForUsage({ tokenLimit: null, providerLimits: { claude: 0 } }, {});
  assert.equal(providerBlock.status, 429);
  assert.match(providerBlock.message, /claude/);

  assert.match(
    denialForUsage({ tokenLimit: 1000, providerLimits: { cursor: 10 } }, { cursor: 10, claude: 1 }).message,
    /cursor/
  );
  assert.equal(denialForUsage({ tokenLimit: 100, providerLimits: {} }, { claude: 50 }), null);

  assert.equal(monthStartIso(new Date("2026-09-15T12:00:00Z")), "2026-09-01T00:00:00.000Z");
  assert.equal(parseTokenLimit(""), null);
  assert.equal(parseTokenLimit(0), 0);
  assert.equal(parseTokenLimit(-1, { allowUnlimited: true }), -1);
  assert.throws(() => parseTokenLimit(-1), /whole number/);
  assert.equal(parseUsername("Example"), "example");
  assert.deepEqual(parseProviderLimitText("claude 100000\ncodex=5"), { claude: 100000, codex: 5 });
  assert.throws(() => parseProviderLimitText("claude"), /provider cap/);
});
