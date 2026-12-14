// functions/api/_shared/discordFormat.ts
// Unified Discord output number formatting.
// Price unit: always 3 decimals. Totals/aggregates/qty: compact K/M, 1 decimal, trim .0.

export function fmtPriceUnit(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  return n.toFixed(3);
}

export function fmtCompact(n: number | null | undefined): string {
  if (n === null || n === undefined || !Number.isFinite(n)) return '—';
  const sign = n < 0 ? '-' : '';
  const abs = Math.abs(n);
  const fmt = (v: number, suffix: string) => {
    const s = v.toFixed(1);
    return `${sign}${s.endsWith('.0') ? s.slice(0, -2) : s}${suffix}`;
  };
  if (abs >= 1_000_000_000) return fmt(abs / 1_000_000_000, 'B');
  if (abs >= 1_000_000) return fmt(abs / 1_000_000, 'M');
  if (abs >= 1_000) return fmt(abs / 1_000, 'K');
  if (Number.isInteger(abs)) return `${sign}${abs.toFixed(0)}`;
  // small non-integer aggregate (<1000): keep up to 1 decimal, trim .0
  return fmt(abs, '');
}

export function fmtPriceG(n: number | null | undefined): string {
  const v = fmtPriceUnit(n);
  return v === '—' ? '—' : `${v} G`;
}

export function fmtCompactG(n: number | null | undefined): string {
  const v = fmtCompact(n);
  return v === '—' ? '—' : `${v} G`;
}
