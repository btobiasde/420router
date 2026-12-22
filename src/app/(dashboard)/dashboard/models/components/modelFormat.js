import { formatCompact } from "@/shared/utils/format";

export function formatContext(value) {
  return value ? formatCompact(value) : "-";
}

function rate(value) {
  return `$${value.toFixed(value > 0 && value < 0.1 ? 3 : 2)}`;
}

export function formatPrice(price) {
  if (!price || typeof price.input !== "number" || typeof price.output !== "number") return "-";
  if (price.input === 0 && price.output === 0) return "Free";
  return `${rate(price.input)} / ${rate(price.output)}`;
}

export function formatDate(value) {
  if (!value) return "-";
  const date = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });
}
