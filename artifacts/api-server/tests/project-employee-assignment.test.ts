import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canAccessProject,
  canEmployeeAccessAssignedProject,
  canManageProjectEmployeeAssignment,
} from "../src/lib/prism-employees";

test("employees can access only projects assigned to them or created by them", () => {
  assert.equal(canAccessProject(-20, false, -10, -20), true);
  assert.equal(canAccessProject(-20, false, -20, null), true);
  assert.equal(canAccessProject(-20, false, -10, -21), false);
  assert.equal(canAccessProject(-20, true, -10, -21), true);
});

test("employee accounts do not inherit access to projects they created but were not assigned", () => {
  assert.equal(canEmployeeAccessAssignedProject(-20, -20), true);
  assert.equal(canEmployeeAccessAssignedProject(-20, -21), false);
  assert.equal(canEmployeeAccessAssignedProject(-20, null), false);
});

test("admins manage only the assignments they made; employees cannot reassign projects", () => {
  assert.equal(canManageProjectEmployeeAssignment(-10, true, -10, -20), true);
  assert.equal(canManageProjectEmployeeAssignment(-11, true, -10, -20), false);
  assert.equal(canManageProjectEmployeeAssignment(-20, false, -10, -20), true);
  assert.equal(canManageProjectEmployeeAssignment(-21, false, -10, -20), false);
});
