import { Router, type IRouter, type Response } from "express";
import sql from "mssql";
import { ArchivePrismEmployeeBody, SavePrismUserBody, type ManagedWebUser } from "@workspace/api-zod";
import { getSessionUser, hashWebPassword, setNoStore } from "../lib/prism-auth";
import { ApiError, insertPrbAudit, requirePrismPool } from "../lib/prism-database";
import { getPrismMenuScope } from "../lib/prism-repository";
import { loadCurrentWebUser, webUserManagementInstalled } from "../lib/prism-web-users";
import { logger } from "../lib/logger";
import { assertActionRight } from "../lib/prism-action-rights";
import { assertEmployeeOwner, employeeStorageInstalled } from "../lib/prism-employees";
import { companyIsolationInstalled } from "../lib/prism-company";

const router: IRouter = Router();
const allowedSections = ["workspace", "enquiries", "quotes", "clients", "contacts", "projects", "users"];

async function authorize(request: Parameters<typeof getSessionUser>[0]) {
  const session = getSessionUser(request);
  if (!session) throw new ApiError(401, "Sign in to manage users.");
  if (!(await webUserManagementInstalled())) throw new ApiError(503, "User management database setup has not been installed.");
  const user = await loadCurrentWebUser(session.UserId, session.CompanyId);
  if (!user || user.AdminFlg !== "Y" || !(await getPrismMenuScope(user, "users"))) throw new ApiError(403, "You do not have permission to manage users.");
  return user;
}

function fail(response: Response, error: unknown) {
  if (error instanceof ApiError) { response.status(error.status).json({ error: error.message }); return; }
  logger.error({ error }, "Web user management failed");
  response.status(500).json({ error: "The user management request failed." });
}

