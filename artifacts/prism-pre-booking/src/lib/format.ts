const WD = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const p2 = (n: number) => String(n).padStart(2, '0');

export function fmtDate(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (isNaN(+d)) return '—';
  return `${p2(d.getDate())}-${p2(d.getMonth() + 1)}-${d.getFullYear()} (${WD[d.getDay()]})`;
}
export function fmtDay(iso: string): string {
  const d = new Date(iso);
  return `${WD[d.getDay()]}, ${p2(d.getDate())}-${p2(d.getMonth() + 1)}-${d.getFullYear()}`;
}
export function fmtTime(iso: string): string {
  const d = new Date(iso);
  let h = d.getHours();
  const ap = h >= 12 ? 'pm' : 'am';
  h = h % 12 || 12;
  return `${h}:${p2(d.getMinutes())} ${ap}`;
}
export function fmtDateTime(iso?: string | null) {
  if (!iso) return '—';
  return `${fmtDate(iso)} ${fmtTime(iso)}`;
}
export function fmtINR(n?: number | null, dec = false): string {
  const v = Number(n) || 0;
  return '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: dec ? 2 : 0 });
}
export function relTime(iso: string): string {
  const diff = Date.now() - +new Date(iso);
  const m = Math.round(diff / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.round(h / 24);
  if (d < 30) return `${d}d`;
  return fmtDate(iso).slice(0, 10);
}
export const isOverdue = (iso?: string | null) => !!iso && +new Date(iso) < Date.now();
export const daysBetween = (a: string, b = new Date().toISOString()) => Math.max(0, Math.floor((+new Date(b) - +new Date(a)) / 86400000));
export const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((s) => s[0]?.toUpperCase())
    .join('');
export function toLocalInput(iso?: string | null, withTime = true) {
  if (!iso) return '';
  const d = new Date(iso);
  const s = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
  return withTime ? `${s}T${p2(d.getHours())}:${p2(d.getMinutes())}` : s;
}
export const fromLocalInput = (v: string) => (v ? new Date(v).toISOString() : null);
export const fmtSize = (b: number) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
