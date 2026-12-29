import assert from "node:assert/strict";
import { test } from "node:test";
import { formatAuditValueText } from "../src/lib/prism-audit-display";

test("formats audit fields as readable labels and values without activity metadata", () => {
  const formatted = formatAuditValueText(JSON.stringify({
    fkCustId: 41,
    Stage: "Contacted",
    Contact: { fkContId: 12, ContPerson: "Asha" },
    __activity: { summary: "Updated an enquiry", recordLabel: "ENQ-1" },
  }));

  assert.equal(
    formatted,
    "Customer ID: 41\nStage: Contacted\nContact > Contact ID: 12\nContact > Contact person: Asha",
  );
});

test("formats arrays, empty values, null values, and legacy plain strings", () => {
  assert.equal(
    formatAuditValueText(JSON.stringify({ Links: ["site", "portfolio"], Notes: "", Removed: null })),
    "Links: site, portfolio\nNotes: Empty\nRemoved: No value",
  );
  assert.equal(formatAuditValueText(null), null);
  assert.equal(formatAuditValueText("older unstructured value"), "older unstructured value");
});

test("keeps nested quote details readable", () => {
  assert.equal(
    formatAuditValueText(JSON.stringify({
      Details: [{ AccServiceType: "Editing", Amount: 12500 }],
      __activity: { entityType: "quotes" },
    })),
    "Details 1 > Service type: Editing\nDetails 1 > Amount: 12500",
  );
});
