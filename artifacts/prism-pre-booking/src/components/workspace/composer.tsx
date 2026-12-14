import { useEffect, useRef, useState, type ReactNode } from 'react';
import { AlarmClock, FileText, Handshake, MessageSquareQuote, Paperclip, Phone, RotateCcw, SendHorizontal, StickyNote, Upload, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Chip, NativeSelect, inputCls } from '@/components/common';
import { useDb } from '@/mock/store';
import { canPerformAction, CHANNELS, INTERACTION_TYPES, TEMPLATES, TEMPLATE_PLACEHOLDERS, service, type AttachmentFile, type Channel, type Direction, type InteractionType } from '@/mock/live-data';
import { fmtDateTime, fmtINR, fmtSize, fromLocalInput, toLocalInput } from '@/lib/format';
import { cn } from '@/lib/utils';
import { toast } from '@/hooks/use-toast';
import { ChannelIcon } from './timeline';
import { FileIcon } from './cards';
import { fileTypeOf, fillTemplate, moveStage, runDbAction, stageIdx, sys, templateCtx, useWs } from './helpers';

type Panel = null | 'note' | 'call' | 'message' | 'negotiation' | 'attach' | 'followup';
const M2C: Direction = 'Marketing → Client';
const C2M: Direction = 'Client → Marketing';
const CALL_TOPICS: InteractionType[] = ['Pitch', 'Client Feedback', 'Negotiation', 'Follow-up'];
const CALL_OUTCOMES = ['Interested', 'Needs time', 'Agreed', 'Declined', 'Not reachable', 'Call back later'];
const SLASH = [
  { cmd: '/quote', label: 'New quote', panel: 'quote' as const },
  { cmd: '/negotiate', label: 'Log negotiation', panel: 'negotiation' as const },
  { cmd: '/note', label: 'Internal note', panel: 'note' as const },
  { cmd: '/file', label: 'Attach files', panel: 'attach' as const },
  { cmd: '/followup', label: 'Set follow-up', panel: 'followup' as const },
  { cmd: '/template', label: 'Log message using template', panel: 'message' as const },
];
const TOOLBAR: { k: Exclude<Panel, null> | 'quote'; label: string; icon: typeof StickyNote }[] = [
  { k: 'note', label: 'Note', icon: StickyNote },
  { k: 'call', label: 'Log Call', icon: Phone },
  { k: 'message', label: 'Log message', icon: MessageSquareQuote },
  { k: 'quote', label: 'New Quote', icon: FileText },
  { k: 'negotiation', label: 'Negotiation', icon: Handshake },
  { k: 'attach', label: 'Attach', icon: Paperclip },
  { k: 'followup', label: 'Follow-up', icon: AlarmClock },
];

function DirToggle({ dir, setDir, compact }: { dir: Direction; setDir: (d: Direction) => void; compact?: boolean }) {
  return (
    <div className="flex shrink-0 rounded-lg border bg-muted/50 p-0.5 text-[11.5px] font-semibold" data-testid="toggle-direction">
      <button type="button" onClick={() => setDir(M2C)} className={cn('rounded-md px-2 py-1 transition', dir === M2C ? 'bg-primary text-primary-foreground shadow-sm' : 'text-muted-foreground')} data-testid="toggle-dir-m2c">
        {compact ? 'I said' : 'I said / sent to client'}
      </button>
      <button type="button" onClick={() => setDir(C2M)} className={cn('rounded-md px-2 py-1 transition', dir === C2M ? 'bg-card text-foreground shadow-sm ring-1 ring-border' : 'text-muted-foreground')} data-testid="toggle-dir-c2m">
        {compact ? 'Client said' : 'Client said / replied'}
      </button>
    </div>
  );
}

function PanelShell({ title, onClose, children, footer }: { title: string; onClose: () => void; children: ReactNode; footer: ReactNode }) {
  return (
    <div className="panel-in mx-3 mb-2 overflow-hidden rounded-xl border bg-card shadow-lg md:mx-4" onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="flex items-center justify-between border-b px-4 py-2">
        <span className="text-[13px] font-bold">{title}</span>
        <button onClick={onClose} className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-muted" data-testid="button-close-panel"><X className="h-3.5 w-3.5" /></button>
      </div>
      <div className="max-h-[46vh] overflow-y-auto px-4 py-3">{children}</div>
      <div className="flex items-center justify-end gap-2 border-t bg-muted/30 px-4 py-2">{footer}</div>
    </div>
  );
}
const lbl = 'mb-1 block text-[11.5px] font-semibold text-muted-foreground';

