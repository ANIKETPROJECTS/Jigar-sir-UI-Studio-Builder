import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  useBootstrapPrismAdmin,
  useExecutePrismCommand,
  useGetAuthSession,
  useGetPrismBootstrap,
  useLoginPrismUser,
  useLogoutPrismUser,
  getGetAuthSessionQueryKey,
  getGetPrismBootstrapQueryKey,
  type AuthBootstrapInput,
  type AuthLoginInput,
  type AuthSession,
  type AuthUser,
  type PrismBootstrap,
  type PrismCommandInput,
} from "@workspace/api-client-react";
import { useQueryClient } from "@tanstack/react-query";
import {
  getSnapshot,
  installPrismSnapshot,
  setCurrentUserId,
  setPrismCommandRunner,
  subscribe,
  type UserRole,
} from "./live-data";

interface AuthContextValue {
  session: AuthSession | undefined;
  user: AuthUser | null;
  authenticated: boolean;
  setupRequired: boolean;
  sessionLoading: boolean;
  dataLoading: boolean;
  sessionError: string | null;
  dataError: string | null;
  authBusy: boolean;
  login: (input: AuthLoginInput) => Promise<void>;
  bootstrap: (input: AuthBootstrapInput) => Promise<void>;
  logout: () => Promise<void>;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim()) return error.message;
  return "The PRISM service could not complete the request.";
}

function emptySnapshot(): PrismBootstrap {
  return {
    menus: [],
    actionPermissions: [],
    archiveItems: [],
    archivedKeys: [],
    users: [],
    customers: [],
    contacts: [],
    projects: [],
    clientCredits: [],
    enquiries: [],
    interactions: [],
    quotes: [],
    lookups: { ContType: [], ProjType: [], RoleCode: [], AccServiceType: [] },
    seq: { enq: 0, quote: 0 },
    employeeAssignmentsReady: false,
    companyInfo: undefined,
  };
}

