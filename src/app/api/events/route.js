import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/auth/currentUser";
import { getEventAccounts, getRecordingSince, listEvents } from "@/lib/db/repos/eventsRepo.js";
import { getLimitAccounts } from "@/lib/limitStatus.js";
import { EVENT_GROUPS, EVENT_TYPES } from "@/shared/services/limitEventModel.js";

export const dynamic = "force-dynamic";

const PROVIDERS = ["claude", "codex"];
const MAX_ID_LENGTH = 200;

const reply = (status, success, data, message) => NextResponse.json({ success, data, message }, { status });

// GET /api/events?type=&provider=&connectionId=&page=&pageSize=
export async function GET(request) {
  if (!(await requireAdmin())) return reply(403, false, null, "Forbidden");
  try {
    const params = new URL(request.url).searchParams;
    const type = params.get("type") || "";
    const provider = params.get("provider") || "";
    const connectionId = params.get("connectionId") || "";
    const types = Object.hasOwn(EVENT_GROUPS, type) ? EVENT_GROUPS[type] : EVENT_TYPES.filter((t) => t === type);
    if ((type && !types.length) || (provider && !PROVIDERS.includes(provider)) || connectionId.length > MAX_ID_LENGTH) {
      return reply(400, false, null, "Invalid filter");
    }
    const [{ items, pagination }, recordingSince, accounts, past] = await Promise.all([
      listEvents({
        types,
        provider: provider || null,
        connectionId: connectionId || null,
        page: Number(params.get("page")) || 1,
        pageSize: Number(params.get("pageSize")) || 20,
      }),
      getRecordingSince(),
      getLimitAccounts(),
      getEventAccounts(),
    ]);
    // Removed or disabled accounts stay selectable while they have events.
    const known = new Set(accounts.map((account) => account.connectionId));
    const inactive = past.filter((account) => !known.has(account.connectionId)).map((account) => ({ ...account, inactive: true }));
    return reply(200, true, { items, pagination, recordingSince, accounts: [...accounts, ...inactive] }, "ok");
  } catch (error) {
    console.error(`[events] ${error?.message || error}`);
    return reply(500, false, null, "Failed to load events");
  }
}
