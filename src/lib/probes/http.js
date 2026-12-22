import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { ProbeError } from "./service.js";

const reply = (status, success, data, message) => NextResponse.json({ success, data, message }, { status });

// Admin gate, response shape and error mapping of all probe routes. `work`
// returns { data, message?, status? }.
export async function probeRoute(tag, failure, work) {
  if (!(await requireAdmin())) return reply(403, false, null, "Forbidden");
  try {
    const { data = null, message = "ok", status = 200 } = await work();
    return reply(status, true, data, message);
  } catch (error) {
    if (error instanceof ProbeError) return reply(error.status, false, null, error.message);
    console.error(`[${tag}] ${error?.message || error}`);
    return reply(500, false, null, failure);
  }
}

export async function readBody(request) {
  try {
    return await request.json();
  } catch {
    throw new ProbeError("Invalid JSON body");
  }
}
