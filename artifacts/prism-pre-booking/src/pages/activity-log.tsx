import { useEffect, useMemo, useState } from 'react';
import { useGetPrismActivity, getGetPrismActivityQueryKey, getListPrismUsersQueryKey, useListPrismUsers } from '@workspace/api-client-react';
import type { GetPrismActivityParams, PrismActivityEntry } from '@workspace/api-client-react';
import {
  Activity, AlertTriangle, ArrowDown, ArrowUp, ArrowUpDown, ChevronDown, ChevronLeft,
  ChevronRight, Clock3, FileSearch, LockKeyhole, RefreshCw, Search, SlidersHorizontal,
  X,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/mock/store';

const entityOptions = [
  ['clients', 'Clients'], ['contacts', 'Contacts'], ['projects', 'Projects'],
  ['enquiries', 'Enquiries'], ['quotes', 'Quotes'], ['interactions', 'Interactions'],
  ['users', 'Users'], ['lookups', 'Lookups'], ['archive', 'Archive'],
  ['authentication', 'Authentication'], ['other', 'Other'],
];
const pageSizes = [25, 50, 100] as const;
type SortKey = NonNullable<GetPrismActivityParams['sortBy']>;
type SortOrder = NonNullable<GetPrismActivityParams['sortOrder']>;

function errorMessage(error: unknown) {
  if (!error || typeof error !== 'object') return 'The activity log could not be loaded. Please try again.';
  const e = error as { message?: string; status?: number; data?: { error?: string; message?: string; statusCode?: number } };
  return e.data?.error || e.data?.message || e.message || 'The activity log could not be loaded. Please try again.';
}

function isUnauthorized(error: unknown) {
  if (!error || typeof error !== 'object') return false;
  const e = error as { status?: number; response?: { status?: number }; data?: { status?: number; statusCode?: number } };
  return [401, 403].includes(e.status ?? e.response?.status ?? e.data?.status ?? e.data?.statusCode ?? 0);
}

function stamp(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date);
}

function parseAuditValue(value: string | null): unknown {
  if (value === null || value === '') return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      const display = { ...(parsed as Record<string, unknown>) };
      delete display.__activity;
      return display;
    }
    return parsed;
  } catch {
    return value;
  }
}

function flattenAuditValue(value: unknown, path = '', result: Record<string, unknown> = {}): Record<string, unknown> {
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value as Record<string, unknown>).filter(([key]) => key !== '__activity' && key !== 'changedFields');
    if (entries.length === 0 && path) result[path] = {};
    for (const [key, child] of entries) {
      flattenAuditValue(child, path ? `${path}.${key}` : key, result);
    }
    return result;
  }
  if (path) result[path] = value;
  return result;
}

function changeRows(entry: PrismActivityEntry) {
  const previous = parseAuditValue(entry.OldValue);
  const next = parseAuditValue(entry.NewValue);
  const before = previous === null ? {} : flattenAuditValue(previous);
  const after = next === null ? {} : flattenAuditValue(next);
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])].sort();
  return keys
    .filter((key) => {
      if (!(key in before) || !(key in after)) return true;
      return JSON.stringify(before[key]) !== JSON.stringify(after[key]);
    })
    .map((field) => ({
      field,
      before: field in before ? before[field] : undefined,
      after: field in after ? after[field] : undefined,
    }));
}

function displayAuditValue(value: unknown, missing = false) {
  if (missing) return 'Not present';
  if (value === null) return 'No value';
  if (value === undefined) return 'Removed';
  if (typeof value === 'object') return JSON.stringify(value, null, 2);
  if (value === '') return 'Empty';
  return String(value);
}

