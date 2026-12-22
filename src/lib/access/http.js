import { NextResponse } from "next/server";

export function accessFail(message, status = 400) {
  const text = message || "Invalid request";
  return NextResponse.json(
    { success: false, data: null, message: text, error: text },
    { status }
  );
}

export function accessError(error) {
  const msg = error instanceof Error ? error.message : "";
  if (/unique constraint/i.test(msg)) {
    return accessFail("Name already exists", 409);
  }
  const safeValidation = msg
    && msg.length < 180
    && !/sql|sqlite|is not a function|cannot read|is not defined|typeerror/i.test(msg);
  if (safeValidation) {
    return accessFail(msg, 400);
  }
  console.log(`[access] ${msg || "request failed"}`);
  return accessFail("Invalid request", 400);
}
