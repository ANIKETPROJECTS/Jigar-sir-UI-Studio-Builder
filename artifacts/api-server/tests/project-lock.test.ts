import { test } from "node:test";
import assert from "node:assert/strict";
import type { ProjectInput } from "@workspace/api-zod";
import { assertProjectLock, projectStatus } from "../src/lib/prism-project-lock";

const original: ProjectInput = {
  ProjId: 42, fkCustId: 10, fkContId: -1, ProjName: "Film",
  ProjAlias: "Film", ProjType: "Movie", DealHrs: 0, DealMin: 0,
  Notes: "", Active: "Y", FullProjName: "Film",
  MktStatus: "Project Approved", fkInChargeUserId: 7,
  fkEnquiryId: null, PackageFlg: "N", DiscountGiven: 0,
  DiscountToAdjust: 0, DiscountAdjusted: 0, Credits: "",
  Estimates: [{ AccServiceType: "Mix", EstHrs: 3, LimitValue: 100, AlertPct: 80 }],
  Roles: [{ RoleCode: "Director", PersonName: "Person", fkContId: -1 }],
  Links: [],
};
const row = {
  ...original, fkContId: null, DesktopStatus: "WIP", fkUserID: 7,
};
const estimates = [{ AccServiceType: "Mix", EstHrs: 3, LimitValue: 100, AlertPct: 80 }];
const roles = [{ RoleCode: "Director", PersonName: "Person", fkContId: null }];

test("confirmed projects allow credits and links, but lock project details", () => {
  const credits = { ...original, Credits: "New credit", Links: [{ LinkType: "Other" as const, Url: "https://example.com", Notes: "" }] };
  assert.equal(assertProjectLock(credits, row, estimates, roles), true);
  assert.throws(() => assertProjectLock({ ...original, ProjName: "Changed" }, row, estimates, roles), /confirmed.*locked/i);
  assert.throws(() => assertProjectLock({ ...original, Estimates: [] }, row, estimates, roles), /confirmed.*locked/i);
  assert.throws(() => assertProjectLock({ ...original, Roles: [] }, row, estimates, roles), /confirmed.*locked/i);
});

test("status only progresses one step and cannot undo confirmation", () => {
  assert.equal(assertProjectLock({ ...original, MktStatus: "Work In Progress" }, row, estimates, roles), true);
  assert.throws(() => assertProjectLock({ ...original, MktStatus: "Discussion" }, row, estimates, roles), /forward one status/i);
  assert.throws(() => assertProjectLock({ ...original, MktStatus: "Work Done" }, row, estimates, roles), /forward one status/i);
  const discussion = { ...row, MktStatus: "Discussion" };
  assert.equal(assertProjectLock({ ...original, ProjName: "Before confirmation" }, discussion, estimates, roles), false);
  assert.throws(() => assertProjectLock({ ...original, MktStatus: "Work In Progress" }, discussion, estimates, roles), /confirm/i);
});

test("desktop completion overrides stale marketing status", () => {
  const completed = { ...row, DesktopStatus: "Complete" };
  assert.equal(projectStatus(completed), "Work Done");
  assert.equal(assertProjectLock({ ...original, MktStatus: "Work Done", Credits: "Updated" }, completed, estimates, roles), true);
  assert.throws(() => assertProjectLock({ ...original, MktStatus: "Work Done", Notes: "Changed" }, completed, estimates, roles), /completed.*locked/i);
});

test("legacy projects without marketing rows use their displayed defaults", () => {
  const legacy = { ...row, MktStatus: null, FullProjName: null, fkInChargeUserId: null, PackageFlg: null, DiscountGiven: null, DiscountToAdjust: null, DiscountAdjusted: null };
  assert.equal(assertProjectLock(original, legacy, estimates, roles), true);
});
