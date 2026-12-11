import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { AlertCircle, ArrowDown, Check, CheckCheck, Clock, History, Mail, MessageCircle, MessageSquareText, MoreHorizontal, PencilLine, Phone, RotateCw, Search, StickyNote, Users, X } from 'lucide-react';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { EmptyState, UserAvatar, inputCls } from '@/components/common';
import { useDb } from '@/mock/store';
import type { Channel, EnquiryInteraction } from '@/mock/live-data';
import { fmtDay, fmtTime } from '@/lib/format';
import { cn } from '@/lib/utils';
import { AttachmentCard, CallCard, NegotiationCard, QuoteCard } from './cards';
import { simulateDelivery, useWs } from './helpers';

export const ChannelIcon = ({ c, className }: { c: Channel | null; className?: string }) => {
  const I = c === 'Call' ? Phone : c === 'WhatsApp' ? MessageCircle : c === 'Email' ? Mail : c === 'SMS' ? MessageSquareText : c === 'Meeting' ? Users : MessageSquareText;
  return <I className={className ?? 'h-3 w-3'} />;
};

const FILTERS = ['All', 'Quotes', 'Negotiation', 'Messages', 'Notes', 'Files'] as const;
type Filter = (typeof FILTERS)[number];
const match = (i: EnquiryInteraction, f: Filter) => {
  if (f === 'All') return true;
  if (f === 'Quotes') return i.Kind === 'quote' || i.InteractionType === 'Quote Sent' || i.InteractionType === 'Revised Quote';
  if (f === 'Negotiation') return i.Kind === 'negotiation' || i.InteractionType === 'Negotiation';
  if (f === 'Messages') return i.Kind === 'message' || i.Kind === 'call';
  if (f === 'Notes') return i.Kind === 'note';
  return i.Kind === 'attachment';
};

function Ticks({ i }: { i: EnquiryInteraction }) {
  const s = i.DeliveryStatus;
  if (!s) return null;
  if (s === 'Failed')
    return (
      <span className="flex items-center gap-1 text-destructive">
        <AlertCircle className="h-3 w-3" /> Failed
        <button onClick={() => simulateDelivery(i.InteractionId, i.Channel)} className="ml-0.5 flex items-center gap-0.5 rounded px-1 font-semibold underline-offset-2 hover:underline" data-testid={`button-retry-${i.InteractionId}`}>
          <RotateCw className="h-2.5 w-2.5" /> Retry
        </button>
      </span>
    );
  const I = s === 'Queued' ? Clock : s === 'Sent' ? Check : CheckCheck;
  return (
    <span title={s} className={cn('flex items-center gap-0.5 transition-colors', s === 'Read' ? 'text-teal-600 dark:text-teal-400' : '')} data-testid={`status-delivery-${i.InteractionId}`}>
      <I className="h-3.5 w-3.5" />
      <span className="text-[10px]">{s}</span>
    </span>
  );
}

