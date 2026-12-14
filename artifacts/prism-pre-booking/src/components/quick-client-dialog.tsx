import { useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { TextField } from '@/components/common';
import { DuplicateBanner, findDuplicates } from '@/components/duplicate-banner';
import { useDb } from '@/mock/store';
import { service, type Customer } from '@/mock/live-data';
import { toast } from '@/hooks/use-toast';
import { gstError, phoneError } from '@/lib/client-validation';

export function QuickClientDialog({ open, onOpenChange, onCreated }: { open: boolean; onOpenChange: (b: boolean) => void; onCreated: (c: Customer) => void }) {
  const db = useDb();
  const [f, setF] = useState({ CustName: '', CustAlias: '', ContactPerson: '', Mobile: '', GstNum: '' });
  const [ignore, setIgnore] = useState(false);
  const [tried, setTried] = useState(false);
  const dups = ignore ? [] : findDuplicates(db.customers, f);
  const errs = {
    CustName: !f.CustName.trim() ? 'Customer Name is required' : f.CustName.length > 50 ? 'Max 50 characters' : '',
    CustAlias: !f.CustAlias.trim() ? 'Short Name is required' : f.CustAlias.length > 15 ? 'Max 15 characters' : '',
    GstNum: gstError(f.GstNum),
    ContactPerson: f.ContactPerson.length > 30 ? 'Maximum 30 characters' : '',
    Mobile: phoneError(f.Mobile, 20),
  };
  const save = async () => {
    setTried(true);
    if (Object.values(errs).some(Boolean)) return;
    try {
      const c = await service.saveClient(
      { CustId: 0, CustName: f.CustName.trim(), CustAlias: f.CustAlias.trim(), ContactPerson: f.ContactPerson, Mobile: f.Mobile, GstNum: f.GstNum, PanNum: '', CustAddress: '', CustMail: '', CustTele: '', Notes: '', Active: 'Y', fkUserIDO: 1, fkUserID: 1, CreateDate: '', ModifiedDate: '' },
      f.ContactPerson ? [{ ContId: -1, fkCustId: 0, cpkSrno: 1, ContType: 'Manager', ContPerson: f.ContactPerson, ContAddress: '', ContMobile1: f.Mobile, ContMobile2: '', ContTele1: '', ContTele2: '', ContMail1: '', ContMail2: '', Notes: '', Active: 'Y', DefaultFlg: 'Y', fkUserIDO: 1, fkUserID: 1, CreateDate: '', ModifiedDate: '' }] : [],
      );
      toast({ title: 'Client saved', description: c.CustName });
      onCreated(c);
      setF({ CustName: '', CustAlias: '', ContactPerson: '', Mobile: '', GstNum: '' });
      setTried(false);
      setIgnore(false);
      onOpenChange(false);
    } catch (error) {
      toast({ title: 'Client could not be saved', description: error instanceof Error ? error.message : 'Check your connection and try again.', variant: 'destructive' });
    }
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add new client</DialogTitle>
          <DialogDescription>Quick add. Complete the full record later from Clients.</DialogDescription>
        </DialogHeader>
        <form
          className="space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <DuplicateBanner matches={dups} onContinue={() => setIgnore(true)} />
          <div className="grid grid-cols-2 gap-3">
            <TextField className="col-span-2" label="Customer Name" required max={50} value={f.CustName} onChange={(v) => setF({ ...f, CustName: v })} error={tried ? errs.CustName : ''} testid="input-quick-custname" autoFocus />
            <TextField label="Short Name" required max={15} value={f.CustAlias} onChange={(v) => setF({ ...f, CustAlias: v })} error={tried ? errs.CustAlias : ''} testid="input-quick-custalias" />
            <TextField label="GST Number" max={20} value={f.GstNum} onChange={(v) => setF({ ...f, GstNum: v.toUpperCase() })} error={tried ? errs.GstNum : ''} testid="input-quick-gst" />
            <TextField label="Contact Person" max={30} value={f.ContactPerson} onChange={(v) => setF({ ...f, ContactPerson: v })} error={tried ? errs.ContactPerson : ''} testid="input-quick-contact" />
            <TextField label="Mobile No" max={20} value={f.Mobile} onChange={(v) => setF({ ...f, Mobile: v })} error={tried ? errs.Mobile : ''} testid="input-quick-mobile" />
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" data-testid="button-quick-save">
              Save client
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
