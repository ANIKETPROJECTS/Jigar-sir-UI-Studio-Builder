import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { useGetPrismAnalytics, getGetPrismAnalyticsQueryKey } from '@workspace/api-client-react';
import type { GetPrismAnalyticsParams, PrismAnalyticsResponse } from '@workspace/api-client-react';
import { Area, AreaChart, Bar, BarChart, CartesianGrid, Cell, Legend, Line, LineChart, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { CSVLink } from 'react-csv';
import { Link } from 'wouter';
import { Activity, AlertCircle, ArrowDownToLine, BriefcaseBusiness, CalendarDays, ChartNoAxesCombined, Clock3, FileText, Handshake, Moon, Printer, RefreshCw, Sun, UsersRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/skeleton';
import { useUi } from '@/mock/store';
import { cn } from '@/lib/utils';
import './analytics-page.css';

type Preset = '7d' | '30d' | '90d' | 'year' | 'custom';
type CsvRow = Record<string, string | number | null | undefined>;

const COLORS = {
  blue: '#0079F2',
  purple: '#795EFF',
  green: '#009118',
  red: '#A60808',
  pink: '#ec4899',
};
const COLOR_LIST = [COLORS.blue, COLORS.purple, COLORS.green, COLORS.red, COLORS.pink];
const REFRESH_INTERVALS = [
  { label: 'Auto off', value: 0 },
  { label: 'Every 5 minutes', value: 5 * 60 * 1000 },
  { label: 'Every 15 minutes', value: 15 * 60 * 1000 },
  { label: 'Every hour', value: 60 * 60 * 1000 },
  { label: 'Every 24 hours', value: 24 * 60 * 60 * 1000 },
];

function dateInputValue(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function displayDate(value: string) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function money(value: number) {
  return new Intl.NumberFormat(undefined, { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(value);
}

function ChartEmpty() {
  return <div className="analytics-chart-empty" data-testid="empty-chart"><ChartNoAxesCombined /><span>No records in this view</span></div>;
}

function ChartPanel({ title, filename, rows, loading, empty, children, className }: {
  title: string; filename: string; rows: CsvRow[]; loading: boolean; empty: boolean; children: ReactNode; className?: string;
}) {
  return (
    <section className={cn('analytics-panel', className)} data-testid={`chart-${filename.replace('.csv', '')}`}>
      <div className="analytics-panel-heading">
        <h2>{title}</h2>
        {!loading && !empty ? (
          <CSVLink data={rows} filename={filename} className="analytics-export" aria-label={`Export ${title} data as CSV`} title="Export CSV" data-testid={`button-export-${filename.replace('.csv', '')}`}>
            <ArrowDownToLine />
          </CSVLink>
        ) : <button type="button" disabled className="analytics-export" aria-label={`Export ${title} data as CSV`} data-testid={`button-export-${filename.replace('.csv', '')}`}><ArrowDownToLine /></button>}
      </div>
      {loading ? <Skeleton className="h-[220px] w-full rounded-lg" /> : empty ? <ChartEmpty /> : children}
    </section>
  );
}

function Metric({ label, value, note, icon: Icon, tone, loading, testId }: {
  label: string; value: number; note: string; icon: typeof Handshake; tone: keyof typeof COLORS; loading: boolean; testId: string;
}) {
  return (
    <section className={`analytics-metric tone-${tone}`} data-testid={`metric-${testId}`}>
      <div className="analytics-metric-top"><span>{label}</span><Icon aria-hidden="true" /></div>
      {loading ? <Skeleton className="mt-3 h-8 w-20" /> : <strong className="analytics-value" data-testid={`value-${testId}`}>{value.toLocaleString()}</strong>}
      <small>{note}</small>
    </section>
  );
}

function ChartTooltip({ active, payload, label, dark }: { active?: boolean; payload?: Array<{ name?: string; value?: number; color?: string; dataKey?: string }>; label?: string; dark: boolean }) {
  if (!active || !payload?.length) return null;
  return (
    <div className={`analytics-tooltip ${dark ? 'is-dark' : ''}`}>
      <b>{label}</b>
      {payload.map((item) => <div key={item.dataKey ?? item.name}><i style={{ backgroundColor: item.color }} />{item.name}<strong>{(item.value ?? 0).toLocaleString()}</strong></div>)}
    </div>
  );
}

function StateNotice({ onRetry, error }: { onRetry: () => void; error?: unknown }) {
  const message = error instanceof Error ? error.message : 'We could not load analytics right now.';
  return (
    <div className="analytics-error" role="alert" data-testid="analytics-error">
      <div><AlertCircle /><span><strong>Analytics could not be loaded</strong><small>{message}</small></span></div>
      <Button onClick={onRetry} variant="outline" className="gap-2" data-testid="button-retry-analytics"><RefreshCw className="h-4 w-4" />Try again</Button>
    </div>
  );
}

export default function AnalyticsPage() {
  const ui = useUi();
  const [range, setRange] = useState(() => {
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - 29);
    return { from: dateInputValue(from), to: dateInputValue(to) };
  });
  const [preset, setPreset] = useState<Preset>('30d');
  const [refreshMs, setRefreshMs] = useState(0);
  const [lastRefresh, setLastRefresh] = useState<Date | null>(null);
  const [isDark, setIsDark] = useState(ui.dark);
  const params = useMemo<GetPrismAnalyticsParams>(() => ({ from: range.from, to: range.to }), [range.from, range.to]);
  const query = useGetPrismAnalytics(params, { query: {
    queryKey: getGetPrismAnalyticsQueryKey(params),
    enabled: ui.role === 'Admin',
    staleTime: 5 * 60 * 1000,
    refetchOnWindowFocus: false,
    refetchInterval: refreshMs || false,
  } });
  const data = query.data as PrismAnalyticsResponse | undefined;
  const loading = query.isLoading || query.isFetching;
  const tick = isDark ? '#a8b8b9' : '#768585';
  const grid = isDark ? 'rgba(220,235,230,.11)' : 'rgba(35,70,68,.12)';

  useEffect(() => {
    if (query.dataUpdatedAt) setLastRefresh(new Date(query.dataUpdatedAt));
  }, [query.dataUpdatedAt]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
    return () => {
      document.documentElement.classList.toggle('dark', ui.dark);
    };
  }, [isDark, ui.dark]);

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

  const monthly = data?.monthlyTrend ?? [];
  const stages = data?.stages ?? [];
  const quotes = data?.quoteStatuses ?? [];
  const projects = data?.projectStatuses ?? [];
  const owners = data?.marketingOwners ?? [];
  const overdue = data?.overdueFollowUps ?? [];
  const journey = data?.clientJourney ?? [];
  const noOverviewData = !!data && Object.values(data.summary).every((value) => value === 0);
  const monthlyHasData = monthly.some((item) => item.enquiries || item.interactions || item.quotes);
  const stageHasData = stages.some((item) => item.count || item.expectedValue);
  const quoteHasData = quotes.some((item) => item.count);
  const projectHasData = projects.some((item) => item.count);
  const ownerHasData = owners.length > 0;

  if (ui.role !== 'Admin') return (
    <div className="analytics-page analytics-access" data-testid="analytics-access-denied">
      <div><ChartNoAxesCombined /><h1>Management access required</h1><p>PRISM analytics is available to Management administrators only.</p></div>
    </div>
  );

  return (
    <div className="analytics-page" data-testid="page-analytics">
      <div className="analytics-wrap">
        <header className="analytics-header">
          <div className="analytics-title-block">
            <div className="analytics-eyebrow"><span />PRISM / ADMIN REPORTING</div>
            <h1>Pre-booking analytics</h1>
            <div className="analytics-updated" data-testid="text-last-refreshed">
              {lastRefresh ? `Updated ${lastRefresh.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}` : 'Waiting for first update'}
              <span>·</span>{range.from && range.to ? `${displayDate(range.from)} — ${displayDate(range.to)}` : 'Selected range'}
            </div>
          </div>
          <div className="analytics-actions print:hidden">
            <button type="button" className="analytics-action analytics-refresh" onClick={() => void refresh()} disabled={query.isFetching} data-testid="button-refresh-analytics"><RefreshCw className={query.isFetching ? 'spin' : ''} />Refresh</button>
            <label className="analytics-interval"><span>Auto</span><select value={refreshMs} onChange={(event) => setRefreshMs(Number(event.target.value))} data-testid="select-auto-refresh" aria-label="Auto-refresh interval">{REFRESH_INTERVALS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}</select></label>
            <button type="button" className="analytics-action icon-only" onClick={() => window.print()} aria-label="Print analytics" data-testid="button-print-analytics"><Printer /></button>
            <button type="button" className="analytics-action icon-only" onClick={() => setIsDark((current) => !current)} aria-label="Toggle dark mode" data-testid="button-toggle-analytics-theme">{isDark ? <Sun /> : <Moon />}</button>
          </div>
        </header>

        <section className="analytics-controls print:hidden" aria-label="Date range filters">
          <div className="analytics-presets">
            <span className="filter-label"><CalendarDays />Activity range</span>
            {([['7d', '7 days'], ['30d', '30 days'], ['90d', '90 days'], ['year', 'This year']] as const).map(([key, label]) => <button key={key} onClick={() => applyPreset(key)} aria-pressed={preset === key} data-testid={`button-range-${key}`}>{label}</button>)}
          </div>
          <div className="analytics-dates">
            <label><span>From</span><input type="date" value={range.from} max={range.to} onChange={(event) => setDate('from', event.target.value)} data-testid="input-date-from" /></label>
            <label><span>To</span><input type="date" value={range.to} min={range.from} max={dateInputValue(new Date())} onChange={(event) => setDate('to', event.target.value)} data-testid="input-date-to" /></label>
          </div>
          <p data-testid="text-range-note">Activity counts use selected dates. Open work, overdue follow-ups and project status show current state.</p>
        </section>

        {query.isError && !data ? <StateNotice onRetry={() => void query.refetch()} error={query.error} /> : null}
        {query.isError && data ? <div className="analytics-stale" role="alert" data-testid="analytics-refresh-error"><AlertCircle />Refresh failed. Showing the last successful snapshot.<button onClick={() => void query.refetch()} data-testid="button-retry-refresh">Retry</button></div> : null}

        {(!query.isError || data) && <>
          {noOverviewData && !loading && <div className="analytics-empty-banner" data-testid="analytics-empty-state"><Activity /><span><strong>No activity in this range</strong><small>Current workload and follow-up sections may still contain records.</small></span></div>}

          <section className="analytics-kpis" aria-label="Enquiry and project summary">
            <Metric label="Enquiries created" value={data?.summary.enquiriesCreated ?? 0} note="In selected range" icon={Handshake} tone="blue" loading={loading && !data} testId="enquiries-created" />
            <Metric label="Open enquiries" value={data?.summary.openEnquiries ?? 0} note="Current workload" icon={UsersRound} tone="purple" loading={loading && !data} testId="open-enquiries" />
            <Metric label="Overdue follow-ups" value={data?.summary.overdueFollowUps ?? 0} note="Current queue" icon={Clock3} tone="red" loading={loading && !data} testId="overdue-follow-ups" />
            <Metric label="Logged interactions" value={data?.summary.loggedInteractions ?? 0} note="Calls and messages logged" icon={Activity} tone="pink" loading={loading && !data} testId="logged-touchpoints" />
            <Metric label="Active projects" value={data?.summary.activeProjects ?? 0} note="Current project state" icon={BriefcaseBusiness} tone="green" loading={loading && !data} testId="active-projects" />
            <Metric label="Quotes created" value={data?.summary.quotesCreated ?? 0} note="In selected range" icon={FileText} tone="purple" loading={loading && !data} testId="quotes-created" />
          </section>

          <div className="analytics-section-heading"><span>01</span><h2>Enquiry activity</h2><i /> <small>SELECTED RANGE</small></div>
          <div className="analytics-grid analytics-grid-main">
            <ChartPanel title="Monthly activity" filename="monthly-enquiry-journey.csv" rows={monthly.map((row) => ({ Month: row.month, 'Enquiries created': row.enquiries, 'Logged interactions': row.interactions, 'Quotes created': row.quotes }))} loading={loading && !data} empty={!monthlyHasData}>
              <div className="analytics-chart tall">
                <ResponsiveContainer width="100%" height="100%" debounce={0}><LineChart data={monthly} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke={grid} strokeDasharray="3 5" vertical={false} /><XAxis dataKey="month" tick={{ fontSize: 11, fill: tick }} axisLine={false} tickLine={false} /><YAxis allowDecimals={false} tick={{ fontSize: 11, fill: tick }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTooltip dark={isDark} />} cursor={{ stroke: tick, strokeDasharray: '3 3' }} /><Legend formatter={(value) => <span style={{ color: tick }}>{value}</span>} wrapperStyle={{ fontSize: 11, paddingTop: 8 }} />
                  <Line type="monotone" dataKey="enquiries" name="Enquiries" stroke={COLORS.blue} strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                  <Line type="monotone" dataKey="interactions" name="Logged interactions" stroke={COLORS.pink} strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                  <Line type="monotone" dataKey="quotes" name="Quotes" stroke={COLORS.purple} strokeWidth={2.5} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
                </LineChart></ResponsiveContainer>
              </div>
            </ChartPanel>
            <ChartPanel title="Current enquiry stage" filename="enquiries-by-stage.csv" rows={stages.map((row) => ({ Stage: row.stage, Enquiries: row.count, 'Expected pipeline value': row.expectedValue }))} loading={loading && !data} empty={!stageHasData}>
              <div className="analytics-chart tall">
                <ResponsiveContainer width="100%" height="100%" debounce={0}><BarChart data={stages} layout="vertical" margin={{ top: 4, right: 12, left: 2, bottom: 0 }}>
                  <CartesianGrid stroke={grid} strokeDasharray="3 5" horizontal={false} /><XAxis type="number" allowDecimals={false} tick={{ fontSize: 10, fill: tick }} axisLine={false} tickLine={false} /><YAxis type="category" dataKey="stage" width={86} tick={{ fontSize: 10, fill: tick }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTooltip dark={isDark} />} cursor={{ fill: isDark ? 'rgba(255,255,255,.04)' : 'rgba(56,107,206,.06)' }} /><Bar dataKey="count" name="Enquiries" fill={COLORS.blue} radius={[0, 5, 5, 0]} maxBarSize={19} isAnimationActive={false} />
                </BarChart></ResponsiveContainer>
              </div>
              <div className="analytics-inline-values"><b>EXPECTED PIPELINE</b>{stages.map((row) => <span key={row.stage} data-testid={`stage-value-${row.stage.toLowerCase().replaceAll(' ', '-')}`}>{row.stage}<strong>{money(row.expectedValue)}</strong></span>)}</div>
            </ChartPanel>
          </div>

          <div className="analytics-section-heading"><span>02</span><h2>Quotes &amp; projects</h2><i /><small>CURRENT STATUS</small></div>
          <div className="analytics-grid analytics-grid-half">
            {[{ title: 'Quote status', key: 'quote-status-mix.csv', data: quotes, noun: 'Quotes', hasData: quoteHasData }, { title: 'Project status', key: 'project-status.csv', data: projects, noun: 'Projects', hasData: projectHasData }].map((group) => (
              <ChartPanel key={group.key} title={group.title} filename={group.key} rows={group.data.map((row) => ({ Status: row.status, [group.noun]: row.count }))} loading={loading && !data} empty={!group.hasData}>
                <div className="analytics-status-layout">
                  <div className="analytics-donut">
                    <ResponsiveContainer width="100%" height="100%" debounce={0}><PieChart><Pie data={group.data} dataKey="count" nameKey="status" cx="50%" cy="50%" innerRadius={54} outerRadius={79} paddingAngle={2} cornerRadius={3} stroke="none" isAnimationActive={false}>{group.data.map((row, index) => <Cell key={row.status} fill={COLOR_LIST[index % COLOR_LIST.length]} />)}</Pie><Tooltip content={<ChartTooltip dark={isDark} />} /></PieChart></ResponsiveContainer>
                  </div>
                  <div className="analytics-status-legend">{group.data.map((row, index) => <div key={row.status}><i style={{ backgroundColor: COLOR_LIST[index % COLOR_LIST.length] }} /><span>{row.status}</span><strong>{row.count.toLocaleString()}</strong></div>)}</div>
                </div>
              </ChartPanel>
            ))}
          </div>

          <div className="analytics-section-heading"><span>03</span><h2>Marketing team</h2><i /><small>RANGE ACTIVITY + CURRENT LOAD</small></div>
          <div className="analytics-grid analytics-grid-team">
            <ChartPanel title="Enquiries by owner" filename="marketing-owner-enquiries.csv" rows={owners.map((row) => ({ Owner: row.name, 'Created in range': row.enquiriesCreated, 'Won now': row.wonEnquiries, 'Lost now': row.lostEnquiries, 'Open now': row.openEnquiries, 'Overdue now': row.overdueFollowUps, 'Expected pipeline value': row.expectedPipelineValue, 'Logged interactions': row.loggedInteractions }))} loading={loading && !data} empty={!ownerHasData}>
              <div className="analytics-chart tall">
                <ResponsiveContainer width="100%" height="100%" debounce={0}><BarChart data={owners} margin={{ top: 8, right: 8, left: -18, bottom: 0 }}>
                  <CartesianGrid stroke={grid} strokeDasharray="3 5" vertical={false} /><XAxis dataKey="name" tick={{ fontSize: 10, fill: tick }} axisLine={false} tickLine={false} /><YAxis allowDecimals={false} tick={{ fontSize: 10, fill: tick }} axisLine={false} tickLine={false} />
                  <Tooltip content={<ChartTooltip dark={isDark} />} cursor={{ fill: isDark ? 'rgba(255,255,255,.04)' : 'rgba(56,107,206,.06)' }} /><Legend formatter={(value) => <span style={{ color: tick }}>{value}</span>} wrapperStyle={{ fontSize: 10, paddingTop: 8 }} />
                  <Bar dataKey="enquiriesCreated" name="Created" fill={COLORS.blue} radius={[4, 4, 0, 0]} isAnimationActive={false} /><Bar dataKey="wonEnquiries" name="Won now" fill={COLORS.green} radius={[4, 4, 0, 0]} isAnimationActive={false} /><Bar dataKey="lostEnquiries" name="Lost now" fill={COLORS.red} radius={[4, 4, 0, 0]} isAnimationActive={false} />
                </BarChart></ResponsiveContainer>
              </div>
              <div className="analytics-inline-values"><b>PIPELINE VALUE</b>{owners.map((owner) => <span key={owner.userId} data-testid={`owner-pipeline-${owner.userId}`}>{owner.name}<strong>{money(owner.expectedPipelineValue)}</strong></span>)}</div>
            </ChartPanel>
            <section className="analytics-panel analytics-followups" data-testid="table-overdue-follow-ups">
              <div className="analytics-panel-heading"><div><h2>Follow-ups overdue</h2><p>Past-due dates · current queue</p></div><span className="analytics-count" data-testid="value-overdue-total">{loading && !data ? '…' : overdue.length}</span></div>
              {loading && !data ? <div className="space-y-3">{[1, 2, 3, 4].map((item) => <Skeleton key={item} className="h-11 w-full" />)}</div> : overdue.length === 0 ? <div className="analytics-empty-table" data-testid="empty-overdue-follow-ups"><Clock3 /><strong>No overdue follow-ups</strong></div> : (
                <div className="analytics-table-scroll analytics-overdue-scroll"><table className="analytics-table analytics-overdue-table"><thead><tr><th>Enquiry / client</th><th>Stage</th><th>Owner</th><th>Due</th><th className="align-right">Late</th><th className="align-right">Value</th></tr></thead>
                  <tbody>{overdue.map((row) => <tr key={row.enquiryId} data-testid={`row-overdue-${row.enquiryId}`}><td><Link href={`/?enq=${row.enquiryId}`} className="table-link" data-testid={`link-overdue-enquiry-${row.enquiryId}`}>{row.enquiryNo}</Link><span className="table-subtext">{row.clientName}</span></td><td><span className="stage-chip">{row.stage}</span></td><td>{row.ownerName}</td><td>{displayDate(row.nextFollowUpDate)}</td><td className="align-right late-days">{row.daysOverdue}d</td><td className="align-right num">{money(row.expectedValue)}</td></tr>)}</tbody>
                </table></div>
              )}
            </section>
          </div>

          <section className="analytics-journey" data-testid="table-client-journey">
            <div className="analytics-journey-heading"><div><div className="journey-title-line"><span>04</span><h2>Client → project journey</h2><b data-testid="value-client-journey-count">{loading && !data ? '…' : journey.length}</b></div><p>Current enquiry stage, follow-up and linked project details.</p></div>
              {loading || journey.length === 0 ? <button type="button" disabled className="analytics-action" data-testid="button-export-client-journey"><ArrowDownToLine />Export CSV</button> : <CSVLink data={journey.map((row) => ({ 'Enquiry ID': row.enquiryId, 'Enquiry number': row.enquiryNo, 'Client ID': row.clientId, Client: row.clientName, 'Marketing owner': row.marketingOwner, 'Current enquiry stage': row.enquiryStage, 'Expected value': row.expectedValue, 'Next follow-up date': row.nextFollowUpDate, 'Project ID': row.projectId, 'Project name': row.projectName, 'Current project status': row.projectStatus, 'Project owner': row.projectOwner }))} filename="client-to-project-journey.csv" className="analytics-action" data-testid="button-export-client-journey"><ArrowDownToLine />Export CSV</CSVLink>}
            </div>
            {loading && !data ? <div className="space-y-2" data-testid="loading-client-journey"><Skeleton className="h-10 w-full" />{[1, 2, 3].map((item) => <Skeleton key={item} className="h-12 w-full" />)}</div> : journey.length === 0 ? <div className="analytics-empty-table journey-empty" data-testid="empty-client-journey"><BriefcaseBusiness /><strong>No enquiry-to-project rows in this view</strong></div> : (
              <div className="analytics-table-scroll"><table className="analytics-table journey-table"><thead><tr><th>Enquiry / client</th><th>Marketing owner</th><th>Current stage</th><th className="align-right">Expected value</th><th>Next follow-up</th><th>Linked project</th><th>Project status</th><th>Project owner</th></tr></thead>
                <tbody>{journey.map((row) => <tr key={row.enquiryId} data-testid={`row-client-journey-${row.enquiryId}`}><td><Link href={`/?enq=${row.enquiryId}`} className="table-link" data-testid={`link-journey-enquiry-${row.enquiryId}`}>{row.enquiryNo}</Link><Link href={`/clients/${row.clientId}/view`} className="table-subtext table-link-muted" title={row.clientName} data-testid={`link-journey-client-${row.clientId}`}>{row.clientName}</Link></td><td>{row.marketingOwner}</td><td><span className="stage-chip">{row.enquiryStage}</span></td><td className="align-right num">{money(row.expectedValue)}</td><td>{row.nextFollowUpDate ? displayDate(row.nextFollowUpDate) : <span className="table-muted">Not scheduled</span>}</td><td>{row.projectId !== null ? <Link href={`/projects/${row.projectId}/view`} className="table-link" data-testid={`link-journey-project-${row.projectId}`}>{row.projectName || `Project ${row.projectId}`}</Link> : <span className="table-muted">No linked project</span>}</td><td>{row.projectStatus || <span className="table-muted">—</span>}</td><td>{row.projectOwner || <span className="table-muted">—</span>}</td></tr>)}</tbody>
              </table></div>
            )}
            <div className="analytics-table-footnote" data-testid="text-client-journey-definition">Stage and project status are current values. Blank follow-up means no due date is recorded.</div>
          </section>

          <footer className="analytics-footnote" data-testid="analytics-definitions">
            <strong>Definitions</strong><span>Created counts and logged interactions use the selected range. Won/lost reflects current status, not conversion timing. Open enquiries, overdue follow-ups, pipeline values and project status are current-state figures. Logged interactions are PRISM-recorded calls and messages, not delivery or read receipts.</span>
          </footer>
        </>}
      </div>
    </div>
  );
}
