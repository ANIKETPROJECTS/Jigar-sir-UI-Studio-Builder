import { Router, type IRouter, type Response } from "express";
import sql from "mssql";
import { ArchivePrismEmployeeBody, PurgePrismEmployeeBody, SavePrismUserBody, type ManagedWebUser } from "@workspace/api-zod";
import { getSessionUser, hashWebPassword, setNoStore } from "../lib/prism-auth";
import { ApiError, insertPrbAudit, requirePrismPool } from "../lib/prism-database";
import { getPrismMenuScope } from "../lib/prism-repository";
import { loadCurrentWebUser, webUserManagementInstalled } from "../lib/prism-web-users";
import { logger } from "../lib/logger";
import { actionRightsInstalled, assertActionRight } from "../lib/prism-action-rights";
import {
  assertEmployeeOwner,
  employeeProfileFieldsInstalled,
  employeeStorageInstalled,
  projectEmployeeAssignmentsInstalled,
} from "../lib/prism-employees";
import { companyIsolationInstalled } from "../lib/prism-company";

const router: IRouter = Router();
const allowedSections = ["workspace", "enquiries", "quotes", "clients", "contacts", "projects", "users"];
const validPermissions = new Set(
  allowedSections.flatMap(section =>
    ["create", "edit", "delete"]
      .filter(action => !((section === "workspace" || section === "users") && action === "delete"))
      .map(action => `${section}:${action}`),
  ),
);

async function nextPrismUserId(transaction: sql.Transaction): Promise<number> {
  const result = await transaction.request()
    .input("serialKey", sql.VarChar(100), "MUSER!PKUSERID")
    .query<{ LastId: number | string }>(`
      UPDATE dbo.IdSerial WITH (UPDLOCK, ROWLOCK)
      SET LastId=LastId+1
      OUTPUT INSERTED.LastId
      WHERE pkSerialId=@serialKey
    `);
  const id = result.recordset[0]?.LastId;
  if (id === undefined) throw new ApiError(503, "The account ID counter is not available.");
  return Number(id);
}