function ActionPill({ action }: { action: PrismActivityEntry['Action'] }) {
  const styles = {
    INSERT: 'border-teal-200 bg-teal-50 text-teal-800',
    UPDATE: 'border-indigo-200 bg-indigo-50 text-indigo-800',
    DELETE: 'border-rose-200 bg-rose-50 text-rose-800',
  };
  const label = action === 'INSERT' ? 'Created' : action === 'UPDATE' ? 'Updated' : 'Deleted';
  return <span className={cn('inline-flex items-center rounded-md border px-2 py-0.5 text-[10px] font-bold uppercase tracking-[0.08em]', styles[action])}>{label}</span>;
}

function SortButton({ label, field, active, order, onClick }: { label: string; field: SortKey; active: boolean; order: SortOrder; onClick: (field: SortKey) => void }) {
  return (
    <button type="button" onClick={() => onClick(field)} className="group inline-flex items-center gap-1.5 text-left text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground transition-colors hover:text-foreground" data-testid={`sort-${field}`}>
      {label}
      {active ? order === 'asc' ? <ArrowUp className="h-3 w-3 text-primary" /> : <ArrowDown className="h-3 w-3 text-primary" /> : <ArrowUpDown className="h-3 w-3 opacity-40 group-hover:opacity-80" />}
    </button>
  );
}