export function Composer() {
  const db = useDb();
  const ws = useWs();
  const e = ws.enquiry;
  const [panel, setPanel] = useState<Panel>(null);
  const [dir, setDir] = useState<Direction>(M2C);
  const [channel, setChannel] = useState<Channel>('WhatsApp');
  const [type, setType] = useState<InteractionType>('Follow-up');
  const [text, setText] = useState('');
  const [slashIdx, setSlashIdx] = useState(0);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const taRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    setPanel(null);
    setText('');
  }, [e.EnquiryId]);
  useEffect(() => {
    setType(dir === C2M ? 'Client Feedback' : 'Follow-up');
  }, [dir]);
  useEffect(() => {
    const el = taRef.current;
    if (el) {
      el.style.height = 'auto';
      el.style.height = Math.min(180, el.scrollHeight) + 'px';
    }
  }, [text]);

  const slashOpen = text.startsWith('/') && !text.includes(' ');
  const canLog = canPerformAction('workspace', 'create');
  const canCreateQuote = canPerformAction('quotes', 'create');
  const slashItems = SLASH.filter((s) => s.cmd.startsWith(text.toLowerCase()) && (s.panel === 'quote' ? canCreateQuote : canLog));
  const open = (k: Exclude<Panel, null> | 'quote') => {
    if (k === 'quote') ws.openQuote({ mode: 'new' });
    else setPanel((p) => (p === k ? null : k));
  };
  const runSlash = (k: (typeof SLASH)[number]) => {
    setText('');
    open(k.panel);
  };

  const sendText = async () => {
    const body = text.trim();
    if (!body) return;
    const rec = await runDbAction(() => service.addInteraction({ fkEnquiryId: e.EnquiryId, Kind: 'message', Direction: dir, Channel: channel, InteractionType: type, Body: body, Subject: '', DeliveryStatus: null, fkQuoteId: null }), 'Message log could not be saved');
    if (!rec) return;
    if (e.Stage === 'New') moveStage(e, 'Contacted');
    setText('');
  };

  if (e.Stage === 'Lost')
    return (
      <div className="border-t bg-card px-4 py-4">
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-red-200 bg-red-50/60 px-4 py-3 dark:border-red-900 dark:bg-red-950/40">
          <span className="rounded-full bg-destructive px-2.5 py-0.5 text-xs font-bold text-white">Lost</span>
          <span className="flex-1 text-sm"><b>{e.LostReason}</b>{e.LostNotes ? ` – ${e.LostNotes}` : ''}</span>
          {canPerformAction('enquiries', 'edit') && <Button onClick={() => { moveStage(e, e.PrevStage && !['Lost', 'Won', 'On Hold'].includes(e.PrevStage) ? e.PrevStage : 'Contacted', { LostReason: '', LostNotes: '' }); sys(e.EnquiryId, 'Enquiry reopened'); }} className="gap-1.5" data-testid="button-reopen">
            <RotateCcw className="h-4 w-4" /> Reopen enquiry
          </Button>}
        </div>
      </div>
    );

  return (
    <div className="border-t bg-card/95 pt-2 backdrop-blur">
      {e.Stage === 'On Hold' && (
        <div className="mx-3 mb-2 flex items-center gap-2 rounded-lg border bg-muted/50 px-3 py-2 text-xs md:mx-4">
          <span className="font-semibold">On Hold</span>
          <span className="flex-1 text-muted-foreground">{e.HoldNote || 'No note'}{e.HoldResumeDate ? ` · resume ${fmtDateTime(e.HoldResumeDate)}` : ''}</span>
          {canPerformAction('enquiries', 'edit') && <Button size="sm" variant="outline" className="h-7 gap-1 text-xs" onClick={() => { moveStage(e, e.PrevStage && !['Lost', 'Won', 'On Hold'].includes(e.PrevStage) ? e.PrevStage : 'Contacted', { HoldResumeDate: null }); sys(e.EnquiryId, 'Enquiry resumed from hold'); }} data-testid="button-resume">
            <RotateCcw className="h-3 w-3" /> Resume
          </Button>}
        </div>
      )}
      {panel === 'note' && <NotePanel onClose={() => setPanel(null)} />}
      {panel === 'call' && <CallPanel onClose={() => setPanel(null)} />}
      {panel === 'message' && <MessagePanel onClose={() => setPanel(null)} />}
      {panel === 'negotiation' && <NegotiationPanel onClose={() => setPanel(null)} />}
      {panel === 'attach' && <AttachPanel initial={pendingFiles} onClose={() => { setPanel(null); setPendingFiles([]); }} />}
      {panel === 'followup' && <FollowUpPanel onClose={() => setPanel(null)} />}

      {/* Toolbar */}
      <div className="flex gap-1 overflow-x-auto px-3 pb-2 md:px-4">
        {TOOLBAR.filter((t) => t.k === 'quote' ? canCreateQuote : canLog).map((t) => (
          <button key={t.k} onClick={() => open(t.k)} data-testid={`tool-${t.k}`} className={cn('flex shrink-0 items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-[12px] font-semibold transition', panel === t.k ? 'border-primary bg-accent text-accent-foreground' : 'bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground')}>
            <t.icon className="h-3.5 w-3.5" /> {t.label}
          </button>
        ))}
      </div>

        {!canLog && <div className="px-4 pb-2 text-xs text-muted-foreground">You have view-only access to conversation logs.</div>}
        {canLog && <div className="relative px-3 pb-3 md:px-4">
        {slashOpen && slashItems.length > 0 && (
          <div className="panel-in absolute bottom-full left-4 z-30 mb-1 w-64 overflow-hidden rounded-xl border bg-popover p-1 shadow-xl" data-testid="menu-slash">
            {slashItems.map((s, k) => (
              <button key={s.cmd} onMouseDown={(ev) => { ev.preventDefault(); runSlash(s); }} className={cn('flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-sm', k === slashIdx % slashItems.length ? 'bg-accent text-accent-foreground' : 'hover:bg-muted')}>
                <span className="num text-xs font-semibold">{s.cmd}</span>
                <span className="text-muted-foreground">{s.label}</span>
              </button>
            ))}
          </div>
        )}
        <div className="rounded-2xl border-2 border-input bg-background transition-colors focus-within:border-primary">
          <div className="flex flex-wrap items-center gap-2 border-b border-dashed px-3 py-2">
            <DirToggle dir={dir} setDir={setDir} />
            <div className="flex items-center gap-0.5 rounded-lg border bg-card p-0.5">
              {CHANNELS.map((c) => (
                <button key={c} onClick={() => setChannel(c)} title={c} data-testid={`channel-${c}`} className={cn('flex h-6 items-center gap-1 rounded-md px-1.5 text-[11px] font-semibold transition', channel === c ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground')}>
                  <ChannelIcon c={c} className="h-3.5 w-3.5" />
                  <span className="hidden xl:inline">{c}</span>
                </button>
              ))}
            </div>
            <select value={type} onChange={(ev) => setType(ev.target.value as InteractionType)} className="h-7 rounded-lg border bg-card px-2 text-[11.5px] font-semibold" data-testid="select-interaction-type">
              {INTERACTION_TYPES.map((t) => <option key={t}>{t}</option>)}
            </select>
          </div>
          <div className="flex items-end gap-2 p-2">
            <textarea
              ref={taRef}
              rows={1}
              value={text}
              onChange={(ev) => { setText(ev.target.value); setSlashIdx(0); }}
              onPaste={(ev) => {
                const files = Array.from(ev.clipboardData.files);
                if (files.length) {
                  ev.preventDefault();
                  setPendingFiles(files);
                  setPanel('attach');
                }
              }}
              onKeyDown={(ev) => {
                if (slashOpen && slashItems.length) {
                  if (ev.key === 'ArrowDown') { ev.preventDefault(); setSlashIdx((i) => i + 1); return; }
                  if (ev.key === 'ArrowUp') { ev.preventDefault(); setSlashIdx((i) => (i - 1 + slashItems.length) % slashItems.length); return; }
                  if (ev.key === 'Enter') { ev.preventDefault(); runSlash(slashItems[slashIdx % slashItems.length]); return; }
                  if (ev.key === 'Escape') { setText(''); return; }
                }
                if (ev.key === 'Enter' && !ev.shiftKey) {
                  ev.preventDefault();
                  sendText();
                }
              }}
              placeholder={dir === M2C ? `What did you tell ${db.contacts.find((c) => c.ContId === e.fkContId)?.ContPerson ?? 'the client'}? Type / for commands` : 'What did the client say? Type / for commands'}
              className="max-h-44 min-h-[44px] flex-1 resize-none bg-transparent px-2 py-2 text-[14.5px] leading-relaxed outline-none placeholder:text-muted-foreground/70"
              data-testid="input-composer"
            />
            <Button onClick={sendText} disabled={!text.trim()} className="h-11 gap-1.5 rounded-xl px-4" data-testid="button-send">
              <SendHorizontal className="h-4 w-4" /> <span className="hidden sm:inline">Log</span>
            </Button>
          </div>
        </div>
        <div className="mt-1 hidden px-1 text-[10.5px] text-muted-foreground md:block">Enter to log · Shift+Enter new line · / for commands · paste images to attach</div>
        </div>}
    </div>
  );
}

// ------------------------------------------------------------------ panels
function NotePanel({ onClose }: { onClose: () => void }) {
  const { enquiry: e } = useWs();
  const [t, setT] = useState('');
  const noteRef = useRef<HTMLTextAreaElement>(null);
  const noteBody = t.split('\n').filter((line) => line.trim() !== '•').join('\n').trim();
  useEffect(() => {
    const input = noteRef.current;
    if (!input) return;
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
  }, []);
  const save = async () => {
    if (!noteBody) return;
    const saved = await runDbAction(() => service.addInteraction({ fkEnquiryId: e.EnquiryId, Kind: 'note', Direction: null, Channel: null, InteractionType: null, Body: noteBody, Subject: '', DeliveryStatus: null, fkQuoteId: null }), 'Note could not be saved');
    if (!saved) return;
    toast({ title: 'Internal note added' });
    onClose();
  };
  const addLine = (marker: string) => {
    const input = noteRef.current;
    const cursor = input?.selectionStart ?? t.length;
    const end = input?.selectionEnd ?? cursor;
    const before = t.slice(0, cursor);
    const separator = before.length > 0 && !before.endsWith('\n') ? '\n' : '';
    const insertion = `${separator}${marker}`;
    const next = before + insertion + t.slice(end);
    const nextCursor = before.length + insertion.length;
    setT(next);
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(nextCursor, nextCursor);
    });
  };
  return (
    <PanelShell title="Internal note · visible to your team only" onClose={onClose} footer={<><Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button><Button size="sm" onClick={save} disabled={!noteBody} data-testid="button-save-note">Add note</Button></>}>
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[11px] text-muted-foreground">Write plain headings, or type “- ” at a line start for a bullet.</p>
          <div className="flex gap-1.5">
            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => addLine('• ')} data-testid="button-note-add-bullet">Add bullet</Button>
            <Button type="button" size="sm" variant="outline" className="h-7 px-2 text-[11px]" onClick={() => addLine('')} data-testid="button-note-add-plain-line">Add plain line</Button>
          </div>
        </div>
        <textarea ref={noteRef} autoFocus rows={5} className={cn(inputCls, 'border-amber-200 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/30')} placeholder="Type a heading, then start a line with -  to add bullet points" value={t} onChange={(ev) => setT(ev.target.value)} onPaste={(ev) => {
          const pasted = ev.clipboardData.getData('text/plain');
          if (!pasted.includes('- ')) return;
          const input = ev.currentTarget;
          const start = input.selectionStart;
          const end = input.selectionEnd;
          const formatted = pasted.replace(/(^|\n)([ \t]*)- /g, '$1$2• ');
          if (formatted === pasted) return;
          ev.preventDefault();
          const next = t.slice(0, start) + formatted + t.slice(end);
          setT(next);
          requestAnimationFrame(() => {
            const nextCursor = start + formatted.length;
            input.setSelectionRange(nextCursor, nextCursor);
            input.focus();
          });
        }} onKeyDown={(ev) => {
          if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
            ev.preventDefault();
            void save();
            return;
          }
          if (ev.key === ' ' && !ev.shiftKey && ev.currentTarget.selectionStart === ev.currentTarget.selectionEnd) {
            const input = ev.currentTarget;
            const cursor = input.selectionStart;
            const lineStart = t.lastIndexOf('\n', cursor - 1) + 1;
            const prefix = t.slice(lineStart, cursor);
            const match = prefix.match(/^([ \t]*)-$/);
            if (match) {
              ev.preventDefault();
              const markerStart = lineStart + match[1].length;
              const next = t.slice(0, markerStart) + '• ' + t.slice(cursor);
              const nextCursor = markerStart + 2;
              setT(next);
              requestAnimationFrame(() => {
                input.setSelectionRange(nextCursor, nextCursor);
                input.focus();
              });
              return;
            }
          }
          if (ev.key !== 'Enter' || ev.shiftKey) return;
          const input = ev.currentTarget;
          const cursor = input.selectionStart;
          const lineStart = t.lastIndexOf('\n', cursor - 1) + 1;
          const lineEndIndex = t.indexOf('\n', cursor);
          const lineEnd = lineEndIndex === -1 ? t.length : lineEndIndex;
          const line = t.slice(lineStart, lineEnd);
          const bullet = line.match(/^(\s*•\s*)/);
          if (!bullet) return;
          ev.preventDefault();
          const content = line.slice(bullet[0].length);
          if (!content.trim()) {
            const next = t.slice(0, lineStart) + t.slice(lineStart + bullet[0].length);
            setT(next);
            requestAnimationFrame(() => {
              input.setSelectionRange(lineStart, lineStart);
              input.focus();
            });
            return;
          }
          const next = t.slice(0, cursor) + '\n• ' + t.slice(cursor);
          setT(next);
          requestAnimationFrame(() => {
            const nextCursor = cursor + 3;
            input.setSelectionRange(nextCursor, nextCursor);
            input.focus();
          });
        }} data-testid="input-note" />
        <p className="text-[10px] text-muted-foreground">Enter continues a bullet · Shift+Enter inserts a plain line · Ctrl/⌘+Enter saves</p>
      </div>
    </PanelShell>
  );
}

