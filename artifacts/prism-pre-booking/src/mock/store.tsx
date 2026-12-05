import { createContext, useContext, useEffect, useState, useSyncExternalStore, type ReactNode } from 'react';
import { getSnapshot, subscribe, type UserRole } from './data';

export function useDb() {
  return useSyncExternalStore(subscribe, getSnapshot);
}

interface UiState {
  role: UserRole;
  setRole: (r: UserRole) => void;
  dark: boolean;
  setDark: (b: boolean) => void;
  dirty: boolean;
  setDirty: (b: boolean) => void;
  newEnquiryOpen: boolean;
  setNewEnquiryOpen: (b: boolean) => void;
  searchOpen: boolean;
  setSearchOpen: (b: boolean) => void;
}
const Ctx = createContext<UiState | null>(null);

export function UiProvider({ children }: { children: ReactNode }) {
  const [role, setRoleS] = useState<UserRole>(() => (localStorage.getItem('prism-role') as UserRole) || 'Marketing Executive');
  const [dark, setDark] = useState(() => localStorage.getItem('prism-dark') === '1');
  const [dirty, setDirty] = useState(false);
  const [newEnquiryOpen, setNewEnquiryOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const setRole = (r: UserRole) => {
    setRoleS(r);
    localStorage.setItem('prism-role', r);
  };
  useEffect(() => {
    document.documentElement.classList.toggle('dark', dark);
    localStorage.setItem('prism-dark', dark ? '1' : '0');
  }, [dark]);
  useEffect(() => {
    const h = (e: BeforeUnloadEvent) => {
      if (dirty) e.preventDefault();
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);
  return (
    <Ctx.Provider value={{ role, setRole, dark, setDark, dirty, setDirty, newEnquiryOpen, setNewEnquiryOpen, searchOpen, setSearchOpen }}>{children}</Ctx.Provider>
  );
}
export function useUi() {
  const c = useContext(Ctx);
  if (!c) throw new Error('UiProvider missing');
  return c;
}
export const canApprove = (r: UserRole) => r === 'Marketing Head' || r === 'Admin';
