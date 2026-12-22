import { redirect } from "next/navigation";

export default function InsightsPage() {
  redirect("/dashboard/usage?tab=savings");
}