function CallPanel({ onClose }: { onClose: () => void }) {
  const { enquiry: e } = useWs();
  const [ch, setCh] = useState<Channel>('Call');
  const [dir, setDir] = useState<Direction>(M2C);
  const [topic, setTopic] = useState<InteractionType | ''>('');
  const [outcome, setOutcome] = useState('');
  const [duration, setDuration] = useState('');
  const [summary, setSummary] = useState('');
  const save = async () => {
    if (!summary.trim()) return;
    const saved = await runDbAction(() => service.addInteraction({
      fkEnquiryId: e.EnquiryId,
      Kind: 'call',
      Direction: dir,
      Channel: ch,
      InteractionType: topic || null,
      Body: summary.trim(),
      ...(duration !== '' ? { CallDurationMin: Number(duration) } : {}),
      ...(outcome ? { CallOutcome: outcome } : {}),
      Subject: '',
      DeliveryStatus: null,
      fkQuoteId: null,
    }), 'Call could not be logged');
    if (!saved) return;
    if (e.Stage === 'New') moveStage(e, 'Contacted');
    toast({ title: `${ch} logged` });
    onClose();
  };
  return (
    <PanelShell title="Log call or meeting" onClose={onClose} footer={<><Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button><Button size="sm" onClick={save} disabled={!summary.trim()} data-testid="button-save-call">Save {ch.toLowerCase()} log</Button></>}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex rounded-lg border bg-muted/50 p-0.5 text-[11.5px] font-semibold" aria-label="Interaction type">
            {(['Call', 'Meeting'] as Channel[]).map((value) => <button type="button" key={value} onClick={() => setCh(value)} className={cn('rounded-md px-2.5 py-1', ch === value ? 'bg-card shadow-sm' : 'text-muted-foreground')}>{value}</button>)}
          </div>
          <DirToggle dir={dir} setDir={setDir} compact />
        </div>
        <div className="grid gap-2 sm:grid-cols-2 md:grid-cols-3">
          <div>
            <span className={lbl}>Topic (optional)</span>
            <NativeSelect value={topic} onChange={(value) => setTopic(value as InteractionType | '')} testid="select-call-topic">
              <option value="">Choose a topic</option>
              {CALL_TOPICS.map((value) => <option key={value}>{value}</option>)}
            </NativeSelect>
          </div>
          <div>
            <span className={lbl}>Result (optional)</span>
            <NativeSelect value={outcome} onChange={setOutcome} testid="select-call-outcome">
              <option value="">Choose a result</option>
              {CALL_OUTCOMES.map((value) => <option key={value}>{value}</option>)}
            </NativeSelect>
          </div>
          <div>
            <span className={lbl}>Duration in minutes (optional)</span>
            <input type="number" min="0" step="1" className={cn(inputCls, 'num')} value={duration} onChange={(ev) => setDuration(ev.target.value)} placeholder="e.g. 15" data-testid="input-call-duration" />
          </div>
        </div>
        <div>
          <span className={lbl}>{ch} summary</span>
          <textarea autoFocus rows={4} className={inputCls} value={summary} onChange={(ev) => setSummary(ev.target.value)} placeholder={dir === M2C ? 'What did you discuss or agree on?' : 'What did the client say or ask for?'} data-testid="input-call-summary" />
        </div>
      </div>
    </PanelShell>
  );
}

