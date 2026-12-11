import { Link } from 'wouter';
import { AlertTriangle, X } from 'lucide-react';
import type { Customer } from '@/mock/live-data';

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const digits = (s: string) => s.replace(/\D/g, '').slice(-10);

export function findDuplicates(customers: Customer[], q: { CustName?: string; Mobile?: string; GstNum?: string }, excludeId?: number) {
  const n = norm(q.CustName ?? '');
  const m = digits(q.Mobile ?? '');
  const g = norm(q.GstNum ?? '');
  return customers
    .filter((c) => c.CustId !== excludeId)
    .map((c) => {
      const why: string[] = [];
      const cn = norm(c.CustName);
      if (n.length >= 4 && (cn === n || cn.includes(n) || n.includes(cn))) why.push('name');
      if (m.length >= 8 && digits(c.Mobile) === m) why.push('mobile');
      if (g.length >= 8 && norm(c.GstNum) === g) why.push('GST');
      return { c, why };
    })
    .filter((x) => x.why.length);
}

export function DuplicateBanner({ matches, onContinue, onPick }: { matches: ReturnType<typeof findDuplicates>; onContinue: () => void; onPick?: (c: Customer) => void }) {
  if (!matches.length) return null;
  return (
    <div className="panel-in flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-200" data-testid="banner-duplicate">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
      <div className="flex-1 space-y-1">
        {matches.slice(0, 3).map(({ c, why }) => (
          <div key={c.CustId}>
            <span className="font-semibold">Possible duplicate:</span> {c.CustName}
            {c.GstNum ? ` (GST ${c.GstNum})` : ''} <span className="text-xs opacity-75">– matches {why.join(', ')}</span> –{' '}
            {onPick ? (
              <button type="button" className="font-semibold underline underline-offset-2" onClick={() => onPick(c)} data-testid={`button-use-existing-${c.CustId}`}>
                Use existing
              </button>
            ) : (
              <Link href={`/clients/${c.CustId}`} className="font-semibold underline underline-offset-2" data-testid={`link-open-existing-${c.CustId}`}>
                Open existing
              </Link>
            )}
          </div>
        ))}
      </div>
      <button type="button" onClick={onContinue} className="flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold hover:bg-amber-100 dark:hover:bg-amber-900" data-testid="button-continue-anyway">
        Continue anyway <X className="h-3 w-3" />
      </button>
    </div>
  );
}
