import { NextResponse } from "next/server";
import { sanitizeClaudeDiscordAlerts, sendClaudeDiscordTest } from "@/shared/services/claudeDiscordAlerts.js";

export const dynamic = "force-dynamic";

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const settings = sanitizeClaudeDiscordAlerts({
      enabled: true,
      webhookUrl: body?.webhookUrl,
      roleIds: body?.roleIds,
      content: body?.content,
    });
    await sendClaudeDiscordTest(settings);
    return NextResponse.json({ ok: true });
  } catch (error) {
    const status = Number(error?.status) || 502;
    return NextResponse.json(
      { ok: false, error: error?.message || "Discord test failed" },
      { status: status >= 400 && status < 600 ? status : 502 },
    );
  }
}