export function PrismDataProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const sessionQuery = useGetAuthSession({
    query: { retry: false, staleTime: 30_000 },
  });
  const authenticated = sessionQuery.data?.authenticated === true;
  const scope = `${sessionQuery.data?.user?.UserId ?? 0}:${sessionQuery.data?.user?.CompanyId ?? 0}`;
  const scopeRef = useRef(scope);
  scopeRef.current = scope;
  const [installedScope, setInstalledScope] = useState("0:0");
  const snapshotKey = useMemo(
    () => [...getGetPrismBootstrapQueryKey(), sessionQuery.data?.user?.UserId ?? 0, sessionQuery.data?.user?.CompanyId ?? 0],
    [sessionQuery.data?.user?.UserId, sessionQuery.data?.user?.CompanyId],
  );
  const snapshotQuery = useGetPrismBootstrap({
    query: {
      queryKey: snapshotKey,
      enabled: authenticated,
      retry: false,
      staleTime: 5_000,
    },
  });
  const loginMutation = useLoginPrismUser();
  const bootstrapMutation = useBootstrapPrismAdmin();
  const logoutMutation = useLogoutPrismUser();
  const commandMutation = useExecutePrismCommand();

  useEffect(() => {
    if (authenticated && snapshotQuery.data) {
      installPrismSnapshot(snapshotQuery.data);
      setInstalledScope(scope);
    }
  }, [snapshotQuery.data, authenticated, scope]);

  useEffect(() => {
    setCurrentUserId(sessionQuery.data?.user?.UserId ?? 0);
  }, [sessionQuery.data?.user?.UserId]);

  const runCommand = useCallback(
    async (command: PrismCommandInput) => {
      const commandScope = scopeRef.current;
      const result = await commandMutation.mutateAsync({ data: command });
      if (scopeRef.current === commandScope) {
        installPrismSnapshot(result.snapshot);
        queryClient.setQueryData(snapshotKey, result.snapshot);
      }
      return result;
    },
    [commandMutation.mutateAsync, queryClient, snapshotKey],
  );

  useEffect(() => {
    setPrismCommandRunner(runCommand);
    return () => setPrismCommandRunner(null);
  }, [runCommand]);

  const login = useCallback(
    async (input: AuthLoginInput) => {
      const session = await loginMutation.mutateAsync({ data: input });
      await queryClient.cancelQueries({ queryKey: getGetPrismBootstrapQueryKey() });
      queryClient.removeQueries({ queryKey: getGetPrismBootstrapQueryKey() });
      installPrismSnapshot(emptySnapshot());
      scopeRef.current = `${session.user?.UserId ?? 0}:${session.user?.CompanyId ?? 0}`;
      queryClient.setQueryData(getGetAuthSessionQueryKey(), session);
      await queryClient.invalidateQueries({
        queryKey: getGetPrismBootstrapQueryKey(),
      });
    },
    [loginMutation.mutateAsync, queryClient],
  );

  const bootstrap = useCallback(
    async (input: AuthBootstrapInput) => {
      const session = await bootstrapMutation.mutateAsync({ data: input });
      await queryClient.cancelQueries({ queryKey: getGetPrismBootstrapQueryKey() });
      queryClient.removeQueries({ queryKey: getGetPrismBootstrapQueryKey() });
      installPrismSnapshot(emptySnapshot());
      scopeRef.current = `${session.user?.UserId ?? 0}:${session.user?.CompanyId ?? 0}`;
      queryClient.setQueryData(getGetAuthSessionQueryKey(), session);
      await queryClient.invalidateQueries({
        queryKey: getGetPrismBootstrapQueryKey(),
      });
    },
    [bootstrapMutation.mutateAsync, queryClient],
  );

  const logout = useCallback(async () => {
    await logoutMutation.mutateAsync();
    scopeRef.current = "0:0";
    queryClient.setQueryData<AuthSession>(getGetAuthSessionQueryKey(), previous =>
      previous ? { ...previous, authenticated: false, user: null } : previous,
    );
    setCurrentUserId(0);
    installPrismSnapshot(emptySnapshot());
    await queryClient.cancelQueries({ queryKey: getGetPrismBootstrapQueryKey() });
    queryClient.removeQueries({ queryKey: getGetPrismBootstrapQueryKey() });
    await queryClient.invalidateQueries({
      queryKey: getGetAuthSessionQueryKey(),
    });
  }, [logoutMutation.mutateAsync, queryClient]);

  const refresh = useCallback(async () => {
    await sessionQuery.refetch();
    if (sessionQuery.data?.authenticated) {
      await snapshotQuery.refetch();
    }
  }, [sessionQuery.refetch, sessionQuery.data?.authenticated, snapshotQuery.refetch]);

  const value = useMemo<AuthContextValue>(
    () => ({
      session: sessionQuery.data,
      user: sessionQuery.data?.user ?? null,
      authenticated,
      setupRequired: sessionQuery.data?.setupRequired ?? false,
      sessionLoading: sessionQuery.isLoading,
      dataLoading: authenticated && !snapshotQuery.isError && (snapshotQuery.isLoading || installedScope !== scope),
      sessionError: sessionQuery.isError
        ? errorMessage(sessionQuery.error)
        : null,
      dataError: snapshotQuery.isError ? errorMessage(snapshotQuery.error) : null,
      authBusy:
        loginMutation.isPending ||
        bootstrapMutation.isPending ||
        logoutMutation.isPending,
      login,
      bootstrap,
      logout,
      refresh,
    }),
    [
      sessionQuery.data,
      sessionQuery.isLoading,
      sessionQuery.isError,
      sessionQuery.error,
      authenticated,
      installedScope,
      scope,
      snapshotQuery.isLoading,
      snapshotQuery.isError,
      snapshotQuery.error,
      loginMutation.isPending,
      bootstrapMutation.isPending,
      logoutMutation.isPending,
      login,
      bootstrap,
      logout,
      refresh,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error("PrismDataProvider missing");
  return context;
}

export function useDb() {
  return useSyncExternalStore(subscribe, getSnapshot);
}

interface UiState {
  role: UserRole;
  dark: boolean;
  setDark: (dark: boolean) => void;
  dirty: boolean;
  setDirty: (dirty: boolean) => void;
  newEnquiryOpen: boolean;
  setNewEnquiryOpen: (open: boolean) => void;
  searchOpen: boolean;
  setSearchOpen: (open: boolean) => void;
}

const UiContext = createContext<UiState | null>(null);

export function UiProvider({ children }: { children: ReactNode }) {
  const auth = useAuth();
  const [dark, setDark] = useState(
    () => localStorage.getItem("prism-dark") === "1",
  );
  const [dirty, setDirty] = useState(false);
  const [newEnquiryOpen, setNewEnquiryOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const role = auth.user?.Role ?? "Marketing Executive";

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("prism-dark", dark ? "1" : "0");
  }, [dark]);
  useEffect(() => {
    const handler = (event: BeforeUnloadEvent) => {
      if (dirty) event.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  return (
    <UiContext.Provider
      value={{
        role,
        dark,
        setDark,
        dirty,
        setDirty,
        newEnquiryOpen,
        setNewEnquiryOpen,
        searchOpen,
        setSearchOpen,
      }}
    >
      {children}
    </UiContext.Provider>
  );
}

export function useUi(): UiState {
  const context = useContext(UiContext);
  if (!context) throw new Error("UiProvider missing");
  return context;
}

export const canApprove = (role: UserRole) =>
  role === "Marketing Head" || role === "Admin";
