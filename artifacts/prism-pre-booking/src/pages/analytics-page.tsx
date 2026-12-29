import { useMemo, useState, useEffect, type ReactNode } from 'react';
import { useGetPrismAnalytics, getGetPrismAnalyticsQueryKey } from '@workspace/api-client-react';
import type { GetPrismAnalyticsParams, PrismAnalyticsResponse } from '@workspace/api-client-react';
import { Bar, BarChart, CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CSVLink } from 'react-csv';
import { Link } from 'wouter';
import { Activity, AlertCircle, ArrowDownToLine, BriefcaseBusiness, CalendarDays, ChartNoAxesCombined, Clock3, FileText, Handshake, RefreshCw, Printer, UsersRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useDb, useUi } from '@/mock/store';
import { cn } from '@/lib/utils';
import './analytics-page.css';

type Preset = '7d' | '30d' | '90d' | 'year' | 'custom';
type CsvRow = Record<string, string | number | null | undefined>;

const REFRESH_INTERVALS = [
  { label: 'Off', value: 0 },
  { label: 'Every 5 minutes', value: 5 * 60 * 1000 },
  { label: 'Every 15 minutes', value: 15 * 60 * 1000 },
  { label: 'Every hour', value: 60 * 60 * 1000 },
  { label: 'Every 24 hours', value: 24 * 60 * 60 * 1000 },
];

const COLORS = {
  cyan: '#61A9BD',
  yellow: '#CED14E',
  green: '#44986D',
  pink: '#DD83C9',
  blue: '#1F74AD',
  orange: '#E98E2E',
  muted: '#979797',
};

function dateInputValue(date: Date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function displayDate(date: string) {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function money(value: number) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value);
}

function ChartCard({
  title,
  description,
  filename,
  rows,
  loading,
  empty,
  children,
  className,
}: {
  title: string;
  description: string;
  filename: string;
  rows: CsvRow[];
  loading: boolean;
  empty: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={cn('analytics-surface min-w-0 rounded-2xl border p-4 md:p-5', className)} data-testid={`chart-${filename.replace('.csv', '')}`}>
      <div className="mb-4 flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-bold tracking-tight md:text-base">{title}</h2>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>
        </div>
        {loading || empty ? (
          <button
            type="button"
            disabled
            aria-label={`Export ${title} chart data as CSV`}
            title="Export CSV"
            data-testid={`button-export-${filename.replace('.csv', '')}`}
            className="analytics-icon-button print:hidden"
          >
            <ArrowDownToLine className="h-4 w-4" />
          </button>
        ) : (
          <CSVLink
            data={rows}
            filename={filename}
            aria-label={`Export ${title} chart data as CSV`}
            title="Export CSV"
            data-testid={`button-export-${filename.replace('.csv', '')}`}
            className="analytics-icon-button print:hidden"
          >
            <ArrowDownToLine className="h-4 w-4" />
          </CSVLink>
        )}
      </div>
      {loading ? <Skeleton className="h-[260px] w-full rounded-xl" /> : empty ? <ChartEmpty /> : children}
    </section>
  );
}

function ChartEmpty() {
  return (
    <div className="flex h-[260px] flex-col items-center justify-center rounded-xl border border-dashed text-center" data-testid="empty-chart">
      <ChartNoAxesCombined className="mb-2 h-5 w-5 text-muted-foreground/70" />
      <p className="text-sm font-medium">No records in this view</p>
      <p className="mt-1 max-w-xs text-xs text-muted-foreground">Try a wider date range, or check back when activity has been recorded.</p>
    </div>
  );
}

function MetricCard({
  label,
  value,
  note,
  icon: Icon,
  tone = 'cyan',
  loading,
  testId,
}: {
  label: string;
  value: number;
  note: string;
  icon: typeof Handshake;
  tone?: keyof typeof COLORS;
  loading: boolean;
  testId: string;
}) {
  return (
    <section className="analytics-surface relative overflow-hidden rounded-2xl border p-4 md:p-5" data-testid={`metric-${testId}`}>
      <div className="absolute right-0 top-0 h-20 w-20 rounded-bl-[2.5rem] opacity-[0.08]" style={{ backgroundColor: COLORS[tone] }} />
      <div className="relative flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.09em] text-muted-foreground">{label}</p>
          {loading ? <Skeleton className="mt-3 h-8 w-24" /> : (
            <p className="num mt-2 text-3xl font-semibold tracking-tight" style={{ color: COLORS[tone] }} data-testid={`value-${testId}`}>
              {value.toLocaleString()}
            </p>
          )}
          <p className="mt-2 text-xs leading-relaxed text-muted-foreground">{note}</p>
        </div>
        <span className="rounded-xl border p-2.5" style={{ color: COLORS[tone], borderColor: `${COLORS[tone]}44`, backgroundColor: `${COLORS[tone]}12` }}>
          <Icon className="h-[18px] w-[18px]" />
        </span>
      </div>
    </section>
  );
}

