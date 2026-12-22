import { getSettings } from "@/lib/db";
import { sanitizeCodexDiscordAlerts, sendCodexDiscordTest } from "@/shared/services/codexDiscordAlerts";
import { testFailure, testReply, testTargets } from "../discordTest.js";

export const dynamic = "force-dynamic";

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const settings = await getSettings();
    const { roleIds, content } = sanitizeCodexDiscordAlerts({ roleIds: body?.roleIds, content: body?.content });
    const targets = testTargets(body, settings?.codexDiscordAlerts, settings?.claudeDiscordAlerts);
    return testReply(await sendCodexDiscordTest({ roleIds, content }, targets));
  } catch (error) {
    return testFailure(error);
  }
}
