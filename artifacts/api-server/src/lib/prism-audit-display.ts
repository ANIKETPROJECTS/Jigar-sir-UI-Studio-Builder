const fieldLabels: Record<string, string> = {
  custid: "Customer ID",
  contid: "Contact ID",
  projid: "Project ID",
  compid: "Company ID",
  companyid: "Company ID",
  enquiryid: "Enquiry ID",
  quoteid: "Quote ID",
  interactionid: "Interaction ID",
  userido: "Created by user ID",
  userid: "Updated by user ID",
  owneruserid: "Owner user ID",
  inchargeuserid: "Person in charge user ID",
  mktstatus: "Project status",
  enqno: "Enquiry number",
  quoteno: "Quote number",
  projname: "Project name",
  fullprojname: "Full project name",
  contperson: "Contact person",
  accservicetype: "Service type",
  archived: "Archived",
  active: "Active",
};

function humanizeField(field: string): string {
  const unprefixed = field.replace(/^(?:fk|pk)/i, "");
  const normalized = unprefixed.replace(/[^a-z0-9]/gi, "").toLowerCase();
  const knownLabel = fieldLabels[normalized];
  if (knownLabel) return knownLabel;

  return unprefixed
    .replace(/_/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/\bId\b/gi, "ID")
    .replace(/\bFlg\b/gi, "flag")
    .trim();
}

function scalarText(value: unknown): string {
  if (value === null || value === undefined) return "No value";
  if (typeof value === "string") return value === "" ? "Empty" : value;
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (typeof value === "number") return String(value);
  return String(value);
}

/**
 * Produces a readable field/value listing while leaving the original JSON intact.
 * Activity metadata is intentionally excluded because it describes the event,
 * not the old or new record values.
 */
export function formatAuditValueText(raw: string | null | undefined): string | null {
  if (raw === null || raw === undefined) return null;

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw) as unknown;
  } catch {
    return raw === "" ? "Empty" : raw;
  }

  if (typeof parsed !== "object" || parsed === null) return scalarText(parsed);

  const lines: string[] = [];
  const append = (value: unknown, path: string): void => {
    if (value && typeof value === "object" && !Array.isArray(value)) {
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([key]) => key !== "__activity" && key !== "changedFields");
      if (entries.length === 0) {
        if (path) lines.push(`${path}: No details`);
        return;
      }
      for (const [key, child] of entries) {
        const label = humanizeField(key);
        append(child, path ? `${path} > ${label}` : label);
      }
      return;
    }

    if (Array.isArray(value)) {
      if (value.length === 0) {
        lines.push(`${path || "Values"}: None`);
        return;
      }
      if (value.every((item) => item === null || ["string", "number", "boolean"].includes(typeof item))) {
        lines.push(`${path || "Values"}: ${value.map(scalarText).join(", ")}`);
        return;
      }
      value.forEach((item, index) => append(item, `${path || "Item"} ${index + 1}`));
      return;
    }

    if (path === "value") {
      lines.push(scalarText(value));
    } else {
      lines.push(`${path || "Value"}: ${scalarText(value)}`);
    }
  };

  append(parsed, "");
  return lines.length > 0 ? lines.join("\n") : "No values recorded";
}