function ChartTooltip({ active, payload, label, dark }: { active?: boolean; payload?: Array<{ name?: string; value?: number; color?: string; dataKey?: string }>; label?: string; dark: boolean }) {
  if (!active || !payload?.length) return null;
  return (
    <div className="min-w-[150px] rounded-lg border px-3 py-2 shadow-lg" style={{ background: dark ? '#202b32' : '#fffdfa', borderColor: dark ? '#3c4b52' : '#d9e2e1', color: dark ? '#e8efed' : '#203234' }}>
      <p className="mb-1.5 text-xs font-semibold">{label}</p>
      {payload.map((item) => (
        <div key={item.dataKey ?? item.name} className="flex items-center justify-between gap-5 py-0.5 text-xs">
          <span className="flex items-center gap-1.5 text-muted-foreground"><i className="h-2 w-2 rounded-full" style={{ backgroundColor: item.color }} />{item.name}</span>
          <span className="num font-semibold">{(item.value ?? 0).toLocaleString()}</span>
        </div>
      ))}
    </div>
  );
}

function StateNotice({ onRetry, error }: { onRetry: () => void; error?: unknown }) {
  const message = error instanceof Error ? error.message : 'We could not load analytics right now.';
  return (
    <div className="analytics-surface flex flex-col items-start gap-4 rounded-2xl border p-6 md:flex-row md:items-center md:justify-between" role="alert" data-testid="analytics-error">
      <div className="flex items-start gap-3">
        <span className="rounded-xl bg-destructive/10 p-2 text-destructive"><AlertCircle className="h-5 w-5" /></span>
        <div><h2 className="font-semibold">Analytics could not be loaded</h2><p className="mt-1 text-sm text-muted-foreground">{message}</p></div>
      </div>
      <Button onClick={onRetry} variant="outline" className="gap-2" data-testid="button-retry-analytics"><RefreshCw className="h-4 w-4" /> Try again</Button>
    </div>
  );
}

