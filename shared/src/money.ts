/** All money is integer paisa (1 PKR = 100 paisa). Never floats. */
export type Paisa = number & { readonly __brand?: "paisa" };

export const pkr = (rupees: number): Paisa => Math.round(rupees * 100);

/** Percentage in basis points, rounded half up, on integer paisa. */
export function applyBps(amount: Paisa, bps: number): Paisa {
  return Math.floor((amount * bps + 5000) / 10000);
}

export function formatPKR(amount: Paisa, locale: "en" | "ur" = "en"): string {
  return new Intl.NumberFormat(locale === "ur" ? "ur-PK" : "en-PK", {
    style: "currency",
    currency: "PKR",
    maximumFractionDigits: amount % 100 === 0 ? 0 : 2,
  }).format(amount / 100);
}