function ActivityRow({ entry, expanded, onToggle }: { entry: PrismActivityEntry; expanded: boolean; onToggle: () => void }) {
  const changes = changeRows(entry);
  return (
    <>
      <tr className={cn('group border-b border-border/70 transition-colors hover:bg-[#f5f6fc]', expanded && 'bg-[#f7f8fd]')} data-testid={`row-activity-${entry.LogId}`}>
        <td className="w-9 px-3 py-3 align-top">
          <button type="button" onClick={onToggle} aria-label={expanded ? 'Hide change details' : 'Show change details'} aria-expanded={expanded} className="mt-0.5 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground" data-testid={`toggle-activity-${entry.LogId}`}>
            <ChevronDown className={cn('h-4 w-4 transition-transform', expanded && 'rotate-180')} />
          </button>
        </td>
        <td className="whitespace-nowrap px-3 py-3 align-top">
          <div className="flex items-center gap-2 text-[12px] font-semibold text-foreground"><Clock3 className="h-3.5 w-3.5 text-muted-foreground" />{stamp(entry.LogDate)}</div>
          <div className="ml-[22px] mt-1 font-mono text-[10px] text-muted-foreground">LOG-{entry.LogId}</div>
        </td>
        <td className="px-3 py-3 align-top">
          <div className="flex items-center gap-2.5">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-indigo-100 bg-indigo-50 text-[10px] font-bold text-indigo-700">{(entry.UserName || '?').trim().slice(0, 2).toUpperCase()}</span>
            <span className="min-w-0"><span className="block max-w-[150px] truncate text-[12px] font-semibold text-foreground">{entry.UserName || 'Unknown user'}</span><span className="font-mono text-[10px] text-muted-foreground">ID {entry.UserId}</span></span>
          </div>
        </td>
        <td className="px-3 py-3 align-top"><ActionPill action={entry.Action} /></td>
        <td className="px-3 py-3 align-top">
          <span className="inline-flex rounded bg-muted/80 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">{entry.EntityType || entry.TableName}</span>
        </td>
        <td className="px-3 py-3 align-top">
          <div className="mt-1 max-w-[220px] truncate text-[12px] font-semibold text-foreground" title={entry.RecordLabel}>{entry.RecordLabel || 'Untitled record'}</div>
          <div className="mt-0.5 font-mono text-[10px] text-muted-foreground">{entry.TableName} · {entry.RecordId}</div>
        </td>
        <td className="max-w-[360px] px-3 py-3 align-top text-[12px] leading-5 text-[#47516a]">{entry.Summary || 'Record changed'}</td>
      </tr>
      {expanded && (
        <tr className="border-b border-border/70 bg-[#f7f8fd]">
         <td colSpan={7} className="px-6 pb-4 pt-1">
            <div className="ml-7 rounded-lg border border-[#dfe3f0] bg-white p-3.5">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div className="text-[10px] font-bold uppercase tracking-[0.13em] text-muted-foreground">Changed fields <span className="ml-2 font-mono font-medium tracking-normal">event {entry.LogId}</span></div>
                <span className="font-mono text-[10px] text-muted-foreground">{entry.TableName} / {entry.RecordId}</span>
              </div>
              {changes.length > 0 ? (
                <div className="max-h-[480px] overflow-auto rounded-md border border-[#e4e7ef]">
                  <table className="w-full min-w-[560px] border-collapse text-left">
                    <thead className="sticky top-0 bg-[#f8f9fc]">
                      <tr>
                        <th className="border-b border-[#e4e7ef] px-3 py-2 text-[10px] font-bold uppercase tracking-[0.1em] text-muted-foreground">Field</th>
                        <th className="border-b border-[#e4e7ef] px-3 py-2 text-[10px] font-bold uppercase tracking-[0.1em] text-rose-700">Original value</th>
                        <th className="border-b border-[#e4e7ef] px-3 py-2 text-[10px] font-bold uppercase tracking-[0.1em] text-teal-800">Edited value</th>
                      </tr>
                    </thead>
                    <tbody>
                      {changes.map((change) => (
                        <tr key={change.field} className="border-b border-[#edf0f5] last:border-0">
                          <td className="px-3 py-2 align-top font-mono text-[10px] font-semibold text-[#5b6480]">{change.field}</td>
                          <td className="max-w-[330px] whitespace-pre-wrap break-words px-3 py-2 align-top font-mono text-[10px] leading-4 text-[#6d5960]">{displayAuditValue(change.before, change.before === undefined && entry.OldValue === null)}</td>
                          <td className="max-w-[330px] whitespace-pre-wrap break-words px-3 py-2 align-top font-mono text-[10px] leading-4 text-[#38665d]">{change.after === undefined && entry.NewValue === null && entry.Action === 'DELETE' ? 'Deleted with record' : displayAuditValue(change.after, change.after === undefined && entry.NewValue === null)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] leading-5 text-amber-900">
                  No field-level differences are available for this event. Some earlier records contain only a summary.
                </div>
              )}
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

export default function ActivityLog() {
  const { user } = useAuth();
  const [searchDraft, setSearchDraft] = useState('');
  const [search, setSearch] = useState('');
  const [action, setAction] = useState('');
  const [entityType, setEntityType] = useState('');
  const [userId, setUserId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sortBy, setSortBy] = useState<SortKey>('timestamp');
  const [sortOrder, setSortOrder] = useState<SortOrder>('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<25 | 50 | 100>(25);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);

  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(searchDraft.trim()); setPage(1); }, 300);
    return () => window.clearTimeout(timer);
  }, [searchDraft]);

  const params = useMemo<GetPrismActivityParams>(() => ({
    ...(search ? { search } : {}),
    ...(action ? { action: action as GetPrismActivityParams['action'] } : {}),
    ...(entityType ? { entityType: entityType as GetPrismActivityParams['entityType'] } : {}),
    ...(userId ? { userId: Number(userId) } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
    sortBy,
    sortOrder,
    page,
    pageSize,
  }), [search, action, entityType, userId, from, to, sortBy, sortOrder, page, pageSize]);

  const queryKey = [...getGetPrismActivityQueryKey(params), user?.UserId, user?.CompanyId];
  const { data, isLoading, isFetching, isError, error, refetch } = useGetPrismActivity(params, { query: {
    queryKey,
    placeholderData: (previousData, previousQuery) => {
      const oldKey = previousQuery?.queryKey;
      return oldKey && oldKey[oldKey.length - 2] === user?.UserId && oldKey[oldKey.length - 1] === user?.CompanyId
        ? previousData : undefined;
    },
  } });
  const usersQuery = useListPrismUsers({ query: { queryKey: [...getListPrismUsersQueryKey(), user?.UserId, user?.CompanyId] } });
  const entries = data?.entries ?? [];
  const totalCount = data?.totalCount ?? 0;
  const totalPages = Math.max(data?.totalPages ?? 0, 1);
  const activeFilters = Number(Boolean(action)) + Number(Boolean(entityType)) + Number(Boolean(userId)) + Number(Boolean(from || to));

  const resetFilters = () => {
    setSearchDraft('');
    setSearch('');
    setAction('');
    setEntityType('');
    setUserId('');
    setFrom('');
    setTo('');
    setPage(1);
  };
  const chooseSort = (field: SortKey) => {
    setSortOrder(sortBy === field ? (sortOrder === 'asc' ? 'desc' : 'asc') : field === 'timestamp' ? 'desc' : 'asc');
    setSortBy(field);
    setPage(1);
  };

  if (isError && isUnauthorized(error)) {
    return (
      <main className="h-full overflow-y-auto">
        <div className="mx-auto max-w-7xl px-4 py-10 md:px-8">
          <div className="mx-auto max-w-xl rounded-2xl border border-[#e0e3ef] bg-card px-7 py-10 text-center shadow-sm">
            <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-rose-50 text-rose-700"><LockKeyhole className="h-5 w-5" /></span>
            <p className="mt-4 text-[10px] font-bold uppercase tracking-[0.16em] text-muted-foreground">Restricted record</p>
            <h1 className="mt-1 text-xl font-extrabold tracking-tight">Management access required</h1>
            <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-muted-foreground">The PRISM activity log contains a permanent record of sensitive changes and is available to Management (Admin) users only.</p>
          </div>
        </div>
      </main>
    );
  }

  return (
    <main className="h-full overflow-y-auto">
      <div className="mx-auto max-w-[1440px] px-4 py-5 md:px-7 md:py-7">
        <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
          <div>
            <div className="mb-1.5 flex items-center gap-2 text-[10px] font-bold uppercase tracking-[0.16em] text-[#747d98]"><span className="h-1.5 w-1.5 rounded-full bg-indigo-500" /> Administration <span className="text-[#c5cad7]">/</span> System record</div>
            <div className="flex items-center gap-3">
              <h1 className="text-[25px] font-extrabold tracking-[-0.04em] text-[#202740] md:text-[29px]">Activity log</h1>
              <span className="hidden items-center gap-1 rounded-md border border-[#dfe3f1] bg-white px-2 py-1 text-[10px] font-semibold text-[#67718d] sm:inline-flex"><span>MANAGEMENT ONLY</span><span className="text-[8px] opacity-70">ADMIN</span></span>
            </div>
            <p className="mt-1 text-[13px] text-[#707991]">Changes made through the PRISM web workspace. Earlier entries may have limited details.</p>
          </div>
          <div className="flex items-center gap-2 rounded-lg border border-[#e0e4ef] bg-white px-3 py-2 shadow-[0_1px_2px_rgba(35,45,78,.03)]">
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#eef0fb] text-[#4d58ac]"><Activity className="h-3.5 w-3.5" /></span>
            <span><span className="block font-mono text-[17px] font-semibold leading-5 text-[#26304c]" data-testid="activity-total">{totalCount.toLocaleString()}</span><span className="block text-[9px] font-bold uppercase tracking-[0.12em] text-[#7e879c]">Recorded events</span></span>
          </div>
        </header>

        <section className="overflow-hidden rounded-xl border border-[#dfe3ed] bg-white shadow-[0_2px_8px_rgba(43,54,87,.035)]">
          <div className="flex flex-wrap items-center gap-2 border-b border-[#e9ebf2] p-3 md:px-4">
            <div className="relative min-w-[220px] flex-1 md:max-w-[390px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8a92a7]" />
              <input aria-label="Search activity" className="h-9 w-full rounded-lg border border-[#dfe3ed] bg-[#fbfbfd] pl-9 pr-9 text-[12px] outline-none transition focus:border-[#737cc1] focus:ring-2 focus:ring-[#4d58ac]/10" placeholder="Search records, users, or changes…" value={searchDraft} onChange={(e) => setSearchDraft(e.target.value)} data-testid="input-search-activity" />
              {searchDraft && <button type="button" aria-label="Clear search" onClick={() => setSearchDraft('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted" data-testid="clear-activity-search"><X className="h-3.5 w-3.5" /></button>}
            </div>
            <button type="button" onClick={() => setFiltersOpen((v) => !v)} aria-expanded={filtersOpen} className={cn('inline-flex h-9 items-center gap-2 rounded-lg border px-3 text-[11px] font-semibold transition-colors', filtersOpen || activeFilters ? 'border-[#c8cbed] bg-[#f4f5fc] text-[#48539f]' : 'border-[#dfe3ed] bg-white text-[#59637a] hover:bg-[#f8f9fc]')} data-testid="toggle-activity-filters">
              <SlidersHorizontal className="h-3.5 w-3.5" /> Filters{activeFilters > 0 && <span className="rounded-full bg-[#4f59a5] px-1.5 text-[9px] leading-4 text-white">{activeFilters}</span>}
            </button>
            <button type="button" onClick={() => void refetch()} disabled={isFetching} className="ml-auto inline-flex h-9 items-center gap-2 rounded-lg border border-[#dfe3ed] bg-white px-3 text-[11px] font-semibold text-[#59637a] transition hover:bg-[#f8f9fc] disabled:opacity-60" data-testid="button-refresh-activity">
              <RefreshCw className={cn('h-3.5 w-3.5', isFetching && 'animate-spin')} /> Refresh
            </button>
          </div>

          {filtersOpen && (
            <div className="grid gap-3 border-b border-[#e9ebf2] bg-[#fafbfe] p-3 md:grid-cols-2 md:p-4 xl:grid-cols-4" data-testid="activity-filter-panel">
              <label className="space-y-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[#7a8399]">Action
                <select className="h-9 w-full rounded-lg border border-[#dfe3ed] bg-white px-2.5 text-[12px] font-medium normal-case tracking-normal text-[#39435c] outline-none focus:border-[#737cc1]" value={action} onChange={(e) => { setAction(e.target.value); setPage(1); }} data-testid="filter-activity-action">
                  <option value="">All actions</option><option value="INSERT">Created</option><option value="UPDATE">Updated</option><option value="DELETE">Deleted</option>
                </select>
              </label>
              <label className="space-y-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[#7a8399]">Record type
                <select className="h-9 w-full rounded-lg border border-[#dfe3ed] bg-white px-2.5 text-[12px] font-medium normal-case tracking-normal text-[#39435c] outline-none focus:border-[#737cc1]" value={entityType} onChange={(e) => { setEntityType(e.target.value); setPage(1); }} data-testid="filter-activity-entity">
                  <option value="">All record types</option>{entityOptions.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className="space-y-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[#7a8399]">Changed by
                <select className="h-9 w-full rounded-lg border border-[#dfe3ed] bg-white px-2.5 text-[12px] font-medium normal-case tracking-normal text-[#39435c] outline-none focus:border-[#737cc1]" value={userId} onChange={(e) => { setUserId(e.target.value); setPage(1); }} data-testid="filter-activity-user">
                  <option value="">All users</option>{(usersQuery.data ?? []).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                </select>
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[#7a8399]">From<input type="date" value={from} onChange={(e) => { setFrom(e.target.value); setPage(1); }} className="h-9 w-full rounded-lg border border-[#dfe3ed] bg-white px-2 text-[11px] font-medium normal-case tracking-normal text-[#39435c] outline-none focus:border-[#737cc1]" data-testid="filter-activity-from" /></label>
                <label className="space-y-1 text-[10px] font-bold uppercase tracking-[0.1em] text-[#7a8399]">To<input type="date" value={to} onChange={(e) => { setTo(e.target.value); setPage(1); }} className="h-9 w-full rounded-lg border border-[#dfe3ed] bg-white px-2 text-[11px] font-medium normal-case tracking-normal text-[#39435c] outline-none focus:border-[#737cc1]" data-testid="filter-activity-to" /></label>
              </div>
              {activeFilters > 0 && <button type="button" onClick={resetFilters} className="inline-flex items-center gap-1.5 justify-self-start text-[11px] font-semibold text-[#68729a] hover:text-[#424e9a]" data-testid="button-clear-activity-filters"><X className="h-3 w-3" />Clear filters</button>}
            </div>
          )}

          {isLoading ? (
            <div className="space-y-0 p-3" aria-busy="true" aria-label="Loading activity log">{Array.from({ length: 7 }).map((_, i) => <div key={i} className="grid grid-cols-[1fr_1fr_1fr_2fr] gap-4 border-b border-[#edf0f5] py-4 last:border-0"><div className="h-3 animate-pulse rounded bg-[#eceef4]" /><div className="h-3 animate-pulse rounded bg-[#eceef4]" /><div className="h-3 animate-pulse rounded bg-[#eceef4]" /><div className="h-3 animate-pulse rounded bg-[#eceef4]" /></div>)}</div>
          ) : isError ? (
            <div role="alert" className="m-4 flex flex-col items-center rounded-xl border border-rose-200 bg-rose-50/60 px-5 py-10 text-center" data-testid="activity-error">
              <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-rose-100 text-rose-700"><AlertTriangle className="h-5 w-5" /></span>
              <h2 className="mt-3 text-sm font-bold text-[#293149]">Activity history unavailable</h2>
              <p className="mt-1 max-w-md text-xs leading-5 text-[#72798a]">{errorMessage(error)}</p>
              <button type="button" onClick={() => void refetch()} className="mt-4 inline-flex items-center gap-2 rounded-lg bg-[#4e59a5] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#424d98]" data-testid="button-retry-activity"><RefreshCw className="h-3.5 w-3.5" />Try again</button>
            </div>
          ) : entries.length === 0 ? (
            <div className="flex min-h-[280px] flex-col items-center justify-center px-5 py-12 text-center" data-testid="activity-empty">
              <span className="flex h-12 w-12 items-center justify-center rounded-xl border border-[#e2e5f0] bg-[#f5f6fb] text-[#6872b5]"><FileSearch className="h-5 w-5" /></span>
              <h2 className="mt-4 text-sm font-bold text-[#293149]">{search || activeFilters ? 'No events match these filters' : 'No activity recorded yet'}</h2>
              <p className="mt-1 max-w-sm text-xs leading-5 text-[#7a8295]">{search || activeFilters ? 'Adjust or clear filters to broaden the activity history.' : 'Changes made in PRISM will appear here with who made them and when.'}</p>
              {(search || activeFilters) && <button type="button" onClick={resetFilters} className="mt-3 rounded-lg border border-[#dfe3ed] bg-white px-3 py-1.5 text-xs font-semibold text-[#4f5a9f] hover:bg-[#f7f8fc]" data-testid="button-reset-activity-empty">Clear all filters</button>}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1080px] border-collapse text-left" data-testid="table-activity">
                  <thead className="border-b border-[#e6e8f0] bg-[#f8f9fc]">
                    <tr>
                      <th className="w-9 px-3 py-2.5"><span className="sr-only">Expand</span></th>
                      <th className="px-3 py-2.5"><SortButton label="Date & time" field="timestamp" active={sortBy === 'timestamp'} order={sortOrder} onClick={chooseSort} /></th>
                      <th className="px-3 py-2.5"><SortButton label="User" field="user" active={sortBy === 'user'} order={sortOrder} onClick={chooseSort} /></th>
                      <th className="px-3 py-2.5"><SortButton label="Action" field="action" active={sortBy === 'action'} order={sortOrder} onClick={chooseSort} /></th>
                      <th className="px-3 py-2.5"><SortButton label="Type" field="entity" active={sortBy === 'entity'} order={sortOrder} onClick={chooseSort} /></th>
                      <th className="px-3 py-2.5"><SortButton label="Record" field="record" active={sortBy === 'record'} order={sortOrder} onClick={chooseSort} /></th>
                      <th className="px-3 py-2.5 text-[10px] font-bold uppercase tracking-[0.12em] text-muted-foreground">Change summary</th>
                    </tr>
                  </thead>
                  <tbody>{entries.map((entry) => <ActivityRow key={entry.LogId} entry={entry} expanded={expandedId === entry.LogId} onToggle={() => setExpandedId((id) => id === entry.LogId ? null : entry.LogId)} />)}</tbody>
                </table>
              </div>
              <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e9ebf2] bg-[#fcfcfe] px-4 py-3">
                <div className="flex items-center gap-3 text-[11px] text-[#778096]">
                      <span>Showing <strong className="font-mono font-semibold text-[#39435b]">{totalCount === 0 ? '0–0' : `${((page - 1) * pageSize + 1).toLocaleString()}–${Math.min(page * pageSize, totalCount).toLocaleString()}`}</strong> of <strong className="font-mono font-semibold text-[#39435b]">{totalCount.toLocaleString()}</strong></span>
                  <label className="hidden items-center gap-1.5 sm:inline-flex">Rows
                    <select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value) as 25 | 50 | 100); setPage(1); }} className="h-7 rounded border border-[#e0e3ec] bg-white px-1.5 font-mono text-[10px] text-[#48526a]" data-testid="select-activity-page-size">{pageSizes.map((size) => <option key={size} value={size}>{size}</option>)}</select>
                  </label>
                  {isFetching && <span className="text-[10px] text-[#848ca0]">Updating…</span>}
                </div>
                <nav aria-label="Activity pages" className="flex items-center gap-1">
                  <button type="button" onClick={() => setPage(1)} disabled={page <= 1} className="hidden h-7 rounded border border-[#e0e3ec] bg-white px-2 text-[10px] font-semibold text-[#5f6880] hover:bg-[#f5f6fa] disabled:opacity-40 sm:inline-flex" data-testid="button-activity-first">First</button>
                  <button type="button" onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1} aria-label="Previous page" className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#e0e3ec] bg-white text-[#5f6880] hover:bg-[#f5f6fa] disabled:opacity-40" data-testid="button-activity-prev"><ChevronLeft className="h-4 w-4" /></button>
                  <span className="min-w-[78px] px-2 text-center font-mono text-[10px] text-[#606a82]" data-testid="activity-page-indicator">Page {page} / {totalPages}</span>
                  <button type="button" onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages} aria-label="Next page" className="inline-flex h-7 w-7 items-center justify-center rounded border border-[#e0e3ec] bg-white text-[#5f6880] hover:bg-[#f5f6fa] disabled:opacity-40" data-testid="button-activity-next"><ChevronRight className="h-4 w-4" /></button>
                  <button type="button" onClick={() => setPage(totalPages)} disabled={page >= totalPages} className="hidden h-7 rounded border border-[#e0e3ec] bg-white px-2 text-[10px] font-semibold text-[#5f6880] hover:bg-[#f5f6fa] disabled:opacity-40 sm:inline-flex" data-testid="button-activity-last">Last</button>
                </nav>
              </footer>
            </>
          )}
        </section>
        <div className="mt-3 flex items-center gap-1.5 px-1 text-[10px] text-[#8a92a5]"><LockKeyhole className="h-3 w-3" />Activity records are retained for audit and are not editable.</div>
      </div>
    </main>
  );
}
