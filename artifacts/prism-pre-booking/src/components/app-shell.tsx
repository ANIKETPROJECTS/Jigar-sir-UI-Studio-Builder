import { useEffect, useState, type ReactNode } from 'react';
import { useLocation } from 'wouter';
import { Briefcase, Building2, ChartNoAxesCombined, ChevronDown, ContactRound, FilePlus2, FolderPlus, KeyRound, LogOut, MessagesSquare, Moon, PanelLeftClose, PanelLeftOpen, Plus, Search, Sun, UserPlus } from 'lucide-react';
import workspaceIcon from '@/assets/navigation/workspace.png';
import enquiriesIcon from '@/assets/navigation/enquiries.png';
import quotesIcon from '@/assets/navigation/quotes.png';
import clientsIcon from '@/assets/navigation/clients.png';
import contactsIcon from '@/assets/navigation/contacts.png';
import projectsIcon from '@/assets/navigation/projects.png';
import archiveIcon from '@/assets/navigation/archive.png';
import activityIcon from '@/assets/navigation/activity.png';
import usersIcon from '@/assets/navigation/users.png';
import prismLogo from '@/assets/navigation/prism.png';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { CommandDialog, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';
import { UserAvatar, StageChip } from '@/components/common';
import { NewEnquiryDialog } from '@/components/new-enquiry-dialog';
import { ChangePrismPasswordDialog } from '@/components/change-prism-password-dialog';
import { useAuth, useDb, useUi } from '@/mock/store';
import { canPerformAction, isArchivedRecord } from '@/mock/live-data';

const NAV = [
  { href: '/', label: 'Workspace', menu: 'workspace', icon: workspaceIcon, match: (p: string) => p === '/' },
  { href: '/enquiries', label: 'Enquiries', menu: 'enquiries', icon: enquiriesIcon, match: (p: string) => p.startsWith('/enquiries') },
  { href: '/quotes', label: 'Quotes', menu: 'quotes', icon: quotesIcon, match: (p: string) => p.startsWith('/quotes') },
  { href: '/clients', label: 'Clients', menu: 'clients', icon: clientsIcon, match: (p: string) => p.startsWith('/clients') },
  { href: '/contacts', label: 'Contacts', menu: 'contacts', icon: contactsIcon, match: (p: string) => p.startsWith('/contacts') },
  { href: '/projects', label: 'Projects', menu: 'projects', icon: projectsIcon, match: (p: string) => p.startsWith('/projects') },
  { href: '/archive', label: 'Archive', menu: 'archive', icon: archiveIcon, match: (p: string) => p.startsWith('/archive') },
  { href: '/activity', label: 'Activity Log', menu: 'activity', icon: activityIcon, match: (p: string) => p.startsWith('/activity') },
  { href: '/analytics', label: 'Analytics', menu: 'analytics', icon: null, match: (p: string) => p.startsWith('/analytics') },
  { href: '/users', label: 'Employees', menu: 'users', icon: usersIcon, match: (p: string) => p.startsWith('/users') },
];

const hiddenModules = new Set(['enquiries', 'quotes', 'contacts', 'activity']);

function NavigationIcon({ src, className }: { src: string; className?: string }) {
  return <span aria-hidden="true" className={cn('inline-block shrink-0 bg-current', className)} style={{ mask: `url("${src}") center / contain no-repeat`, WebkitMask: `url("${src}") center / contain no-repeat` }} />;
}

function NavigationGlyph({ menu, src, className }: { menu: string; src: string | null; className?: string }) {
  if (menu === 'analytics') return <ChartNoAxesCombined aria-hidden="true" className={className} />;
  return <NavigationIcon src={src ?? ''} className={className} />;
}

export function useGuardedNavigate() {
  const [, navigate] = useLocation();
  const { dirty, setDirty } = useUi();
  return (to: string, confirmFn: (go: () => void) => void) => {
    if (dirty) confirmFn(() => {
      setDirty(false);
      navigate(to);
    });
    else navigate(to);
  };
}

export function AppShell({ children }: { children: ReactNode }) {
  const [loc] = useLocation();
  const db = useDb();
  const ui = useUi();
  const auth = useAuth();
  const go = useGuardedNavigate();
  const [pending, setPending] = useState<null | (() => void)>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [passwordDialogOpen, setPasswordDialogOpen] = useState(false);
  const nav = (to: string) => go(to, (fn) => setPending(() => fn));
  const hasNewAction = canPerformAction('enquiries', 'create') || canPerformAction('clients', 'create') || canPerformAction('projects', 'create');

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        ui.setSearchOpen(true);
      }
    };
    window.addEventListener('keydown', h);
    return () => window.removeEventListener('keydown', h);
  }, [ui]);

  const custName = (id: number) => db.customers.find((c) => c.CustId === id)?.CustName ?? '';
  const visibleNav = NAV.filter((item) =>
    db.menus.includes(item.menu) &&
    !hiddenModules.has(item.menu),
  );

  return (
    <div className="flex h-[100dvh] w-full overflow-hidden bg-background">
      {/* Sidebar */}
      <aside aria-label="Main navigation" className={cn('hidden shrink-0 flex-col items-center border-r bg-sidebar py-4 transition-[width,padding] duration-200 md:flex xl:items-stretch', sidebarOpen ? 'w-[72px] xl:w-[208px] xl:px-3' : 'w-0 overflow-hidden border-r-0 p-0')}>
        <button onClick={() => nav('/')} className="mb-7 flex items-center gap-2.5 px-1 xl:px-2" data-testid="link-home">
          <img src={prismLogo} alt="" className="h-9 w-9 shrink-0 object-contain" />
          <span className="hidden text-left leading-tight xl:block">
            <span className="block text-[15px] font-extrabold tracking-tight">PRISM</span>
          </span>
        </button>
        <nav className="flex flex-col gap-1">
          {visibleNav.map((n) => {
            const active = n.match(loc);
            return (
              <Tooltip key={n.href}>
                <TooltipTrigger asChild>
                  <button
                    onClick={() => nav(n.href)}
                    data-testid={`nav-${n.menu === 'users' ? 'user management' : n.label.toLowerCase()}`}
                    className={cn(
                      'group relative flex h-11 items-center justify-center gap-3 rounded-xl px-3 text-sm font-semibold transition-colors xl:justify-start',
                      active ? 'bg-sidebar-accent text-sidebar-accent-foreground' : 'text-sidebar-foreground/70 hover:bg-muted hover:text-foreground',
                    )}
                  >
                    {active && <span className="absolute -left-3 top-2.5 h-6 w-1 rounded-r-full bg-primary xl:-left-3" />}
                    <NavigationGlyph menu={n.menu} src={n.icon} className="h-[19px] w-[19px]" />
                    <span className="hidden xl:inline">{n.label}</span>
                  </button>
                </TooltipTrigger>
                <TooltipContent side="right" className="xl:hidden">
                  {n.label}
                </TooltipContent>
              </Tooltip>
            );
          })}
        </nav>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top bar */}
        <header className="flex h-14 shrink-0 items-center gap-2 border-b bg-card/80 px-3 backdrop-blur md:px-5">
          <Button
            variant="ghost"
            size="icon"
            className="hidden h-9 w-9 shrink-0 md:inline-flex"
            onClick={() => setSidebarOpen((open) => !open)}
            aria-label={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
            aria-expanded={sidebarOpen}
            title={sidebarOpen ? 'Close sidebar' : 'Open sidebar'}
            data-testid="button-toggle-sidebar"
          >
            {sidebarOpen ? <PanelLeftClose className="h-4 w-4" /> : <PanelLeftOpen className="h-4 w-4" />}
          </Button>
          <button
            onClick={() => ui.setSearchOpen(true)}
            data-testid="button-global-search"
            className="flex h-9 min-w-0 flex-1 items-center gap-2 rounded-lg border bg-background px-3 text-sm text-muted-foreground transition hover:border-primary/40 md:max-w-md"
          >
            <Search className="h-4 w-4 shrink-0" />
            <span className="truncate">Search clients, contacts, projects, enquiries</span>
            <kbd className="ml-auto hidden rounded border bg-card px-1.5 font-mono text-[10px] sm:inline">Ctrl K</kbd>
          </button>
          <div className="ml-auto flex items-center gap-2">
            {hasNewAction && <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="sm" className="h-9 gap-1.5 rounded-lg" data-testid="button-new-menu">
                  <Plus className="h-4 w-4" /> <span className="hidden sm:inline">New</span>
                  <ChevronDown className="h-3.5 w-3.5 opacity-70" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                {canPerformAction('enquiries', 'create') && (
                  <DropdownMenuItem onClick={() => ui.setNewEnquiryOpen(true)} data-testid="menu-new-enquiry">
                    <FilePlus2 className="mr-2 h-4 w-4" /> New Enquiry
                  </DropdownMenuItem>
                )}
                {canPerformAction('clients', 'create') && (
                  <DropdownMenuItem onClick={() => nav('/clients/new')} data-testid="menu-new-client">
                    <UserPlus className="mr-2 h-4 w-4" /> New Client
                  </DropdownMenuItem>
                )}
                {canPerformAction('projects', 'create') && (
                  <DropdownMenuItem onClick={() => nav('/projects/new')} data-testid="menu-new-project">
                    <FolderPlus className="mr-2 h-4 w-4" /> New Project
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>}
            <Button variant="ghost" size="icon" className="h-9 w-9" onClick={() => ui.setDark(!ui.dark)} data-testid="button-theme">
              {ui.dark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="flex items-center gap-2 rounded-full border bg-background py-1 pl-1 pr-3" data-testid="chip-user">
                  <UserAvatar userId={auth.user?.UserId ?? 0} />
                  <span className="hidden text-left leading-tight sm:block">
                    <span className="block text-xs font-bold">{auth.user?.UserName ?? auth.user?.UserLoginId}</span>
                    <span className="block text-[10px] text-muted-foreground">{auth.user?.AdminFlg === 'Y' ? 'Admin employee · password changes' : 'Employee sign-in'}</span>
                  </span>
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-56">
                <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">Signed in as {auth.user?.UserName ?? auth.user?.UserLoginId}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuItem onClick={() => setPasswordDialogOpen(true)} data-testid="button-open-my-password-change">
                  <KeyRound className="mr-2 h-4 w-4" /> Change my PRISM web password
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void auth.logout()} data-testid="button-sign-out">
                  <LogOut className="mr-2 h-4 w-4" /> Sign out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </header>

        <main className="min-h-0 flex-1 overflow-hidden pb-14 md:pb-0">{children}</main>

        {/* Mobile bottom nav */}
        <nav aria-label="Mobile navigation" className="fixed inset-x-0 bottom-0 z-40 flex h-14 justify-start overflow-x-auto border-t bg-card md:hidden">
          {visibleNav.map((n) => (
            <button key={n.href} onClick={() => nav(n.href)} data-testid={`mobile-nav-${n.menu}`} className={cn('flex min-w-[64px] shrink-0 flex-col items-center justify-center gap-0.5 whitespace-nowrap px-1 text-[11px] font-semibold', n.match(loc) ? 'text-primary' : 'text-muted-foreground')}>
              <NavigationGlyph menu={n.menu} src={n.icon} className="h-5 w-5" />
              {n.label}
            </button>
          ))}
        </nav>
      </div>

      <CommandDialog open={ui.searchOpen} onOpenChange={ui.setSearchOpen}>
        <CommandInput placeholder="Search clients, projects, enquiries…" data-testid="input-global-search" />
        <CommandList>
          <CommandEmpty>Nothing matches.</CommandEmpty>
          <CommandGroup heading="Enquiries">
            {db.enquiries.filter((e) => !isArchivedRecord('enquiry', e.EnquiryId)).map((e) => (
              <CommandItem key={e.EnquiryId} value={`${e.EnqNo} ${e.Requirement} ${custName(e.fkCustId)}`} onSelect={() => { ui.setSearchOpen(false); nav(`/?enq=${e.EnquiryId}`); }}>
                <MessagesSquare className="mr-2 h-4 w-4 text-muted-foreground" />
                <span className="num mr-2 text-xs">{e.EnqNo}</span>
                <span className="flex-1 truncate">{custName(e.fkCustId)} – {e.Requirement}</span>
                <StageChip stage={e.Stage} />
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandGroup heading="Clients">
            {db.customers.filter((c) => !isArchivedRecord('client', c.CustId)).map((c) => (
              <CommandItem key={c.CustId} value={`${c.CustName} ${c.CustAlias} ${c.GstNum} ${c.Mobile}`} onSelect={() => { ui.setSearchOpen(false); nav(`/clients/${c.CustId}`); }}>
                <Building2 className="mr-2 h-4 w-4 text-muted-foreground" />
                <span className="flex-1">{c.CustName}</span>
                <span className="text-xs text-muted-foreground">{c.CustAlias}</span>
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandGroup heading="Contacts">
            {db.contacts.filter((c) => !isArchivedRecord('contact', c.ContId) && !isArchivedRecord('client', c.fkCustId)).map((c) => (
              <CommandItem key={c.ContId} value={`${c.ContPerson} ${c.ContType} ${custName(c.fkCustId)} ${c.ContMobile1} ${c.ContMail1}`} onSelect={() => { ui.setSearchOpen(false); nav(`/clients/${c.fkCustId}`); }}>
                <ContactRound className="mr-2 h-4 w-4 text-muted-foreground" />
                <span className="flex-1 truncate">{c.ContPerson} · {custName(c.fkCustId)}</span>
                <span className="text-xs text-muted-foreground">{c.ContType}</span>
              </CommandItem>
            ))}
          </CommandGroup>
          <CommandGroup heading="Projects">
            {db.projects.filter((p) => !isArchivedRecord('project', p.ProjId)).map((p) => (
              <CommandItem key={p.ProjId} value={`${p.ProjName} ${p.ProjAlias} ${p.FullProjName}`} onSelect={() => { ui.setSearchOpen(false); nav(`/projects/${p.ProjId}`); }}>
                <Briefcase className="mr-2 h-4 w-4 text-muted-foreground" />
                <span className="flex-1">{p.ProjName}</span>
                <span className="text-xs text-muted-foreground">{p.ProjType}</span>
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </CommandDialog>

      <NewEnquiryDialog />
      {auth.user?.CompanyId && (
        <ChangePrismPasswordDialog
          open={passwordDialogOpen}
          onOpenChange={setPasswordDialogOpen}
          currentUser={{ UserLoginId: auth.user.UserLoginId, CompanyId: auth.user.CompanyId }}
        />
      )}

      <AlertDialog open={!!pending} onOpenChange={(o) => !o && setPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
            <AlertDialogDescription>You have edits on this page that are not saved yet.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                pending?.();
                setPending(null);
              }}
              data-testid="button-discard-changes"
            >
              Discard
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
