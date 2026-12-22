import { NextResponse } from "next/server";
import { getSettings } from "@/lib/db";
import { isMaskedWebhook, resolveWebhookUrl } from "@/shared/services/resetAlertModel";
import { sanitizeCodexDiscordAlerts, sendCodexDiscordTest } from "@/shared/services/codexDiscordAlerts";

export const dynamic = "force-dynamic";

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const settings = await getSettings();
    const config = sanitizeCodexDiscordAlerts({
      enabled: true,
      webhookUrl: isMaskedWebhook(body?.webhookUrl) ? "" : body?.webhookUrl,
      roleIds: body?.roleIds,
      content: body?.content,
    });
    const webhookUrl = resolveWebhookUrl(
      config.webhookUrl || settings?.codexDiscordAlerts?.webhookUrl,
      settings?.claudeDiscordAlerts?.webhookUrl,
    );
    await sendCodexDiscordTest(config, webhookUrl);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const status = Number(error?.status) || 502;
    return NextResponse.json(
      { ok: false, error: error?.message || "Discord test failed" },
      { status: status >= 400 && status < 600 ? status : 502 },
    );
  }
}
