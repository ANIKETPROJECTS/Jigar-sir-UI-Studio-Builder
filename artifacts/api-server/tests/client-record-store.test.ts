import assert from "node:assert/strict";
import { test } from "node:test";
import { clientRecordStore } from "../src/lib/prism-record-store";

test("all client records use the existing Prism tables regardless of IDs or user", () => {
  assert.equal(clientRecordStore(-7, 42), "legacy");
  assert.equal(clientRecordStore(7, 42), "legacy");
  assert.equal(clientRecordStore(7, -2), "legacy");
  assert.equal(clientRecordStore(-7, 0), "legacy");
  assert.equal(clientRecordStore(7, 0), "legacy");
});
