import { beforeEach, describe, expect, it } from "vitest";
import { REMOVED_NOTE, resetRemovedMedia, restoreRemovedMedia } from "../../open-sse/services/removedMedia.js";

const image = (data) => ({ type: "image", source: { type: "base64", media_type: "image/png", data } });
const note = (text = REMOVED_NOTE) => ({ type: "text", text });
const result = (id, ...content) => ({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content }] });
const answer = (id) => ({ role: "assistant", content: [{ type: "tool_use", id, name: "shot", input: {} }] });
const talk = (...blocks) => ({ messages: [{ role: "user", content: "go" }, ...blocks.flatMap((block, i) => [answer(`t${i}`), result(`t${i}`, { type: "text", text: "saved" }, block)])] });
const blockOf = (body, i) => body.messages[2 + 2 * i].content[0].content[1];
const limits = { maxRequest: 1400, targetRequest: 900, maxCount: 100, targetCount: 50, maxStore: 10_000, keepMs: 1000 };

beforeEach(() => resetRemovedMedia());

describe("removed media", () => {
  it("puts an image back that the client has left out", () => {
    restoreRemovedMedia(talk(image("AAAA"), image("BBBB")), "key");
    const body = talk(note(), image("BBBB"), image("CCCC"));
    expect(restoreRemovedMedia(body, "key")).toMatchObject({ restored: 1, removed: 0 });
    expect(body).toEqual(talk(image("AAAA"), image("BBBB"), image("CCCC")));
  });

  it("knows every wording of the note", () => {
    restoreRemovedMedia(talk(image("AAAA")), "key");
    const body = talk(note("[media removed: request limit. If you have seen this, what you concluded from it still stands.]"));
    restoreRemovedMedia(body, "key");
    expect(blockOf(body, 0)).toEqual(image("AAAA"));
  });

  it("leaves the note when the image is unknown, too old or of another key", () => {
    for (const [owner, now] of [["other", 10], ["key", 5000]]) {
      resetRemovedMedia();
      restoreRemovedMedia(talk(image("AAAA")), "key", { now: 0, limits });
      restoreRemovedMedia(talk(image("ZZZZ")), "third", { now, limits });
      const body = talk(note("[media removed: request limit. x]"));
      expect(restoreRemovedMedia(body, owner, { now, limits }).restored).toBe(0);
      expect(blockOf(body, 0).text).toBe("[media removed: request limit. x]");
    }
  });

  it("takes the smaller version of an image the client sends later", () => {
    restoreRemovedMedia(talk(image("LARGE-IMAGE")), "key");
    const smaller = talk(image("SMALL"));
    restoreRemovedMedia(smaller, "key");
    expect(blockOf(smaller, 0)).toEqual(image("SMALL"));
    const body = talk(note());
    restoreRemovedMedia(body, "key");
    expect(blockOf(body, 0)).toEqual(image("SMALL"));
  });

  it("removes many images at once at the limit and keeps them removed", () => {
    const shots = Array.from({ length: 11 }, (_, i) => image(String(i % 10).repeat(100)));
    const first = talk(...shots.slice(0, 8));
    expect(restoreRemovedMedia(first, "key", { limits })).toMatchObject({ removed: 0 });
    const second = talk(...shots.slice(0, 10));
    const cut = restoreRemovedMedia(second, "key", { limits });
    expect(cut.removed).toBeGreaterThan(4);
    expect(cut.bytes).toBeLessThanOrEqual(limits.targetRequest);
    expect(blockOf(second, 0)).toEqual(note());
    expect(blockOf(second, 9)).toEqual(shots[9]);
    // The next request differs from this one only by what is new.
    const third = talk(...shots);
    expect(restoreRemovedMedia(third, "key", { limits }).removed).toBe(0);
    expect(third.messages.slice(0, second.messages.length)).toEqual(second.messages);
    // The client's own note for the same image reads the same.
    const fourth = talk(note("[media removed: request limit. other words]"), ...shots.slice(1));
    restoreRemovedMedia(fourth, "key", { limits });
    expect(fourth.messages).toEqual(third.messages);
  });

  it("does not touch the request it was given", () => {
    restoreRemovedMedia(talk(image("AAAA")), "key");
    const body = talk(note());
    const before = structuredClone(body.messages);
    const { messages } = body;
    restoreRemovedMedia(body, "key");
    expect(messages).toEqual(before);
    expect(body.messages).not.toBe(messages);
  });

  it("ignores requests without images and without a key", () => {
    expect(restoreRemovedMedia({ messages: [{ role: "user", content: "hi" }] }, "key")).toBeNull();
    expect(restoreRemovedMedia(talk(image("A")), null)).toBeNull();
    expect(restoreRemovedMedia({}, "key")).toBeNull();
  });
});
