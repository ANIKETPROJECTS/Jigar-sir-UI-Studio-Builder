import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canUserSelfAssignProject,
  canAccessProject,
  canManageProjectAssignment,
} from "../src/lib/prism-employees";

test("project access follows creator or assigned login account", () => {
  assert.equal(canAccessProject(20, 10, 20), true);
  assert.equal(canAccessProject(20, 20, null), true);
  assert.equal(canAccessProject(20, 10, 21), false);
});

test("assignment can be managed by its assigner or assigned account", () => {
  assert.equal(canManageProjectAssignment(10, 10, 20), true);
  assert.equal(canManageProjectAssignment(21, 10, 20), false);
  assert.equal(canManageProjectAssignment(20, 10, 20), true);
});

test("any login account may self-claim an unassigned open project", () => {
  assert.equal(canUserSelfAssignProject(20, null, 20, "Discussion"), true);
  assert.equal(canUserSelfAssignProject(20, null, 20, "Project Approved"), true);
  assert.equal(canUserSelfAssignProject(20, null, 20, "Work In Progress"), true);
  assert.equal(canUserSelfAssignProject(20, null, 20, "Work Done"), false);
  assert.equal(canUserSelfAssignProject(20, null, 20, "Closed"), false);
  assert.equal(canUserSelfAssignProject(20, 21, 20, "Project Approved"), false);
  assert.equal(canUserSelfAssignProject(20, null, 21, "Discussion"), false);
});
