import { getSettings } from "@/lib/db";
import { sanitizeClaudeDiscordAlerts, sendClaudeDiscordTest } from "@/shared/services/claudeDiscordAlerts.js";
import { testFailure, testReply, testTargets } from "../discordTest.js";

export const dynamic = "force-dynamic";

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const settings = await getSettings();
    const { roleIds, content } = sanitizeClaudeDiscordAlerts({ roleIds: body?.roleIds, content: body?.content });
    const targets = testTargets(body, settings?.claudeDiscordAlerts);
    return testReply(await sendClaudeDiscordTest({ roleIds, content }, targets));
  } catch (error) {
    return testFailure(error);
  }
}