function renderChips(body: string) {
  return body.split(/(\{\w+\})/g).map((p, k) =>
    TEMPLATE_PLACEHOLDERS.includes(p) ? <span key={k} className="mx-0.5 inline-flex rounded-md bg-primary/10 px-1.5 text-[11.5px] font-semibold text-primary">{p.slice(1, -1)}</span> : <span key={k}>{p}</span>,
  );
}

function MessagePanel({ onClose }: { onClose: () => void }) {
  const CUSTOM_MESSAGE = 'Custom message';
  const { enquiry: e } = useWs();
  const latest = service.getQuotes(e.EnquiryId).sort((a, b) => b.QuoteId - a.QuoteId)[0];
  const [tpl, setTpl] = useState(TEMPLATES[1].name);
  const t = TEMPLATES.find((x) => x.name === tpl) ?? null;
  const ctx = templateCtx(e, latest);
  const [dir, setDir] = useState<Direction>(M2C);
  const [body, setBody] = useState(t ? fillTemplate(t.body, ctx) : '');
  const [subject, setSubject] = useState(t ? fillTemplate(t.subject, ctx) : '');
  const [ch, setCh] = useState<Channel>('WhatsApp');
  useEffect(() => {
    if (dir === M2C) {
      setBody(t ? fillTemplate(t.body, ctx) : '');
      setSubject(t ? fillTemplate(t.subject, ctx) : '');
    }
  }, [tpl]); // eslint-disable-line react-hooks/exhaustive-deps
  const setDirection = (next: Direction) => {
    setDir(next);
    setBody(next === M2C && t ? fillTemplate(t.body, ctx) : '');
    setSubject(next === M2C && t ? fillTemplate(t.subject, ctx) : '');
  };
  const save = async () => {
    const rec = await runDbAction(() => service.addInteraction({ fkEnquiryId: e.EnquiryId, Kind: 'message', Direction: dir, Channel: ch, InteractionType: dir === M2C ? t?.name as InteractionType ?? null : 'Client Feedback', Body: body.trim(), Subject: ch === 'Email' ? subject.trim() : '', DeliveryStatus: null, fkQuoteId: latest?.QuoteId ?? null }), 'Message log could not be saved');
    if (!rec) return;
    toast({ title: dir === C2M ? 'Client reply logged' : 'Outgoing message record saved', description: 'This log does not send a message.' });
    onClose();
  };
  return (
    <PanelShell title="Record a message or reply" onClose={onClose} footer={<><Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button><Button size="sm" onClick={save} disabled={!body.trim()} className="gap-1" data-testid="button-send-template"><MessageSquareQuote className="h-3.5 w-3.5" /> {dir === M2C ? 'Log sent message' : 'Log client reply'}</Button></>}>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <DirToggle dir={dir} setDir={setDirection} />
          <div className="rounded-md border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] text-sky-900 dark:border-sky-900 dark:bg-sky-950/40 dark:text-sky-100">
            <span className="font-bold">Log only.</span> Nothing is sent through email, WhatsApp, or SMS.
          </div>
        </div>
        <div className="grid gap-3 md:grid-cols-[230px_1fr]">
          <div className="space-y-3">
            {dir === M2C ? <div>
              <span className={lbl}>Start with a template or write your own</span>
              <NativeSelect value={tpl} onChange={setTpl} testid="select-template">
                <option value={CUSTOM_MESSAGE}>{CUSTOM_MESSAGE}</option>
                {TEMPLATES.map((x) => <option key={x.name}>{x.name}</option>)}
              </NativeSelect>
              {t ? <div className="mt-2 rounded-lg bg-muted/50 p-2.5 text-[12px] leading-relaxed text-muted-foreground">
                <div className="mb-1 text-[10.5px] font-bold uppercase tracking-wider">Template reference</div>
                {renderChips(t.body)}
              </div> : <p className="mt-2 text-xs text-muted-foreground">Start with a blank message and record any text you sent.</p>}
            </div> : <div className="rounded-lg border bg-muted/30 p-3 text-xs leading-relaxed text-muted-foreground">
              Record the client’s actual message or a concise summary. No outgoing template is used for a client reply.
            </div>}
            <div>
              <span className={lbl}>Channel</span>
              <div className="flex gap-1">
                {(['SMS', 'WhatsApp', 'Email'] as Channel[]).map((c) => <button key={c} onClick={() => setCh(c)} data-testid={`template-channel-${c}`} className={cn('flex flex-1 items-center justify-center gap-1 rounded-lg border py-1.5 text-[11.5px] font-semibold', ch === c ? 'border-primary bg-accent text-accent-foreground' : 'text-muted-foreground')}><ChannelIcon c={c} /> {c}</button>)}
              </div>
            </div>
          </div>
          <div className="space-y-2">
            {ch === 'Email' && <div><span className={lbl}>{dir === M2C ? 'Email subject' : 'Client email subject'}</span><input className={inputCls} value={subject} onChange={(ev) => setSubject(ev.target.value)} data-testid="input-template-subject" /></div>}
            <div>
              <span className={lbl}>{dir === M2C ? 'Message text to record' : 'Client message or reply'}</span>
              <textarea rows={6} className={inputCls} value={body} onChange={(ev) => setBody(ev.target.value)} placeholder={dir === M2C ? 'Review or edit the template text that was sent' : 'Type the client’s message or summarize what they said'} data-testid="input-template-body" />
            </div>
            {dir === M2C && !latest && <p className="text-[11px] text-amber-600">No quote yet – quote placeholders are left as-is.</p>}
          </div>
        </div>
      </div>
    </PanelShell>
  );
}

