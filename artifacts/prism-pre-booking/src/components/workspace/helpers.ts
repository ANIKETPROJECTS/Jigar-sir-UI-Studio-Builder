import { createContext, useContext } from 'react';
import { canPerformAction, CURRENT_USER_ID, DISCOUNT_THRESHOLD_PCT, STAGES, service, type AttachmentFile, type Channel, type Enquiry, type EnquiryInteraction, type Quote, type Stage } from '@/mock/live-data';
import { fmtDate, fmtINR } from '@/lib/format';
import { toast } from '@/hooks/use-toast';

export async function runDbAction<T>(
  action: () => Promise<T>,
  title = 'PRISM change could not be saved',
): Promise<T | undefined> {
  try {
    return await action();
  } catch (error) {
    toast({
      title,
      description: error instanceof Error ? error.message : 'Check the database connection and try again.',
      variant: 'destructive',
    });
    return undefined;
  }
}

export function simulateDelivery(id: number, channel: Channel | null) {
  if (!canPerformAction('workspace', 'edit')) return;
  setTimeout(() => void runDbAction(() => service.setDeliveryStatus(id, 'Sent'), 'Message status could not be updated'), 900);
  setTimeout(() => void runDbAction(() => service.setDeliveryStatus(id, 'Delivered'), 'Message status could not be updated'), 2200);
  if (channel === 'WhatsApp') setTimeout(() => void runDbAction(() => service.setDeliveryStatus(id, 'Read'), 'Message status could not be updated'), 6000);
}

export async function moveStage(e: Enquiry, to: Stage, extra: Partial<Enquiry> = {}) {
  if (!canPerformAction('enquiries', 'edit')) return e;
  if (e.Stage === to && !Object.keys(extra).length) return e;
  const saved = await runDbAction(
    () => service.saveEnquiry({ ...e, ...extra, Stage: to, PrevStage: e.Stage === to ? e.PrevStage : e.Stage }),
    'Enquiry status could not be updated',
  );
  if (!saved) return undefined;
  if (e.Stage !== to) await sys(e.EnquiryId, `Stage moved: ${e.Stage} → ${to}`);
  return saved;
}
export const stageIdx = (s: Stage) => STAGES.indexOf(s);

export function sys(fkEnquiryId: number, Body: string) {
  return runDbAction(
    () => service.addInteraction({ fkEnquiryId, Kind: 'system', Direction: null, Channel: null, InteractionType: null, Body, DeliveryStatus: null, fkQuoteId: null, Subject: '' }),
    'Activity could not be saved',
  );
}

export const effectiveStatus = (q: Quote) => (q.QuoteStatus === 'Sent' && +new Date(q.ValidTill) < Date.now() ? 'Expired' : q.QuoteStatus);
export const approvalFor = (pct: number, prev?: Quote, discount?: number) =>
  pct > DISCOUNT_THRESHOLD_PCT ? (prev && prev.ApprovalStatus === 'Approved' && prev.DiscountAmt === discount ? 'Approved' : 'Pending') : 'Not Required';

export function fillTemplate(text: string, ctx: Record<string, string>) {
  return text.replace(/\{(\w+)\}/g, (m, k) => ctx[k] ?? m);
}
export function templateCtx(e: Enquiry, q?: Quote | null) {
  const db = { c: service.getClients().find((c) => c.CustId === e.fkCustId), ct: service.getContacts(e.fkCustId).find((c) => c.ContId === e.fkContId) };
  return {
    ClientName: db.c?.CustName ?? '',
    ContactPerson: db.ct?.ContPerson ?? db.c?.ContactPerson ?? '',
    QuoteNo: q ? `${q.QuoteNo} V${q.VersionNo}` : '',
    Total: q ? fmtINR(q.TotalAmt) : '',
    ValidTill: q ? fmtDate(q.ValidTill) : '',
    UserName: service.getUsers().find((user) => user.UserId === CURRENT_USER_ID)?.UserName ?? '',
  };
}

export async function sendQuote(q: Quote, e: Enquiry, channel: Channel, body: string, subject: string) {
  const saved = await runDbAction(
    () => service.saveQuote({ ...q, QuoteStatus: 'Sent' }),
    'Quote could not be sent',
  );
  if (!saved) return undefined;
  const hasCard = service.getTimeline(e.EnquiryId).some((i) => i.Kind === 'quote' && i.fkQuoteId === saved.QuoteId);
  const type = saved.VersionNo > 1 ? 'Revised Quote' : 'Quote Sent';
  if (!hasCard) {
    const card = await runDbAction(
      () => service.addInteraction({ fkEnquiryId: e.EnquiryId, Kind: 'quote', Direction: 'Marketing → Client', Channel: channel, InteractionType: type, Body: '', DeliveryStatus: null, fkQuoteId: saved.QuoteId, Subject: '' }),
      'Quote activity could not be saved',
    );
    if (!card) return undefined;
  }
  await sys(e.EnquiryId, `${saved.QuoteNo} V${saved.VersionNo} sent via ${channel}`);
  const msg = await runDbAction(
    () => service.addInteraction({ fkEnquiryId: e.EnquiryId, Kind: 'message', Direction: 'Marketing → Client', Channel: channel, InteractionType: type, Body: body, Subject: channel === 'Email' ? subject : '', DeliveryStatus: 'Queued', fkQuoteId: saved.QuoteId }),
    'Quote message could not be saved',
  );
  if (!msg) return undefined;
  simulateDelivery(msg.InteractionId, channel);
  const cur = service.getEnquiries().find((x) => x.EnquiryId === e.EnquiryId) ?? e;
  if (stageIdx(cur.Stage) < stageIdx('Quote Sent')) await moveStage(cur, 'Quote Sent');
  return saved;
}

export function fileTypeOf(name: string): AttachmentFile['FileType'] {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf') return 'PDF';
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(ext)) return 'Image';
  if (['doc', 'docx', 'rtf', 'odt'].includes(ext)) return 'Word';
  if (['xls', 'xlsx', 'csv', 'ods'].includes(ext)) return 'Excel';
  return 'Other';
}

export type QuoteMode = { mode: 'new' } | { mode: 'revise'; fromId: number } | { mode: 'edit'; quoteId: number };
export interface WsApi {
  enquiry: Enquiry;
  openQuote: (m: QuoteMode) => void;
  openCompare: (a?: number, b?: number) => void;
  openPreview: (q: Quote) => void;
  openOutcome: (k: 'won' | 'lost' | 'hold') => void;
  openFile: (f: AttachmentFile) => void;
  openCorrection: (i: EnquiryInteraction) => void;
  openHistory: (i: EnquiryInteraction) => void;
}
export const WsContext = createContext<WsApi | null>(null);
export function useWs() {
  const c = useContext(WsContext);
  if (!c) throw new Error('WsContext missing');
  return c;
}
