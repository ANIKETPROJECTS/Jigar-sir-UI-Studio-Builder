import { useEffect, useState } from 'react';
import { useLocation } from 'wouter';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { FieldLabel, NativeSelect, TextField } from '@/components/common';
import { CustomerPicker } from '@/components/customer-picker';
import { QuickClientDialog } from '@/components/quick-client-dialog';
import { useDb, useUi } from '@/mock/store';
import { canPerformAction, CURRENT_USER_ID, SOURCES, service, type Source } from '@/mock/live-data';
import { fromLocalInput } from '@/lib/format';
import { toast } from '@/hooks/use-toast';

const blank = () => ({ fkCustId: 0, fkContId: -1, Source: 'Call' as Source, Requirement: '', ExpectedValue: '', ExpectedStartDate: '', fkOwnerUserId: CURRENT_USER_ID, NextFollowUpDate: '' });

export function NewEnquiryDialog() {
  const db = useDb();
  const canCreate = canPerformAction('enquiries', 'create');
  const { newEnquiryOpen, setNewEnquiryOpen } = useUi();
  const [, navigate] = useLocation();
  const [f, setF] = useState(blank());
  const [quick, setQuick] = useState(false);
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (newEnquiryOpen) {
      setF(blank());
      setTried(false);
    }
  }, [newEnquiryOpen]);
  const contacts = db.contacts.filter((c) => c.fkCustId === f.fkCustId && c.Active === 'Y');
  const setCust = (id: number) => {
    const def = service.getContacts(id).find((c) => c.DefaultFlg === 'Y');
    setF((p) => ({ ...p, fkCustId: id, fkContId: def?.ContId ?? -1 }));
  };
  const errs = { cust: !f.fkCustId ? 'Select a customer' : '', req: !f.Requirement.trim() ? 'Describe the requirement' : '' };
  const save = async () => {
    setTried(true);
    if (errs.cust || errs.req) return;
    const now = new Date().toISOString();
    try {
      const e = await service.saveEnquiry({
      EnquiryId: 0, EnqNo: '', fkCustId: f.fkCustId, fkContId: Number(f.fkContId), Source: f.Source, Requirement: f.Requirement.trim(), ExpectedValue: Number(f.ExpectedValue) || 0,
      ExpectedStartDate: fromLocalInput(f.ExpectedStartDate), fkOwnerUserId: Number(f.fkOwnerUserId), NextFollowUpDate: fromLocalInput(f.NextFollowUpDate), FollowUpNote: '',
      Stage: 'New', PrevStage: null, LostReason: '', LostNotes: '', HoldResumeDate: null, HoldNote: '', fkProjId: null, UnreadFlg: 'N', LastActivityDate: now,
      fkUserIDO: 1, fkUserID: 1, CreateDate: now, ModifiedDate: now,
      });
      toast({ title: 'Enquiry created', description: e.EnqNo });
      setNewEnquiryOpen(false);
      navigate(`/?enq=${e.EnquiryId}`);
    } catch (error) {
      toast({ title: 'Enquiry could not be saved', description: error instanceof Error ? error.message : 'Check your connection and try again.', variant: 'destructive' });
    }
  };
  return (
    <>
      <Dialog open={newEnquiryOpen} onOpenChange={setNewEnquiryOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>New Enquiry</DialogTitle>
            <DialogDescription>
              EnqNo <span className="num font-semibold text-foreground">{service.nextEnqNo()}</span> will be assigned on save.
            </DialogDescription>
          </DialogHeader>
          <form
            className="grid grid-cols-1 gap-4 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              save();
            }}
          >
            <div className="space-y-1.5 sm:col-span-2">
              <FieldLabel required>Customer</FieldLabel>
              <CustomerPicker value={f.fkCustId} onChange={setCust} onAddNew={() => setQuick(true)} error={tried && !!errs.cust} testid="select-enquiry-customer" />
              {tried && errs.cust && <p className="text-xs text-destructive">{errs.cust}</p>}
            </div>
            <div className="space-y-1.5">
              <FieldLabel>Contact Person</FieldLabel>
              <NativeSelect value={f.fkContId} onChange={(v) => setF({ ...f, fkContId: Number(v) })} testid="select-enquiry-contact">
                <option value={-1}>— None —</option>
                {contacts.map((c) => (
                  <option key={c.ContId} value={c.ContId}>
                    {c.ContPerson} ({c.ContType})
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="space-y-1.5">
              <FieldLabel>Source</FieldLabel>
              <div className="flex flex-wrap gap-1.5">
                {SOURCES.map((s) => (
                  <button type="button" key={s} onClick={() => setF({ ...f, Source: s })} data-testid={`chip-source-${s}`} className={`rounded-full border px-2.5 py-1 text-xs font-semibold transition ${f.Source === s ? 'border-primary bg-primary text-primary-foreground' : 'bg-card hover:border-primary/50'}`}>
                    {s}
                  </button>
                ))}
              </div>
            </div>
            <TextField className="sm:col-span-2" textarea label="Requirement" required value={f.Requirement} onChange={(v) => setF({ ...f, Requirement: v })} error={tried ? errs.req : ''} testid="input-enquiry-requirement" placeholder="e.g. Teaser audio mix – 5.1 + stereo deliverables" />
            <TextField label="Expected Value (₹)" type="number" value={f.ExpectedValue} onChange={(v) => setF({ ...f, ExpectedValue: v })} testid="input-enquiry-value" />
            <TextField label="Expected Start Date" type="date" value={f.ExpectedStartDate} onChange={(v) => setF({ ...f, ExpectedStartDate: v })} testid="input-enquiry-start" />
            <div className="space-y-1.5">
              <FieldLabel>Assigned Marketing Person</FieldLabel>
              <NativeSelect value={f.fkOwnerUserId} onChange={(v) => setF({ ...f, fkOwnerUserId: Number(v) })} testid="select-enquiry-owner">
                {db.users.map((u) => (
                  <option key={u.UserId} value={u.UserId}>
                    {u.UserName}
                    {u.UserId === CURRENT_USER_ID ? ' (me)' : ''}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <TextField label="Next Follow-up Date" type="datetime-local" value={f.NextFollowUpDate} onChange={(v) => setF({ ...f, NextFollowUpDate: v })} testid="input-enquiry-followup" />
            <DialogFooter className="sm:col-span-2">
              <Button type="button" variant="ghost" onClick={() => setNewEnquiryOpen(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={!canCreate} data-testid="button-create-enquiry">
                Create enquiry
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      <QuickClientDialog open={quick} onOpenChange={setQuick} onCreated={(c) => setCust(c.CustId)} />
    </>
  );
}
