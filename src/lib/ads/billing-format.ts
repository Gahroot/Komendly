// Display formatting shared by billing + admin pages (pure, client-safe).
const CENTS_WHOLE = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const CENTS_FRAC = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 });

export function formatCents(cents: number): string {
  return (cents % 100 === 0 ? CENTS_WHOLE : CENTS_FRAC).format(cents / 100);
}

export function formatPct(v: number | null, digits = 1): string {
  return v === null ? "—" : `${(v * 100).toFixed(digits)}%`;
}

export function formatSeconds(s: number | null): string {
  if (s === null) return "—";
  return s < 60 ? `${Math.round(s)}s` : `${Math.floor(s / 60)}m ${Math.round(s % 60)}s`;
}

export function formatDate(d: Date | string | null): string {
  if (!d) return "—";
  return new Date(d).toISOString().replace("T", " ").slice(0, 16);
}
