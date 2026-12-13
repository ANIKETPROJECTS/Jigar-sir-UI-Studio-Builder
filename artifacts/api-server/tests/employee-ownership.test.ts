import { test } from "node:test";
import assert from "node:assert/strict";
import { assertEmployeeOwner } from "../src/lib/prism-employees";

test("employee profiles can only be managed by their creating administrator", () => {
  assert.doesNotThrow(() => assertEmployeeOwner(-11, -11));
  assert.throws(() => assertEmployeeOwner(-11, -12), /only manage employees you created/i);
  assert.throws(() => assertEmployeeOwner(1, -1), /only manage employees you created/i);
});