async function listUsers(actorId: number, companyId: number): Promise<ManagedWebUser[]> {
  const pool = requirePrismPool();
  const companiesReady = await companyIsolationInstalled();
  const employeesReady = await employeeStorageInstalled();
  const installed = await pool.request().query<{ ready: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_ActionRights', N'U') IS NOT NULL THEN 1 ELSE 0 END AS ready
  `);
  const result = await pool.request().input("actorId", sql.BigInt, actorId).input("companyId", sql.BigInt, companyId).query<{
    WebUserId: number; LoginId: string; DisplayName: string; AdminFlg: string;
    MarketingFlg: string; ActiveFlg: string; MenuCode: string | null;
    EmployeeId: number | null; ContactNumber: string | null; ArchivedFlg: string | null;
  }>(employeesReady ? `
    SELECT u.WebUserId, u.LoginId, u.DisplayName, u.AdminFlg, u.MarketingFlg, u.ActiveFlg, r.MenuCode,
           employee.EmployeeId, employee.ContactNumber, employee.ArchivedFlg
    FROM mkt.PRB_WebUser AS u
    LEFT JOIN mkt.Employee AS employee ON employee.WebUserId = u.WebUserId
    LEFT JOIN mkt.PRB_UserRights AS r ON r.fkRightsUserId = u.WebUserId
      AND r.ClientCode = N'DEFAULT' AND r.AllowFlg = 'Y'
    WHERE (employee.EmployeeId IS NULL OR employee.OwnerAdminUserId = @actorId)
      ${companiesReady ? "AND EXISTS (SELECT 1 FROM mkt.PRB_CompanyMembership AS membership WHERE membership.fkWebUserId=u.WebUserId AND membership.fkCompanyId=@companyId)" : ""}
    ORDER BY u.DisplayName, u.WebUserId, r.MenuCode
  ` : `
    SELECT u.WebUserId, u.LoginId, u.DisplayName, u.AdminFlg, u.MarketingFlg, u.ActiveFlg, r.MenuCode,
           CAST(NULL AS bigint) AS EmployeeId, CAST(NULL AS nvarchar(30)) AS ContactNumber, CAST(NULL AS char(1)) AS ArchivedFlg
    FROM mkt.PRB_WebUser AS u
    LEFT JOIN mkt.PRB_UserRights AS r ON r.fkRightsUserId = u.WebUserId
      AND r.ClientCode = N'DEFAULT' AND r.AllowFlg = 'Y'
    ${companiesReady ? "WHERE EXISTS (SELECT 1 FROM mkt.PRB_CompanyMembership AS membership WHERE membership.fkWebUserId=u.WebUserId AND membership.fkCompanyId=@companyId)" : ""}
    ORDER BY u.DisplayName, u.WebUserId, r.MenuCode
  `);
  const users = new Map<number, ManagedWebUser>();
  for (const row of result.recordset) {
    const id = Number(row.WebUserId);
    if (!users.has(id)) users.set(id, {
      id, loginId: row.LoginId, name: row.DisplayName, admin: row.AdminFlg === "Y",
      marketing: row.MarketingFlg === "Y", active: row.ActiveFlg === "Y", sections: [],
      ...(row.EmployeeId != null ? { employeeId: Number(row.EmployeeId), contactNumber: row.ContactNumber ?? "", employeeArchived: row.ArchivedFlg === "Y" } : {}),
    });
    if (row.MenuCode && allowedSections.includes(row.MenuCode)) users.get(id)!.sections.push(row.MenuCode);
  }
  if (installed.recordset[0]?.ready === 1) {
    for (const user of users.values()) user.permissions = [];
    const rights = await pool.request().query<{ fkRightsUserId: number; MenuCode: string; ActionCode: string; AllowFlg: string }>(`
      SELECT fkRightsUserId, MenuCode, ActionCode, AllowFlg FROM mkt.PRB_ActionRights
      WHERE ClientCode = N'DEFAULT'
    `);
    for (const row of rights.recordset) {
      if (row.AllowFlg === "Y") {
        users.get(Number(row.fkRightsUserId))?.permissions?.push(`${row.MenuCode}:${row.ActionCode}`);
      }
    }
    for (const user of users.values()) {
      if (!user.admin) continue;
      for (const section of user.sections) {
        if (section === "workspace" || section === "users") continue;
        user.permissions?.push(`${section}:delete`);
      }
    }
  }
  return [...users.values()];
}

router.get("/prism/users", async (request, response) => {
  setNoStore(response);
  try { const actor = await authorize(request); response.json(await listUsers(actor.UserId, actor.CompanyId!)); }
  catch (error) { fail(response, error); }
});

router.post("/prism/users", async (request, response) => {
  setNoStore(response);
  let tx: sql.Transaction | null = null;
  try {
    const actor = await authorize(request);
    const companiesReady = await companyIsolationInstalled();
    const parsed = SavePrismUserBody.safeParse(request.body);
    if (!parsed.success) throw new ApiError(400, "Invalid user details.");
    const input = parsed.data;
    await assertActionRight(actor, "users", input.id === 0 ? "create" : "edit");
    const employeesReady = await employeeStorageInstalled();
    if (input.id === 0 && !input.admin && !employeesReady) {
      throw new ApiError(503, "A database administrator must run migration 006_prb_employee.sql before creating employees.");
    }
    if (input.id === 0 && input.admin === input.marketing) {
      throw new ApiError(400, "Choose either Management (Admin) or Employee for the new account.");
    }
    const installed = await requirePrismPool().request().query<{ ready: number }>(`
      SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_ActionRights', N'U') IS NOT NULL THEN 1 ELSE 0 END AS ready
    `);
    if (installed.recordset[0]?.ready !== 1 && input.permissions !== undefined) {
      throw new ApiError(503, "The detailed permissions migration must be installed before setting action permissions.");
    }
    const loginId = input.loginId.trim(), name = input.name.trim();
    if (!loginId || !name) throw new ApiError(400, "A login ID and name are required.");
    if (input.id === 0 && !input.password) throw new ApiError(400, "A password is required for a new account.");
    const sections = [...new Set(input.sections)];
    if (sections.some(section => !allowedSections.includes(section))) throw new ApiError(400, "An unknown section was selected.");
    if (!input.admin && sections.includes("users")) throw new ApiError(400, "Only Management users (Admin) can manage user accounts.");
    if ((sections.includes("enquiries") || sections.includes("quotes")) && !sections.includes("workspace"))
      throw new ApiError(400, "Enquiries and Quotes require Workspace access.");
    const permissions = [...new Set(input.permissions ?? [])];
    if (installed.recordset[0]?.ready === 1 && input.permissions === undefined)
      throw new ApiError(400, "Action permissions are required.");
    const validPermissions = new Set(allowedSections.flatMap(section => ["create", "edit", "delete"].filter(action => !((section === "workspace" || section === "users") && action === "delete")).map(action => `${section}:${action}`)));
    if (permissions.some(permission => !validPermissions.has(permission) || !sections.includes(permission.split(":")[0]!)))
      throw new ApiError(400, "An action permission is invalid or its section is not selected.");
    if (installed.recordset[0]?.ready === 1) {
      if (sections.includes("contacts") && !sections.includes("clients"))
        throw new ApiError(400, "Contacts access requires Clients view access.");
      if ((sections.includes("projects") || sections.includes("workspace")) &&
          (!sections.includes("clients") || !sections.includes("contacts")))
        throw new ApiError(400, "Projects and Workspace access require Clients and Contacts view access.");
      if ((permissions.includes("contacts:create") || permissions.includes("contacts:edit")) &&
          !permissions.includes("clients:edit"))
        throw new ApiError(400, "Creating or editing contacts requires Clients edit access.");
    }
    const pool = requirePrismPool();
    tx = new sql.Transaction(pool);
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const t = tx;
    const existing = await t.request().input("id", sql.BigInt, input.id).query<{
      WebUserId: number; LoginId: string; DisplayName: string; AdminFlg: string;
      MarketingFlg: string; ActiveFlg: string;
    }>(
      "SELECT WebUserId, LoginId, DisplayName, AdminFlg, MarketingFlg, ActiveFlg FROM mkt.PRB_WebUser WITH (UPDLOCK, HOLDLOCK) WHERE WebUserId = @id",
    );
    if (input.id !== 0 && !existing.recordset[0]) throw new ApiError(404, "The user no longer exists.");
    if (input.id !== 0 && companiesReady) {
      const membership = await t.request().input("id", sql.BigInt, input.id)
        .input("companyId", sql.BigInt, actor.CompanyId)
        .query("SELECT 1 FROM mkt.PRB_CompanyMembership WHERE fkWebUserId=@id AND fkCompanyId=@companyId");
      if (!membership.recordset.length) throw new ApiError(404, "The user no longer exists.");
    }
    const oldUser = existing.recordset[0];
    if (oldUser?.AdminFlg === "Y" && input.id !== actor.UserId) {
      throw new ApiError(403, "A Management user cannot modify another Management user's account.");
    }
    const employee = input.id !== 0 && employeesReady
      ? (await t.request().input("id", sql.BigInt, input.id).query<{
          EmployeeId: number; OwnerAdminUserId: number; ContactNumber: string; ArchivedFlg: string;
        }>(`
          SELECT EmployeeId, OwnerAdminUserId, ContactNumber, ArchivedFlg
          FROM mkt.Employee WITH (UPDLOCK, HOLDLOCK) WHERE WebUserId = @id
        `)).recordset[0]
      : undefined;
    if (employee) assertEmployeeOwner(Number(employee.OwnerAdminUserId), actor.UserId);
    if (employee?.ArchivedFlg === "Y") {
      throw new ApiError(409, "Restore this employee from Archive before editing.");
    }
    if (employee && (input.admin || !input.marketing)) {
      throw new ApiError(400, "Employee accounts cannot be changed into Management accounts (Admin).");
    }
    if (input.id !== 0 && oldUser && !employee &&
        (input.admin !== (oldUser.AdminFlg === "Y") ||
         input.marketing !== (oldUser.MarketingFlg === "Y"))) {
      throw new ApiError(400, "Existing account roles cannot be converted to employee accounts.");
    }
    const isEmployee = Boolean(employee || (input.id === 0 && !input.admin));
    const contactNumber = input.contactNumber?.trim() ?? "";
    if (isEmployee && (!contactNumber || contactNumber.length > 30)) {
      throw new ApiError(400, "Employee contact number is required (up to 30 characters).");
    }
    const oldSections = oldUser
      ? (await t.request().input("id", sql.BigInt, input.id).query<{ MenuCode: string }>(`
          SELECT MenuCode FROM mkt.PRB_UserRights
          WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND AllowFlg='Y'
        `)).recordset.map(row => row.MenuCode)
      : [];
    const oldPermissions = oldUser && installed.recordset[0]?.ready === 1
      ? (await t.request().input("id", sql.BigInt, input.id).query<{ MenuCode: string; ActionCode: string }>(`
          SELECT MenuCode, ActionCode FROM mkt.PRB_ActionRights
          WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND AllowFlg='Y'
        `)).recordset.map(row => `${row.MenuCode}:${row.ActionCode}`)
      : [];
    const duplicate = await t.request().input("login", sql.NVarChar(80), loginId).input("id", sql.BigInt, input.id)
      .query("SELECT WebUserId FROM mkt.PRB_WebUser WHERE LoginId = @login AND WebUserId <> @id");
    if (duplicate.recordset.length) throw new ApiError(409, "That login ID is already in use.");
    if (input.id === actor.UserId && (!input.active || !input.admin || !sections.includes("users")))
      throw new ApiError(400, "You cannot remove your own Management access (Admin).");
    if (input.id === actor.UserId && installed.recordset[0]?.ready === 1 && !permissions.includes("users:edit"))
      throw new ApiError(400, "You cannot remove your own user-management edit permission.");
    let id = input.id;
    if (id === 0) {
      const counter = await t.request().query<{ LastId: number }>(
        "UPDATE mkt.PRB_IdCounter WITH (UPDLOCK, ROWLOCK) SET LastId = LastId + 1, ModifiedAt = SYSUTCDATETIME() OUTPUT INSERTED.LastId WHERE CounterName = N'WebUser'",
      );
      if (!counter.recordset[0]) throw new ApiError(503, "The web user counter is missing.");
      id = -Number(counter.recordset[0].LastId);
    }
    const r = t.request().input("id", sql.BigInt, id).input("login", sql.NVarChar(80), loginId)
      .input("name", sql.NVarChar(200), name).input("admin", sql.Char(1), input.admin ? "Y" : "N")
      .input("marketing", sql.Char(1), input.marketing ? "Y" : "N").input("active", sql.Char(1), input.active ? "Y" : "N");
    await r.query(input.id === 0 ? `
      INSERT INTO mkt.PRB_WebUser (WebUserId, LoginId, DisplayName, AdminFlg, MarketingFlg, ActiveFlg, CreatedAt, ModifiedAt)
      VALUES (@id, @login, @name, @admin, @marketing, @active, SYSUTCDATETIME(), SYSUTCDATETIME())
    ` : `
      UPDATE mkt.PRB_WebUser SET LoginId=@login, DisplayName=@name, AdminFlg=@admin,
        MarketingFlg=@marketing, ActiveFlg=@active, ModifiedAt=SYSUTCDATETIME() WHERE WebUserId=@id
    `);
    if (input.id === 0 && companiesReady) {
      await t.request().input("id", sql.BigInt, id).input("companyId", sql.BigInt, actor.CompanyId)
        .query("INSERT INTO mkt.PRB_CompanyMembership (fkCompanyId, fkWebUserId) VALUES (@companyId, @id)");
    }
    if (isEmployee) {
      const employeeCompanyColumn = await t.request().query<{ installed: number }>(`
        SELECT CASE WHEN COL_LENGTH(N'mkt.Employee', N'fkCompId') IS NULL THEN 0 ELSE 1 END AS installed
      `);
      const hasEmployeeCompany = employeeCompanyColumn.recordset[0]?.installed === 1;
      await t.request()
        .input("id", sql.BigInt, id)
        .input("name", sql.NVarChar(200), name)
        .input("contact", sql.NVarChar(30), contactNumber)
        .input("owner", sql.BigInt, actor.UserId)
        .input("companyId", sql.BigInt, actor.CompanyId)
        .query(input.id === 0 ? `
          INSERT INTO mkt.Employee (WebUserId, EmployeeName, ContactNumber, OwnerAdminUserId, ${hasEmployeeCompany ? "fkCompId," : ""} CreatedAt, ModifiedAt)
          VALUES (@id, @name, @contact, @owner, ${hasEmployeeCompany ? "@companyId," : ""} SYSUTCDATETIME(), SYSUTCDATETIME())
        ` : `
          UPDATE mkt.Employee SET EmployeeName = @name, ContactNumber = @contact, ModifiedAt = SYSUTCDATETIME()
          WHERE WebUserId = @id AND OwnerAdminUserId = @owner
        `);
    }
    if (input.password) {
      const password = hashWebPassword(input.password);
      await t.request().input("id", sql.BigInt, id).input("hash", sql.NVarChar(512), password)
        .input("actor", sql.BigInt, actor.UserId).query(input.id === 0 ? `
          INSERT INTO mkt.PRB_WebLogin (fkLoginUserId, PwdHash, LockedFlg, FailedLoginCount, fkUserIDO, fkUserID, CreateDate, ModifiedDate)
          VALUES (@id, @hash, 'N', 0, @actor, @actor, SYSUTCDATETIME(), SYSUTCDATETIME())
        ` : `
          UPDATE mkt.PRB_WebLogin SET PwdHash=@hash, FailedLoginCount=0, LockedFlg='N',
            LockedUntil=NULL, fkUserID=@actor, ModifiedDate=SYSUTCDATETIME() WHERE fkLoginUserId=@id
        `);
    }
    for (const section of allowedSections) {
      await t.request().input("id", sql.BigInt, id).input("menu", sql.NVarChar(80), section)
        .input("allowed", sql.Char(1), sections.includes(section) ? "Y" : "N")
        .input("scope", sql.NVarChar(16), input.admin ? "all" : "own")
        .input("actor", sql.BigInt, actor.UserId).query(`
        IF EXISTS (SELECT 1 FROM mkt.PRB_UserRights WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND MenuCode=@menu)
          UPDATE mkt.PRB_UserRights SET AllowFlg=@allowed, ScopeFlg=@scope, fkUserID=@actor, ModifiedDate=SYSUTCDATETIME()
          WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND MenuCode=@menu;
        ELSE
          INSERT INTO mkt.PRB_UserRights (fkRightsUserId, ClientCode, MenuCode, AllowFlg, ScopeFlg, fkUserIDO, fkUserID, CreateDate, ModifiedDate)
          VALUES (@id, N'DEFAULT', @menu, @allowed, @scope, @actor, @actor, SYSUTCDATETIME(), SYSUTCDATETIME());
      `);
    }
    if (installed.recordset[0]?.ready === 1) {
      for (const section of allowedSections) {
        for (const action of ["create", "edit", "delete"]) {
          await t.request().input("id", sql.BigInt, id).input("menu", sql.NVarChar(80), section)
            .input("action", sql.NVarChar(16), action)
            .input("allowed", sql.Char(1), permissions.includes(`${section}:${action}`) ? "Y" : "N")
            .input("actor", sql.BigInt, actor.UserId).query(`
            IF EXISTS (SELECT 1 FROM mkt.PRB_ActionRights WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND MenuCode=@menu AND ActionCode=@action)
              UPDATE mkt.PRB_ActionRights SET AllowFlg=@allowed, fkUserID=@actor, ModifiedDate=SYSUTCDATETIME()
              WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND MenuCode=@menu AND ActionCode=@action;
            ELSE
              INSERT INTO mkt.PRB_ActionRights (fkRightsUserId, ClientCode, MenuCode, ActionCode, AllowFlg, fkUserIDO, fkUserID, CreateDate, ModifiedDate)
              VALUES (@id, N'DEFAULT', @menu, @action, @allowed, @actor, @actor, SYSUTCDATETIME(), SYSUTCDATETIME());
          `);
        }
      }
    }
    const isDeactivation = Boolean(oldUser?.ActiveFlg === "Y" && !input.active);
    await insertPrbAudit(t, {
      userId: actor.UserId,
      tableName: "mkt.PRB_WebUser",
      recordId: String(id),
      action: input.id === 0 ? "INSERT" : "UPDATE",
      entityType: "users",
      recordLabel: name,
      oldRecordLabel: oldUser?.DisplayName,
      summary: isDeactivation ? `Deactivated user ${name}` : `${input.id === 0 ? "Created" : "Updated"} user ${name}`,
      oldValue: oldUser ? JSON.stringify({
        loginId: oldUser.LoginId,
        name: oldUser.DisplayName,
        admin: oldUser.AdminFlg === "Y",
        marketing: oldUser.MarketingFlg === "Y",
        active: oldUser.ActiveFlg === "Y",
        ...(employee ? { contactNumber: employee.ContactNumber } : {}),
        sections: oldSections,
        permissions: oldPermissions,
      }) : null,
      newValue: JSON.stringify({
        loginId,
        name,
        admin: input.admin,
        marketing: input.marketing,
        active: input.active,
        ...(isEmployee ? { contactNumber } : {}),
        sections,
        permissions,
        passwordChanged: Boolean(input.password),
      }),
    });
    await t.commit(); tx = null;
    const saved = (await listUsers(actor.UserId, actor.CompanyId!)).find(user => user.id === id);
    if (!saved) throw new ApiError(500, "Saved user could not be loaded.");
    response.json(saved);
  } catch (error) { if (tx) await tx.rollback().catch(() => undefined); fail(response, error); }
});

router.post("/prism/employees/archive", async (request, response) => {
  setNoStore(response);
  let tx: sql.Transaction | null = null;
  try {
    const actor = await authorize(request);
    await assertActionRight(actor, "users", "edit");
    if (!(await employeeStorageInstalled())) {
      throw new ApiError(503, "Run migration 006_prb_employee.sql before using employee Archive.");
    }
    const parsed = ArchivePrismEmployeeBody.safeParse(request.body);
    if (!parsed.success) throw new ApiError(400, "Invalid employee archive request.");
    const { id, operation } = parsed.data;
    tx = new sql.Transaction(requirePrismPool());
    await tx.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const row = (await tx.request().input("id", sql.BigInt, id).query<{
      OwnerAdminUserId: number; EmployeeName: string; ArchivedFlg: string;
      PreviousActiveFlg: string | null; ActiveFlg: string;
    }>(`
      SELECT e.OwnerAdminUserId, e.EmployeeName, e.ArchivedFlg, e.PreviousActiveFlg, u.ActiveFlg
      FROM mkt.Employee AS e WITH (UPDLOCK, HOLDLOCK)
      INNER JOIN mkt.PRB_WebUser AS u WITH (UPDLOCK, HOLDLOCK) ON u.WebUserId=e.WebUserId
      WHERE e.WebUserId=@id
    `)).recordset[0];
    if (!row || Number(row.OwnerAdminUserId) !== actor.UserId) {
      throw new ApiError(404, "The employee could not be found.");
    }
    if ((operation === "archive") === (row.ArchivedFlg === "Y")) {
      throw new ApiError(409, operation === "archive" ? "Employee is already archived." : "Employee is not archived.");
    }
    const active = operation === "archive" ? "N" : row.PreviousActiveFlg ?? "N";
    await tx.request().input("id", sql.BigInt, id)
      .input("archive", sql.Char(1), operation === "archive" ? "Y" : "N")
      .input("previous", sql.Char(1), operation === "archive" ? row.ActiveFlg : null)
      .input("active", sql.Char(1), active)
      .query(`
        UPDATE mkt.Employee SET ArchivedFlg=@archive, PreviousActiveFlg=@previous,
          ModifiedAt=SYSUTCDATETIME() WHERE WebUserId=@id;
        UPDATE mkt.PRB_WebUser SET ActiveFlg=@active, ModifiedAt=SYSUTCDATETIME() WHERE WebUserId=@id;
      `);
    await insertPrbAudit(tx, {
      userId: actor.UserId, tableName: "mkt.PRB_WebUser", recordId: String(id),
      action: "UPDATE", entityType: "users", recordLabel: row.EmployeeName,
      summary: `${operation === "archive" ? "Archived" : "Restored"} employee ${row.EmployeeName}`,
      oldValue: JSON.stringify({ archived: row.ArchivedFlg === "Y", active: row.ActiveFlg === "Y" }),
      newValue: JSON.stringify({ archived: operation === "archive", active: active === "Y" }),
    });
    await tx.commit(); tx = null;
    const saved = (await listUsers(actor.UserId, actor.CompanyId!)).find((user) => user.id === id);
    if (!saved) throw new ApiError(500, "Employee could not be loaded.");
    response.json(saved);
  } catch (error) {
    if (tx) await tx.rollback().catch(() => undefined);
    fail(response, error);
  }
});

export default router;
