import { useEffect, useMemo, useState } from 'react';
import { useLocation, useSearch } from 'wouter';
import { MessagesSquare } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { EmptyState } from '@/components/common';
import { useDb, useUi } from '@/mock/store';
import { canPerformAction, isArchivedRecord, service, type AttachmentFile, type EnquiryInteraction, type Quote } from '@/mock/live-data';
import { cn } from '@/lib/utils';
import { EnquiryList } from '@/components/workspace/enquiry-list';
import { ChatHeader } from '@/components/workspace/chat-header';
import { Timeline } from '@/components/workspace/timeline';
import { Composer } from '@/components/workspace/composer';
import { RightPane } from '@/components/workspace/right-pane';
import { QuoteBuilder } from '@/components/workspace/quote-builder';
import { CompareDialog, CorrectionDialog, FilePreviewDialog, HistoryDialog, QuotePreviewDialog } from '@/components/workspace/dialogs';
import { HoldDialog, LostDialog, WonDialog } from '@/components/workspace/outcome-dialogs';
import { runDbAction, WsContext, type QuoteMode, type WsApi } from '@/components/workspace/helpers';

export default function Workspace() {
  const db = useDb();
  const ui = useUi();
  const search = new URLSearchParams(useSearch());
  const [, navigate] = useLocation();
  const enqParam = Number(search.get('enq')) || null;
  const clientParam = Number(search.get('client')) || null;
  const newQuoteRequested = search.get('newQuote') === '1';
  const editQuoteId = Number(search.get('editQuote')) || null;

  const selectedId = useMemo(() => {
    if (enqParam && db.enquiries.some((e) => e.EnquiryId === enqParam && !isArchivedRecord('enquiry', e.EnquiryId))) return enqParam;
    if (clientParam) {
      const e = db.enquiries.filter((x) => x.fkCustId === clientParam && !isArchivedRecord('enquiry', x.EnquiryId)).sort((a, b) => b.LastActivityDate.localeCompare(a.LastActivityDate))[0];
      if (e) return e.EnquiryId;
    }
    return [...db.enquiries].filter((item) => !isArchivedRecord('enquiry', item.EnquiryId)).sort((a, b) => b.LastActivityDate.localeCompare(a.LastActivityDate))[0]?.EnquiryId ?? null;
  }, [enqParam, clientParam, db.enquiries]);
  const enquiry = db.enquiries.find((e) => e.EnquiryId === selectedId) ?? null;

  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [mobileTab, setMobileTab] = useState<'list' | 'chat' | 'details'>(enqParam ? 'chat' : 'list');
  const [quoteMode, setQuoteMode] = useState<QuoteMode | null>(null);
  const [compare, setCompare] = useState<{ open: boolean; a?: number; b?: number }>({ open: false });
  const [preview, setPreview] = useState<Quote | null>(null);
  const [outcome, setOutcome] = useState<null | 'won' | 'lost' | 'hold'>(null);
  const [file, setFile] = useState<AttachmentFile | null>(null);
  const [correction, setCorrection] = useState<EnquiryInteraction | null>(null);
  const [history, setHistory] = useState<EnquiryInteraction | null>(null);

  useEffect(() => {
    if (enqParam && isArchivedRecord('enquiry', enqParam)) navigate('/archive', { replace: true });
  }, [enqParam, db.archivedKeys, navigate]);

  useEffect(() => {
    if ((!newQuoteRequested && !editQuoteId) || !enquiry) return;
    if (editQuoteId && isArchivedRecord('quote', editQuoteId)) {
      navigate('/archive', { replace: true });
      return;
    }
    if (newQuoteRequested && canPerformAction('quotes', 'create')) {
      setQuoteMode({ mode: 'new' });
    } else if (editQuoteId && canPerformAction('quotes', 'edit')) {
      setQuoteMode({ mode: 'edit', quoteId: editQuoteId });
    }
    navigate(`/?enq=${enquiry.EnquiryId}`, { replace: true });
  }, [newQuoteRequested, editQuoteId, enquiry?.EnquiryId, db.archivedKeys, navigate]);

  useEffect(() => {
    if (enquiry && enquiry.UnreadFlg === 'Y') {
      const t = setTimeout(() => void runDbAction(() => service.saveEnquiry({ ...enquiry, UnreadFlg: 'N' }), 'Enquiry could not be updated'), 1200);
      return () => clearTimeout(t);
    }
    return undefined;
  }, [enquiry?.EnquiryId]); // eslint-disable-line react-hooks/exhaustive-deps

  const select = (id: number) => {
    navigate(`/?enq=${id}`, { replace: true });
    setMobileTab('chat');
  };

  const api: WsApi | null = enquiry
    ? {
        enquiry,
        openQuote: setQuoteMode,
        openCompare: (a, b) => setCompare({ open: true, a, b }),
        openPreview: setPreview,
        openOutcome: setOutcome,
        openFile: setFile,
        openCorrection: setCorrection,
        openHistory: setHistory,
      }
    : null;

  const mobileTabs = (
    <div className="flex border-b bg-white lg:hidden">
      {(['list', 'chat', 'details'] as const).map((t) => (
        <button key={t} onClick={() => setMobileTab(t)} disabled={t !== 'list' && !enquiry} className={cn('flex-1 border-b-2 py-2.5 text-xs font-bold capitalize transition disabled:opacity-40', mobileTab === t ? 'border-primary text-primary' : 'border-transparent text-muted-foreground')} data-testid={`mobile-tab-${t}`}>
          {t === 'list' ? 'Enquiries' : t}
        </button>
      ))}
    </div>
  );

  return (
    <div className="workspace-page flex h-full flex-col">
      {mobileTabs}
      <div className="flex min-h-0 flex-1">
        <aside className={cn('w-full shrink-0 border-r bg-white transition-[width] duration-300 lg:block', leftOpen ? 'lg:w-[264px] xl:w-[284px]' : 'lg:w-0 lg:overflow-hidden lg:border-r-0', mobileTab === 'list' ? 'block' : 'hidden')}>
          <div className="h-full lg:w-[264px] xl:w-[284px]">
            <EnquiryList selectedId={selectedId} onSelect={select} />
          </div>
        </aside>

        {api ? (
          <WsContext.Provider value={api}>
            <section className={cn('min-w-0 flex-1 flex-col', mobileTab === 'chat' ? 'flex' : 'hidden lg:flex')}>
              <ChatHeader onToggleLeft={() => setLeftOpen(!leftOpen)} onToggleRight={() => setRightOpen(!rightOpen)} />
              <Timeline />
              <Composer />
            </section>
            <aside className={cn('shrink-0 border-l bg-white transition-[width] duration-300', mobileTab === 'details' ? 'block w-full' : 'hidden', rightOpen ? 'lg:block lg:w-[288px] xl:w-[316px]' : 'lg:hidden')}>
              <RightPane />
            </aside>

            <QuoteBuilder mode={quoteMode} enquiry={enquiry!} onClose={() => setQuoteMode(null)} onPreview={setPreview} />
            <CompareDialog open={compare.open} onOpenChange={(o) => setCompare((c) => ({ ...c, open: o }))} enquiryId={enquiry!.EnquiryId} initial={[compare.a, compare.b]} />
            <QuotePreviewDialog quote={preview} onClose={() => setPreview(null)} />
            <FilePreviewDialog file={file} onClose={() => setFile(null)} />
            <CorrectionDialog entry={correction} onClose={() => setCorrection(null)} />
            <HistoryDialog entry={history} onClose={() => setHistory(null)} />
            <WonDialog open={outcome === 'won'} onOpenChange={(o) => !o && setOutcome(null)} enquiry={enquiry!} />
            <LostDialog open={outcome === 'lost'} onOpenChange={(o) => !o && setOutcome(null)} enquiry={enquiry!} />
            <HoldDialog open={outcome === 'hold'} onOpenChange={(o) => !o && setOutcome(null)} enquiry={enquiry!} />
          </WsContext.Provider>
        ) : (
          <section className={cn('chat-bg flex-1 items-center justify-center', mobileTab === 'chat' ? 'flex' : 'hidden lg:flex')}>
            <EmptyState icon={<MessagesSquare className="h-5 w-5" />} title="No enquiry selected" body="Every client conversation lives here – pitch, quotes, negotiation and the final outcome." action={canPerformAction('enquiries', 'create') ? <Button onClick={() => ui.setNewEnquiryOpen(true)}>+ New Enquiry</Button> : undefined} />
          </section>
        )}
      </div>
    </div>
  );
}
