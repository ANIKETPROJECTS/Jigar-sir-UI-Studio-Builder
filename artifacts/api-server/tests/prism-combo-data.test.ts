import assert from "node:assert/strict";
import { test } from "node:test";
import {
  legacyComboCode,
  legacyComboPurpose,
  normalizeLegacyComboLabel,
} from "../src/lib/prism-combo-data";

test("legacy combo purposes include both company and lookup category within the existing field limit", () => {
  const purposeA = legacyComboPurpose(1, "ProjType");
  const purposeB = legacyComboPurpose(2, "ProjType");
  assert.equal(purposeA, "PRB_1_ProjType");
  assert.notEqual(purposeA, purposeB);
  assert.ok(legacyComboPurpose(Number.MAX_SAFE_INTEGER, "AccServiceType").length <= 50);
});

test("legacy combo codes are deterministic ten-character uppercase hex values", () => {
  const first = legacyComboCode(" Sound & Music ");
  assert.equal(first, legacyComboCode("SOUND & MUSIC"));
  assert.match(first, /^[A-F0-9]{10}$/);
  assert.notEqual(first, legacyComboCode("Sound & Music", 1));
});

test("legacy combo labels are trimmed and constrained to the existing fifty-character field", () => {
  assert.equal(normalizeLegacyComboLabel("  Producer  "), "Producer");
  assert.equal(normalizeLegacyComboLabel("x".repeat(50)), "x".repeat(50));
  assert.throws(() => normalizeLegacyComboLabel("x".repeat(51)), /50 characters/);
  assert.throws(() => normalizeLegacyComboLabel("   "), /Enter a lookup value/);
});