function NegotiationPanel({ onClose }: { onClose: () => void }) {
  const { enquiry: e } = useWs();
  const latest = service.getQuotes(e.EnquiryId).sort((a, b) => b.QuoteId - a.QuoteId)[0];
  const [rates, setRates] = useState<string[]>(() => latest?.Lines.map(() => '') ?? []);
  const [f, setF] = useState({ reason: '', dir: C2M, ch: 'Call' as Channel });
  const save = async () => {
    if (!rates.some((rate) => rate !== '') && !f.reason.trim()) {
      toast({ title: 'Add a negotiated service rate or a discussion note', variant: 'destructive' });
      return;
    }
    if (rates.some((rate) => rate !== '' && (!Number.isFinite(Number(rate)) || Number(rate) < 0))) {
      toast({ title: 'Enter a valid rate for each service', variant: 'destructive' });
      return;
    }
    const counterLabel = f.dir === C2M ? 'Client requested' : 'Marketing offered';
    const body = latest ? [
      `Service negotiation — ${latest.QuoteNo} V${latest.VersionNo}`,
      ...latest.Lines.map((line, index) => {
        const counterRate = rates[index];
        const counterAmount = counterRate === '' ? null : Math.round(Number(counterRate) * (line.EstHrs + line.EstMin / 60) * 100) / 100;
        return `${line.AccServiceType} | ${line.EstHrs}h ${line.EstMin}m | Quoted rate ${fmtINR(line.Rate)}/hr | Quoted amount ${fmtINR(line.Amount)} | Service discount ${fmtINR(line.LineDiscountAmt)}${counterAmount === null ? '' : ` | ${counterLabel} ${fmtINR(Number(counterRate))}/hr | Negotiated amount ${fmtINR(counterAmount)}`}`;
      }),
    ].join('\n') : '';
    const saved = await runDbAction(() => service.addInteraction({
      fkEnquiryId: e.EnquiryId, Kind: 'negotiation', Direction: f.dir, Channel: f.ch, InteractionType: 'Negotiation', Body: body, Subject: '', DeliveryStatus: null, fkQuoteId: latest?.QuoteId ?? null,
      Reason: f.reason,
    }), 'Negotiation could not be saved');
    if (!saved) return;
    if (stageIdx(e.Stage) < stageIdx('Negotiation') || e.Stage === 'On Hold') moveStage(e, 'Negotiation');
    toast({ title: 'Negotiation logged' });
    onClose();
  };
  return (
    <PanelShell title="Negotiation" onClose={onClose} footer={<><Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button><Button size="sm" onClick={save} data-testid="button-save-negotiation">Log negotiation</Button></>}>
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <div className="col-span-2 flex items-end md:col-span-4"><DirToggle dir={f.dir} setDir={(d) => setF({ ...f, dir: d })} /></div>
        <div className="col-span-2 md:col-span-4"><span className={lbl}>Communication medium</span><NativeSelect value={f.ch} onChange={(v) => setF({ ...f, ch: v as Channel })}>{CHANNELS.map((channel) => <option key={channel}>{channel}</option>)}</NativeSelect></div>
        <div className="col-span-2 overflow-x-auto rounded-lg border md:col-span-4">
          {latest ? <table className="w-full min-w-[650px] text-xs">
            <caption className="px-3 py-2 text-left font-semibold">Based on {latest.QuoteNo} V{latest.VersionNo} · enter only the rates discussed</caption>
            <thead className="bg-muted/40 text-muted-foreground"><tr><th className="p-2 text-left">Service</th><th>Hours</th><th>Quoted rate</th><th>Quoted amount</th><th>Discount</th><th>{f.dir === C2M ? 'Client requested ₹/hr' : 'Marketing offered ₹/hr'}</th><th>{f.dir === C2M ? 'Requested amount' : 'Offered amount'}</th></tr></thead>
            <tbody>{latest.Lines.map((line, index) => {
              const value = rates[index] ?? '';
              const negotiatedAmount = value === '' ? null : Math.round(Number(value) * (line.EstHrs + line.EstMin / 60) * 100) / 100;
              return <tr key={`${line.QuoteDetId}-${index}`} className="border-t"><td className="p-2 font-medium">{line.AccServiceType}</td><td className="text-center">{line.EstHrs}:{String(line.EstMin).padStart(2, '0')}</td><td className="text-right">{fmtINR(line.Rate)}</td><td className="text-right">{fmtINR(line.Amount)}</td><td className="text-right">{fmtINR(line.LineDiscountAmt)}</td><td className="p-2"><input aria-label={`${f.dir === C2M ? 'Client requested' : 'Marketing offered'} rate for ${line.AccServiceType}`} type="number" min="0" step="0.01" className={cn(inputCls, 'num min-w-24')} value={value} onChange={(ev) => setRates((old) => old.map((rate, i) => i === index ? ev.target.value : rate))} /></td><td className="p-2 text-right">{negotiatedAmount === null ? '—' : fmtINR(negotiatedAmount)}</td></tr>;
            })}</tbody>
          </table> : <p className="p-3 text-xs text-muted-foreground">Create a quote to negotiate its individual services.</p>}
          <p className="px-3 pb-2 text-[11px] text-muted-foreground">The proposed amount is rate × time, before discounts and GST. Logging a negotiation does not change the quote.</p>
        </div>
        <div className="col-span-2 md:col-span-4"><span className={lbl}>Discussion note (optional)</span><input className={inputCls} value={f.reason} onChange={(ev) => setF({ ...f, reason: ev.target.value })} placeholder="Add context about this client or marketing position" data-testid="input-neg-reason" /></div>
      </div>
    </PanelShell>
  );
}

