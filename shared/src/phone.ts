/** Normalize Pakistani mobile numbers to +92XXXXXXXXXX. Returns null if invalid. */
export function normalizePkPhone(input: string): string | null {
  const digits = input.replace(/[\s\-()]/g, "");
  const m = /^(?:\+92|0092|92|0)?(3\d{9})$/.exec(digits);
  return m ? `+92${m[1]}` : null;
}
