import type { BadgeTone } from "./kit";

/** One word for a supplier's standing: suspended wins over approval state. */
export function supplierState(s: { suspendedAt: string | null; approvalStatus: string }): { key: string; tone: BadgeTone } {
  if (s.suspendedAt) return { key: "mg.st.suspended", tone: "red" };
  if (s.approvalStatus === "APPROVED") return { key: "mg.st.active", tone: "green" };
  if (s.approvalStatus === "SUBMITTED") return { key: "mg.st.pending", tone: "amber" };
  return { key: "mg.st.rejected", tone: "neutral" };
}
