import { Router, type IRouter, type Response } from "express";
import sql from "mssql";
import { ArchivePrismEmployeeBody, PurgePrismEmployeeBody, SavePrismUserBody, type ManagedWebUser } from "@workspace/api-zod";
import { getSessionUser, hashWebPassword, setNoStore } from "../lib/prism-auth";
import { ApiError, insertPrbAudit, requirePrismPool } from "../lib/prism-database";
import { getPrismMenuScope } from "../lib/prism-repository";
import { loadCurrentWebUser, webUserManagementInstalled } from "../lib/prism-web-users";
import { logger } from "../lib/logger";
import { assertActionRight } from "../lib/prism-action-rights";
import { assertEmployeeOwner, employeeStorageInstalled, projectEmployeeAssignmentsInstalled } from "../lib/prism-employees";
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
  const user = await loadCurrentWebUser(session.UserId, session.CompanyId);
  if (!user || !(await getPrismMenuScope(user, "users"))) {
    throw new ApiError(403, "You do not have permission to manage users.");
  }
  return user;
}

async function listUsers(actorId: number, companyId: number): Promise<ManagedWebUser[]> {
  const pool = requirePrismPool();
  const employeesReady = await employeeStorageInstalled();
  const companiesReady = await companyIsolationInstalled();
  const actionRightsReady = await pool.request().query<{ ready: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_ActionRights', N'U') IS NOT NULL THEN 1 ELSE 0 END AS ready
  `);
  const [accounts, employeeOnly] = await Promise.all([
    pool.request()
      .input("actorId", sql.BigInt, actorId)
      .input("companyId", sql.BigInt, companyId)
      .query<{
        UserId: number; UserLoginId: string; UserName: string; AdminFlg: string; LegacyActive: string;
        WebLoginId: number | null; WebActive: string | null; MenuCode: string | null;
        EmployeeId: number | null; EmployeeName: string | null; ContactNumber: string | null;
        EmployeeOwnerId: number | null; ArchivedFlg: string | null;
      }>(`
        SELECT prismUser.pkUserId AS UserId, prismUser.UserLoginId, prismUser.UserName,
               prismUser.AdminFlg, prismUser.Active AS LegacyActive,
               webLogin.fkLoginUserId AS WebLoginId, webLogin.ActiveFlg AS WebActive,
               rights.MenuCode,
               ${employeesReady ? "employee.EmployeeId, employee.EmployeeName, employee.ContactNumber, employee.OwnerAdminUserId AS EmployeeOwnerId, employee.ArchivedFlg" : "CAST(NULL AS bigint) AS EmployeeId, CAST(NULL AS nvarchar(200)) AS EmployeeName, CAST(NULL AS nvarchar(30)) AS ContactNumber, CAST(NULL AS bigint) AS EmployeeOwnerId, CAST(NULL AS char(1)) AS ArchivedFlg"}
        FROM dbo.mUser AS prismUser
        LEFT JOIN mkt.PRB_WebLogin AS webLogin ON webLogin.fkLoginUserId=prismUser.pkUserId
        LEFT JOIN mkt.PRB_UserRights AS rights
          ON rights.fkRightsUserId=prismUser.pkUserId AND rights.ClientCode=N'DEFAULT' AND rights.AllowFlg='Y'
        ${employeesReady ? "LEFT JOIN mkt.Employee AS employee ON employee.WebUserId=prismUser.pkUserId" : ""}
        WHERE prismUser.fkCompId=@companyId
          ${employeesReady ? "AND (employee.EmployeeId IS NULL OR employee.OwnerAdminUserId=@actorId OR employee.WebUserId=@actorId)" : ""}
          ${companiesReady ? "AND (webLogin.fkLoginUserId IS NULL OR EXISTS (SELECT 1 FROM mkt.PRB_CompanyMembership AS membership WHERE membership.fkWebUserId=prismUser.pkUserId AND membership.fkCompanyId=@companyId))" : ""}
        ORDER BY prismUser.UserName, prismUser.pkUserId, rights.MenuCode
      `),
    employeesReady
      ? pool.request()
          .input("actorId", sql.BigInt, actorId)
          .input("companyId", sql.BigInt, companyId)
          .query<{
            EmployeeId: number; EmployeeName: string; ContactNumber: string; ArchivedFlg: string;
          }>(`
            SELECT EmployeeId, EmployeeName, ContactNumber, ArchivedFlg
            FROM mkt.Employee
            WHERE WebUserId IS NULL AND OwnerAdminUserId=@actorId AND fkCompId=@companyId
            ORDER BY EmployeeName, EmployeeId
          `)
      : Promise.resolve({ recordset: [] as Array<{ EmployeeId: number; EmployeeName: string; ContactNumber: string; ArchivedFlg: string }> }),
  ]);

  const byAccount = new Map<number, ManagedWebUser>();
  for (const row of accounts.recordset) {
    const id = Number(row.UserId);
    if (!byAccount.has(id)) {
      const webEnabled = row.WebLoginId !== null;
      byAccount.set(id, {
        id,
        accountId: id,
        hasWebAccount: webEnabled,
        employeeOnly: false,
        employeeProfileEditable: row.EmployeeId == null || Number(row.EmployeeOwnerId) === actorId,
        loginId: row.UserLoginId.trim(),
        name: row.UserName.trim(),
        admin: row.AdminFlg.trim().toUpperCase() === "Y",
        marketing: row.EmployeeId != null,
        active: row.LegacyActive.trim().toUpperCase() === "Y"
          && (!webEnabled || row.WebActive?.trim().toUpperCase() === "Y"),
        sections: [],
        ...(row.EmployeeId != null ? {
          employeeId: Number(row.EmployeeId),
          contactNumber: row.ContactNumber ?? "",
          employeeArchived: row.ArchivedFlg === "Y",
        } : {}),
        ...(actionRightsReady.recordset[0]?.ready === 1 && webEnabled ? { permissions: [] } : {}),
      });
    }
    if (row.MenuCode && allowedSections.includes(row.MenuCode)) {
      byAccount.get(id)!.sections.push(row.MenuCode);
    }
  }

  if (actionRightsReady.recordset[0]?.ready === 1) {
    const rights = await pool.request().query<{
      fkRightsUserId: number; MenuCode: string; ActionCode: string; AllowFlg: string;
    }>(`
      SELECT fkRightsUserId, MenuCode, ActionCode, AllowFlg
      FROM mkt.PRB_ActionRights WHERE ClientCode=N'DEFAULT'
    `);
    for (const row of rights.recordset) {
      if (row.AllowFlg === "Y") {
        byAccount.get(Number(row.fkRightsUserId))?.permissions?.push(`${row.MenuCode}:${row.ActionCode}`);
      }
    }
  }

  const rows: ManagedWebUser[] = [...byAccount.values()];
  for (const row of employeeOnly.recordset) {
    const employeeId = Number(row.EmployeeId);
    rows.push({
      id: -employeeId,
      accountId: null,
      hasWebAccount: false,
      employeeOnly: true,
      employeeProfileEditable: true,
      loginId: "",
      name: row.EmployeeName.trim(),
      admin: false,
      marketing: true,
      active: row.ArchivedFlg !== "Y",
      sections: [],
      permissions: [],
      employeeId,
      contactNumber: row.ContactNumber.trim(),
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
    const employeeOnly = input.employeeOnly === true || input.id < 0;
    const isNewEmployee = employeeOnly && input.id === 0;
    const createAccount = input.createAccount === true;
    let accountId = input.accountId ?? (input.id > 0 ? input.id : null);
    if (employeeOnly && accountId !== null) throw new ApiError(400, "An employee without an account cannot be linked to a user account.");
    if (!employeeOnly && accountId === null && !createAccount) {
      throw new ApiError(400, "Choose an employee type with credentials.");
    }
    if (createAccount && (input.id !== 0 || employeeOnly || accountId !== null)) {
      throw new ApiError(400, "A new account can only be created with a new employee.");
    }

    await assertActionRight(actor, "users", input.id === 0 ? "create" : "edit");
    const employeesReady = await employeeStorageInstalled();
    if (!employeesReady) {
      throw new ApiError(503, "Install employee migration 006 and user-account migration 017 before managing employee profiles.");
    }
    const { sections, permissions } = validateSectionAccess(input);
    const actionRightsReady = await requirePrismPool().request().query<{ ready: number }>(`
      SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_ActionRights', N'U') IS NOT NULL THEN 1 ELSE 0 END AS ready
    `);
    if (input.permissions !== undefined && actionRightsReady.recordset[0]?.ready !== 1) {
      throw new ApiError(503, "The detailed permissions migration must be installed before setting action permissions.");
    }
    if (actionRightsReady.recordset[0]?.ready === 1 && input.permissions === undefined && !employeeOnly) {
      throw new ApiError(400, "Action permissions are required for account access.");
    }

    const name = input.name.trim();
    const loginId = input.loginId.trim();
    if (!name || name.length > 200) throw new ApiError(400, "Enter a valid name.");
    if (employeeOnly) {
      if (!name || input.admin || input.password) {
        throw new ApiError(400, "An employee without an account needs an employee name and must not have login credentials.");
      }
      const contactNumber = input.contactNumber?.trim() ?? "";
      if (!contactNumber || contactNumber.length > 30) {
        throw new ApiError(400, "Employee contact number is required (up to 30 characters).");
      }
    } else if (createAccount) {
      if (loginId.length < 1 || loginId.length > 20) {
        throw new ApiError(400, "Login ID must contain 1 to 20 characters.");
      }
      if (name.length > 20) {
        throw new ApiError(400, "Employee names for credentialed accounts must be 20 characters or fewer.");
      }
      const password = input.password ?? "";
      if (password.length < 12 || password.length > 20) {
        throw new ApiError(400, "The shared desktop and PRISM password must contain 12 to 20 characters.");
      }
      if (!/^[\x20-\x7E]+$/.test(password)) {
        throw new ApiError(400, "The shared password must use standard English letters, numbers, and symbols.");
      }
    } else if (loginId.length < 1 || loginId.length > 20) {
      throw new ApiError(400, "Login ID must contain 1 to 20 characters.");
    }

    const pool = requirePrismPool();
    const companiesReady = await companyIsolationInstalled();
    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    const t = transaction;

    if (employeeOnly) {
      const employeeId = input.id < 0 ? -input.id : 0;
      let oldEmployee: {
        EmployeeId: number; EmployeeName: string; ContactNumber: string;
        OwnerAdminUserId: number; ArchivedFlg: string;
      } | undefined;
      if (!isNewEmployee) {
        oldEmployee = (await t.request().input("employeeId", sql.BigInt, employeeId)
          .query<typeof oldEmployee extends undefined ? never : NonNullable<typeof oldEmployee>>(`
            SELECT EmployeeId, EmployeeName, ContactNumber, OwnerAdminUserId, ArchivedFlg
            FROM mkt.Employee WITH (UPDLOCK, HOLDLOCK)
            WHERE EmployeeId=@employeeId AND WebUserId IS NULL
          `)).recordset[0];
        if (!oldEmployee) throw new ApiError(404, "The employee profile no longer exists.");
        assertEmployeeOwner(Number(oldEmployee.OwnerAdminUserId), actor.UserId);
        if (oldEmployee.ArchivedFlg === "Y") throw new ApiError(409, "Restore this employee from Archive before editing.");
      }
      let savedEmployeeId = employeeId;
      if (isNewEmployee) {
        const companyColumn = await t.request().query<{ installed: number }>(`
          SELECT CASE WHEN COL_LENGTH(N'mkt.Employee', N'fkCompId') IS NULL THEN 0 ELSE 1 END AS installed
        `);
        if (companyColumn.recordset[0]?.installed !== 1) {
          throw new ApiError(503, "Run employee company migration 013 before creating employees.");
        }
        const created = await t.request()
          .input("name", sql.NVarChar(200), name)
          .input("contact", sql.NVarChar(30), input.contactNumber!.trim())
          .input("owner", sql.BigInt, actor.UserId)
          .input("companyId", sql.BigInt, actor.CompanyId)
          .query<{ EmployeeId: number }>(`
            INSERT INTO mkt.Employee
              (WebUserId, EmployeeName, ContactNumber, OwnerAdminUserId, fkCompId,
               ArchivedFlg, CreatedAt, ModifiedAt)
            OUTPUT INSERTED.EmployeeId
            VALUES (NULL, @name, @contact, @owner, @companyId, 'N', SYSUTCDATETIME(), SYSUTCDATETIME())
          `);
        savedEmployeeId = Number(created.recordset[0]?.EmployeeId);
      } else {
        await t.request().input("employeeId", sql.BigInt, savedEmployeeId)
          .input("name", sql.NVarChar(200), name)
          .input("contact", sql.NVarChar(30), input.contactNumber!.trim())
          .query(`
            UPDATE mkt.Employee
            SET EmployeeName=@name, ContactNumber=@contact, ModifiedAt=SYSUTCDATETIME()
            WHERE EmployeeId=@employeeId AND WebUserId IS NULL
          `);
      }
      await insertPrbAudit(t, {
        userId: actor.UserId,
        tableName: "mkt.Employee",
        recordId: String(savedEmployeeId),
        action: isNewEmployee ? "INSERT" : "UPDATE",
        entityType: "users",
        recordLabel: name,
        oldValue: oldEmployee ? JSON.stringify({
          name: oldEmployee.EmployeeName.trim(),
          contactNumber: oldEmployee.ContactNumber.trim(),
        }) : null,
        newValue: JSON.stringify({ name, contactNumber: input.contactNumber!.trim(), hasAccount: false }),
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
        .input("alias", sql.VarChar(15), loginId.slice(0, 15))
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
    const isAdmin = prismUser.AdminFlg.trim().toUpperCase() === "Y";
    if (input.admin !== isAdmin) {
      throw new ApiError(400, "Admin status is set when the employee account is created and cannot be changed here.");
    }
    const inputId = input.id;
    const oldWebLogin = (await t.request().input("id", sql.BigInt, accountId)
      .query<{ ActiveFlg: string }>(`
        SELECT ActiveFlg FROM mkt.PRB_WebLogin WITH (UPDLOCK, HOLDLOCK)
        WHERE fkLoginUserId=@id
      `)).recordset[0];
    if (!oldWebLogin && !input.password) {
      throw new ApiError(400, "Set an initial PRISM password when enabling web access for this account.");
    }
    if (oldWebLogin && input.password && actor.AdminFlg !== "Y") {
      throw new ApiError(403, "Only an admin employee can change an existing PRISM password.");
    }
    if (input.id === actor.UserId && !input.active) {
      throw new ApiError(400, "You cannot deactivate your own PRISM sign-in.");
    }

    const existingEmployee = employeesReady
      ? (await t.request().input("id", sql.BigInt, accountId).query<{
          EmployeeId: number; OwnerAdminUserId: number; ContactNumber: string; ArchivedFlg: string;
        }>(`
          SELECT EmployeeId, OwnerAdminUserId, ContactNumber, ArchivedFlg
          FROM mkt.Employee WITH (UPDLOCK, HOLDLOCK) WHERE WebUserId=@id
        `)).recordset[0]
      : undefined;
    const canEditEmployeeProfile = !existingEmployee
      || Number(existingEmployee.OwnerAdminUserId) === actor.UserId;
    if (existingEmployee && canEditEmployeeProfile) {
      assertEmployeeOwner(Number(existingEmployee.OwnerAdminUserId), actor.UserId);
      if (existingEmployee.ArchivedFlg === "Y" && input.marketing) {
        throw new ApiError(409, "Restore this employee from Archive before editing the profile.");
      }
    }
    const contactNumber = input.contactNumber?.trim() ?? "";
    const saveEmployee = true;
    const updateEmployeeProfile = saveEmployee && canEditEmployeeProfile;
    if (updateEmployeeProfile && (!contactNumber || contactNumber.length > 30)) {
      throw new ApiError(400, "Employee contact number is required (up to 30 characters).");
    }

    const previousScopes = new Map<string, string>();
    if (oldWebLogin) {
      const rows = await t.request().input("id", sql.BigInt, accountId).query<{ MenuCode: string; ScopeFlg: string }>(`
          SELECT MenuCode, ScopeFlg FROM mkt.PRB_UserRights
          WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND AllowFlg='Y'
        `);
      for (const row of rows.recordset) previousScopes.set(row.MenuCode, row.ScopeFlg);
    }
    const previousSections = [...previousScopes.keys()];
    const previousPermissions = oldWebLogin && actionRightsReady.recordset[0]?.ready === 1
      ? (await t.request().input("id", sql.BigInt, accountId).query<{ MenuCode: string; ActionCode: string }>(`
          SELECT MenuCode, ActionCode FROM mkt.PRB_ActionRights
          WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND AllowFlg='Y'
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

    if (companiesReady) {
      const membership = await t.request()
        .input("id", sql.BigInt, accountId)
        .input("companyId", sql.BigInt, actor.CompanyId)
        .query<{ invalid: number }>(`
          SELECT CASE WHEN EXISTS (
            SELECT 1 FROM mkt.PRB_CompanyMembership
            WHERE fkWebUserId=@id AND fkCompanyId<>@companyId
          ) THEN 1 ELSE 0 END AS invalid
        `);
      if (membership.recordset[0]?.invalid === 1) {
        throw new ApiError(409, "This employee account belongs to a different company.");
      }
      await t.request().input("id", sql.BigInt, accountId)
        .input("companyId", sql.BigInt, actor.CompanyId)
        .query(`
          IF NOT EXISTS (SELECT 1 FROM mkt.PRB_CompanyMembership WHERE fkWebUserId=@id)
            INSERT INTO mkt.PRB_CompanyMembership (fkCompanyId, fkWebUserId) VALUES (@companyId, @id);
        `);
    }

    if (updateEmployeeProfile) {
      if (existingEmployee) {
        await t.request().input("id", sql.BigInt, accountId)
          .input("name", sql.VarChar(20), prismUser.UserName.trim())
          .input("contact", sql.NVarChar(30), contactNumber)
          .query(`
            UPDATE mkt.Employee SET EmployeeName=@name, ContactNumber=@contact,
              ModifiedAt=SYSUTCDATETIME()
            WHERE WebUserId=@id AND ArchivedFlg='N'
          `);
      } else {
        await t.request().input("id", sql.BigInt, accountId)
          .input("name", sql.VarChar(20), prismUser.UserName.trim())
          .input("contact", sql.NVarChar(30), contactNumber)
          .input("owner", sql.BigInt, actor.UserId)
          .input("companyId", sql.BigInt, actor.CompanyId)
          .query(`
            INSERT INTO mkt.Employee
              (WebUserId, EmployeeName, ContactNumber, OwnerAdminUserId, fkCompId,
               ArchivedFlg, CreatedAt, ModifiedAt)
            VALUES (@id, @name, @contact, @owner, @companyId, 'N', SYSUTCDATETIME(), SYSUTCDATETIME())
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
          IF EXISTS (SELECT 1 FROM mkt.PRB_UserRights WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND MenuCode=@menu)
            UPDATE mkt.PRB_UserRights
            SET AllowFlg=@allowed, ScopeFlg=@scope, fkUserID=@actor, ModifiedDate=SYSUTCDATETIME()
            WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND MenuCode=@menu;
          ELSE
            INSERT INTO mkt.PRB_UserRights
              (fkRightsUserId, ClientCode, MenuCode, AllowFlg, ScopeFlg, fkUserIDO, fkUserID, CreateDate, ModifiedDate)
            VALUES (@id, N'DEFAULT', @menu, @allowed, @scope, @actor, @actor, SYSUTCDATETIME(), SYSUTCDATETIME());
        `);
    }
    if (actionRightsReady.recordset[0]?.ready === 1) {
      for (const section of allowedSections) {
        for (const action of ["create", "edit", "delete"]) {
          await t.request().input("id", sql.BigInt, accountId)
            .input("menu", sql.NVarChar(80), section)
            .input("action", sql.NVarChar(16), action)
            .input("allowed", sql.Char(1), permissions.includes(`${section}:${action}`) ? "Y" : "N")
            .input("actor", sql.BigInt, actor.UserId)
            .query(`
              IF EXISTS (SELECT 1 FROM mkt.PRB_ActionRights
                WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND MenuCode=@menu AND ActionCode=@action)
                UPDATE mkt.PRB_ActionRights SET AllowFlg=@allowed, fkUserID=@actor, ModifiedDate=SYSUTCDATETIME()
                WHERE fkRightsUserId=@id AND ClientCode=N'DEFAULT' AND MenuCode=@menu AND ActionCode=@action;
              ELSE
                INSERT INTO mkt.PRB_ActionRights
                  (fkRightsUserId, ClientCode, MenuCode, ActionCode, AllowFlg, fkUserIDO, fkUserID, CreateDate, ModifiedDate)
                VALUES (@id, N'DEFAULT', @menu, @action, @allowed, @actor, @actor, SYSUTCDATETIME(), SYSUTCDATETIME());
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
        employeeProfile: saveEmployee,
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
