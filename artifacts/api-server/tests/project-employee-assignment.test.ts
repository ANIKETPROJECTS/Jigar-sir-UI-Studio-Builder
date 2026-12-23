import { test } from "node:test";
import assert from "node:assert/strict";
import {
  canEmployeeAssignProjectToTeammate,
  canEmployeeSelfAssignProject,
  canAccessProject,
  canEmployeeAccessAssignedProject,
  canManageProjectEmployeeAssignment,
  employeeOwnsWorkspaceEnquiry,
  resolveEmployeeMenuScope,
} from "../src/lib/prism-employees";

test("own-scope record helper preserves creator and assignment checks", () => {
  assert.equal(canAccessProject(-20, false, -10, -20), true);
  assert.equal(canAccessProject(-20, false, -20, null), true);
  assert.equal(canAccessProject(-20, false, -10, -21), false);
  assert.equal(canAccessProject(-20, true, -10, -21), true);
});

test("assigned-project helper recognizes only the current assignee", () => {
  assert.equal(canEmployeeAccessAssignedProject(-20, -20), true);
  assert.equal(canEmployeeAccessAssignedProject(-20, -21), false);
  assert.equal(canEmployeeAccessAssignedProject(-20, null), false);
});

test("only the assigning or owning Management user can change an existing assignment", () => {
  assert.equal(canManageProjectEmployeeAssignment(-10, true, -10, -20), true);
  assert.equal(canManageProjectEmployeeAssignment(-11, true, -10, -20), false);
  assert.equal(canManageProjectEmployeeAssignment(-11, true, -20, -20, -11), true);
  assert.equal(canManageProjectEmployeeAssignment(-12, true, -20, -20, -11), false);
  assert.equal(canManageProjectEmployeeAssignment(-20, false, -10, -20), false);
  assert.equal(canManageProjectEmployeeAssignment(-21, false, -10, -20), false);
});

test("employees share client, contact, and project visibility but keep Workspace personal", () => {
  for (const menu of ["clients", "contacts", "projects"]) {
    assert.equal(resolveEmployeeMenuScope(false, true, menu), "all");
  }
  assert.equal(resolveEmployeeMenuScope(false, true, "workspace"), "own");
  assert.equal(resolveEmployeeMenuScope(false, false, "projects"), "own");
  assert.equal(resolveEmployeeMenuScope(true, false, "workspace"), "all");
});

test("employees may claim only an unassigned open project for themselves", () => {
  assert.equal(canEmployeeSelfAssignProject(-20, null, -20, "Discussion"), true);
  assert.equal(canEmployeeSelfAssignProject(-20, null, -20, "Project Approved"), true);
  assert.equal(canEmployeeSelfAssignProject(-20, null, -20, "Work In Progress"), true);
  assert.equal(canEmployeeSelfAssignProject(-20, null, -20, "Work Done"), false);
  assert.equal(canEmployeeSelfAssignProject(-20, null, -20, "Closed"), false);
  assert.equal(canEmployeeSelfAssignProject(-20, -21, -20, "Project Approved"), false);
  assert.equal(canEmployeeSelfAssignProject(-20, null, -21, "Discussion"), false);
});

test("employee-created projects can be assigned only to active teammates", () => {
  assert.equal(canEmployeeAssignProjectToTeammate(-10, -10, true), true);
  assert.equal(canEmployeeAssignProjectToTeammate(-10, -11, true), false);
  assert.equal(canEmployeeAssignProjectToTeammate(-10, -10, false), false);
  assert.equal(canEmployeeAssignProjectToTeammate(null, -10, true), false);
});

test("only the Workspace enquiry owner can see an employee's enquiry", () => {
  assert.equal(employeeOwnsWorkspaceEnquiry(-20, -20), true);
  assert.equal(employeeOwnsWorkspaceEnquiry(-21, -20), false);
});
