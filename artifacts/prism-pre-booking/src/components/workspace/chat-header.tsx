import { useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { AlarmClock, ArrowRight, Check, CircleCheckBig, PanelLeft, PanelRight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Chip, inputCls } from '@/components/common';
import { useDb } from '@/mock/store';
import { canPerformAction, quoteDiscountTotal, quoteTotals, service, type Stage } from '@/mock/live-data';
import { daysBetween, fmtDateTime, fmtINR, fromLocalInput, isOverdue, toLocalInput } from '@/lib/format';
import { cn } from '@/lib/utils';
import { effectiveStatus, moveStage, runDbAction, sys, useWs } from './helpers';
import { ArchiveRecordButton } from '@/components/archive-record-button';

const FLOW: Stage[] = ['New', 'Contacted', 'Quote Sent', 'Negotiation'];
const OUTCOMES: Stage[] = ['Won', 'On Hold', 'Lost'];

export function ChatHeader({ onToggleLeft, onToggleRight }: { onToggleLeft?: () => void; onToggleRight?: () => void }) {
  const db = useDb();
  const ws = useWs();
  const e = ws.enquiry;
  const cust = db.customers.find((c) => c.CustId === e.fkCustId);
  const contact = db.contacts.find((c) => c.ContId === e.fkContId);
  const proj = db.projects.find((p) => p.ProjId === e.fkProjId);
  const closed = ['Won', 'Lost', 'On Hold'].includes(e.Stage);
  const canEditEnquiry = canPerformAction('enquiries', 'edit');
  const canCreateProject = canPerformAction('projects', 'create');
  const curIdx = FLOW.indexOf(e.Stage);
  const priorActiveStage = e.PrevStage && FLOW.includes(e.PrevStage) ? e.PrevStage : 'New';
  const progressIdx = closed ? FLOW.indexOf(priorActiveStage) : curIdx;
  const selectStage = (stage: Stage) => {
    if (stage === 'Won') {
      if (e.Stage !== 'Won' && canCreateProject) ws.openOutcome('won');
      return;
    }
    if (stage === 'Lost' || stage === 'On Hold') {
      if (e.Stage !== stage && e.Stage !== 'Won') ws.openOutcome(stage === 'Lost' ? 'lost' : 'hold');
      return;
    }
    if (e.Stage === 'Won' || e.Stage === stage) return;
    moveStage(e, stage, closed ? { LostReason: '', LostNotes: '', HoldResumeDate: null, HoldNote: '' } : undefined);
  };

  return (
    <div className="border-b bg-card">
      <div className="flex items-start gap-3 px-4 pb-2 pt-3">
        {onToggleLeft && (
          <button onClick={onToggleLeft} className="mt-1 hidden h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted lg:flex" data-testid="button-toggle-left" title="Toggle list">
            <PanelLeft className="h-4 w-4" />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <h1 className="truncate text-[17px] font-extrabold tracking-tight" data-testid="text-client-name">{cust?.CustName}</h1>
            {contact && <span className="text-sm text-muted-foreground">· {contact.ContPerson}</span>}
            <span className="num rounded-md bg-muted px-1.5 py-0.5 text-[11px] font-semibold">{e.EnqNo}</span>
            {e.Stage === 'Won' && (
              <Chip tone="teal" className="gap-1"><CircleCheckBig className="h-3 w-3" /> Won – Converted</Chip>
            )}
            {proj && (
              <Link href={`/projects/${proj.ProjId}`} className="text-xs font-semibold text-teal-700 underline-offset-2 hover:underline dark:text-teal-300" data-testid="link-converted-project">
                {proj.ProjName} <ArrowRight className="inline h-3 w-3" />
              </Link>
            )}
            {e.Stage === 'Lost' && <Chip tone="red">Lost · {e.LostReason}</Chip>}
            {e.Stage === 'On Hold' && <Chip>On Hold{e.HoldResumeDate ? ` · resume ${fmtDateTime(e.HoldResumeDate).slice(0, 16)}` : ''}</Chip>}
          </div>
          <p className="mt-0.5 line-clamp-1 text-[13px] text-muted-foreground">{e.Requirement}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {onToggleRight && (
            <button onClick={onToggleRight} className="hidden h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted lg:flex" data-testid="button-toggle-right" title="Toggle details">
              <PanelRight className="h-4 w-4" />
            </button>
          )}
          <ArchiveRecordButton entityType="enquiry" entityId={e.EnquiryId} section="enquiries" label={e.EnqNo} />
        </div>
      </div>

      {/* Lead progress and final outcomes */}
      <div className="flex items-center gap-1 overflow-x-auto px-4 pb-3">
        {FLOW.map((s, i) => {
          const done = e.Stage === 'Won' || (closed ? i <= progressIdx : i < curIdx);
          const cur = s === e.Stage;
          return (
            <div key={s} className="flex shrink-0 items-center gap-1">
              <button
                onClick={() => selectStage(s)}
                disabled={!canEditEnquiry || e.Stage === 'Won' || cur}
                data-testid={`step-${i}`}
                className={cn(
                  'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition-all disabled:cursor-default',
                  cur ? 'border-primary bg-primary text-primary-foreground shadow-sm' : done ? 'border-primary/25 bg-accent text-accent-foreground' : 'bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                )}
              >
                <span className={cn('flex h-4 w-4 items-center justify-center rounded-full text-[9px]', cur ? 'bg-primary-foreground/25' : done ? 'bg-primary text-primary-foreground' : 'bg-muted')}>{done ? <Check className="h-2.5 w-2.5" /> : i + 1}</span>
                {s}
              </button>
              {i < FLOW.length - 1 && <span className={cn('h-px w-3', done ? 'bg-primary/50' : 'bg-border')} />}
            </div>
          );
        })}
        <span className="mx-1 h-5 w-px shrink-0 bg-border" aria-hidden="true" />
        <span className="shrink-0 px-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">Outcome</span>
        {OUTCOMES.map((s, i) => {
          const cur = s === e.Stage;
          const wonUnavailable = s === 'Won' && !canCreateProject;
          return <div key={s} className="flex shrink-0 items-center gap-1">
            <button
              onClick={() => selectStage(s)}
              disabled={!canEditEnquiry || wonUnavailable || e.Stage === 'Won' || cur}
              data-testid={`step-outcome-${s.toLowerCase().replaceAll(' ', '-')}`}
              className={cn(
                'rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition-colors disabled:cursor-default',
                cur && s === 'Won' && 'border-teal-600 bg-teal-600 text-white',
                cur && s === 'On Hold' && 'border-amber-500 bg-amber-500 text-white',
                cur && s === 'Lost' && 'border-destructive bg-destructive text-destructive-foreground',
                !cur && s === 'Won' && 'border-teal-200 text-teal-700 hover:bg-teal-50 dark:border-teal-900 dark:text-teal-300',
                !cur && s === 'On Hold' && 'border-amber-200 text-amber-700 hover:bg-amber-50 dark:border-amber-900 dark:text-amber-300',
                !cur && s === 'Lost' && 'border-red-200 text-red-700 hover:bg-red-50 dark:border-red-900 dark:text-red-300',
              )}
            >
              {s}
            </button>
            {i < OUTCOMES.length - 1 && <span className="h-px w-2 bg-border" />}
          </div>;
        })}
      </div>
      <PinnedStrip />
    </div>
  );
}

function PinnedStrip() {
  const db = useDb();
  const ws = useWs();
  const { enquiry: e } = ws;
  const canEditEnquiry = canPerformAction('enquiries', 'edit');
  const quotes = service.getQuotes(e.EnquiryId).sort((a, b) => b.QuoteId - a.QuoteId);
  const latest = quotes[0];
  const neg = db.interactions.filter((i) => i.fkEnquiryId === e.EnquiryId && i.Kind === 'negotiation').sort((a, b) => b.InteractionDate.localeCompare(a.InteractionDate))[0];
  const od = isOverdue(e.NextFollowUpDate) && !['Won', 'Lost'].includes(e.Stage);
  const [fu, setFu] = useState('');
  const [open, setOpen] = useState(false);
  const Cell = ({ label, children, className }: { label: string; children: ReactNode; className?: string }) => (
    <div className={cn('min-w-0 shrink-0 px-3 py-1.5', className)}>
      <div className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">{label}</div>
      <div className="truncate text-[13px] font-semibold">{children}</div>
    </div>
  );
  return (
    <div className="flex items-stretch divide-x overflow-x-auto border-t bg-muted/30 text-sm" data-testid="strip-pinned">
      <Cell label="Latest quote">
        {latest ? (
          <Popover><PopoverTrigger asChild><button type="button" className="flex items-center gap-1.5 rounded hover:bg-accent" aria-label="View quote versions">
            <span className="num text-xs">{latest.QuoteNo.split('/').pop()}</span>
            <span className="rounded bg-primary/10 px-1 text-[10px] font-bold text-primary">V{latest.VersionNo}</span>
            <span className="num">{fmtINR(quoteTotals(latest.Lines, latest.DiscountAmt, latest.DiscountDeferredFlg, latest.CreditAppliedAmt, latest.GstTreatment, latest.GstRate).TotalAmt)}</span>
            <Chip className="text-[10px]">{effectiveStatus(latest)}</Chip>
            <span aria-hidden="true">▾</span>
          </button></PopoverTrigger><PopoverContent align="start" className="max-h-72 w-72 overflow-y-auto p-2">
            <div className="px-2 py-1 text-xs font-semibold">Quote versions</div>
            {quotes.map((quote) => <button key={quote.QuoteId} className="flex w-full items-center justify-between gap-2 rounded px-2 py-2 text-left text-xs hover:bg-accent" onClick={() => ws.openPreview(quote)}><span>{quote.QuoteNo} · V{quote.VersionNo}<br /><span className="text-muted-foreground">{quote.QuoteStatus}</span></span><strong>{fmtINR(quoteTotals(quote.Lines, quote.DiscountAmt, quote.DiscountDeferredFlg, quote.CreditAppliedAmt, quote.GstTreatment, quote.GstRate).TotalAmt)}</strong></button>)}
          </PopoverContent></Popover>
        ) : (
          <span className="text-muted-foreground">No quote yet</span>
        )}
      </Cell>
      <Cell label="Discount">
        <span className="num">{latest ? fmtINR(quoteDiscountTotal(latest)) : '—'}</span>
        {latest && latest.ApprovalStatus === 'Pending' && <Chip tone="amber" className="ml-1.5 text-[10px]">Needs approval</Chip>}
      </Cell>
      <Cell label="Latest negotiation">
        {neg ? (
          <span className="text-xs">
            {neg.Direction === 'Client → Marketing' ? 'Client negotiation' : 'Marketing negotiation'}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </Cell>
      <Cell label="Next follow-up">
        {canEditEnquiry ? <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) setFu(toLocalInput(e.NextFollowUpDate)); }}>
          <PopoverTrigger asChild>
            <button className={cn('flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] transition', od ? 'bg-destructive/10 text-destructive' : 'bg-card hover:bg-accent')} data-testid="chip-next-followup">
              <AlarmClock className="h-3 w-3" />
              {e.NextFollowUpDate ? fmtDateTime(e.NextFollowUpDate) : 'Set'}
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-72 space-y-3" align="start">
            <div className="text-sm font-bold">Next follow-up</div>
            <input type="datetime-local" className={inputCls} value={fu} onChange={(ev) => setFu(ev.target.value)} data-testid="input-pinned-followup" />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
              <Button
                size="sm"
                onClick={() => {
                  const iso = fromLocalInput(fu);
                  void runDbAction(() => service.saveEnquiry({ ...e, NextFollowUpDate: iso }), 'Follow-up could not be saved').then((saved) => {
                    if (!saved) return;
                  sys(e.EnquiryId, iso ? `Follow-up set for ${fmtDateTime(iso)}` : 'Follow-up cleared');
                  setOpen(false);
                  });
                }}
                data-testid="button-save-pinned-followup"
              >
                Save
              </Button>
            </div>
          </PopoverContent>
        </Popover> : <span className="text-muted-foreground">{e.NextFollowUpDate ? fmtDateTime(e.NextFollowUpDate) : "—"}</span>}
      </Cell>
      <Cell label="Days open">
        <span className="num">{daysBetween(e.CreateDate)}</span>
      </Cell>
    </div>
  );
}
