// Last seen usage per account, one JSON file per provider in DATA_DIR. The file
// layout is shared with the previous version, so only additive fields.
import fs from "node:fs";
import path from "node:path";
import { DATA_DIR } from "@/lib/dataDir.js";

const SAVE_MS = 1000;
// readAt alone is only written this often.
export const READ_AT_SAVE_MS = 5 * 60 * 1000;

export function loadBaseline(state, fileName) {
  if (state.accounts) return state.accounts;
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(DATA_DIR, fileName), "utf8"));
    state.accounts = parsed?.accounts && typeof parsed.accounts === "object" ? parsed.accounts : {};
  } catch {
    state.accounts = {};
  }
  return state.accounts;
}

export function scheduleBaselineSave(state, fileName, tag) {
  if (state.saveTimer) return;
  state.saveTimer = setTimeout(() => {
    state.saveTimer = null;
    try {
      const file = path.join(DATA_DIR, fileName);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ accounts: state.accounts || {} }));
      fs.renameSync(tmp, file);
    } catch (error) {
      console.warn(`[${tag}] baseline save failed: ${error.message}`);
    }
  }, SAVE_MS);
  state.saveTimer.unref?.();
}
