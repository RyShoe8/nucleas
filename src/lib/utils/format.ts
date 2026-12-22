/** Dollars from millionths of a dollar. Amounts under a cent keep their digits instead of showing $0.00. */
export function formatMicros(micros: number): string {
  const dollars = micros / 1_000_000;
  const digits = dollars !== 0 && Math.abs(dollars) < 0.01 ? 6 : 2;
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: digits }).format(dollars);
}

/** "5 min ago", "3 h ago", "2 days ago", or `never` when there is no date. */
export function timeAgo(date: Date | string | null | undefined, never = '', now = Date.now()): string {
  if (!date) return never;
  const mins = Math.round((now - new Date(date).getTime()) / 60_000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`;
}

/** "Dec 5" */
export const shortDay = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });

/** "Dec 5, 2026" */
export const shortDate = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** "December 5, 2026", or '' when there is no date. */
export function longDate(value?: Date | string | null): string {
  return value ? new Date(value).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '';
}

export const pad2 = (n: number) => String(n).padStart(2, '0');

/** "02:05" */
export const formatElapsed = (seconds: number) => `${pad2(Math.floor(seconds / 60))}:${pad2(seconds % 60)}`;
