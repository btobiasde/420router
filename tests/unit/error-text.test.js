import { describe, expect, it } from "vitest";
import { readableError, statusText } from "../../src/shared/utils/errorText.js";

describe("readableError", () => {
  it("turns stored upstream errors into one readable line", () => {
    expect(readableError('[429]: {"type":"error","error":{"type":"x","message":"Weekly limit reached"}}')).toBe("Rate limited: Weekly limit reached");
    expect(readableError('[429]: {"type":"error","error":{"message":"Weekly limit rea')).toBe("Rate limited: Weekly limit rea");
    expect(readableError("[502]: fetch failed")).toBe("Connection failed: fetch failed");
    expect(readableError('[503]: {"broken')).toBe("Provider unavailable");
    expect(readableError("Token expired")).toBe("Token expired");
    expect(readableError(null)).toBe("");
    expect(statusText(418)).toBe("Request failed");
  });
});