export default function AnalyticsPage() {
  const ui = useUi();
  const db = useDb();
  const hasAnalyticsAccess = db.menus.includes('analytics');
  const [range, setRange] = useState(() => {
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - 29);
    return { from: dateInputValue(from), to: dateInputValue(to) };
  });
  const [preset, setPreset] = useState<Preset>('30d');
  const [refreshMs, setRefreshMs] = useState(0);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const params = useMemo<GetPrismAnalyticsParams>(() => ({ from: range.from, to: range.to }), [range.from, range.to]);
  const query = useGetPrismAnalytics(params, {
    query: {
      queryKey: getGetPrismAnalyticsQueryKey(params),
      enabled: hasAnalyticsAccess,
      staleTime: 5 * 60 * 1000,
      refetchOnWindowFocus: false,
      refetchInterval: refreshMs || false,
    },
  });
  const data = query.data as PrismAnalyticsResponse | undefined;
  const isDark = ui.dark;
  const tick = isDark ? '#a7b8b8' : '#708181';
  const grid = isDark ? 'rgba(205,225,223,.10)' : 'rgba(44,75,76,.11)';
  const loading = query.isLoading || query.isFetching;
  const noOverviewData = !!data && data.summary.enquiriesCreated === 0 && data.summary.openEnquiries === 0 && data.summary.overdueFollowUps === 0 && data.summary.loggedInteractions === 0 && data.summary.activeProjects === 0 && data.summary.quotesCreated === 0;

  useEffect(() => {
    if (query.dataUpdatedAt) setLastRefresh(new Date(query.dataUpdatedAt));
  }, [query.dataUpdatedAt]);

  const applyPreset = (next: Exclude<Preset, 'custom'>) => {
    const to = new Date();
    const from = new Date(to);
    if (next === '7d') from.setDate(from.getDate() - 6);
    if (next === '30d') from.setDate(from.getDate() - 29);
    if (next === '90d') from.setDate(from.getDate() - 89);
    if (next === 'year') from.setMonth(0, 1);
    setPreset(next);
    setRange({ from: dateInputValue(from), to: dateInputValue(to) });
  };

  const setDate = (key: 'from' | 'to', value: string) => {
    setPreset('custom');
    setRange((current) => ({ ...current, [key]: value }));
  };

  const refresh = async () => {
    const result = await query.refetch();
    if (!result.isError) setLastRefresh(new Date(result.dataUpdatedAt));
  };

  const monthlyHasData = !!data?.monthlyTrend.some((item) => item.enquiries || item.interactions || item.quotes);
  const stagesHasData = !!data?.stages.some((item) => item.count || item.expectedValue);
  const quoteHasData = !!data?.quoteStatuses.some((item) => item.count);
  const projectsHaveData = !!data?.projectStatuses.some((item) => item.count);
  const ownerHasData = !!data?.marketingOwners.length;
  const stageRows = data?.stages ?? [];
  const quoteRows = data?.quoteStatuses ?? [];
  const projectRows = data?.projectStatuses ?? [];
  const owners = data?.marketingOwners ?? [];
  const overdue = data?.overdueFollowUps ?? [];
  const clientJourney = data?.clientJourney ?? [];
  const monthly = data?.monthlyTrend ?? [];

  if (!hasAnalyticsAccess) {
    return (
      <div className="analytics-page flex h-full items-center justify-center px-4 py-8" data-testid="analytics-access-denied">
        <div className="analytics-surface max-w-md rounded-2xl border p-7 text-center">
          <span className="mx-auto mb-4 flex h-11 w-11 items-center justify-center rounded-xl bg-primary/10 text-primary"><ChartNoAxesCombined className="h-5 w-5" /></span>
          <h1 className="text-lg font-semibold">Analytics access required</h1>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">Your account does not have access to PRISM analytics.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="analytics-page h-full overflow-y-auto px-4 py-5 md:px-7 md:py-7" data-testid="page-analytics">
      <div className="mx-auto max-w-[1480px]">
        <header className="mb-6">
          <div className="flex flex-col gap-5 xl:flex-row xl:items-end xl:justify-between">
            <div>
              <div className="mb-2 flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.16em] text-primary">
                <span className="h-1.5 w-1.5 rounded-full bg-primary" /> Management overview
              </div>
              <h1 className="text-3xl font-semibold tracking-[-0.04em] md:text-[2.45rem]">Analytics</h1>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">Follow the thread from new enquiries to client conversations, quotes and active work.</p>
              <p className="mt-3 text-xs text-muted-foreground" data-testid="text-last-refreshed">
                {lastRefresh ? `Updated ${lastRefresh.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Waiting for the first update'}
                <span className="mx-2 opacity-40">/</span>
                Date-range activity is shown alongside current workload.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 print:hidden">
              <button type="button" onClick={() => void refresh()} disabled={query.isFetching} className="analytics-toolbar-button analytics-primary-button" data-testid="button-refresh-analytics">
                <RefreshCw className={cn('h-4 w-4', query.isFetching && 'animate-spin')} /> Refresh
              </button>
              <label className="analytics-toolbar-select">
                <span className="sr-only">Auto-refresh interval</span>
                <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                <select value={refreshMs} onChange={(event) => setRefreshMs(Number(event.target.value))} data-testid="select-auto-refresh" aria-label="Auto-refresh interval">
                  {REFRESH_INTERVALS.map((interval) => <option key={interval.value} value={interval.value}>{interval.value === 0 ? 'Auto off' : interval.label}</option>)}
                </select>
              </label>
              <button type="button" onClick={() => window.print()} className="analytics-toolbar-button" data-testid="button-print-analytics"><Printer className="h-4 w-4" /><span className="hidden sm:inline">Print</span></button>
            </div>
          </div>

          <div className="analytics-filter-bar mt-5 flex flex-col gap-4 rounded-2xl border p-3 md:flex-row md:items-end md:justify-between md:p-4">
            <div className="flex flex-col gap-3 md:flex-row md:items-end">
              <div>
                <p className="mb-2 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.1em] text-muted-foreground"><CalendarDays className="h-3.5 w-3.5" /> Activity date range</p>
                <div className="flex flex-wrap gap-1.5">
                  {([
                    ['7d', '7 days'],
                    ['30d', '30 days'],
                    ['90d', '90 days'],
                    ['year', 'This year'],
                  ] as const).map(([key, label]) => (
                    <button key={key} type="button" onClick={() => applyPreset(key)} aria-pressed={preset === key} data-testid={`button-range-${key}`} className={cn('analytics-preset', preset === key && 'analytics-preset-active')}>{label}</button>
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <label className="analytics-date-field"><span>From</span><input type="date" value={range.from} max={range.to} onChange={(event) => setDate('from', event.target.value)} data-testid="input-date-from" /></label>
                <label className="analytics-date-field"><span>To</span><input type="date" value={range.to} min={range.from} max={dateInputValue(new Date())} onChange={(event) => setDate('to', event.target.value)} data-testid="input-date-to" /></label>
              </div>
            </div>
            <p className="max-w-md text-xs leading-relaxed text-muted-foreground" data-testid="text-range-note">
              Activity counts use {range.from && range.to ? `${displayDate(range.from)} – ${displayDate(range.to)}` : 'the selected range'}. Open enquiries, overdue follow-ups and project counts reflect current state.
            </p>
          </div>
        </header>

        {query.isError && !data ? <StateNotice onRetry={() => void query.refetch()} error={query.error} /> : null}
        {query.isError && data ? (
          <div className="mb-4 flex items-center justify-between gap-3 rounded-xl border border-destructive/25 bg-destructive/5 px-4 py-3 text-sm" role="alert" data-testid="analytics-refresh-error">
            <span className="flex items-center gap-2 text-muted-foreground"><AlertCircle className="h-4 w-4 text-destructive" />Refresh failed. Showing the last successful snapshot.</span>
            <button type="button" onClick={() => void query.refetch()} className="font-semibold text-primary underline-offset-4 hover:underline" data-testid="button-retry-refresh">Retry</button>
          </div>
        ) : null}

        {!query.isError || data ? (
          <>
            {noOverviewData && !loading && (
              <div className="analytics-empty-banner mb-5 flex items-start gap-3 rounded-xl border p-4" data-testid="analytics-empty-state">
                <span className="mt-0.5 rounded-lg p-2"><Activity className="h-4 w-4" /></span>
                <div><p className="text-sm font-semibold">No activity to report for this view</p><p className="mt-1 text-xs text-muted-foreground">Try a wider date range. Current-state sections may still show open work or overdue follow-ups.</p></div>
              </div>
            )}

            <section aria-label="Enquiry and project summary" className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
              <MetricCard label="Enquiries created" value={data?.summary.enquiriesCreated ?? 0} note="Created in selected range" icon={Handshake} tone="cyan" loading={loading && !data} testId="enquiries-created" />
              <MetricCard label="Open enquiries" value={data?.summary.openEnquiries ?? 0} note="Current open workload" icon={UsersRound} tone="blue" loading={loading && !data} testId="open-enquiries" />
              <MetricCard label="Overdue follow-ups" value={data?.summary.overdueFollowUps ?? 0} note="Current follow-up queue" icon={Clock3} tone="orange" loading={loading && !data} testId="overdue-follow-ups" />
              <MetricCard label="Logged touchpoints" value={data?.summary.loggedInteractions ?? 0} note="Recorded calls and messages" icon={Activity} tone="pink" loading={loading && !data} testId="logged-touchpoints" />
              <MetricCard label="Active projects" value={data?.summary.activeProjects ?? 0} note="Current active projects" icon={BriefcaseBusiness} tone="green" loading={loading && !data} testId="active-projects" />
              <MetricCard label="Quotes created" value={data?.summary.quotesCreated ?? 0} note="Created in selected range" icon={FileText} tone="yellow" loading={loading && !data} testId="quotes-created" />
            </section>

            <div className="mb-3 flex items-center gap-2">
              <span className="h-5 w-1 rounded-full bg-primary" />
              <h2 className="text-xs font-bold uppercase tracking-[0.13em]">Enquiry activity &amp; pipeline</h2>
              <span className="text-xs text-muted-foreground">Selected range</span>
            </div>
            <div className="mb-5 grid grid-cols-1 gap-4 xl:grid-cols-[1.4fr_1fr]">
              <ChartCard title="Monthly enquiry journey" description="Enquiries created, logged call/message touchpoints and quotes created by month." filename="monthly-enquiry-journey.csv" rows={monthly.map((row) => ({ Month: row.month, 'Enquiries created': row.enquiries, 'Logged touchpoints': row.interactions, 'Quotes created': row.quotes }))} loading={loading && !data} empty={!monthlyHasData}>
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%" debounce={0}>
                    <LineChart data={monthly} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                      <CartesianGrid stroke={grid} strokeDasharray="3 5" vertical={false} />
                      <XAxis dataKey="month" tick={{ fontSize: 11, fill: tick }} axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: tick }} axisLine={false} tickLine={false} />
                      <Tooltip content={<ChartTooltip dark={isDark} />} cursor={{ stroke: tick, strokeDasharray: '3 3' }} />
                      <Legend formatter={(value) => <span style={{ color: tick }}>{value}</span>} wrapperStyle={{ fontSize: 11, paddingTop: 8 }} />
                      <Line type="monotone" dataKey="enquiries" name="Enquiries" stroke={COLORS.cyan} strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                      <Line type="monotone" dataKey="interactions" name="Logged touchpoints" stroke={COLORS.pink} strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                      <Line type="monotone" dataKey="quotes" name="Quotes" stroke={COLORS.yellow} strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </ChartCard>

              <ChartCard title="Enquiries by current stage" description="Enquiry records created in range, grouped by their current stage." filename="enquiries-by-stage.csv" rows={stageRows.map((row) => ({ Stage: row.stage, Enquiries: row.count, 'Expected pipeline value': row.expectedValue }))} loading={loading && !data} empty={!stagesHasData}>
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%" debounce={0}>
                    <BarChart data={stageRows} layout="vertical" margin={{ top: 3, right: 16, left: 8, bottom: 0 }}>
                      <CartesianGrid stroke={grid} strokeDasharray="3 5" horizontal={false} />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10, fill: tick }} axisLine={false} tickLine={false} />
                      <YAxis type="category" dataKey="stage" width={90} tick={{ fontSize: 10, fill: tick }} axisLine={false} tickLine={false} />
                      <Tooltip content={<ChartTooltip dark={isDark} />} cursor={{ fill: isDark ? 'rgba(255,255,255,.04)' : 'rgba(31,116,173,.06)' }} />
                      <Bar dataKey="count" name="Enquiries" fill={COLORS.cyan} radius={[0, 5, 5, 0]} maxBarSize={20} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-3 border-t pt-3">
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.1em] text-muted-foreground">Expected value by current stage</p>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {stageRows.map((row) => <div key={row.stage} className="text-xs" data-testid={`stage-value-${row.stage.toLowerCase().replaceAll(' ', '-')}`}><span className="text-muted-foreground">{row.stage}</span><span className="num ml-2 font-semibold">{money(row.expectedValue)}</span></div>)}
                  </div>
                </div>
              </ChartCard>
            </div>

            <div className="mb-3 mt-7 flex items-center gap-2">
              <span className="h-5 w-1 rounded-full bg-[color:var(--analytics-green)]" />
              <h2 className="text-xs font-bold uppercase tracking-[0.13em]">Quote &amp; project status</h2>
              <span className="text-xs text-muted-foreground">Current portfolio</span>
            </div>
            <div className="mb-5 grid grid-cols-1 gap-4 lg:grid-cols-2">
              <ChartCard title="Quote status mix" description="Current status of quote records created during the selected range." filename="quote-status-mix.csv" rows={quoteRows.map((row) => ({ Status: row.status, Quotes: row.count }))} loading={loading && !data} empty={!quoteHasData}>
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%" debounce={0}>
                    <BarChart data={quoteRows} margin={{ top: 10, right: 8, left: -18, bottom: 0 }}>
                      <CartesianGrid stroke={grid} strokeDasharray="3 5" vertical={false} />
                      <XAxis dataKey="status" tick={{ fontSize: 10, fill: tick }} axisLine={false} tickLine={false} interval={0} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: tick }} axisLine={false} tickLine={false} />
                      <Tooltip content={<ChartTooltip dark={isDark} />} cursor={false} />
                      <Bar dataKey="count" name="Quotes" fill={COLORS.blue} radius={[5, 5, 0, 0]} maxBarSize={42} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </ChartCard>
              <ChartCard title="Project status" description="Current distribution of active project records." filename="project-status.csv" rows={projectRows.map((row) => ({ Status: row.status, Projects: row.count }))} loading={loading && !data} empty={!projectsHaveData}>
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%" debounce={0}>
                    <BarChart data={projectRows} layout="vertical" margin={{ top: 4, right: 14, left: 10, bottom: 0 }}>
                      <CartesianGrid stroke={grid} strokeDasharray="3 5" horizontal={false} />
                      <XAxis type="number" allowDecimals={false} tick={{ fontSize: 10, fill: tick }} axisLine={false} tickLine={false} />
                      <YAxis type="category" dataKey="status" width={112} tick={{ fontSize: 10, fill: tick }} axisLine={false} tickLine={false} />
                      <Tooltip content={<ChartTooltip dark={isDark} />} cursor={false} />
                      <Bar dataKey="count" name="Projects" fill={COLORS.green} radius={[0, 5, 5, 0]} maxBarSize={19} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </ChartCard>
            </div>

            <div className="mb-3 mt-7 flex items-center gap-2">
              <span className="h-5 w-1 rounded-full bg-[color:var(--analytics-orange)]" />
              <h2 className="text-xs font-bold uppercase tracking-[0.13em]">Team attention</h2>
              <span className="text-xs text-muted-foreground">Created-in-range outcomes + current workload</span>
            </div>
            <div className="mb-5 grid grid-cols-1 gap-4 xl:grid-cols-[1.1fr_1fr]">
              <ChartCard title="Enquiries by marketing owner" description="Created, won and lost enquiries from the selected range, alongside current open workload." filename="marketing-owner-enquiries.csv" rows={owners.map((row) => ({ Owner: row.name, 'Created in range': row.enquiriesCreated, 'Won now': row.wonEnquiries, 'Lost now': row.lostEnquiries, 'Open now': row.openEnquiries, 'Overdue now': row.overdueFollowUps, 'Expected pipeline value': row.expectedPipelineValue, 'Logged touchpoints': row.loggedInteractions }))} loading={loading && !data} empty={!ownerHasData}>
                <div className="h-[260px]">
                  <ResponsiveContainer width="100%" height="100%" debounce={0}>
                    <BarChart data={owners} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                      <CartesianGrid stroke={grid} strokeDasharray="3 5" vertical={false} />
                      <XAxis dataKey="name" tick={{ fontSize: 10, fill: tick }} axisLine={false} tickLine={false} />
                      <YAxis allowDecimals={false} tick={{ fontSize: 10, fill: tick }} axisLine={false} tickLine={false} />
                      <Tooltip content={<ChartTooltip dark={isDark} />} cursor={{ fill: isDark ? 'rgba(255,255,255,.04)' : 'rgba(31,116,173,.06)' }} />
                      <Legend formatter={(value) => <span style={{ color: tick }}>{value}</span>} wrapperStyle={{ fontSize: 11, paddingTop: 8 }} />
                      <Bar dataKey="enquiriesCreated" name="Created" fill={COLORS.cyan} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      <Bar dataKey="wonEnquiries" name="Won now" fill={COLORS.green} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                      <Bar dataKey="lostEnquiries" name="Lost now" fill={COLORS.orange} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                <div className="mt-3 border-t pt-3">
                  <p className="mb-2 text-[10px] font-bold uppercase tracking-[0.1em] text-muted-foreground">Current expected pipeline</p>
                  <div className="flex flex-wrap gap-x-4 gap-y-2">
                    {owners.map((owner) => <div key={owner.userId} className="text-xs" data-testid={`owner-pipeline-${owner.userId}`}><span className="text-muted-foreground">{owner.name}</span><span className="num ml-2 font-semibold">{money(owner.expectedPipelineValue)}</span></div>)}
                  </div>
                </div>
              </ChartCard>

              <section className="analytics-surface min-w-0 rounded-2xl border p-4 md:p-5" data-testid="table-overdue-follow-ups">
                <div className="mb-4 flex items-start justify-between">
                  <div><h2 className="text-sm font-bold tracking-tight md:text-base">Follow-ups needing attention</h2><p className="mt-1 text-xs text-muted-foreground">Open enquiries with a follow-up date in the past, as of now.</p></div>
                  <span className="rounded-full border px-2.5 py-1 text-xs font-semibold" data-testid="value-overdue-total">{loading && !data ? '…' : overdue.length}</span>
                </div>
                {loading && !data ? (
                  <div className="space-y-3">{[1, 2, 3, 4].map((item) => <Skeleton key={item} className="h-12 w-full rounded-lg" />)}</div>
                ) : overdue.length === 0 ? (
                  <div className="flex min-h-[260px] flex-col items-center justify-center rounded-xl border border-dashed px-6 text-center" data-testid="empty-overdue-follow-ups">
                    <Clock3 className="mb-3 h-5 w-5 text-muted-foreground/70" />
                    <p className="text-sm font-semibold">No overdue follow-ups</p>
                    <p className="mt-1 text-xs text-muted-foreground">The current queue has no past-due follow-up dates.</p>
                  </div>
                ) : (
                  <div className="max-h-[330px] overflow-auto">
                    <table className="w-full min-w-[590px] text-left text-xs">
                      <thead className="sticky top-0 bg-card text-[10px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
                        <tr><th className="pb-2 pr-3">Enquiry / client</th><th className="pb-2 pr-3">Stage</th><th className="pb-2 pr-3">Owner</th><th className="pb-2 pr-3">Due</th><th className="pb-2 pr-3 text-right">Late</th><th className="pb-2 text-right">Expected</th></tr>
                      </thead>
                      <tbody>
                        {overdue.map((row) => (
                          <tr key={row.enquiryId} className="border-t" data-testid={`row-overdue-${row.enquiryId}`}>
                            <td className="py-3 pr-3"><span className="num block font-semibold">{row.enquiryNo}</span><span className="mt-0.5 block max-w-[150px] truncate text-muted-foreground">{row.clientName}</span></td>
                            <td className="py-3 pr-3"><span className="rounded-full bg-muted px-2 py-1 text-[10px] font-semibold">{row.stage}</span></td>
                            <td className="py-3 pr-3">{row.ownerName}</td>
                            <td className="py-3 pr-3 whitespace-nowrap">{displayDate(row.nextFollowUpDate)}</td>
                            <td className="num py-3 pr-3 text-right font-semibold text-[color:var(--analytics-orange)]">{row.daysOverdue}d</td>
                            <td className="num py-3 text-right font-medium whitespace-nowrap">{money(row.expectedValue)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="mt-3 border-t pt-3 text-[11px] text-muted-foreground">Queue is current-state data and is not limited by the selected date range.</div>
              </section>
            </div>

            <section className="analytics-surface mb-5 rounded-2xl border p-4 md:p-5" data-testid="table-client-journey">
              <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm font-bold tracking-tight md:text-base">Client-to-project journey</h2>
                    <span className="rounded-full border px-2.5 py-1 text-[11px] font-semibold" data-testid="value-client-journey-count">{loading && !data ? '…' : clientJourney.length}</span>
                  </div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">Trace each enquiry through its current stage and any linked project record.</p>
                </div>
                {loading || clientJourney.length === 0 ? (
                  <button type="button" disabled className="analytics-toolbar-button w-fit print:hidden" data-testid="button-export-client-journey">
                    <ArrowDownToLine className="h-4 w-4" /> Export CSV
                  </button>
                ) : (
                  <CSVLink
                    data={clientJourney.map((row) => ({
                      'Enquiry ID': row.enquiryId,
                      'Enquiry number': row.enquiryNo,
                      'Client ID': row.clientId,
                      Client: row.clientName,
                      'Marketing owner': row.marketingOwner,
                      'Current enquiry stage': row.enquiryStage,
                      'Expected value': row.expectedValue,
                      'Next follow-up date': row.nextFollowUpDate,
                      'Project ID': row.projectId,
                      'Project name': row.projectName,
                      'Current project status': row.projectStatus,
                      'Project owner': row.projectOwner,
                    }))}
                    filename="client-to-project-journey.csv"
                    className="analytics-toolbar-button w-fit print:hidden"
                    data-testid="button-export-client-journey"
                  >
                    <ArrowDownToLine className="h-4 w-4" /> Export CSV
                  </CSVLink>
                )}
              </div>

              <div className="mb-4 grid grid-cols-1 gap-2 rounded-xl border border-[color:var(--analytics-border)] bg-[color:var(--analytics-muted-bg)] p-3 text-[11px] leading-relaxed text-muted-foreground md:grid-cols-3">
                <p><strong className="text-foreground">Enquiry stage</strong> is the current status. The next follow-up is the currently recorded due date, if any.</p>
                <p><strong className="text-foreground">Project link</strong> appears only when the enquiry has a linked project ID. Project status and owner reflect current values.</p>
                <p><strong className="text-foreground">Expected value</strong> is the current enquiry estimate. These fields describe a snapshot, not a historical conversion timeline.</p>
              </div>

              {loading && !data ? (
                <div className="space-y-2" data-testid="loading-client-journey">
                  <Skeleton className="h-9 w-full rounded-lg" />
                  {[1, 2, 3, 4, 5].map((item) => <Skeleton key={item} className="h-12 w-full rounded-lg" />)}
                </div>
              ) : clientJourney.length === 0 ? (
                <div className="flex min-h-[220px] flex-col items-center justify-center rounded-xl border border-dashed px-6 text-center" data-testid="empty-client-journey">
                  <BriefcaseBusiness className="mb-3 h-5 w-5 text-muted-foreground/70" />
                  <p className="text-sm font-semibold">No enquiry-to-project rows in this view</p>
                  <p className="mt-1 max-w-md text-xs leading-relaxed text-muted-foreground">When PRISM has client journey records to show, each enquiry will appear here with its current follow-up and linked project context.</p>
                </div>
              ) : (
                <div className="overflow-x-auto rounded-xl border">
                  <table className="w-full min-w-[1040px] text-left text-xs">
                    <thead className="sticky top-0 bg-card text-[10px] font-bold uppercase tracking-[0.08em] text-muted-foreground">
                      <tr>
                        <th className="px-3 py-3">Enquiry / client</th>
                        <th className="px-3 py-3">Marketing owner</th>
                        <th className="px-3 py-3">Current stage</th>
                        <th className="px-3 py-3 text-right">Expected value</th>
                        <th className="px-3 py-3">Next follow-up</th>
                        <th className="px-3 py-3">Linked project</th>
                        <th className="px-3 py-3">Project status</th>
                        <th className="px-3 py-3">Project owner</th>
                      </tr>
                    </thead>
                    <tbody>
                      {clientJourney.map((row) => (
                        <tr key={row.enquiryId} className="border-t transition-colors hover:bg-accent/35" data-testid={`row-client-journey-${row.enquiryId}`}>
                          <td className="px-3 py-3">
                            <Link href={`/?enq=${row.enquiryId}`} className="font-semibold text-primary underline-offset-4 hover:underline" data-testid={`link-journey-enquiry-${row.enquiryId}`}>
                              {row.enquiryNo}
                            </Link>
                            <Link href={`/clients/${row.clientId}/view`} className="mt-1 block max-w-[190px] truncate text-muted-foreground underline-offset-4 hover:text-primary hover:underline" title={row.clientName} data-testid={`link-journey-client-${row.clientId}`}>{row.clientName}</Link>
                          </td>
                          <td className="px-3 py-3">{row.marketingOwner}</td>
                          <td className="px-3 py-3"><span className="rounded-full bg-muted px-2 py-1 text-[10px] font-semibold">{row.enquiryStage}</span></td>
                          <td className="num whitespace-nowrap px-3 py-3 text-right font-semibold">{money(row.expectedValue)}</td>
                          <td className="whitespace-nowrap px-3 py-3">{row.nextFollowUpDate ? displayDate(row.nextFollowUpDate) : <span className="text-muted-foreground">Not scheduled</span>}</td>
                          <td className="px-3 py-3">
                            {row.projectId !== null ? (
                              <Link href={`/projects/${row.projectId}/view`} className="font-semibold text-primary underline-offset-4 hover:underline" data-testid={`link-journey-project-${row.projectId}`}>
                                {row.projectName || `Project ${row.projectId}`}
                              </Link>
                            ) : <span className="text-muted-foreground">No linked project</span>}
                          </td>
                          <td className="px-3 py-3">{row.projectStatus || <span className="text-muted-foreground">—</span>}</td>
                          <td className="px-3 py-3">{row.projectOwner || <span className="text-muted-foreground">—</span>}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <p className="mt-3 border-t pt-3 text-[11px] leading-relaxed text-muted-foreground" data-testid="text-client-journey-definition">
                Journey status fields are current-state values. A blank follow-up means no due date is recorded; a missing project ID means no project is currently linked to that enquiry.
              </p>
            </section>

            <footer className="analytics-footnote mb-2 rounded-xl border px-4 py-3 text-[11px] leading-relaxed text-muted-foreground" data-testid="analytics-definitions">
              <strong className="mr-1 text-foreground">How to read this:</strong>
              Created counts and touchpoints follow the selected date range. Won/lost counts show today’s status of enquiries created in that range—not when they converted. Open work, overdue follow-ups, pipeline values and project status are current-state figures. Touchpoints count recorded calls and messages only; they do not indicate delivery or read status.
            </footer>
          </>
        ) : null}
      </div>
    </div>
  );
}