function EntryMenu({ i }: { i: EnquiryInteraction }) {
  const ws = useWs();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button className="flex h-5 w-5 items-center justify-center rounded opacity-0 transition group-hover:opacity-100 hover:bg-black/5 focus:opacity-100 data-[state=open]:opacity-100 dark:hover:bg-white/10" data-testid={`button-entry-menu-${i.InteractionId}`} aria-label="Entry actions">
          <MoreHorizontal className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onClick={() => ws.openCorrection(i)} data-testid={`menu-add-correction-${i.InteractionId}`}>
          <PencilLine className="mr-2 h-3.5 w-3.5" /> Add correction
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => ws.openHistory(i)} data-testid={`menu-view-history-${i.InteractionId}`}>
          <History className="mr-2 h-3.5 w-3.5" /> View history
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Entry({ i, all }: { i: EnquiryInteraction; all: EnquiryInteraction[] }) {
  const db = useDb();
  if (i.Kind === 'system')
    return (
      <div className="entry-in flex justify-center py-1" data-testid={`entry-${i.InteractionId}`}>
        <span className="rounded-full border bg-card/90 px-3 py-1 text-[11.5px] font-medium text-muted-foreground shadow-sm">
          {i.Body} <span className="ml-1 opacity-70">{fmtTime(i.InteractionDate)}</span>
        </span>
      </div>
    );
  const orig = i.fkCorrectsId ? all.find((x) => x.InteractionId === i.fkCorrectsId) : null;
  const meta = (
    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-[10.5px] opacity-80">
      <span>{fmtTime(i.InteractionDate)}</span>
      {i.Channel && <span className="flex items-center gap-0.5"><ChannelIcon c={i.Channel} /> {i.Channel}</span>}
      {i.InteractionType && <span className="rounded bg-black/5 px-1.5 py-px font-semibold dark:bg-white/10">{i.InteractionType}</span>}
      {i.CorrectedFlg === 'Y' && <span className="rounded bg-amber-200/70 px-1.5 py-px font-semibold text-amber-900">Corrected</span>}
      <span className="flex items-center gap-1"><UserAvatar userId={i.fkUserId} size="xs" /></span>
      {i.Direction === 'Marketing → Client' && <Ticks i={i} />}
      <EntryMenu i={i} />
    </div>
  );
  const correctionRef = orig && (
    <div className="mb-1.5 rounded-md border-l-2 border-amber-400 bg-black/5 px-2 py-1 text-[11.5px] opacity-80 dark:bg-white/5">
      <span className="font-semibold">Correction to {fmtTime(orig.InteractionDate)}:</span> <span className="line-clamp-1">{orig.Body || orig.Kind}</span>
    </div>
  );

  if (i.Kind === 'note')
    return (
      <div className="entry-in group flex justify-center" data-testid={`entry-${i.InteractionId}`}>
        <div className="w-full max-w-[560px] -rotate-[0.3deg] rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-amber-950 shadow-[0_2px_0_hsl(45_80%_80%)] dark:border-amber-900 dark:bg-amber-950/60 dark:text-amber-100">
          <div className="mb-1 flex items-center gap-1.5 text-[10.5px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-300">
            <StickyNote className="h-3 w-3" /> Internal note – not sent to client
          </div>
          {correctionRef}
          <div className="whitespace-pre-wrap text-[13.5px] leading-relaxed">{i.Body}</div>
          {meta}
        </div>
      </div>
    );

  const mine = i.Direction !== 'Client → Marketing';
  const quote = i.Kind === 'quote' ? db.quotes.find((q) => q.QuoteId === i.fkQuoteId) : null;
  return (
    <div className={cn('entry-in group flex', mine ? 'justify-end' : 'justify-start')} data-testid={`entry-${i.InteractionId}`}>
      <div
        className={cn(
          'relative max-w-[min(560px,86%)] rounded-2xl px-3.5 py-2.5 shadow-sm',
          mine ? 'rounded-br-md bg-[hsl(236_70%_95%)] text-foreground dark:bg-[hsl(236_30%_22%)]' : 'rounded-bl-md border bg-card',
        )}
      >
        <div className={cn('mb-1 text-[10.5px] font-bold uppercase tracking-wider', mine ? 'text-primary' : 'text-muted-foreground')}>{mine ? 'Marketing → Client' : 'Client → Marketing'}</div>
        {correctionRef}
        {i.Subject && <div className="mb-1 text-[13px] font-bold">{i.Subject}</div>}
        {quote ? <QuoteCard quote={quote} /> : i.Kind === 'negotiation' ? <NegotiationCard i={i} /> : i.Kind === 'attachment' ? <AttachmentCard i={i} /> : i.Kind === 'call' ? <CallCard i={i} /> : <div className="whitespace-pre-wrap text-[14px] leading-relaxed">{i.Body}</div>}
        {meta}
      </div>
    </div>
  );
}

