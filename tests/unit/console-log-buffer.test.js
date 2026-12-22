import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

async function loadBuffer() {
  vi.resetModules();
  return import("../../src/lib/consoleLogBuffer.js");
}

describe("console log buffer", () => {
  const originals = {};

  beforeEach(() => {
    for (const level of ["log", "info", "warn", "error", "debug"]) {
      originals[level] = console[level];
      console[level] = () => {};
    }
    delete global._consoleLogBufferState;
  });

  afterEach(() => {
    for (const level of ["log", "info", "warn", "error", "debug"]) {
      console[level] = originals[level];
    }
    delete global._consoleLogBufferState;
  });

  it("stores only the message, not console's own level", async () => {
    const buffer = await loadBuffer();
    buffer.initConsoleLogCapture();
    console.warn("just a message");
    expect(buffer.getConsoleLogs()).toEqual(["just a message"]);
  });

  it("strips emoji before buffering", async () => {
    const buffer = await loadBuffer();
    buffer.initConsoleLogCapture();
    console.log("deploy 🚀 done ✅");
    console.log("heart ❤️ and flag 🇩🇪");
    expect(buffer.getConsoleLogs()).toEqual(["deploy  done ", "heart  and flag "]);
  });

  it("strips ANSI escape codes", async () => {
    const buffer = await loadBuffer();
    buffer.initConsoleLogCapture();
    console.log("\u001b[31mred\u001b[0m text");
    expect(buffer.getConsoleLogs()).toEqual(["red text"]);
  });

  it("keeps plain text untouched", async () => {
    const buffer = await loadBuffer();
    buffer.initConsoleLogCapture();
    console.log("[DB] Driver: sqlite | file: /root/.9router/db.sqlite");
    expect(buffer.getConsoleLogs()).toEqual(["[DB] Driver: sqlite | file: /root/.9router/db.sqlite"]);
  });

  it("clears the buffer", async () => {
    const buffer = await loadBuffer();
    buffer.initConsoleLogCapture();
    console.log("one");
    buffer.clearConsoleLogs();
    expect(buffer.getConsoleLogs()).toEqual([]);
  });
});