function readFile(f: File): Promise<AttachmentFile> {
  return new Promise((res, rej) => {
    const base: AttachmentFile = { FileId: Date.now() + Math.floor(Math.random() * 10000), FileName: f.name || `pasted-${Date.now()}.png`, FileSize: f.size, FileType: f.type.startsWith('image/') ? 'Image' : fileTypeOf(f.name) };
    const r = new FileReader();
    r.onload = () => typeof r.result === 'string' ? res({ ...base, DataUrl: r.result }) : rej(new Error(`Could not read ${base.FileName}.`));
    r.onerror = () => rej(new Error(`Could not read ${base.FileName}.`));
    r.readAsDataURL(f);
  });
}

function AttachPanel({ onClose, initial }: { onClose: () => void; initial: File[] }) {
  const { enquiry: e } = useWs();
  const [files, setFiles] = useState<File[]>(initial);
  const [caption, setCaption] = useState('');
  const [over, setOver] = useState(false);
  const [sending, setSending] = useState(false);
  const [dir, setDir] = useState<Direction>(M2C);
  const inputRef = useRef<HTMLInputElement>(null);
  const add = (list: FileList | File[]) => setFiles((p) => [...p, ...Array.from(list)]);
  const send = async () => {
    if (!files.length) return;
    const totalSize = files.reduce((sum, file) => sum + file.size, 0);
    if (files.length > 10 || files.some((file) => file.size > 8 * 1024 * 1024) || totalSize > 20 * 1024 * 1024) {
      toast({ title: 'Attachment limit exceeded', description: 'Attach up to 10 files, each under 8 MiB, with a combined size under 20 MiB.', variant: 'destructive' });
      return;
    }
    setSending(true);
    try {
      const atts = await Promise.all(files.map(readFile));
      const rec = await runDbAction(() => service.addInteraction({ fkEnquiryId: e.EnquiryId, Kind: 'attachment', Direction: dir, Channel: 'WhatsApp', InteractionType: null, Body: caption.trim(), Attachments: atts, Subject: '', DeliveryStatus: null, fkQuoteId: null }), 'Attachment could not be saved');
      if (!rec) return;
      toast({ title: `${atts.length} file(s) attached` });
      onClose();
    } catch (error) {
      toast({ title: 'Attachment could not be read', description: error instanceof Error ? error.message : 'Try selecting the file again.', variant: 'destructive' });
    } finally {
      setSending(false);
    }
  };
  return (
    <PanelShell title="Attach files" onClose={onClose} footer={<><Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button><Button size="sm" onClick={send} disabled={!files.length || sending} data-testid="button-send-files">{sending ? 'Saving…' : `Attach ${files.length || ''}`}</Button></>}>
      <div onPaste={(ev) => ev.clipboardData.files.length && add(ev.clipboardData.files)} className="space-y-3">
        <DirToggle dir={dir} setDir={setDir} />
        <div
          onDragOver={(ev) => { ev.preventDefault(); setOver(true); }}
          onDragLeave={() => setOver(false)}
          onDrop={(ev) => { ev.preventDefault(); setOver(false); add(ev.dataTransfer.files); }}
          onClick={() => inputRef.current?.click()}
          tabIndex={0}
          className={cn('flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed px-4 py-6 text-center transition', over ? 'border-primary bg-accent' : 'hover:border-primary/50 hover:bg-muted/40')}
          data-testid="dropzone"
        >
          <Upload className="h-5 w-5 text-primary" />
          <div className="text-sm font-semibold">Drop files, click to browse, or paste an image</div>
          <div className="text-xs text-muted-foreground">PDF, images, Word, Excel · up to 10 files, 8 MiB each</div>
          <input ref={inputRef} type="file" multiple hidden onChange={(ev) => ev.target.files && add(ev.target.files)} data-testid="input-file" />
        </div>
        {files.length > 0 && (
          <div className="space-y-1.5">
            {files.map((f, k) => (
              <div key={k} className="flex items-center gap-2 rounded-lg border p-1.5 pr-2">
                <FileIcon t={f.type.startsWith('image/') ? 'Image' : fileTypeOf(f.name)} className="h-8 w-8" />
                <span className="flex-1 truncate text-[12.5px] font-medium">{f.name || 'pasted image'}</span>
                <span className="text-[11px] text-muted-foreground">{fmtSize(f.size)}</span>
                <button onClick={() => setFiles((p) => p.filter((_, j) => j !== k))} className="text-muted-foreground hover:text-destructive"><X className="h-3.5 w-3.5" /></button>
              </div>
            ))}
          </div>
        )}
        <input className={inputCls} placeholder="Caption (optional)" value={caption} onChange={(ev) => setCaption(ev.target.value)} data-testid="input-caption" />
      </div>
    </PanelShell>
  );
}

