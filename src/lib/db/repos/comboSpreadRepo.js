// Seats of the agents in spread combos, kept so a restart does not move them.
import { makeKv } from "../helpers/kvStore.js";

const kv = makeKv("comboSpread");
const KEY = "homes";

export async function loadSpreadHomes() {
  const homes = await kv.get(KEY, []);
  return Array.isArray(homes) ? homes : [];
}

export async function saveSpreadHomes(homes) {
  await kv.set(KEY, homes);
}
