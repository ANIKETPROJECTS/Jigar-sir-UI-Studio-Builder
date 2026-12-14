import { useEffect, useState } from 'react';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { EditableList, TextField, YNToggle } from '@/components/common';
import { useDb } from '@/mock/store';
import { service, type Contact } from '@/mock/live-data';

export const blankContact = (fkCustId: number): Contact => ({
  ContId: 0, fkCustId, cpkSrno: 0, ContType: 'Manager', ContPerson: '', ContAddress: '', ContMobile1: '', ContMobile2: '', ContTele1: '', ContTele2: '', ContMail1: '', ContMail2: '', Notes: '', Active: 'Y', DefaultFlg: 'N',
  fkUserIDO: 1, fkUserID: 1, CreateDate: '', ModifiedDate: '',
});

export function ContactSheet({ open, onOpenChange, initial, onOk }: { open: boolean; onOpenChange: (b: boolean) => void; initial: Contact | null; onOk: (c: Contact) => void }) {
  const db = useDb();
  const [c, setC] = useState<Contact>(initial ?? blankContact(0));
  const [tried, setTried] = useState(false);
  useEffect(() => {
    if (open) {
      setC(initial ?? blankContact(0));
      setTried(false);
    }
  }, [open, initial]);
  const set = <K extends keyof Contact>(k: K, v: Contact[K]) => setC((p) => ({ ...p, [k]: v }));
  const err = !c.ContPerson.trim() ? 'Contact Person is required' : '';
  const lenErr = c.ContPerson.length > 30 || c.ContMobile1.length > 30 || c.ContMobile2.length > 30 || c.ContMail1.length > 35 || c.ContMail2.length > 35 || c.ContAddress.length > 250 || c.Notes.length > 500;
  const ok = () => {
    setTried(true);
    if (err || lenErr) return;
    onOk(c);
    onOpenChange(false);
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex w-full flex-col gap-0 p-0 sm:max-w-lg">
        <SheetHeader className="border-b px-6 py-4">
          <SheetTitle>{initial?.ContPerson ? 'Edit Contact' : 'Add Contact'}</SheetTitle>
          <SheetDescription className="sr-only">
            {initial?.ContPerson
              ? 'Changes are applied here. Save the client record to keep them.'
              : 'Add the contact details here, then save the client record.'}
          </SheetDescription>
        </SheetHeader>
        <form
          id="contact-form"
          className="flex-1 space-y-4 overflow-y-auto px-6 py-5"
          onSubmit={(e) => {
            e.preventDefault();
            ok();
          }}
        >
          <EditableList id="dl-conttype" options={db.lookups.ContType} />
          <TextField label="Contact Type" dbName="ContType" value={c.ContType} onChange={(v) => set('ContType', v)} list="dl-conttype" hint="Pick from list or type a new type" testid="input-conttype" />
          <TextField label="Contact Person" dbName="ContPerson" required max={30} value={c.ContPerson} onChange={(v) => set('ContPerson', v)} error={tried ? err : ''} testid="input-contperson" autoFocus />
          <div className="grid grid-cols-2 gap-3">
            <TextField label="Mobile 1" dbName="ContMobile1" max={30} value={c.ContMobile1} onChange={(v) => set('ContMobile1', v)} testid="input-contmobile1" />
            <TextField label="Mobile 2" dbName="ContMobile2" max={30} value={c.ContMobile2} onChange={(v) => set('ContMobile2', v)} testid="input-contmobile2" />
            <TextField label="Telephone 1" dbName="ContTele1" max={30} value={c.ContTele1} onChange={(v) => set('ContTele1', v)} testid="input-conttele1" />
            <TextField label="Telephone 2" dbName="ContTele2" max={30} value={c.ContTele2} onChange={(v) => set('ContTele2', v)} testid="input-conttele2" />
            <TextField label="Email 1" dbName="ContMail1" max={35} value={c.ContMail1} onChange={(v) => set('ContMail1', v)} testid="input-contmail1" />
            <TextField label="Email 2" dbName="ContMail2" max={35} value={c.ContMail2} onChange={(v) => set('ContMail2', v)} testid="input-contmail2" />
          </div>
          <TextField textarea label="Address" dbName="ContAddress" max={250} value={c.ContAddress} onChange={(v) => set('ContAddress', v)} testid="input-contaddress" />
          <TextField textarea label="Notes" dbName="Notes" max={500} value={c.Notes} onChange={(v) => set('Notes', v)} testid="input-contnotes" />
          <div className="grid grid-cols-2 gap-3">
            <YNToggle label="Active" value={c.Active} onChange={(v) => set('Active', v)} testid="switch-contactive" />
            <YNToggle label="Set as default contact" value={c.DefaultFlg} onChange={(v) => set('DefaultFlg', v)} testid="switch-contdefault" />
          </div>
        </form>
        <SheetFooter className="border-t px-6 py-3">
          <Button variant="ghost" type="button" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" form="contact-form" data-testid="button-contact-ok">
            Apply
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
