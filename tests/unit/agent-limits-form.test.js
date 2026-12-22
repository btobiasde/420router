import { describe, it, expect } from "vitest";
import {
  EMPTY_EDITS,
  buildForm,
  buildModelOptions,
  editMax,
  editModel,
  isDirty,
  parseLimit,
  removeModel,
  resolveModelId,
  runningLabel,
  toPayload,
} from "../../src/app/(dashboard)/dashboard/providers/[id]/agentLimitsForm.js";

const server = { max: 8, models: { "claude-opus-5-6": 4 } };

describe("parseLimit", () => {
  it("accepts 1..1000 and treats empty as no limit", () => {
    expect(parseLimit("1")).toEqual({ valid: true, value: 1 });
    expect(parseLimit(" 1000 ")).toEqual({ valid: true, value: 1000 });
    expect(parseLimit("")).toEqual({ valid: true, value: null });
    expect(parseLimit(null)).toEqual({ valid: true, value: null });
  });

  it("rejects everything else", () => {
    for (const text of ["0", "1001", "-1", "1.5", "1e2", "abc"]) {
      expect(parseLimit(text).valid).toBe(false);
    }
  });
});

describe("edits over live data", () => {
  it("is clean without edits", () => {
    const form = buildForm(server, EMPTY_EDITS);
    expect(form).toEqual({ max: "8", models: [{ id: "claude-opus-5-6", value: "4" }] });
    expect(isDirty(server, form)).toBe(false);
  });

  it("keeps edited fields and follows the server for untouched ones", () => {
    const edits = editMax(server, EMPTY_EDITS, "12");
    const refreshed = { max: 9, models: { "claude-opus-5-6": 5, other: 2 } };
    const form = buildForm(refreshed, edits);
    expect(form.max).toBe("12");
    expect(form.models).toEqual([{ id: "claude-opus-5-6", value: "5" }, { id: "other", value: "2" }]);
  });

  it("drops an edit that returns to the saved value", () => {
    const edits = editMax(server, editMax(server, EMPTY_EDITS, "3"), "8");
    expect(edits).toEqual({ models: {} });
  });

  it("adds, removes and serialises model limits", () => {
    let edits = editModel(server, EMPTY_EDITS, "new-model", "");
    expect(isDirty(server, buildForm(server, edits))).toBe(false);
    edits = editModel(server, edits, "new-model", "2");
    edits = removeModel(server, edits, "claude-opus-5-6");
    edits = editMax(server, edits, "");
    const form = buildForm(server, edits);
    expect(isDirty(server, form)).toBe(true);
    expect(toPayload(form)).toEqual({ valid: true, payload: { max: null, models: { "new-model": 2 } } });
  });

  it("forgets a removed row that was never saved", () => {
    const edits = removeModel(server, editModel(server, EMPTY_EDITS, "new-model", "2"), "new-model");
    expect(edits).toEqual({ models: {} });
  });

  it("flags invalid input as dirty and not saveable", () => {
    const form = buildForm(server, editMax(server, EMPTY_EDITS, "0"));
    expect(isDirty(server, form)).toBe(true);
    expect(toPayload(form).valid).toBe(false);
  });
});

describe("helpers", () => {
  it("labels running counts", () => {
    expect(runningLabel(3, 8)).toBe("3 of 8 running");
    expect(runningLabel(undefined, null)).toBe("0 running");
  });

  it("deduplicates model options", () => {
    expect(buildModelOptions([{ id: "a" }, { id: "a", name: "A" }, {}])).toEqual([{ id: "a", name: "a" }]);
  });

  it("strips a provider prefix only from unknown ids", () => {
    const options = [{ id: "openrouter/auto", name: "Auto" }];
    expect(resolveModelId("cc/claude-opus-5-6", options, ["cc"])).toBe("claude-opus-5-6");
    expect(resolveModelId("openrouter/auto", options, ["openrouter"])).toBe("openrouter/auto");
  });
});
