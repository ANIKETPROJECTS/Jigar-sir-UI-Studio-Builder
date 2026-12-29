import { test } from "node:test";
import assert from "node:assert/strict";
import { validateProjectPersistence } from "../src/lib/prism-project-lifecycle";

test("new projects start in Discussion unless created through enquiry conversion", () => {
  assert.doesNotThrow(() => validateProjectPersistence(true, null, "Discussion", false, null));
  assert.throws(() => validateProjectPersistence(true, null, "Project Approved", false, null));
});

test("conversion requires an enquiry and the approved status", () => {
  assert.throws(() => validateProjectPersistence(true, null, "Project Approved", true, null));
  assert.throws(() => validateProjectPersistence(true, null, "Discussion", true, 12));
  assert.doesNotThrow(() => validateProjectPersistence(true, null, "Project Approved", true, 12));
});

test("a Discussion project can only be confirmed through its enquiry", () => {
  assert.throws(() => validateProjectPersistence(false, "Discussion", "Project Approved", false, 12));
  assert.doesNotThrow(() => validateProjectPersistence(false, "Discussion", "Discussion", false, 12));
  assert.doesNotThrow(() => validateProjectPersistence(false, "Discussion", "Project Approved", true, 12));
});

test("confirmed projects retain their ordinary save path", () => {
  assert.doesNotThrow(() => validateProjectPersistence(false, "Project Approved", "Project Approved", false, 12));
});
