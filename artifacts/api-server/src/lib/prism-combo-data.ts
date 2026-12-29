import { createHash } from "node:crypto";

export type EditableLookupPurpose = "ContType" | "ProjType" | "RoleCode" | "AccServiceType";

export function legacyComboPurpose(companyId: number, purpose: EditableLookupPurpose): string {
  if (!Number.isSafeInteger(companyId) || companyId <= 0) {
    throw new Error("A valid company ID is required for PRISM lookup values.");
  }
  const scopedPurpose = `PRB_${companyId}_${purpose}`;
  if (scopedPurpose.length > 50) {
    throw new Error("The company-scoped lookup purpose exceeds the legacy VCComboData limit.");
  }
  return scopedPurpose;
}

export function normalizeLegacyComboLabel(value: string): string {
  const label = value.trim();
  if (!label) throw new Error("Enter a lookup value.");
  if (label.length > 50) throw new Error("Lookup values can be at most 50 characters.");
  return label;
}

export function legacyComboCode(label: string, collisionAttempt = 0): string {
  const normalized = label.trim().toUpperCase();
  const material = collisionAttempt === 0 ? normalized : `${normalized}\u0000${collisionAttempt}`;
  return createHash("sha1").update(material, "utf16le").digest("hex").slice(0, 10).toUpperCase();
}
