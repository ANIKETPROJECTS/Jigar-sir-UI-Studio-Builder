import { useId, type ReactNode } from 'react';
import { cn } from '@/lib/utils';
import { Switch } from '@/components/ui/switch';
import { fmtDateTime, initials } from '@/lib/format';
import { useDb } from '@/mock/store';
import type { Audit, Stage, YN } from '@/mock/data';
import { AlertCircle } from 'lucide-react';

export const inputCls =
  'w-full rounded-lg border border-input bg-card px-3 py-2 text-sm outline-none transition-[box-shadow,border-color] placeholder:text-muted-foreground/70 focus:border-primary focus:ring-[3px] focus:ring-primary/15 disabled:opacity-60 disabled:bg-muted';

interface TextFieldProps {
  label: string;
  value: string | number;
  onChange: (v: string) => void;
  max?: number;
  required?: boolean;
  error?: string;
  hint?: string;
  placeholder?: string;
  textarea?: boolean;
  rows?: number;
  type?: string;
  testid?: string;
  list?: string;
  className?: string;
  disabled?: boolean;
  autoFocus?: boolean;
  dbName?: string;
}
export function TextField({ label, value, onChange, max, required, error, hint, placeholder, textarea, rows = 3, type = 'text', testid, list, className, disabled, autoFocus, dbName }: TextFieldProps) {
  const id = useId();
  const len = String(value ?? '').length;
  return (
    <div className={cn('space-y-1.5', className)}>
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className="text-[13px] font-semibold text-foreground/85">
          {label}
          {required && <span className="ml-0.5 text-destructive">*</span>}
          {dbName && <span className="ml-1.5 font-mono text-[10px] font-normal text-muted-foreground/70">{dbName}</span>}
        </label>
        {max ? (
          <span className={cn('num text-[10.5px] tabular-nums', len > max ? 'text-destructive' : len > max * 0.85 ? 'text-amber-600' : 'text-muted-foreground/70')}>
            {len}/{max}
          </span>
        ) : null}
      </div>
      {textarea ? (
        <textarea id={id} data-testid={testid} rows={rows} className={cn(inputCls, 'resize-y leading-relaxed', error && 'border-destructive')} value={value} placeholder={placeholder} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      ) : (
        <input id={id} data-testid={testid} type={type} list={list} autoFocus={autoFocus} className={cn(inputCls, error && 'border-destructive focus:ring-destructive/15')} value={value} placeholder={placeholder} disabled={disabled} onChange={(e) => onChange(e.target.value)} />
      )}
      {error ? (
        <p className="flex items-center gap-1 text-xs text-destructive">
          <AlertCircle className="h-3 w-3" />
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

export function FieldLabel({ children, required }: { children: ReactNode; required?: boolean }) {
  return (
    <div className="text-[13px] font-semibold text-foreground/85">
      {children}
      {required && <span className="ml-0.5 text-destructive">*</span>}
    </div>
  );
}

export function YNToggle({ label, value, onChange, testid, hint }: { label: string; value: YN; onChange: (v: YN) => void; testid?: string; hint?: string }) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border bg-card px-3 py-2.5">
      <span>
        <span className="block text-[13px] font-semibold">{label}</span>
        {hint && <span className="block text-xs text-muted-foreground">{hint}</span>}
      </span>
      <Switch data-testid={testid} checked={value === 'Y'} onCheckedChange={(c) => onChange(c ? 'Y' : 'N')} />
    </label>
  );
}

export function AuditFooter({ rec, className }: { rec: Partial<Audit>; className?: string }) {
  const db = useDb();
  if (!rec.CreateDate) return null;
  const u = (id?: number) => db.users.find((x) => x.UserId === id)?.UserName ?? '—';
  return (
    <div className={cn('text-[11px] text-muted-foreground', className)} data-testid="text-audit">
      Created by {u(rec.fkUserIDO)}, {fmtDateTime(rec.CreateDate)} · Modified by {u(rec.fkUserID)}, {fmtDateTime(rec.ModifiedDate)}
    </div>
  );
}

const stageStyles: Record<Stage, string> = {
  New: 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200',
  Contacted: 'bg-sky-50 text-sky-700 dark:bg-sky-950 dark:text-sky-300',
  'Requirement Understood': 'bg-violet-50 text-violet-700 dark:bg-violet-950 dark:text-violet-300',
  'Quote Sent': 'bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300',
  Negotiation: 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
  Won: 'bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300',
  Lost: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300',
  'On Hold': 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-300',
};
export function StageChip({ stage, className }: { stage: Stage; className?: string }) {
  return <span className={cn('inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold', stageStyles[stage], className)}>{stage}</span>;
}

export function Chip({ children, tone = 'muted', className }: { children: ReactNode; tone?: 'muted' | 'primary' | 'teal' | 'amber' | 'red'; className?: string }) {
  const t = {
    muted: 'bg-muted text-muted-foreground',
    primary: 'bg-accent text-accent-foreground',
    teal: 'bg-teal-50 text-teal-700 dark:bg-teal-950 dark:text-teal-300',
    amber: 'bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-300',
    red: 'bg-red-50 text-red-700 dark:bg-red-950 dark:text-red-300',
  }[tone];
  return <span className={cn('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold', t, className)}>{children}</span>;
}

const avatarTones = ['bg-indigo-100 text-indigo-700', 'bg-teal-100 text-teal-700', 'bg-amber-100 text-amber-800', 'bg-rose-100 text-rose-700', 'bg-sky-100 text-sky-700'];
export function UserAvatar({ userId, name, size = 'sm' }: { userId?: number; name?: string; size?: 'xs' | 'sm' | 'md' }) {
  const db = useDb();
  const n = name ?? db.users.find((u) => u.UserId === userId)?.UserName ?? '?';
  const tone = avatarTones[(userId ?? n.length) % avatarTones.length];
  const s = size === 'xs' ? 'h-5 w-5 text-[9px]' : size === 'sm' ? 'h-7 w-7 text-[11px]' : 'h-9 w-9 text-xs';
  return (
    <span title={n} className={cn('inline-flex shrink-0 items-center justify-center rounded-full font-bold', tone, s)}>
      {initials(n)}
    </span>
  );
}

export function EditableList({ id, options }: { id: string; options: string[] }) {
  return (
    <datalist id={id}>
      {options.map((o) => (
        <option key={o} value={o} />
      ))}
    </datalist>
  );
}

export function NativeSelect({ value, onChange, children, testid, className }: { value: string | number; onChange: (v: string) => void; children: ReactNode; testid?: string; className?: string }) {
  return (
    <select data-testid={testid} value={value} onChange={(e) => onChange(e.target.value)} className={cn(inputCls, 'appearance-auto pr-2', className)}>
      {children}
    </select>
  );
}

export function EmptyState({ icon, title, body, action }: { icon: ReactNode; title: string; body?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-2xl bg-accent text-accent-foreground">{icon}</div>
      <div className="text-[15px] font-bold">{title}</div>
      {body && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{body}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function SectionCard({ title, desc, children, actions, className }: { title: string; desc?: string; children: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <section className={cn('rounded-2xl border bg-card shadow-sm', className)}>
      <header className="flex items-center justify-between gap-3 border-b px-5 py-3.5">
        <div>
          <h2 className="text-[15px] font-bold">{title}</h2>
          {desc && <p className="text-xs text-muted-foreground">{desc}</p>}
        </div>
        {actions}
      </header>
      <div className="p-5">{children}</div>
    </section>
  );
}
