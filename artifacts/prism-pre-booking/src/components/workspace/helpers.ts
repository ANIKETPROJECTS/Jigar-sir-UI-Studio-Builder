import { createContext, useContext } from 'react';
import { DISCOUNT_THRESHOLD_PCT, STAGES, service, type AttachmentFile, type Channel, type Enquiry, type EnquiryInteraction, type Quote, type Stage } from '@/mock/data';
import { fmtDate, fmtINR } from '@/lib/format';

export function simulateDelivery(id: number, channel: Channel | null) {
  service.setDeliveryStatus(id, 'Queued');
  setTimeout(() => service.setDeliveryStatus(id, 'Sent'), 900);
  setTimeout(() => service.setDeliveryStatus(id, 'Delivered'), 2200);
  if (channel === 'WhatsApp') setTimeout(() => service.setDeliveryStatus(id, 'Read'), 6000);
}

export function moveStage(e: Enquiry, to: Stage, extra: Partial<Enquiry> = {}) {
  if (e.Stage === to && !Object.keys(extra).length) return e;
  const saved = service.saveEnquiry({ ...e, ...extra, Stage: to, PrevStage: e.Stage === to ? e.PrevStage : e.Stage });
  if (e.Stage !== to) sys(e.EnquiryId, `Stage moved: ${e.Stage} → ${to}`);
  return saved;
}
export const stageIdx = (s: Stage) => STAGES.indexOf(s);

export function sys(fkEnquiryId: number, Body: string) {
  return service.addInteraction({ fkEnquiryId, Kind: 'system', Direction: null, Channel: null, InteractionType: null, Body, DeliveryStatus: null, fkQuoteId: null, Subject: '' });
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
  };
}

export function sendQuote(q: Quote, e: Enquiry, channel: Channel, body: string, subject: string) {
  const saved = service.saveQuote({ ...q, QuoteStatus: 'Sent' });
  const hasCard = service.getTimeline(e.EnquiryId).some((i) => i.Kind === 'quote' && i.fkQuoteId === saved.QuoteId);
  const type = saved.VersionNo > 1 ? 'Revised Quote' : 'Quote Sent';
  if (!hasCard) service.addInteraction({ fkEnquiryId: e.EnquiryId, Kind: 'quote', Direction: 'Marketing → Client', Channel: channel, InteractionType: type, Body: '', DeliveryStatus: null, fkQuoteId: saved.QuoteId, Subject: '' });
  sys(e.EnquiryId, `${saved.QuoteNo} V${saved.VersionNo} sent via ${channel}`);
  const msg = service.addInteraction({ fkEnquiryId: e.EnquiryId, Kind: 'message', Direction: 'Marketing → Client', Channel: channel, InteractionType: type, Body: body, Subject: channel === 'Email' ? subject : '', DeliveryStatus: 'Queued', fkQuoteId: saved.QuoteId });
  simulateDelivery(msg.InteractionId, channel);
  const cur = service.getEnquiries().find((x) => x.EnquiryId === e.EnquiryId) ?? e;
  if (stageIdx(cur.Stage) < stageIdx('Quote Sent')) moveStage(cur, 'Quote Sent');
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
