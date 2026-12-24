import { describe, it, expect, beforeEach } from "vitest";
import { trackPrefix, rewriteCause, resetPrefixTracker } from "../../open-sse/services/prefixTracker.js";

const NOW = 1e12;
const tool = (name) => ({ name, description: "d", input_schema: { type: "object" } });
const text = (t) => ({ type: "text", text: t });
const assistant = (t = "ok") => ({ role: "assistant", content: [text(t)] });
const user = (t) => ({ role: "user", content: [text(t)] });
const toolResult = (content) => ({ role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content }] });

function baseBody() {
  return {
    model: "m",
    tools: [tool("a"), tool("b")],
    system: [text("x-anthropic-billing-header: 1"), text("You are")],
    thinking: { type: "adaptive" },
    output_config: { effort: "high" },
    messages: [{ role: "user", content: [text("reminder"), text("hi")] }],
  };
}

function bodyWith(messages, extra = {}) {
  return { ...baseBody(), messages, ...extra };
}

function conversationWithToolResult() {
  return bodyWith([...baseBody().messages, assistant(), toolResult("x".repeat(40000))]);
}

function track(body, now = NOW, connectionId = "c1") {
  return trackPrefix({ sessionId: "s", body, model: "m", connectionId, now });
}

beforeEach(() => resetPrefixTracker());

describe("trackPrefix and rewriteCause", () => {
  it("1. first request is new", () => {
    const result = track(baseBody());
    expect(result.kind).toBe("new");
    expect(rewriteCause(result, "claude").cause).toBe("new");
  });

  it("2. append-only growth with a tool result 1 s later is stable and provider", () => {
    track(baseBody());
    const result = track(conversationWithToolResult(), NOW + 1000);
    expect(result.kind).toBe("stable");
    expect(result.idleMs).toBe(1000);
    expect(rewriteCause(result, "claude").cause).toBe("provider");
  });

  it("3. cache_control markers added or moved on old blocks do not change the result", () => {
    const first = baseBody();
    first.system[1].cache_control = { type: "ephemeral" };
    track(first);
    const second = baseBody();
    second.tools[0].cache_control = { type: "ephemeral" };
    second.messages[0].content[0].cache_control = { type: "ephemeral" };
    second.messages.push(assistant());
    const result = track(second, NOW + 1000);
    expect(result.kind).toBe("stable");
  });

  it("4. a changed billing block text is ignored", () => {
    track(baseBody());
    const body = baseBody();
    body.system[0].text = "x-anthropic-billing-header: 2";
    body.messages.push(assistant());
    const result = track(body, NOW + 1000);
    expect(result.kind).toBe("stable");
  });

  it("5. a pause longer than the provider cache TTL is expired", () => {
    const pause = (ms) => bodyWith([...conversationWithToolResult().messages, assistant("next")]);

    track(baseBody());
    track(conversationWithToolResult(), NOW + 1000);
    const late = track(pause(61 * 60 * 1000), NOW + 1000 + 61 * 60 * 1000);
    expect(late.kind).toBe("stable");
    expect(rewriteCause(late, "claude").cause).toBe("expired");

    resetPrefixTracker();
    track(baseBody());
    track(conversationWithToolResult(), NOW + 1000);
    const sixMin = track(pause(6 * 60 * 1000), NOW + 1000 + 6 * 60 * 1000);
    expect(sixMin.kind).toBe("stable");
    expect(rewriteCause(sixMin, "opencode-go").cause).toBe("expired");
    expect(rewriteCause(sixMin, "claude").cause).toBe("provider");
  });

  it("6. a cleared tool result is a diverged edit, and the edited history is stable afterwards", () => {
    track(baseBody());
    track(conversationWithToolResult(), NOW + 1000);
    const edited = conversationWithToolResult();
    edited.messages[2].content[0].content = "[Old tool result content cleared]";
    edited.messages.push(assistant("after edit"));
    const result = track(edited, NOW + 2000);
    expect(result.kind).toBe("diverged");
    expect(result.where).toBe("messages[2].user[0]:tool_result");
    expect(result.sizeNow).toBeLessThan(result.sizeBefore);
    expect(rewriteCause(result, "claude").cause).toBe("edit");

    const next = bodyWith([...edited.messages, assistant("later")]);
    expect(track(next, NOW + 3000).kind).toBe("stable");
  });

  it("7. an appended tool is a head change at tools[2]", () => {
    track(baseBody());
    const body = baseBody();
    body.tools.push(tool("c"));
    body.messages.push(assistant());
    const result = track(body, NOW + 1000);
    expect(result.kind).toBe("head");
    expect(result.where.startsWith("tools[2]")).toBe(true);
    expect(rewriteCause(result, "claude").cause).toBe("head");
  });

  it("8. a changed effort is a settings change", () => {
    track(baseBody());
    const body = baseBody();
    body.output_config.effort = "low";
    body.messages.push(assistant());
    const result = track(body, NOW + 1000);
    expect(result.kind).toBe("stable");
    expect(result.settingsChanged).toContain("effort");
    expect(rewriteCause(result, "claude").cause).toBe("settings");
  });

  it("9. another connectionId is an account change", () => {
    track(baseBody(), NOW, "c1");
    const body = baseBody();
    body.messages.push(assistant());
    const result = track(body, NOW + 1000, "c2");
    expect(result.connectionChanged).toBe(true);
    expect(rewriteCause(result, "claude").cause).toBe("account");
  });

  it("10. a second conversation sharing only the first block is new", () => {
    track(baseBody());
    const other = bodyWith([{ role: "user", content: [text("reminder"), text("other")] }]);
    const result = track(other, NOW + 1000);
    expect(result.kind).toBe("new");
  });

  it("11. an edited first block in a longer conversation is diverged at messages[0].user[0]:text", () => {
    const history = [
      { role: "user", content: [text("reminder"), text("hi")] },
      assistant("a1"),
      user("u2"),
      assistant("a3"),
      user("u4"),
      assistant("a5"),
    ];
    track(bodyWith(history));
    const edited = structuredClone(history);
    edited[0].content[0].text = "reminder 2";
    edited.push(user("u6"));
    const result = track(bodyWith(edited), NOW + 1000);
    expect(result.kind).toBe("diverged");
    expect(result.where).toBe("messages[0].user[0]:text");
  });

  it("12. returns null when sessionId is missing and when the body has no messages", () => {
    expect(trackPrefix({ body: baseBody(), model: "m", connectionId: "c1", now: NOW })).toBeNull();
    expect(trackPrefix({ sessionId: "", body: baseBody(), model: "m", connectionId: "c1", now: NOW })).toBeNull();
    expect(track(bodyWith([]))).toBeNull();
    const noMessages = baseBody();
    delete noMessages.messages;
    expect(track(noMessages)).toBeNull();
  });

  it("13. an OpenAI chat body works", () => {
    const first = {
      model: "m",
      tools: [{ type: "function", function: { name: "x" } }],
      messages: [{ role: "system", content: "be brief" }, { role: "user", content: "hi" }],
    };
    expect(track(first).kind).toBe("new");
    const grown = {
      ...first,
      messages: [...first.messages, { role: "assistant", content: "hello" }, { role: "user", content: "more" }],
    };
    expect(track(grown, NOW + 1000).kind).toBe("stable");
  });
});
