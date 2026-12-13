import type { ProjectInput } from "@workspace/api-zod";
import { ApiError } from "./prism-database";

type Row = Record<string, unknown>;
const statuses = ["Discussion", "Project Approved", "Work In Progress", "Work Done", "Closed"] as const;
type Status = (typeof statuses)[number];

export function projectStatus(row: Row): Status {
  const desktop = String(row["DesktopStatus"] ?? "").trim();
  if (["Complete", "ProfInv", "Invoice", "Paid", "Closed"].includes(desktop)) {
    return desktop === "Closed" ? "Closed" : "Work Done";
  }
  const marketing = String(row["MktStatus"] ?? "").trim();
  if (statuses.includes(marketing as Status)) return marketing as Status;
  return "Project Approved";
}

export function assertProjectLock(
  input: ProjectInput,
  current: Row,
  estimates: Row[],
  roles: Row[],
): boolean {
  const status = projectStatus(current);
  const statusIndex = statuses.indexOf(status);
  const nextIndex = statuses.indexOf(input.MktStatus);
  if (statusIndex >= 1 && (nextIndex < statusIndex || nextIndex > statusIndex + 1)) {
    throw new ApiError(409, "Confirmed projects can only move forward one status at a time.");
  }
  if (statusIndex === 0 && nextIndex > 1) {
    throw new ApiError(409, "Confirm the project before starting work or booking.");
  }
  if (statusIndex === 0) return false;

  const text = (value: unknown) => String(value ?? "").trim();
  const number = (value: unknown, fallback = 0) => value == null ? fallback : Number(value);
  const contact = (value: unknown) => number(value, -1) > 0 ? number(value) : -1;
  const same =
    number(current["fkCustId"]) === input.fkCustId &&
    contact(current["fkContId"]) === contact(input.fkContId) &&
    text(current["ProjName"]) === input.ProjName.trim() &&
    text(current["ProjAlias"]) === input.ProjAlias.trim() &&
    text(current["ProjType"]) === input.ProjType.trim() &&
    number(current["DealHrs"]) === input.DealHrs &&
    number(current["DealMin"]) === input.DealMin &&
    text(current["Notes"]) === input.Notes.trim() &&
    (text(current["Active"]) || "N") === input.Active &&
    (text(current["FullProjName"]) || text(current["ProjName"])) === (input.FullProjName.trim() || input.ProjName.trim()) &&
    number(current["fkInChargeUserId"], number(current["fkUserID"])) === input.fkInChargeUserId &&
    (current["fkEnquiryId"] == null ? null : Number(current["fkEnquiryId"])) === input.fkEnquiryId &&
    (text(current["PackageFlg"]) || "N") === input.PackageFlg &&
    number(current["DiscountGiven"]) === input.DiscountGiven &&
    number(current["DiscountToAdjust"]) === input.DiscountToAdjust &&
    number(current["DiscountAdjusted"]) === input.DiscountAdjusted &&
    estimates.length === input.Estimates.length &&
    estimates.every((old, i) => {
      const next = input.Estimates[i];
      return next && text(old["AccServiceType"]) === next.AccServiceType &&
        number(old["EstHrs"]) === next.EstHrs &&
        number(old["LimitValue"]) === next.LimitValue &&
        number(old["AlertPct"]) === next.AlertPct;
    }) &&
    roles.length === input.Roles.length &&
    roles.every((old, i) => {
      const next = input.Roles[i];
      return next && text(old["RoleCode"]) === next.RoleCode &&
        text(old["PersonName"]) === next.PersonName &&
        contact(old["fkContId"]) === contact(next.fkContId);
    });
  if (!same) {
    throw new ApiError(409, statusIndex >= 3
      ? "This project is completed. Project details, estimates and roles are locked; only credits and links can be edited."
      : "This project is confirmed. Project details, estimates and roles are locked; only credits and links can be edited.");
  }
  return true;
}
