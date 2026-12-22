import { NextResponse } from "next/server";
import { LEGACY_WEBHOOK_ID, isMaskedWebhook, restoreMaskedWebhooks, sanitizeWebhooks, webhooksOf } from "@/shared/services/resetAlertModel.js";

function fail(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

// One new URL, one saved webhook by id, the list in the form, or all saved ones.
export function testTargets(body, stored, fallback) {
  const saved = webhooksOf(stored).length ? webhooksOf(stored) : webhooksOf(fallback);
  const url = body?.url || body?.webhookUrl;
  if (url && !isMaskedWebhook(url)) {
    return sanitizeWebhooks([{ id: body.webhookId || "new", name: body.name || "New webhook", url }]);
  }
  const id = body?.webhookId || (url ? LEGACY_WEBHOOK_ID : "");
  if (id) {
    const match = saved.filter((hook) => hook.id === id);
    if (!match.length) throw fail("This webhook is not saved yet");
    return match;
  }
  const listed = Array.isArray(body?.webhooks) && body.webhooks.length
    ? sanitizeWebhooks(restoreMaskedWebhooks(body, stored).webhooks)
    : saved;
  if (!listed.length) throw fail("No Discord webhook configured");
  return listed;
}

export function testReply(results) {
  const ok = results.every((result) => result.ok);
  const error = ok ? null : results.find((result) => !result.ok).message;
  return NextResponse.json({ success: ok, ok, data: { results }, message: ok ? "Test message sent" : error, ...(ok ? {} : { error }) });
}

export function testFailure(error) {
  const status = Number(error?.status) || 500;
  const message = error?.status ? error.message : "Discord test failed";
  return NextResponse.json({ success: false, ok: false, data: null, message, error: message }, { status });
}
