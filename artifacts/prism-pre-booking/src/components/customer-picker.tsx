import { useState } from 'react';
import { Check, ChevronsUpDown, Plus } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList, CommandSeparator } from '@/components/ui/command';
import { cn } from '@/lib/utils';
import { inputCls } from '@/components/common';
import { useDb } from '@/mock/store';

export function CustomerPicker({ value, onChange, onAddNew, canAddNew = true, error, testid = 'select-customer' }: { value: number; onChange: (id: number) => void; onAddNew: () => void; canAddNew?: boolean; error?: boolean; testid?: string }) {
  const db = useDb();
  const [open, setOpen] = useState(false);
  const cur = db.customers.find((c) => c.CustId === value);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" data-testid={testid} className={cn(inputCls, 'flex items-center justify-between text-left', error && 'border-destructive')}>
          <span className={cn(!cur && 'text-muted-foreground')}>{cur ? cur.CustName : 'Search customer…'}</span>
          <ChevronsUpDown className="h-4 w-4 opacity-50" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="w-[--radix-popover-trigger-width] min-w-[300px] p-0" align="start">
        <Command>
          <CommandInput placeholder="Type name, short name or GST…" />
          <CommandList>
            <CommandEmpty>No customer found.</CommandEmpty>
            <CommandGroup>
              {db.customers
                .filter((c) => c.Active === 'Y' || c.CustId === value)
                .map((c) => (
                  <CommandItem
                    key={c.CustId}
                    value={`${c.CustName} ${c.CustAlias} ${c.GstNum}`}
                    onSelect={() => {
                      onChange(c.CustId);
                      setOpen(false);
                    }}
                  >
                    <Check className={cn('mr-2 h-4 w-4', c.CustId === value ? 'opacity-100' : 'opacity-0')} />
                    <span className="flex-1">{c.CustName}</span>
                    <span className="text-xs text-muted-foreground">{c.CustAlias}</span>
                  </CommandItem>
                ))}
            </CommandGroup>
            {canAddNew && <>
              <CommandSeparator />
              <CommandGroup>
                <CommandItem
                  value="__add_new_client"
                  onSelect={() => {
                    setOpen(false);
                    onAddNew();
                  }}
                  className="text-primary"
                >
                  <Plus className="mr-2 h-4 w-4" /> Add new client
                </CommandItem>
              </CommandGroup>
            </>}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}