function FollowUpPanel({ onClose }: { onClose: () => void }) {
  const { enquiry: e } = useWs();
  const [dt, setDt] = useState(toLocalInput(e.NextFollowUpDate));
  const [note, setNote] = useState(e.FollowUpNote);
  const quick = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    d.setHours(11, 0, 0, 0);
    setDt(toLocalInput(d.toISOString()));
  };
  const save = async () => {
    const iso = fromLocalInput(dt);
    if (!iso) return;
    const saved = await runDbAction(() => service.saveEnquiry({ ...e, NextFollowUpDate: iso, FollowUpNote: note }), 'Follow-up could not be saved');
    if (!saved) return;
    sys(e.EnquiryId, `Follow-up set for ${fmtDateTime(iso)}${note ? `: ${note}` : ''}`);
    toast({ title: 'Follow-up set', description: fmtDateTime(iso) });
    onClose();
  };
  return (
    <PanelShell title="Follow-up reminder" onClose={onClose} footer={<><Button variant="ghost" size="sm" onClick={onClose}>Cancel</Button><Button size="sm" onClick={save} disabled={!dt} data-testid="button-save-followup">Set follow-up</Button></>}>
      <div className="grid gap-3 md:grid-cols-[1fr_1.4fr]">
        <div className="space-y-2">
          <span className={lbl}>Date & time</span>
          <input type="datetime-local" className={inputCls} value={dt} onChange={(ev) => setDt(ev.target.value)} data-testid="input-followup-date" />
          <div className="flex gap-1.5">
            {[['Tomorrow', 1], ['In 3 days', 3], ['Next week', 7]].map(([l, d]) => (
              <button key={l} onClick={() => quick(d as number)} className="rounded-full border px-2.5 py-1 text-[11.5px] font-semibold hover:border-primary hover:text-primary" data-testid={`chip-followup-${d}`}>{l}</button>
            ))}
          </div>
        </div>
        <div><span className={lbl}>Reminder note</span><textarea rows={3} className={inputCls} value={note} onChange={(ev) => setNote(ev.target.value)} placeholder="e.g. Call Vaibhav after approval" data-testid="input-followup-note" /></div>
      </div>
    </PanelShell>
  );
}
