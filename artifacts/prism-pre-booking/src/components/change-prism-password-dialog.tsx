import { useEffect, useState, type FormEvent } from "react";
import { useChangePrismPassword } from "@workspace/api-client-react";
import { KeyRound, LoaderCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

type CompanyOption = { id: number; name: string };

type ChangePrismPasswordDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  companies?: CompanyOption[];
  initialLoginId?: string;
  initialCompanyId?: number;
  currentUser?: { UserLoginId: string; CompanyId: number };
  onChanged?: () => void;
};

export function ChangePrismPasswordDialog({
  open,
  onOpenChange,
  companies = [],
  initialLoginId = "",
  initialCompanyId,
  currentUser,
  onChanged,
}: ChangePrismPasswordDialogProps) {
  const mutation = useChangePrismPassword();
  const [loginId, setLoginId] = useState(initialLoginId);
  const [companyId, setCompanyId] = useState(initialCompanyId ? String(initialCompanyId) : "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState("");
  const [changed, setChanged] = useState(false);

  const accountLoginId = currentUser?.UserLoginId ?? loginId;
  const accountCompanyId = currentUser?.CompanyId ?? Number(companyId);

  useEffect(() => {
    if (!open) {
      setLoginId(initialLoginId);
      setCompanyId(initialCompanyId ? String(initialCompanyId) : "");
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setError("");
      setChanged(false);
      return;
    }
    setLoginId(currentUser?.UserLoginId ?? initialLoginId);
    setCompanyId(String(currentUser?.CompanyId ?? initialCompanyId ?? ""));
    setCurrentPassword("");
    setNewPassword("");
    setConfirmPassword("");
    setError("");
    setChanged(false);
  }, [open, currentUser?.UserLoginId, currentUser?.CompanyId, initialLoginId, initialCompanyId]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!accountLoginId.trim() || !accountCompanyId) {
      setError("Select your company and enter your PRISM login ID.");
      return;
    }
    if (newPassword.length < 12 || newPassword.length > 128) {
      setError("Use a new PRISM web password with 12 to 128 characters.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("The new passwords do not match.");
      return;
    }

    try {
      const result = await mutation.mutateAsync({
        data: {
          UserLoginId: accountLoginId.trim(),
          CompanyId: accountCompanyId,
          currentPassword,
          newPassword,
        },
      });
      if (result.changed) {
        setCurrentPassword("");
        setNewPassword("");
        setConfirmPassword("");
        setChanged(true);
        onChanged?.();
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "The password could not be changed.");
    }
  }

  const currentAccount = Boolean(currentUser);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <KeyRound className="h-4 w-4" aria-hidden />
            Change PRISM web password
          </DialogTitle>
          <DialogDescription>
            Verify your current password, then choose a new password for PRISM Pre-Booking. This does not change your desktop PRISM password.
          </DialogDescription>
        </DialogHeader>

        {changed ? (
          <div className="space-y-4">
            <p role="status" className="rounded-lg border border-emerald-600/20 bg-emerald-50 p-3 text-sm text-emerald-800">
              Your PRISM web password has been changed. Use the new password the next time you sign in.
            </p>
            <DialogFooter>
              <Button type="button" onClick={() => onOpenChange(false)} data-testid="button-password-change-done">
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          <form className="space-y-4" onSubmit={submit}>
            {!currentAccount && (
              <>
                <div className="space-y-2">
                  <Label htmlFor="change-password-company">Company</Label>
                  <select
                    id="change-password-company"
                    className="flex h-10 w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    value={companyId}
                    onChange={(event) => setCompanyId(event.target.value)}
                    required
                    data-testid="select-change-password-company"
                  >
                    <option value="">Select a company</option>
                    {companies.map((company) => (
                      <option key={company.id} value={company.id}>{company.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="change-password-login">PRISM login ID</Label>
                  <Input
                    id="change-password-login"
                    autoComplete="username"
                    maxLength={20}
                    value={loginId}
                    onChange={(event) => setLoginId(event.target.value)}
                    required
                    data-testid="input-change-password-login"
                  />
                </div>
              </>
            )}

            <div className="space-y-2">
              <Label htmlFor="change-password-current">Current PRISM web password</Label>
              <Input
                id="change-password-current"
                type="password"
                autoComplete="current-password"
                maxLength={256}
                value={currentPassword}
                onChange={(event) => setCurrentPassword(event.target.value)}
                required
                data-testid="input-change-password-current"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="change-password-new">New PRISM web password</Label>
              <Input
                id="change-password-new"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                required
                data-testid="input-change-password-new"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="change-password-confirm">Confirm new password</Label>
              <Input
                id="change-password-confirm"
                type="password"
                autoComplete="new-password"
                minLength={12}
                maxLength={128}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
                data-testid="input-change-password-confirm"
              />
            </div>

            {error && (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive" data-testid="text-change-password-error">
                {error}
              </p>
            )}
            <DialogFooter className="gap-2">
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)} data-testid="button-change-password-cancel">
                Cancel
              </Button>
              <Button type="submit" disabled={mutation.isPending} className="gap-2" data-testid="button-change-password-submit">
                {mutation.isPending && <LoaderCircle className="h-4 w-4 animate-spin" aria-hidden />}
                Change password
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}