function fail(response: Response, error: unknown): void {
  if (error instanceof ApiError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  logger.error({ error }, "PRISM account management failed");
  response.status(500).json({ error: "The user management request failed." });
}

async function authorize(request: Parameters<typeof getSessionUser>[0]) {
  const session = getSessionUser(request);
  if (!session) throw new ApiError(401, "Sign in to manage accounts and employees.");
  if (!(await webUserManagementInstalled())) {
    throw new ApiError(503, "Run the reviewed user-account migration before managing users.");
  }
  await companyIsolationInstalled();
  const user = await loadCurrentWebUser(session.UserId, session.CompanyId);
  if (!user || !(await getPrismMenuScope(user, "users"))) {
    throw new ApiError(403, "You do not have permission to manage users.");
  }
  return user;
}

async function listUsers(actorId: number, companyId: number): Promise<ManagedWebUser[]> {
  const pool = requirePrismPool();
  const employeesReady = await employeeStorageInstalled();
  const profileFieldsReady = employeesReady && await employeeProfileFieldsInstalled();
  if (!employeesReady || !profileFieldsReady) {
    throw new ApiError(503, "Run migration 029 before managing user and employee profiles.");
  }
  const actionRightsReady = await actionRightsInstalled();
  const [accounts, employeesWithoutAccounts] = await Promise.all([
    pool.request()
      .input("actorId", sql.BigInt, actorId)
      .input("companyId", sql.BigInt, companyId)
      .query<{
        UserId: number; UserLoginId: string; UserName: string; UserAlias: string; AdminFlg: string; LegacyActive: string;
        WebLoginId: number | null; WebActive: string | null; MenuCode: string | null;
        EmployeeId: number | null; EmployeeName: string | null; EmployeeShortName: string | null;
        EmployeeEmail: string | null; ContactNumber: string | null;
        EmployeeOwnerId: number | null; ArchivedFlg: string | null;
      }>(`
        SELECT prismUser.pkUserId AS UserId, prismUser.UserLoginId, prismUser.UserName,
               prismUser.UserAlias,
               prismUser.AdminFlg, prismUser.Active AS LegacyActive,
               webLogin.fkLoginUserId AS WebLoginId, webLogin.ActiveFlg AS WebActive,
               rights.MenuCode,
                ${employeesReady ? "employee.EmployeeId, employee.EmployeeName, employee.ShortName AS EmployeeShortName, employee.Email AS EmployeeEmail, employee.ContactNumber, employee.OwnerAdminUserId AS EmployeeOwnerId, employee.ArchivedFlg" : "CAST(NULL AS bigint) AS EmployeeId, CAST(NULL AS nvarchar(200)) AS EmployeeName, CAST(NULL AS nvarchar(15)) AS EmployeeShortName, CAST(NULL AS nvarchar(254)) AS EmployeeEmail, CAST(NULL AS nvarchar(30)) AS ContactNumber, CAST(NULL AS bigint) AS EmployeeOwnerId, CAST(NULL AS char(1)) AS ArchivedFlg"}
        FROM dbo.mUser AS prismUser
        LEFT JOIN mkt.PRB_WebLogin AS webLogin ON webLogin.fkLoginUserId=prismUser.pkUserId
        LEFT JOIN mkt.PRB_UserRights AS rights
          ON rights.fkRightsUserId=prismUser.pkUserId AND rights.ClientCode=N'DEFAULT' AND rights.AllowFlg='Y' AND rights.ActionCode=N''
        ${employeesReady ? "LEFT JOIN mkt.Employee AS employee ON employee.WebUserId=prismUser.pkUserId" : ""}
        WHERE prismUser.fkCompId=@companyId
        ORDER BY prismUser.UserName, prismUser.pkUserId, rights.MenuCode
      `),
    employeesReady
      ? pool.request()
          .input("actorId", sql.BigInt, actorId)
          .input("companyId", sql.BigInt, companyId)
          .query<{
             EmployeeId: number; EmployeeName: string; ShortName: string; Email: string | null;
             ContactNumber: string; ArchivedFlg: string;
          }>(`
            SELECT EmployeeId, EmployeeName, ShortName, Email, ContactNumber, ArchivedFlg
            FROM mkt.Employee
            WHERE WebUserId IS NULL AND OwnerAdminUserId=@actorId AND fkCompId=@companyId
            ORDER BY EmployeeName, EmployeeId
          `)
      : Promise.resolve({ recordset: [] as Array<{
          EmployeeId: number; EmployeeName: string; ShortName: string; Email: string | null;
          ContactNumber: string; ArchivedFlg: string;
        }> }),
  ]);

  const byAccount = new Map<number, ManagedWebUser>();
  for (const row of accounts.recordset) {
    const id = Number(row.UserId);
    if (!byAccount.has(id)) {
      const webEnabled = row.WebLoginId !== null;
      byAccount.set(id, {
        id,
        accountId: id,
        hasAccount: true,
        hasPrismLogin: webEnabled,
        isEmployee: row.EmployeeId != null,
        employeeProfileEditable: row.EmployeeId == null || Number(row.EmployeeOwnerId) === actorId,
        loginId: row.UserLoginId.trim(),
        name: row.UserName.trim(),
        shortName: (row.EmployeeShortName ?? row.UserAlias).trim(),
        admin: row.AdminFlg.trim().toUpperCase() === "Y",
        active: row.LegacyActive.trim().toUpperCase() === "Y"
          && (!webEnabled || row.WebActive?.trim().toUpperCase() === "Y"),
        sections: [],
        ...(row.EmployeeId != null ? {
          employeeId: Number(row.EmployeeId),
          contactNumber: row.ContactNumber ?? "",
          email: row.EmployeeEmail,
          employeeArchived: row.ArchivedFlg === "Y",
        } : {}),
        ...(actionRightsReady && webEnabled ? { permissions: [] } : {}),
      });
    }
    if (row.MenuCode && allowedSections.includes(row.MenuCode)) {
      byAccount.get(id)!.sections.push(row.MenuCode);
    }
  }

  if (actionRightsReady) {
    const rights = await pool.request().query<{
      fkRightsUserId: number; MenuCode: string; ActionCode: string; AllowFlg: string;
    }>(`
      SELECT fkRightsUserId, MenuCode, ActionCode, AllowFlg
      FROM mkt.PRB_UserRights WHERE ClientCode=N'DEFAULT' AND ActionCode<>N''
    `);
    for (const row of rights.recordset) {
      if (row.AllowFlg === "Y") {
        byAccount.get(Number(row.fkRightsUserId))?.permissions?.push(`${row.MenuCode}:${row.ActionCode}`);
      }
    }
  }

  const rows: ManagedWebUser[] = [...byAccount.values()];
  for (const row of employeesWithoutAccounts.recordset) {
    const employeeId = Number(row.EmployeeId);
    rows.push({
      id: -employeeId,
      accountId: null,
      hasAccount: false,
      hasPrismLogin: false,
      isEmployee: true,
      employeeProfileEditable: true,
      loginId: "",
      name: row.EmployeeName.trim(),
      shortName: row.ShortName.trim(),
      admin: false,
      active: row.ArchivedFlg !== "Y",
      sections: [],
      permissions: [],
      employeeId,
      contactNumber: row.ContactNumber.trim(),
      email: row.Email,
      employeeArchived: row.ArchivedFlg === "Y",
    });
  }
  return rows.sort((left, right) => left.name.localeCompare(right.name) || left.id - right.id);
}

function validateSectionAccess(input: ReturnType<typeof SavePrismUserBody.parse>): {
  sections: string[];
  permissions: string[];
} {
  const sections = [...new Set(input.sections)];
  if (sections.some(section => !allowedSections.includes(section))) {
    throw new ApiError(400, "An unknown section was selected.");
  }
  if ((sections.includes("enquiries") || sections.includes("quotes")) && !sections.includes("workspace")) {
    throw new ApiError(400, "Enquiries and Quotes require Workspace access.");
  }
  const permissions = [...new Set(input.permissions ?? [])];
  if (permissions.some(permission => !validPermissions.has(permission)
    || !sections.includes(permission.split(":")[0]!))) {
    throw new ApiError(400, "An action permission is invalid or its section is not selected.");
  }
  return { sections, permissions };
}

router.get("/prism/users", async (request, response) => {
  setNoStore(response);
  try {
    const actor = await authorize(request);
    response.json(await listUsers(actor.UserId, actor.CompanyId!));
  } catch (error) {
    fail(response, error);
  }
});

router.post("/prism/users", async (request, response) => {
  setNoStore(response);
  let transaction: sql.Transaction | null = null;
  try {
    const actor = await authorize(request);
    const parsed = SavePrismUserBody.safeParse(request.body);
    if (!parsed.success) throw new ApiError(400, "Invalid user or employee details.");
    const input = parsed.data;
    const isEmployee = input.isEmployee;
    const createAccount = input.createAccount === true;
    let accountId = input.accountId ?? (input.id > 0 ? input.id : null);
    const accountlessEmployee = isEmployee && accountId === null && !createAccount;
    if (input.id < 0 && !isEmployee) {
      throw new ApiError(400, "An existing employee profile cannot be removed from this screen.");
    }
    if (!isEmployee && accountId === null && !createAccount) {
      throw new ApiError(400, "Choose an account, an employee profile, or both.");
    }
    if (createAccount && (input.id > 0 || accountId !== null)) {
      throw new ApiError(400, "A new account cannot replace an existing account.");
    }

    await assertActionRight(actor, "users", input.id === 0 ? "create" : "edit");
    const employeesReady = await employeeStorageInstalled();
    const profileFieldsReady = employeesReady && await employeeProfileFieldsInstalled();
    if (!employeesReady || !profileFieldsReady) {
      throw new ApiError(503, "Run employee profile migrations 006, 017, and 029 before managing users.");
    }
    const { sections, permissions } = validateSectionAccess(input);
    const actionRightsReady = await actionRightsInstalled();
    if (input.permissions !== undefined && !actionRightsReady) {
      throw new ApiError(503, "The detailed permissions migration must be installed before setting action permissions.");
    }
    if (actionRightsReady && input.permissions === undefined && !accountlessEmployee) {
      throw new ApiError(400, "Action permissions are required for account access.");
    }

    const name = input.name.trim();
    const shortName = input.shortName.trim();
    const loginId = input.loginId.trim();
    if (!name || name.length > 200) throw new ApiError(400, "Enter a valid name.");
    if (!shortName || shortName.length > 15) {
      throw new ApiError(400, "Short name is required (up to 15 characters).");
    }
    const contactNumber = input.contactNumber?.trim() ?? "";
    const email = input.email?.trim() || null;
    if (isEmployee) {
      const contactNumber = input.contactNumber?.trim() ?? "";
      if (!contactNumber || contactNumber.length > 30) {
        throw new ApiError(400, "Employee contact number is required (up to 30 characters).");
      }
      if (email && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254)) {
        throw new ApiError(400, "Enter a valid employee email address (up to 254 characters), or leave it blank.");
      }
    } else if (contactNumber || email) {
      throw new ApiError(400, "Contact number and email are stored only on employee profiles.");
    }
    const hasOrCreatesAccount = accountId !== null || createAccount;
    if (hasOrCreatesAccount && (name.length > 20 || loginId.length < 1 || loginId.length > 20)) {
      throw new ApiError(400, "Account names must be 20 characters or fewer and login IDs must contain 1 to 20 characters.");
    }
    if (createAccount) {
      if (loginId.length < 1 || loginId.length > 20) {
        throw new ApiError(400, "Login ID must contain 1 to 20 characters.");
      }
      if (input.admin && actor.AdminFlg !== "Y") {
        throw new ApiError(403, "Only existing Admin users can create an Admin account.");
      }
      const password = input.password ?? "";
      if (password.length < 12 || password.length > 20) {
        throw new ApiError(400, "The shared desktop and PRISM password must contain 12 to 20 characters.");
      }
      if (!/^[\x20-\x7E]+$/.test(password)) {
        throw new ApiError(400, "The shared password must use standard English letters, numbers, and symbols.");
      }
    } else if (accountlessEmployee && (loginId || input.password || input.admin)) {
      throw new ApiError(400, "An employee without an account cannot have login credentials or Admin status.");
    }

    const pool = requirePrismPool();
    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const t = transaction;

    if (accountlessEmployee) {
      const employeeId = input.id < 0 ? -input.id : 0;
      let oldEmployee: {
        EmployeeId: number; EmployeeName: string; ShortName: string; Email: string | null; ContactNumber: string;
        OwnerAdminUserId: number; ArchivedFlg: string;
      } | undefined;
      if (employeeId > 0) {
        oldEmployee = (await t.request().input("employeeId", sql.BigInt, employeeId)
          .query<NonNullable<typeof oldEmployee>>(`
            SELECT EmployeeId, EmployeeName, ShortName, Email, ContactNumber, OwnerAdminUserId, ArchivedFlg
            FROM mkt.Employee WITH (UPDLOCK, HOLDLOCK)
            WHERE EmployeeId=@employeeId AND WebUserId IS NULL
          `)).recordset[0];
        if (!oldEmployee) throw new ApiError(404, "The employee profile no longer exists.");
        assertEmployeeOwner(Number(oldEmployee.OwnerAdminUserId), actor.UserId);
        if (oldEmployee.ArchivedFlg === "Y") throw new ApiError(409, "Restore this employee from Archive before editing.");
      }
      let savedEmployeeId = employeeId;
      if (employeeId === 0) {
        const companyColumn = await t.request().query<{ installed: number }>(`
          SELECT CASE WHEN COL_LENGTH(N'mkt.Employee', N'fkCompId') IS NULL THEN 0 ELSE 1 END AS installed
        `);
        if (companyColumn.recordset[0]?.installed !== 1) {
          throw new ApiError(503, "Run employee company migration 013 before creating employees.");
        }
        const created = await t.request()
          .input("name", sql.NVarChar(200), name)
          .input("shortName", sql.NVarChar(15), shortName)
          .input("email", sql.NVarChar(254), email)
          .input("contact", sql.NVarChar(30), input.contactNumber!.trim())
          .input("owner", sql.BigInt, actor.UserId)
          .input("companyId", sql.BigInt, actor.CompanyId)
          .query<{ EmployeeId: number }>(`
            INSERT INTO mkt.Employee
              (WebUserId, EmployeeName, ShortName, Email, ContactNumber, OwnerAdminUserId, fkCompId,
               ArchivedFlg, CreatedAt, ModifiedAt)
            OUTPUT INSERTED.EmployeeId
            VALUES (NULL, @name, @shortName, @email, @contact, @owner, @companyId, 'N', SYSUTCDATETIME(), SYSUTCDATETIME())
          `);
        savedEmployeeId = Number(created.recordset[0]?.EmployeeId);
      } else {
        await t.request().input("employeeId", sql.BigInt, savedEmployeeId)
          .input("name", sql.NVarChar(200), name)
          .input("shortName", sql.NVarChar(15), shortName)
          .input("email", sql.NVarChar(254), email)
          .input("contact", sql.NVarChar(30), input.contactNumber!.trim())
          .query(`
            UPDATE mkt.Employee
            SET EmployeeName=@name, ShortName=@shortName, Email=@email,
                ContactNumber=@contact, ModifiedAt=SYSUTCDATETIME()
            WHERE EmployeeId=@employeeId AND WebUserId IS NULL
          `);
      }
      await insertPrbAudit(t, {
        userId: actor.UserId,
        tableName: "mkt.Employee",
        recordId: String(savedEmployeeId),
        action: employeeId === 0 ? "INSERT" : "UPDATE",
        entityType: "users",
        recordLabel: name,
        oldValue: oldEmployee ? JSON.stringify({
          name: oldEmployee.EmployeeName.trim(),
          shortName: oldEmployee.ShortName.trim(),
          email: oldEmployee.Email,
          contactNumber: oldEmployee.ContactNumber.trim(),
        }) : null,
        newValue: JSON.stringify({
          name, shortName, email, contactNumber: input.contactNumber!.trim(),
          hasAccount: false, isEmployee: true,
        }),
      });
      await t.commit();
      transaction = null;
      const saved = (await listUsers(actor.UserId, actor.CompanyId!)).find(row => row.employeeId === savedEmployeeId);
      if (!saved) throw new ApiError(500, "Saved employee profile could not be loaded.");
      response.json(saved);
      return;
    }

    if (createAccount) {
      const insertReady = await t.request().query<{ ready: number }>(`
        SELECT CASE WHEN HAS_PERMS_BY_NAME(N'dbo.mUser', N'OBJECT', N'INSERT')=1 THEN 1 ELSE 0 END AS ready
      `);
      if (insertReady.recordset[0]?.ready !== 1) {
        throw new ApiError(503, "Ask the database administrator to review and apply employee account migration 021.");
      }
      const duplicateLogin = await t.request()
        .input("loginId", sql.VarChar(20), loginId)
        .query<{ exists: number }>(`
          SELECT CASE WHEN EXISTS (
            SELECT 1 FROM dbo.mUser WITH (UPDLOCK, HOLDLOCK)
            WHERE UserLoginId=@loginId
          ) THEN 1 ELSE 0 END AS [exists]
        `);
      if (duplicateLogin.recordset[0]?.exists === 1) {
        throw new ApiError(409, "That login ID is already in use.");
      }
      accountId = await nextPrismUserId(t);
      const createdAt = new Date();
      await t.request()
        .input("id", sql.BigInt, accountId)
        .input("name", sql.VarChar(20), name)
        .input("alias", sql.VarChar(15), shortName)
        .input("loginId", sql.VarChar(20), loginId)
        .input("password", sql.VarChar(20), input.password!)
        .input("adminFlg", sql.VarChar(2), input.admin ? "Y" : "N")
        .input("companyId", sql.BigInt, actor.CompanyId)
        .input("actorId", sql.BigInt, actor.UserId)
        .input("createdAt", sql.DateTime, createdAt)
        .query(`
          INSERT INTO dbo.mUser
            (pkUserId, UserName, UserAlias, UserLoginId, UserPwd, UserNotes,
             AdminFlg, Active, fkCompId, fkUserId, CrtDt, ModDt)
          VALUES
            (@id, @name, @alias, @loginId, @password, '',
             @adminFlg, 'Y', @companyId, @actorId, @createdAt, @createdAt)
        `);
    }

    const userResult = await t.request().input("id", sql.BigInt, accountId)
      .input("companyId", sql.BigInt, actor.CompanyId)
      .query<{
        UserId: number; UserLoginId: string; UserName: string; AdminFlg: string; Active: string;
      }>(`
        SELECT pkUserId AS UserId, UserLoginId, UserName, AdminFlg, Active
        FROM dbo.mUser WITH (UPDLOCK, HOLDLOCK)
        WHERE pkUserId=@id AND fkCompId=@companyId
      `);
    const prismUser = userResult.recordset[0];
    if (!prismUser) throw new ApiError(404, "The selected employee account is not available in this company.");
    if (prismUser.Active.trim().toUpperCase() !== "Y") {
      throw new ApiError(409, "This employee account is inactive.");
    }
    let isAdmin = prismUser.AdminFlg.trim().toUpperCase() === "Y";
    if (input.admin !== isAdmin) {
      if (actor.AdminFlg !== "Y") {
        throw new ApiError(403, "Only existing Admin users can grant or remove Admin status.");
      }
      const adminUpdateReady = await t.request().query<{ ready: number }>(`
        SELECT CASE WHEN HAS_PERMS_BY_NAME(N'dbo.mUser', N'OBJECT', N'UPDATE', N'AdminFlg')=1 THEN 1 ELSE 0 END AS ready
      `);
      if (adminUpdateReady.recordset[0]?.ready !== 1) {
        throw new ApiError(503, "Ask the database administrator to review and apply migration 029 before changing Admin status.");
      }
      await t.request()
        .input("id", sql.BigInt, accountId)
        .input("adminFlg", sql.VarChar(2), input.admin ? "Y" : "N")
        .query(`
          UPDATE dbo.mUser
          SET AdminFlg=@adminFlg, ModDt=GETDATE()
          WHERE pkUserId=@id
        `);
      isAdmin = input.admin;
    }
    const oldWebLogin = (await t.request().input("id", sql.BigInt, accountId)
      .query<{ ActiveFlg: string }>(`
        SELECT ActiveFlg FROM mkt.PRB_WebLogin WITH (UPDLOCK, HOLDLOCK)
        WHERE fkLoginUserId=@id
      `)).recordset[0];
    if (!oldWebLogin && !input.password) {
      throw new ApiError(400, "Set an initial PRISM password when enabling web access for this account.");
    }
    if (oldWebLogin && input.password && actor.AdminFlg !== "Y") {
      throw new ApiError(403, "Only an existing Admin user can change an existing PRISM password.");
    }
    if (input.id === actor.UserId && !input.active) {
      throw new ApiError(400, "You cannot deactivate your own PRISM sign-in.");
    }

    const existingEmployee = employeesReady
      ? (await t.request().input("id", sql.BigInt, accountId).query<{
          EmployeeId: number; OwnerAdminUserId: number; ShortName: string;
          Email: string | null; ContactNumber: string; ArchivedFlg: string;
        }>(`
          SELECT EmployeeId, OwnerAdminUserId, ShortName, Email, ContactNumber, ArchivedFlg
          FROM mkt.Employee WITH (UPDLOCK, HOLDLOCK) WHERE WebUserId=@id
        `)).recordset[0]
      : undefined;
    const unlinkedEmployee = input.id < 0
      ? (await t.request().input("employeeId", sql.BigInt, -input.id)
          .query<{
            EmployeeId: number; OwnerAdminUserId: number; ArchivedFlg: string;
          }>(`
            SELECT EmployeeId, OwnerAdminUserId, ArchivedFlg
            FROM mkt.Employee WITH (UPDLOCK, HOLDLOCK)
            WHERE EmployeeId=@employeeId AND WebUserId IS NULL
          `)).recordset[0]
      : undefined;
    if (input.id < 0 && (!unlinkedEmployee || !createAccount)) {
      throw new ApiError(404, "The employee profile could not be linked to an account.");
    }
    if (unlinkedEmployee) {
      assertEmployeeOwner(Number(unlinkedEmployee.OwnerAdminUserId), actor.UserId);
      if (unlinkedEmployee.ArchivedFlg === "Y") {
        throw new ApiError(409, "Restore this employee from Archive before adding an account.");
      }
    }
    if (existingEmployee && !isEmployee) {
      throw new ApiError(409, "Employee profiles cannot be removed here. Archive the employee profile instead.");
    }
    const canEditEmployeeProfile = !existingEmployee
      || Number(existingEmployee.OwnerAdminUserId) === actor.UserId;
    if (existingEmployee && canEditEmployeeProfile) {
      assertEmployeeOwner(Number(existingEmployee.OwnerAdminUserId), actor.UserId);
      if (existingEmployee.ArchivedFlg === "Y" && isEmployee) {
        throw new ApiError(409, "Restore this employee from Archive before editing the profile.");
      }
    }
    const employeeContactNumber = input.contactNumber?.trim() ?? "";
    const updateEmployeeProfile = isEmployee && canEditEmployeeProfile;
    if (updateEmployeeProfile && (!employeeContactNumber || employeeContactNumber.length > 30)) {
      throw new ApiError(400, "Employee contact number is required (up to 30 characters).");
    }

    const previousScopes = new Map<string, string>();
    if (oldWebLogin) {
      const rows = await t.request().input("id", sql.BigInt, accountId).query<{ MenuCode: string; ScopeFlg: string }>(`
          SELECT MenuCode, ScopeFlg FROM mkt.PRB_UserRights
          WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND AllowFlg='Y' AND ActionCode=N''
        `);
      for (const row of rows.recordset) previousScopes.set(row.MenuCode, row.ScopeFlg);
    }
    const previousSections = [...previousScopes.keys()];
    const previousPermissions = oldWebLogin && actionRightsReady
      ? (await t.request().input("id", sql.BigInt, accountId).query<{ MenuCode: string; ActionCode: string }>(`
          SELECT MenuCode, ActionCode FROM mkt.PRB_UserRights
          WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND AllowFlg='Y' AND ActionCode<>N''
        `)).recordset.map(row => `${row.MenuCode}:${row.ActionCode}`)
      : [];

    const now = new Date();
    if (input.password) {
      const passwordHash = hashWebPassword(input.password);
      if (!oldWebLogin) {
        await t.request().input("id", sql.BigInt, accountId)
          .input("hash", sql.NVarChar(512), passwordHash)
          .input("actor", sql.BigInt, actor.UserId)
          .input("active", sql.Char(1), input.active ? "Y" : "N")
          .input("now", sql.DateTime2(3), now)
          .query(`
            INSERT INTO mkt.PRB_WebLogin
              (fkLoginUserId, PwdHash, LockedFlg, FailedLoginCount, ActiveFlg,
               fkUserIDO, fkUserID, CreateDate, ModifiedDate)
            VALUES (@id, @hash, 'N', 0, @active, @actor, @actor, @now, @now)
          `);
      } else {
        await t.request().input("id", sql.BigInt, accountId)
          .input("hash", sql.NVarChar(512), passwordHash)
          .input("actor", sql.BigInt, actor.UserId)
          .input("active", sql.Char(1), input.active ? "Y" : "N")
          .query(`
            UPDATE mkt.PRB_WebLogin
            SET PwdHash=@hash, FailedLoginCount=0, LockedFlg='N',
                LockedUntil=NULL, ActiveFlg=@active, fkUserID=@actor,
                ModifiedDate=SYSUTCDATETIME()
            WHERE fkLoginUserId=@id
          `);
      }
    } else {
      await t.request().input("id", sql.BigInt, accountId)
        .input("active", sql.Char(1), input.active ? "Y" : "N")
        .query(`
          UPDATE mkt.PRB_WebLogin SET ActiveFlg=@active, ModifiedDate=SYSUTCDATETIME()
          WHERE fkLoginUserId=@id
        `);
    }

    if (updateEmployeeProfile) {
      if (existingEmployee) {
        await t.request().input("id", sql.BigInt, accountId)
          .input("name", sql.VarChar(20), prismUser.UserName.trim())
          .input("shortName", sql.NVarChar(15), shortName)
          .input("email", sql.NVarChar(254), email)
          .input("contact", sql.NVarChar(30), employeeContactNumber)
          .query(`
            UPDATE mkt.Employee SET EmployeeName=@name, ShortName=@shortName, Email=@email,
              ContactNumber=@contact,
              ModifiedAt=SYSUTCDATETIME()
            WHERE WebUserId=@id AND ArchivedFlg='N'
          `);
      } else if (unlinkedEmployee) {
        await t.request().input("id", sql.BigInt, accountId)
          .input("employeeId", sql.BigInt, unlinkedEmployee.EmployeeId)
          .input("name", sql.VarChar(20), prismUser.UserName.trim())
          .input("shortName", sql.NVarChar(15), shortName)
          .input("email", sql.NVarChar(254), email)
          .input("contact", sql.NVarChar(30), employeeContactNumber)
          .query(`
            UPDATE mkt.Employee
            SET WebUserId=@id, EmployeeName=@name, ShortName=@shortName,
                Email=@email, ContactNumber=@contact, ModifiedAt=SYSUTCDATETIME()
            WHERE EmployeeId=@employeeId AND WebUserId IS NULL AND ArchivedFlg='N'
          `);
      } else {
        await t.request().input("id", sql.BigInt, accountId)
          .input("name", sql.VarChar(20), prismUser.UserName.trim())
          .input("shortName", sql.NVarChar(15), shortName)
          .input("email", sql.NVarChar(254), email)
          .input("contact", sql.NVarChar(30), employeeContactNumber)
          .input("owner", sql.BigInt, actor.UserId)
          .input("companyId", sql.BigInt, actor.CompanyId)
          .query(`
            INSERT INTO mkt.Employee
              (WebUserId, EmployeeName, ShortName, Email, ContactNumber, OwnerAdminUserId, fkCompId,
               ArchivedFlg, CreatedAt, ModifiedAt)
            VALUES (@id, @name, @shortName, @email, @contact, @owner, @companyId, 'N', SYSUTCDATETIME(), SYSUTCDATETIME())
          `);
      }
    }

    for (const section of allowedSections) {
      await t.request().input("id", sql.BigInt, accountId)
        .input("menu", sql.NVarChar(80), section)
        .input("allowed", sql.Char(1), sections.includes(section) ? "Y" : "N")
        .input("scope", sql.NVarChar(16), previousScopes.get(section) ?? "own")
        .input("actor", sql.BigInt, actor.UserId)
        .query(`
          IF EXISTS (SELECT 1 FROM mkt.PRB_UserRights WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND MenuCode=@menu AND ActionCode=N'')
            UPDATE mkt.PRB_UserRights
            SET AllowFlg=@allowed, ScopeFlg=@scope, fkUserID=@actor, ModifiedDate=SYSUTCDATETIME()
            WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND MenuCode=@menu AND ActionCode=N'';
          ELSE
            INSERT INTO mkt.PRB_UserRights
              (fkRightsUserId, ClientCode, MenuCode, ActionCode, AllowFlg, ScopeFlg, fkUserIDO, fkUserID, CreateDate, ModifiedDate)
            VALUES (@id, N'DEFAULT', @menu, N'', @allowed, @scope, @actor, @actor, SYSUTCDATETIME(), SYSUTCDATETIME());
        `);
    }
    if (actionRightsReady) {
      for (const section of allowedSections) {
        for (const action of ["create", "edit", "delete"]) {
          await t.request().input("id", sql.BigInt, accountId)
            .input("menu", sql.NVarChar(80), section)
            .input("action", sql.NVarChar(16), action)
            .input("allowed", sql.Char(1), permissions.includes(`${section}:${action}`) ? "Y" : "N")
            .input("actor", sql.BigInt, actor.UserId)
            .query(`
              IF EXISTS (SELECT 1 FROM mkt.PRB_UserRights
                WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND MenuCode=@menu AND ActionCode=@action)
                UPDATE mkt.PRB_UserRights SET AllowFlg=@allowed, fkUserID=@actor, ModifiedDate=SYSUTCDATETIME()
                WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND MenuCode=@menu AND ActionCode=@action;
              ELSE
                INSERT INTO mkt.PRB_UserRights
                  (fkRightsUserId, ClientCode, MenuCode, ActionCode, AllowFlg, ScopeFlg, fkUserIDO, fkUserID, CreateDate, ModifiedDate)
                VALUES (@id, N'DEFAULT', @menu, @action, @allowed, N'own', @actor, @actor, SYSUTCDATETIME(), SYSUTCDATETIME());
            `);
        }
      }
    }

    await insertPrbAudit(t, {
      userId: actor.UserId,
      tableName: oldWebLogin ? "mkt.PRB_WebLogin" : "dbo.mUser",
      recordId: String(accountId),
      action: oldWebLogin ? "UPDATE" : "INSERT",
      entityType: "users",
      recordLabel: prismUser.UserName.trim(),
      oldValue: oldWebLogin ? JSON.stringify({
        active: oldWebLogin.ActiveFlg === "Y",
        sections: previousSections,
        permissions: previousPermissions,
      }) : null,
      newValue: JSON.stringify({
        accountId,
        name: prismUser.UserName.trim(),
        loginId: prismUser.UserLoginId.trim(),
        admin: isAdmin,
        active: input.active,
        isEmployee,
        employeeProfile: isEmployee ? {
          shortName,
          email,
          contactNumber: employeeContactNumber,
        } : null,
        sections,
        permissions,
        passwordSet: Boolean(input.password),
      }),
    });

    await t.commit();
    transaction = null;
    const saved = (await listUsers(actor.UserId, actor.CompanyId!)).find(row => row.id === Number(accountId));
    if (!saved) throw new ApiError(500, "The saved employee could not be loaded.");
    response.json(saved);
  } catch (error) {
    if (transaction) await transaction.rollback().catch(() => undefined);
    fail(response, error);
  }
});

