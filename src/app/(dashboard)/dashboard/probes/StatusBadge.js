import { Badge } from "@/shared/components/ui";

export default function StatusBadge({ row }) {
  if (!row) return <Badge>-</Badge>;
  if (row.ok) return <Badge variant="success">OK</Badge>;
  if (row.status === "busy") return <Badge variant="warning">busy</Badge>;
  return <Badge variant="error">{row.status || "error"}</Badge>;
}
