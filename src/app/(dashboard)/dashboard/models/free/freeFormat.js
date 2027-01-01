import { formatDateTime } from "@/shared/utils/format";

const NEW_MS = 7 * 24 * 60 * 60 * 1000;

export function isNewlyFree(model, now = Date.now()) {
  return Boolean(model?.freeSince) && now - Date.parse(model.freeSince) < NEW_MS;
}

export function freeSinceText(model) {
  return model.freeSince ? formatDateTime(model.freeSince) : "Before tracking";
}