router.post("/prism/employees/archive", async (request, response) => {
  setNoStore(response);
  let transaction: sql.Transaction | null = null;
  try {
    const actor = await authorize(request);
    await assertActionRight(actor, "users", "edit");
    if (!(await employeeStorageInstalled())) {
      throw new ApiError(503, "Run migration 006 before using employee Archive.");
    }
    const parsed = ArchivePrismEmployeeBody.safeParse(request.body);
    if (!parsed.success) throw new ApiError(400, "Invalid employee archive request.");
    const { id: employeeId, operation } = parsed.data;
    transaction = new sql.Transaction(requirePrismPool());
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const requestRow = transaction.request()
      .input("employeeId", sql.BigInt, employeeId)
      .input("actorId", sql.BigInt, actor.UserId);
    const row = (await requestRow.query<{
      EmployeeId: number; AccountUserId: number | null; OwnerAdminUserId: number;
      EmployeeName: string; ArchivedFlg: string; PreviousActiveFlg: string | null;
      ActiveFlg: string | null;
    }>(`
      SELECT employee.EmployeeId, employee.WebUserId AS AccountUserId,
             employee.OwnerAdminUserId, employee.EmployeeName, employee.ArchivedFlg,
             employee.PreviousActiveFlg, webLogin.ActiveFlg
      FROM mkt.Employee AS employee WITH (UPDLOCK, HOLDLOCK)
      LEFT JOIN mkt.PRB_WebLogin AS webLogin WITH (UPDLOCK, HOLDLOCK)
        ON webLogin.fkLoginUserId=employee.WebUserId
      WHERE employee.EmployeeId=@employeeId AND employee.OwnerAdminUserId=@actorId
    `)).recordset[0];
    if (!row) throw new ApiError(404, "The employee profile could not be found.");
    if ((operation === "archive") === (row.ArchivedFlg === "Y")) {
      throw new ApiError(409, operation === "archive" ? "Employee is already archived." : "Employee is not archived.");
    }
    const nextActive = operation === "archive" ? "N" : row.PreviousActiveFlg ?? "N";
    await transaction.request()
      .input("employeeId", sql.BigInt, employeeId)
      .input("archive", sql.Char(1), operation === "archive" ? "Y" : "N")
      .input("previous", sql.Char(1), operation === "archive" ? row.ActiveFlg : null)
      .query(`
        UPDATE mkt.Employee
        SET ArchivedFlg=@archive, PreviousActiveFlg=@previous, ModifiedAt=SYSUTCDATETIME()
        WHERE EmployeeId=@employeeId;
      `);
    if (row.AccountUserId !== null) {
      await transaction.request()
        .input("accountId", sql.BigInt, row.AccountUserId)
        .input("active", sql.Char(1), nextActive)
        .query(`
          UPDATE mkt.PRB_WebLogin
          SET ActiveFlg=@active, ModifiedDate=SYSUTCDATETIME()
          WHERE fkLoginUserId=@accountId
        `);
    }
    await insertPrbAudit(transaction, {
      userId: actor.UserId,
      tableName: "mkt.Employee",
      recordId: String(employeeId),
      action: "UPDATE",
      entityType: "users",
      recordLabel: row.EmployeeName.trim(),
      summary: `${operation === "archive" ? "Archived" : "Restored"} employee ${row.EmployeeName.trim()}`,
      oldValue: JSON.stringify({ archived: row.ArchivedFlg === "Y", active: row.ActiveFlg === "Y" }),
      newValue: JSON.stringify({ archived: operation === "archive", active: nextActive === "Y" }),
    });
    await transaction.commit();
    transaction = null;
    const saved = (await listUsers(actor.UserId, actor.CompanyId!)).find(row => row.employeeId === employeeId);
    if (!saved) throw new ApiError(500, "The employee profile could not be loaded.");
    response.json(saved);
  } catch (error) {
    if (transaction) await transaction.rollback().catch(() => undefined);
    fail(response, error);
  }
});