export function Timeline() {
  const db = useDb();
  const { enquiry } = useWs();
  const [filter, setFilter] = useState<Filter>('All');
  const [q, setQ] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [atBottom, setAtBottom] = useState(true);
  const ref = useRef<HTMLDivElement>(null);
  const all = useMemo(() => db.interactions.filter((i) => i.fkEnquiryId === enquiry.EnquiryId).sort((a, b) => a.InteractionDate.localeCompare(b.InteractionDate) || a.InteractionId - b.InteractionId), [db.interactions, enquiry.EnquiryId]);
  const list = all.filter((i) => match(i, filter)).filter((i) => !q || `${i.Body} ${i.Subject} ${(i.Attachments ?? []).map((a) => a.FileName).join(' ')}`.toLowerCase().includes(q.toLowerCase()));

  const jump = (smooth = true) => ref.current?.scrollTo({ top: ref.current.scrollHeight, behavior: smooth ? 'smooth' : 'auto' });
  useEffect(() => {
    jump(false);
  }, [enquiry.EnquiryId]);
  const lastId = all[all.length - 1]?.InteractionId;
  useEffect(() => {
    if (atBottom) requestAnimationFrame(() => jump(true));
  }, [lastId]); // eslint-disable-line react-hooks/exhaustive-deps

  let lastDay = '';
  return (
    <div className="relative flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1.5 overflow-x-auto border-b bg-card/70 px-4 py-2 backdrop-blur">
        {FILTERS.map((f) => (
          <button key={f} onClick={() => setFilter(f)} data-testid={`filter-chat-${f.toLowerCase()}`} className={cn('shrink-0 rounded-full px-2.5 py-1 text-[11.5px] font-semibold transition', filter === f ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
            {f}
          </button>
        ))}
        <div className="ml-auto flex items-center">
          {searchOpen ? (
            <div className="panel-in relative w-56">
              <Search className="absolute left-2.5 top-2 h-3.5 w-3.5 text-muted-foreground" />
              <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (setQ(''), setSearchOpen(false))} placeholder="Search in chat" className={cn(inputCls, 'h-8 py-1 pl-8 pr-7 text-xs')} data-testid="input-chat-search" />
              <button onClick={() => { setQ(''); setSearchOpen(false); }} className="absolute right-2 top-2 text-muted-foreground"><X className="h-3.5 w-3.5" /></button>
            </div>
          ) : (
            <button onClick={() => setSearchOpen(true)} className="flex h-8 w-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted" data-testid="button-chat-search"><Search className="h-4 w-4" /></button>
          )}
        </div>
      </div>
      <div
        ref={ref}
        onScroll={(e) => {
          const el = e.currentTarget;
          setAtBottom(el.scrollHeight - el.scrollTop - el.clientHeight < 80);
        }}
        className="chat-bg min-h-0 flex-1 space-y-2.5 overflow-y-auto px-3 py-4 md:px-6"
        data-testid="timeline"
      >
        {list.length === 0 && <EmptyState icon={<MessageCircle className="h-5 w-5" />} title={all.length ? 'Nothing matches this filter' : 'Start the conversation'} body={all.length ? 'Try another filter or clear search.' : 'Log what you pitched, or what the client told you on the phone.'} />}
        {list.map((i) => {
          const day = fmtDay(i.InteractionDate);
          const sep = day !== lastDay;
          lastDay = day;
          return (
            <Fragment key={i.InteractionId}>
              {sep && (
                <div className="sticky top-0 z-10 flex justify-center py-2">
                  <span className="rounded-full bg-foreground/80 px-3 py-0.5 text-[11px] font-semibold text-background shadow-sm backdrop-blur">{day}</span>
                </div>
              )}
              <Entry i={i} all={all} />
            </Fragment>
          );
        })}
      </div>
      {!atBottom && (
        <button onClick={() => jump()} className="panel-in absolute bottom-4 right-6 z-20 flex items-center gap-1.5 rounded-full border bg-card px-3 py-1.5 text-xs font-semibold shadow-lg hover:bg-accent" data-testid="button-jump-latest">
          <ArrowDown className="h-3.5 w-3.5" /> Jump to latest
        </button>
      )}
    </div>
  );
}
