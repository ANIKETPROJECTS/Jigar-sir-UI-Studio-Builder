import assert from "node:assert/strict";
import { test } from "node:test";
import { clientRecordStore, isNewIndependentWebClientId } from "../src/lib/prism-record-store";

test("existing client ID determines its storage, not a negative user ID", () => {
  assert.equal(clientRecordStore(-7, 42), "legacy");
  assert.equal(clientRecordStore(7, 42), "legacy");
  assert.equal(clientRecordStore(7, -2), "independent-web");
});

test("new client storage keeps the existing independent-user behavior", () => {
  assert.equal(clientRecordStore(-7, 0), "independent-web");
  assert.equal(clientRecordStore(7, 0), "legacy");
});

test("the reserved temporary client ID is treated as a new web client", () => {
  assert.equal(isNewIndependentWebClientId(0), true);
  assert.equal(isNewIndependentWebClientId(-1), true);
  assert.equal(isNewIndependentWebClientId(-2), false);
});
