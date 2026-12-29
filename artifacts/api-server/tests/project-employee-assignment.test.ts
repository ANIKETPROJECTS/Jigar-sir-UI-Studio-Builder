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

test("project access follows creator and assignment, not AdminFlg", () => {
  assert.equal(canAccessProject(-20, -10, -20), true);
  assert.equal(canAccessProject(-20, -20, null), true);
  assert.equal(canAccessProject(-20, -10, -21), false);
});

test("assigned-project helper recognizes only the current assignee", () => {
  assert.equal(canEmployeeAccessAssignedProject(-20, -20), true);
  assert.equal(canEmployeeAccessAssignedProject(-20, -21), false);
  assert.equal(canEmployeeAccessAssignedProject(-20, null), false);
});

test("assignment management follows the assigner or employee-profile owner", () => {
  assert.equal(canManageProjectEmployeeAssignment(-10, -10, -20), true);
  assert.equal(canManageProjectEmployeeAssignment(-11, -10, -20), false);
  assert.equal(canManageProjectEmployeeAssignment(-11, -20, -20, -11), true);
  assert.equal(canManageProjectEmployeeAssignment(-12, -20, -20, -11), false);
  assert.equal(canManageProjectEmployeeAssignment(-20, -10, -20), true);
});

test("employee type and AdminFlg do not grant section scope", () => {
  for (const menu of ["clients", "contacts", "projects", "workspace"]) {
    assert.equal(resolveEmployeeMenuScope(false, true, menu), "own");
  }
  assert.equal(resolveEmployeeMenuScope(false, true, "workspace"), "own");
  assert.equal(resolveEmployeeMenuScope(false, false, "projects"), "own");
  assert.equal(resolveEmployeeMenuScope(true, false, "workspace"), "own");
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
