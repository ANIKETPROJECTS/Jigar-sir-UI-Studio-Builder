import { useEffect, useState, type ReactNode } from "react";
import { LoaderCircle, LockKeyhole, RefreshCw, ShieldCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/mock/store";
import { ChangePrismPasswordDialog } from "@/components/change-prism-password-dialog";

function CenterPanel({
  children,
  title,
}: {
  children: ReactNode;
  title: string;
}) {
  return (
    <main className="flex min-h-screen items-center justify-center bg-background px-5 py-10">
      <section className="w-full max-w-md rounded-2xl border bg-card p-7 shadow-sm">
        <div className="mb-6 flex items-center gap-3">
          <div className="grid h-10 w-10 place-items-center rounded-xl bg-primary text-primary-foreground">
            <ShieldCheck className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              PRISM Pre-Booking
            </p>
            <h1 className="text-lg font-bold">{title}</h1>
          </div>
        </div>
        {children}
      </section>
    </main>
  );
}

function BusyPanel({ label }: { label: string }) {
  return (
    <CenterPanel title={label}>
      <div className="flex items-center gap-3 text-sm text-muted-foreground">
        <LoaderCircle className="h-4 w-4 animate-spin" />
        Connecting to the PRISM database…
      </div>
    </CenterPanel>
  );
}

function SignInPanel() {
  const auth = useAuth();
  const [userLoginId, setUserLoginId] = useState("");
  const [password, setPassword] = useState("");
  const [bootstrapToken, setBootstrapToken] = useState("");
  const [companyId, setCompanyId] = useState("");
  const [error, setError] = useState("");
  const [changePasswordOpen, setChangePasswordOpen] = useState(false);
  const setup = auth.setupRequired;
  const companies = auth.session?.companies ?? [];

  useEffect(() => {
    if (companies.length === 1) setCompanyId(String(companies[0]!.id));
  }, [companies.length, companies[0]?.id]);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    try {
      if (setup) {
        await auth.bootstrap({ UserLoginId: userLoginId, password, bootstrapToken, CompanyId: Number(companyId) });
      } else {
        await auth.login({ UserLoginId: userLoginId, password, CompanyId: Number(companyId) });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Sign-in failed.");
    }
  }

  return (
    <CenterPanel title={setup ? "Set up a Management account" : "Sign in"}>
      <p className="mb-5 text-sm leading-6 text-muted-foreground">
        {setup
          ? "Create the PRISM web password for an active Management account (Admin). This does not change the legacy Prism password."
          : "Use your PRISM web account to open the workspace."}
      </p>
      <form className="space-y-4" onSubmit={submit}>
        <div className="space-y-2">
          <Label htmlFor="prism-company">Company</Label>
          <select
            id="prism-company"
            className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
            value={companyId}
            onChange={(event) => setCompanyId(event.target.value)}
            required
          >
            <option value="">Select a company</option>
            {companies.map(company => <option key={company.id} value={company.id}>{company.name}</option>)}
          </select>
          {companies.length === 0 && <p className="text-xs text-muted-foreground">No companies are available.</p>}
        </div>
        {setup && (
          <div className="space-y-2">
            <Label htmlFor="bootstrap-token">Initial Management setup token</Label>
            <Input
              id="bootstrap-token"
              type="password"
              autoComplete="off"
              value={bootstrapToken}
              onChange={(event) => setBootstrapToken(event.target.value)}
              minLength={32}
              required
            />
            <p className="text-xs leading-5 text-muted-foreground">
              This token must match the PRISM web bootstrap secret configured for the API server.
            </p>
          </div>
        )}
        <div className="space-y-2">
          <Label htmlFor="prism-login">Prism login ID</Label>
          <Input
            id="prism-login"
            autoComplete="username"
            maxLength={setup ? 20 : 80}
            value={userLoginId}
            onChange={(event) => setUserLoginId(event.target.value)}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="prism-password">PRISM web password</Label>
          <Input
            id="prism-password"
            type="password"
            autoComplete={setup ? "new-password" : "current-password"}
            minLength={12}
            maxLength={setup ? 128 : 256}
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            required
          />
        </div>
        {error && (
          <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
            {error}
          </p>
        )}
        <Button className="w-full gap-2" type="submit" disabled={auth.authBusy}>
          {auth.authBusy ? (
            <LoaderCircle className="h-4 w-4 animate-spin" />
          ) : (
            <LockKeyhole className="h-4 w-4" />
          )}
          {setup ? "Create Management account" : "Sign in"}
        </Button>
        {!setup && (
          <Button
            className="w-full"
            type="button"
            variant="link"
            onClick={() => setChangePasswordOpen(true)}
            data-testid="button-open-login-password-change"
          >
            Change PRISM web password
          </Button>
        )}
      </form>
      {!setup && (
        <ChangePrismPasswordDialog
          open={changePasswordOpen}
          onOpenChange={setChangePasswordOpen}
          companies={companies}
          initialLoginId={userLoginId}
          initialCompanyId={companyId ? Number(companyId) : undefined}
          onChanged={() => setPassword("")}
        />
      )}
    </CenterPanel>
  );
}

export function AuthGate({ children }: { children: ReactNode }) {
  const auth = useAuth();
  if (auth.sessionLoading) return <BusyPanel label="Loading PRISM" />;

  if (auth.sessionError) {
    return (
      <CenterPanel title="PRISM database setup required">
        <p className="text-sm leading-6 text-muted-foreground">
          The web tables or their access permissions are not ready yet. A database administrator must run the reviewed PRB_ schema and permission scripts in the Prism database before sign-in can continue.
        </p>
        <p role="alert" className="mt-4 rounded-lg border bg-muted p-3 text-xs leading-5 text-muted-foreground">
          {auth.sessionError}
        </p>
        <Button
          className="mt-5 w-full gap-2"
          variant="outline"
          onClick={() => void auth.refresh()}
        >
          <RefreshCw className="h-4 w-4" />
          Check database setup again
        </Button>
      </CenterPanel>
    );
  }

  if (!auth.authenticated) return <SignInPanel />;
  if (auth.dataLoading) return <BusyPanel label="Loading your workspace" />;
  if (auth.dataError) {
    return (
      <CenterPanel title="Workspace data is unavailable">
        <p className="text-sm leading-6 text-muted-foreground">
          PRISM could not load the records allowed for this account. No local sample data is being shown.
        </p>
        <p role="alert" className="mt-4 rounded-lg border bg-muted p-3 text-xs leading-5 text-muted-foreground">
          {auth.dataError}
        </p>
        <Button
          className="mt-5 w-full gap-2"
          variant="outline"
          onClick={() => void auth.refresh()}
        >
          <RefreshCw className="h-4 w-4" />
          Retry database connection
        </Button>
      </CenterPanel>
    );
  }
  return children;
}
