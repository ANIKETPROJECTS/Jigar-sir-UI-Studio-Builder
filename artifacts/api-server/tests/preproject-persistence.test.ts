import { strict as assert } from "node:assert";
import { test } from "node:test";
import { validateProjectPersistence } from "../src/lib/prism-preprojects";

test("discussion pre-projects cannot become desktop projects through ordinary save", () => {
  assert.doesNotThrow(() => validateProjectPersistence(true, false, "Discussion", false, null));
  assert.throws(() => validateProjectPersistence(true, false, "Project Approved", false, 12));
  assert.throws(() => validateProjectPersistence(false, true, "Project Approved", false, 12));
});

test("conversion requires an enquiry and approved status", () => {
  assert.throws(() => validateProjectPersistence(true, false, "Project Approved", true, null));
  assert.throws(() => validateProjectPersistence(false, true, "Discussion", true, 12));
  assert.doesNotThrow(() => validateProjectPersistence(false, true, "Project Approved", true, 12));
  assert.doesNotThrow(() => validateProjectPersistence(true, false, "Project Approved", true, 12));
});

test("confirmed desktop projects retain their ordinary save path", () => {
  assert.doesNotThrow(() => validateProjectPersistence(false, false, "Work Done", false, 12));
});