router.post("/prism/employees/purge", async (request, response): Promise<void> => {
  setNoStore(response);
  let transaction: sql.Transaction | null = null;
  try {
    const actor = await authorize(request);
    await assertActionRight(actor, "users", "edit");
    if (!(await employeeStorageInstalled())) {
      throw new ApiError(503, "Run migration 006 before permanently deleting employee profiles.");
    }
    const parsed = PurgePrismEmployeeBody.safeParse(request.body);
    if (!parsed.success) throw new ApiError(400, "Invalid employee deletion request.");
    const { id: employeeId } = parsed.data;
    const assignmentsReady = await projectEmployeeAssignmentsInstalled();
    const pool = requirePrismPool();
    const permissionCheck = await pool.request().query<{
      employeeDelete: number | null;
      assignmentDelete: number | null;
    }>(`
      SELECT HAS_PERMS_BY_NAME(N'mkt.Employee', N'OBJECT', N'DELETE') AS employeeDelete,
             CASE WHEN OBJECT_ID(N'mkt.PRB_ProjectEmployee', N'U') IS NULL THEN 1
                  ELSE HAS_PERMS_BY_NAME(N'mkt.PRB_ProjectEmployee', N'OBJECT', N'DELETE')
             END AS assignmentDelete
    `);
    const permissions = permissionCheck.recordset[0];
    if (permissions?.employeeDelete !== 1 || (assignmentsReady && permissions.assignmentDelete !== 1)) {
      throw new ApiError(503, "Employee deletion permissions are missing. Have the database administrator review and apply migration 020.");
    }

    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const row = (await transaction.request()
      .input("employeeId", sql.BigInt, employeeId)
      .input("actorId", sql.BigInt, actor.UserId)
      .query<{
        EmployeeId: number;
        AccountUserId: number | null;
        LegacyAccountId: number | null;
        OwnerAdminUserId: number;
        EmployeeName: string;
        ContactNumber: string;
        ArchivedFlg: string;
        ActiveFlg: string | null;
      }>(`
        SELECT employee.EmployeeId, employee.WebUserId AS AccountUserId,
               prismUser.pkUserId AS LegacyAccountId, employee.OwnerAdminUserId,
               employee.EmployeeName, employee.ContactNumber, employee.ArchivedFlg,
               webLogin.ActiveFlg
        FROM mkt.Employee AS employee WITH (UPDLOCK, HOLDLOCK)
        LEFT JOIN dbo.mUser AS prismUser WITH (UPDLOCK, HOLDLOCK)
          ON prismUser.pkUserId=employee.WebUserId
        LEFT JOIN mkt.PRB_WebLogin AS webLogin WITH (UPDLOCK, HOLDLOCK)
          ON webLogin.fkLoginUserId=employee.WebUserId
        WHERE employee.EmployeeId=@employeeId AND employee.OwnerAdminUserId=@actorId
      `)).recordset[0];
    if (!row) throw new ApiError(404, "The employee profile could not be found.");
    if (row.ArchivedFlg !== "Y") {
      throw new ApiError(409, "Only archived employees can be permanently deleted.");
    }
    if (row.AccountUserId !== null && row.LegacyAccountId === null) {
      throw new ApiError(409, "The linked desktop user is missing. Keep this employee archived and ask the database administrator to review the account link.");
    }

    let removedAssignments: {
      projectId: number;
      assignedByUserId: number;
      createdAt: string;
      modifiedAt: string;
    }[] = [];
    if (assignmentsReady && row.AccountUserId !== null) {
      const assignments = await transaction.request()
        .input("accountId", sql.BigInt, row.AccountUserId)
        .query<{
          fkProjId: number;
          fkAssignedByAdminUserId: number;
          CreatedAt: Date;
          ModifiedAt: Date;
        }>(`
          SELECT fkProjId, fkAssignedByAdminUserId, CreatedAt, ModifiedAt
          FROM mkt.PRB_ProjectEmployee WITH (UPDLOCK, HOLDLOCK)
          WHERE fkEmployeeWebUserId=@accountId
        `);
      removedAssignments = assignments.recordset.map((assignment) => ({
        projectId: Number(assignment.fkProjId),
        assignedByUserId: Number(assignment.fkAssignedByAdminUserId),
        createdAt: assignment.CreatedAt.toISOString(),
        modifiedAt: assignment.ModifiedAt.toISOString(),
      }));
      await transaction.request()
        .input("accountId", sql.BigInt, row.AccountUserId)
        .query(`
          DELETE FROM mkt.PRB_ProjectEmployee
          WHERE fkEmployeeWebUserId=@accountId
        `);
    }

    if (row.AccountUserId !== null) {
      await transaction.request()
        .input("accountId", sql.BigInt, row.AccountUserId)
        .query(`
          UPDATE mkt.PRB_WebLogin
          SET ActiveFlg='N', ModifiedDate=SYSUTCDATETIME()
          WHERE fkLoginUserId=@accountId
        `);
    }

    await transaction.request()
      .input("employeeId", sql.BigInt, employeeId)
      .query(`
        DELETE FROM mkt.Employee
        WHERE EmployeeId=@employeeId;
      `);
    await insertPrbAudit(transaction, {
      userId: actor.UserId,
      tableName: "mkt.Employee",
      recordId: String(employeeId),
      action: "DELETE",
      entityType: "users",
      recordLabel: row.EmployeeName.trim(),
      summary: `Permanently deleted employee profile ${row.EmployeeName.trim()}`,
      oldValue: JSON.stringify({
        employee: {
          id: Number(row.EmployeeId),
          accountId: row.AccountUserId === null ? null : Number(row.AccountUserId),
          ownerAdminUserId: Number(row.OwnerAdminUserId),
          name: row.EmployeeName.trim(),
          contactNumber: row.ContactNumber.trim(),
          archived: true,
        },
        prismLoginActive: row.ActiveFlg === "Y",
        removedProjectAssignments: removedAssignments,
      }),
      newValue: JSON.stringify({
        employeeProfileDeleted: true,
        prismAccessDisabled: row.AccountUserId !== null,
        desktopAccountRetained: row.AccountUserId !== null,
        auditHistoryRetained: true,
        removedProjectAssignmentCount: removedAssignments.length,
      }),
    });

    await transaction.commit();
    transaction = null;
    response.sendStatus(204);
  } catch (error) {
    if (transaction) await transaction.rollback().catch(() => undefined);
    fail(response, error);
  }
});

export default router;
