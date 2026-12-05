import { useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { AlarmClock, ArrowRight, Ban, Check, CircleCheckBig, PauseCircle, PanelLeft, PanelRight, Trophy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Chip, UserAvatar, inputCls } from '@/components/common';
import { useDb } from '@/mock/store';
import { service, type Stage } from '@/mock/data';
import { daysBetween, fmtDateTime, fmtINR, fromLocalInput, isOverdue, toLocalInput } from '@/lib/format';
import { cn } from '@/lib/utils';
import { effectiveStatus, moveStage, sys, useWs } from './helpers';

const FLOW: Stage[] = ['New', 'Contacted', 'Requirement Understood', 'Quote Sent', 'Negotiation'];

export function ChatHeader({ onToggleLeft, onToggleRight }: { onToggleLeft?: () => void; onToggleRight?: () => void }) {
  const db = useDb();
  const ws = useWs();
  const e = ws.enquiry;
  const cust = db.customers.find((c) => c.CustId === e.fkCustId);
  const contact = db.contacts.find((c) => c.ContId === e.fkContId);
  const proj = db.projects.find((p) => p.ProjId === e.fkProjId);
  const closed = ['Won', 'Lost', 'On Hold'].includes(e.Stage);
  const curIdx = FLOW.indexOf(e.Stage);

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
          <UserAvatar userId={e.fkOwnerUserId} />
          <div className="hidden gap-1.5 md:flex">
            <Button size="sm" variant="outline" className="h-8 gap-1 border-teal-300 text-teal-700 hover:bg-teal-50 dark:border-teal-800 dark:text-teal-300 dark:hover:bg-teal-950" onClick={() => ws.openOutcome('won')} disabled={e.Stage === 'Won'} data-testid="button-mark-won">
              <Trophy className="h-3.5 w-3.5" /> Mark Won
            </Button>
            <Button size="sm" variant="outline" className="h-8 gap-1 text-destructive hover:bg-destructive/5" onClick={() => ws.openOutcome('lost')} disabled={e.Stage === 'Lost' || e.Stage === 'Won'} data-testid="button-mark-lost">
              <Ban className="h-3.5 w-3.5" /> Mark Lost
            </Button>
            <Button size="sm" variant="outline" className="h-8 gap-1" onClick={() => ws.openOutcome('hold')} disabled={e.Stage === 'On Hold' || e.Stage === 'Won'} data-testid="button-on-hold">
              <PauseCircle className="h-3.5 w-3.5" /> On Hold
            </Button>
          </div>
          {onToggleRight && (
            <button onClick={onToggleRight} className="hidden h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted lg:flex" data-testid="button-toggle-right" title="Toggle details">
              <PanelRight className="h-4 w-4" />
            </button>
          )}
        </div>
      </div>

      {/* Stage stepper */}
      <div className="flex items-center gap-1 overflow-x-auto px-4 pb-3">
        {FLOW.map((s, i) => {
          const done = !closed && i < curIdx;
          const cur = s === e.Stage;
          return (
            <div key={s} className="flex shrink-0 items-center gap-1">
              <button
                onClick={() => e.Stage !== s && e.Stage !== 'Won' && moveStage(e, s)}
                disabled={e.Stage === 'Won'}
                data-testid={`step-${i}`}
                className={cn(
                  'flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11.5px] font-semibold transition-all disabled:cursor-default',
                  cur ? 'border-primary bg-primary text-primary-foreground shadow-sm' : done ? 'border-primary/25 bg-accent text-accent-foreground' : 'bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
                )}
              >
                <span className={cn('flex h-4 w-4 items-center justify-center rounded-full text-[9px]', cur ? 'bg-primary-foreground/25' : done ? 'bg-primary text-primary-foreground' : 'bg-muted')}>{done ? <Check className="h-2.5 w-2.5" /> : i + 1}</span>
                {s}
              </button>
              <span className={cn('h-px w-3', done ? 'bg-primary/50' : 'bg-border')} />
            </div>
          );
        })}
        <div className="flex shrink-0 items-center gap-1 rounded-full border bg-muted/40 p-0.5">
          {(['Won', 'Lost', 'On Hold'] as Stage[]).map((s) => (
            <button
              key={s}
              data-testid={`step-${s.replace(' ', '-').toLowerCase()}`}
              onClick={() => ws.openOutcome(s === 'Won' ? 'won' : s === 'Lost' ? 'lost' : 'hold')}
              disabled={e.Stage === s || e.Stage === 'Won'}
              className={cn(
                'rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition',
                e.Stage === s ? (s === 'Won' ? 'bg-teal-600 text-white' : s === 'Lost' ? 'bg-destructive text-white' : 'bg-zinc-600 text-white') : 'text-muted-foreground hover:bg-card hover:text-foreground',
              )}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="ml-2 flex gap-1 md:hidden">
          <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => ws.openOutcome('won')} disabled={e.Stage === 'Won'}>Mark Won</Button>
        </div>
      </div>
      <PinnedStrip />
    </div>
  );
}

function PinnedStrip() {
  const db = useDb();
  const { enquiry: e } = useWs();
  const quotes = db.quotes.filter((q) => q.fkEnquiryId === e.EnquiryId).sort((a, b) => b.VersionNo - a.VersionNo);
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
          <span className="flex items-center gap-1.5">
            <span className="num text-xs">{latest.QuoteNo.split('/').pop()}</span>
            <span className="rounded bg-primary/10 px-1 text-[10px] font-bold text-primary">V{latest.VersionNo}</span>
            <span className="num">{fmtINR(latest.TotalAmt)}</span>
            <Chip className="text-[10px]">{effectiveStatus(latest)}</Chip>
          </span>
        ) : (
          <span className="text-muted-foreground">No quote yet</span>
        )}
      </Cell>
      <Cell label="Discount">
        <span className="num">{latest ? fmtINR(latest.DiscountAmt) : '—'}</span>
        {latest && latest.ApprovalStatus === 'Pending' && <Chip tone="amber" className="ml-1.5 text-[10px]">Needs approval</Chip>}
      </Cell>
      <Cell label="Rate asked vs offered">
        {neg ? (
          <span className="num">
            {fmtINR(neg.RateAsked)} <span className="text-muted-foreground">vs</span> {fmtINR(neg.RateOffered)}<span className="text-[11px] text-muted-foreground">/hr</span>
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </Cell>
      <Cell label="Next follow-up">
        <Popover open={open} onOpenChange={(o) => { setOpen(o); if (o) setFu(toLocalInput(e.NextFollowUpDate)); }}>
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
                  service.saveEnquiry({ ...e, NextFollowUpDate: iso });
                  sys(e.EnquiryId, iso ? `Follow-up set for ${fmtDateTime(iso)}` : 'Follow-up cleared');
                  setOpen(false);
                }}
                data-testid="button-save-pinned-followup"
              >
                Save
              </Button>
            </div>
          </PopoverContent>
        </Popover>
      </Cell>
      <Cell label="Days open">
        <span className="num">{daysBetween(e.CreateDate)}</span>
      </Cell>
    </div>
  );
}
