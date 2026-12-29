import { Router, type IRouter, type Response } from "express";
import sql from "mssql";
import {
  BootstrapPrismAdminBody,
  ChangePrismPasswordBody,
  ChangePrismPasswordResponse,
  GetAuthSessionResponse,
  LoginPrismUserBody,
  type AuthUser,
} from "@workspace/api-zod";
import {
  clearSessionCookie,
  constantTimeStringEqual,
  createSessionCookie,
  getSessionUser,
  hashWebPassword,
  setNoStore,
  verifyWebPassword,
} from "../lib/prism-auth";
import {
  ApiError,
  assertPrbSchema,
  insertPrbAudit,
  requirePrismPool,
} from "../lib/prism-database";
import { logger } from "../lib/logger";
import { loadCurrentWebUser, webUserManagementInstalled } from "../lib/prism-web-users";
import { companyIsolationInstalled, listCompanies, resolveCompany } from "../lib/prism-company";

const router: IRouter = Router();
const minimumPasswordLength = 12;

function toAuthUser(row: {
  UserId: number;
  UserName: string;
  UserLoginId: string;
  AdminFlg: string;
}): AuthUser {
  const isAdmin = row.AdminFlg.trim().toUpperCase() === "Y";
  return {
    UserId: Number(row.UserId),
    UserName: row.UserName.trim(),
    UserLoginId: row.UserLoginId.trim(),
    Role: isAdmin ? "Admin" : "Marketing Executive",
    AdminFlg: isAdmin ? "Y" : "N",
  };
}

function sendAuthError(response: Response, error: unknown): void {
  if (error instanceof ApiError) {
    response.status(error.status).json({ error: error.message });
    return;
  }
  logger.error(
    { errorName: error instanceof Error ? error.name : "UnknownError" },
    "PRISM authentication request failed",
  );
  response.status(500).json({ error: "The sign-in request could not be completed." });
}

function authSession(user: AuthUser | null, setupRequired: boolean, companies: Array<{ id: number; name: string }> = []) {
  return GetAuthSessionResponse.parse({
    authenticated: Boolean(user),
    user,
    setupRequired,
    companies,
  });
}

router.get("/auth/session", async (request, response) => {
  setNoStore(response);
  const sessionUser = getSessionUser(request);
  try {
    const pool = requirePrismPool();
    await assertPrbSchema(pool);
    if (!(await webUserManagementInstalled())) {
      throw new ApiError(503, "Run the reviewed user-account migration before signing in.");
    }
    const companies = await listCompanies();
    const setupResult = await pool
      .request()
      .query<{ LoginCount: number }>(`
        SELECT COUNT_BIG(*) AS [LoginCount]
        FROM [mkt].[PRB_WebLogin]
      `);
    const setupRequired = Number(setupResult.recordset[0]?.LoginCount ?? 0) === 0;
    if (!sessionUser) {
      response.json(authSession(null, setupRequired, companies));
      return;
    }

    const user = await loadCurrentWebUser(sessionUser.UserId, sessionUser.CompanyId);
    if (!user) {
      clearSessionCookie(response);
      response.json(authSession(null, setupRequired, companies));
      return;
    }
    response.json(authSession(user, setupRequired, companies));
  } catch (error) {
    sendAuthError(response, error);
  }
});

router.post("/auth/bootstrap", async (request, response) => {
  setNoStore(response);
  const parsed = BootstrapPrismAdminBody.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: "Provide a valid Management (Admin) login and password." });
    return;
  }
  const input = parsed.data;
  if (input.password.length < minimumPasswordLength) {
    response.status(400).json({ error: "Use a password with at least 12 characters." });
    return;
  }

  const bootstrapToken = process.env["PRISM_WEB_BOOTSTRAP_TOKEN"];
  if (
    !bootstrapToken ||
    !constantTimeStringEqual(input.bootstrapToken, bootstrapToken)
  ) {
    response.status(403).json({ error: "Initial Management setup is not enabled." });
    return;
  }

  let transaction: sql.Transaction | null = null;
  try {
    const pool = requirePrismPool();
    await assertPrbSchema(pool);
    if (!(await webUserManagementInstalled())) {
      throw new ApiError(503, "Run the reviewed user-account migration before setting up sign-in.");
    }
    const companies = await listCompanies();
    const companyId = input.CompanyId ?? (companies.length === 1 ? companies[0]?.id : undefined);
    if (!companyId || !companies.some(company => company.id === companyId)) {
      throw new ApiError(400, "Select a company.");
    }
    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    const companiesReady = await companyIsolationInstalled();
    const existingLogins = await transaction.request().input("companyId", sql.BigInt, companyId).query<{ LoginCount: number }>(companiesReady ? `
      SELECT COUNT_BIG(*) AS LoginCount
      FROM mkt.PRB_CompanyMembership AS membership WITH (UPDLOCK, HOLDLOCK)
      INNER JOIN dbo.mUser AS prismUser ON prismUser.pkUserId=membership.fkWebUserId
      INNER JOIN mkt.PRB_WebLogin AS login ON login.fkLoginUserId=prismUser.pkUserId
      WHERE membership.fkCompanyId=@companyId AND prismUser.AdminFlg='Y' AND prismUser.Active='Y'
    ` : `
      SELECT COUNT_BIG(*) AS [LoginCount] FROM [mkt].[PRB_WebLogin] WITH (UPDLOCK, HOLDLOCK)
    `);
    if (Number(existingLogins.recordset[0]?.LoginCount ?? 0) > 0) {
      throw new ApiError(409, "Initial Management account setup has already been completed.");
    }

    const userResult = await transaction
      .request()
      .input("UserLoginId", sql.VarChar(20), input.UserLoginId.trim())
      .input("CompanyId", sql.BigInt, companyId)
      .query<{ UserId: number; UserName: string; UserLoginId: string; AdminFlg: string; CompanyId: number }>(`
        SELECT [pkUserId] AS [UserId], [UserName], [UserLoginId], [AdminFlg], [fkCompId] AS [CompanyId]
        FROM [dbo].[mUser]
        WHERE [UserLoginId] = @UserLoginId
          AND [fkCompId] = @CompanyId
          AND [AdminFlg] = 'Y'
          AND [Active] = 'Y'
      `);
    const userRow = userResult.recordset[0];
    if (!userRow || Number(userRow.CompanyId) !== companyId) {
      throw new ApiError(403, "The login must match an active Prism Management user (Admin).");
    }

    const user = { ...toAuthUser(userRow), CompanyId: companyId };
    if (companiesReady) {
      const conflict = await transaction.request().input("id", sql.BigInt, user.UserId)
        .input("login", sql.VarChar(20), user.UserLoginId).query<{ conflict: number }>(`
          SELECT CASE WHEN EXISTS (SELECT 1 FROM mkt.PRB_WebLogin WHERE fkLoginUserId=@id)
            OR EXISTS (SELECT 1 FROM mkt.PRB_CompanyMembership WHERE fkWebUserId=@id)
            OR EXISTS (SELECT 1 FROM dbo.mUser WHERE UserLoginId=@login AND pkUserId<>@id)
          THEN 1 ELSE 0 END AS conflict
        `);
      if (conflict.recordset[0]?.conflict === 1)
        throw new ApiError(409, "This Management user (Admin) already has a web account or the login ID is in use.");
    }
    const now = new Date();
    const passwordHash = hashWebPassword(input.password);
    await transaction
      .request()
      .input("UserId", sql.BigInt, user.UserId)
      .input("PwdHash", sql.NVarChar(512), passwordHash)
      .input("Now", sql.DateTime2(3), now)
      .query(`
        INSERT INTO [mkt].[PRB_WebLogin]
          ([fkLoginUserId], [PwdHash], [LockedFlg], [FailedLoginCount], [ActiveFlg],
           [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
        VALUES
          (@UserId, @PwdHash, 'N', 0, 'Y', @UserId, @UserId, @Now, @Now)
      `);
    if (companiesReady) {
      await transaction.request()
        .input("id", sql.BigInt, user.UserId)
        .input("companyId", sql.BigInt, companyId)
        .input("userName", sql.NVarChar(200), user.UserName)
        .query(`
          INSERT INTO mkt.PRB_CompanyMembership (fkCompanyId, fkWebUserId)
          SELECT @companyId, @id WHERE NOT EXISTS (SELECT 1 FROM mkt.PRB_CompanyMembership WHERE fkWebUserId=@id);
          INSERT INTO mkt.Employee
            (WebUserId, EmployeeName, ContactNumber, OwnerAdminUserId, fkCompId,
             ArchivedFlg, CreatedAt, ModifiedAt)
          SELECT @id, @userName, N'', @id, @companyId, 'N', SYSUTCDATETIME(), SYSUTCDATETIME()
          WHERE NOT EXISTS (SELECT 1 FROM mkt.Employee WHERE WebUserId=@id);
          INSERT INTO mkt.PRB_UserRights (fkRightsUserId, ClientCode, MenuCode, AllowFlg, ScopeFlg, fkUserIDO, fkUserID, CreateDate, ModifiedDate)
          SELECT @id, N'DEFAULT', menu.MenuCode, 'Y', N'all', @id, @id, SYSUTCDATETIME(), SYSUTCDATETIME()
          FROM (VALUES (N'workspace'),(N'enquiries'),(N'quotes'),(N'clients'),(N'contacts'),(N'projects'),(N'users')) AS menu(MenuCode)
          WHERE NOT EXISTS (SELECT 1 FROM mkt.PRB_UserRights AS rights WHERE rights.fkRightsUserId=@id AND rights.ClientCode=N'DEFAULT' AND rights.MenuCode=menu.MenuCode);
          IF OBJECT_ID(N'mkt.PRB_ActionRights', N'U') IS NOT NULL
            INSERT INTO mkt.PRB_ActionRights (fkRightsUserId, ClientCode, MenuCode, ActionCode, AllowFlg, fkUserIDO, fkUserID, CreateDate, ModifiedDate)
            SELECT @id, N'DEFAULT', menu.MenuCode, action.ActionCode, 'Y', @id, @id, SYSUTCDATETIME(), SYSUTCDATETIME()
            FROM (VALUES (N'workspace'),(N'enquiries'),(N'quotes'),(N'clients'),(N'contacts'),(N'projects'),(N'users')) AS menu(MenuCode)
            CROSS JOIN (VALUES (N'create'),(N'edit'),(N'delete')) AS action(ActionCode)
            WHERE (action.ActionCode<>N'delete' OR menu.MenuCode NOT IN (N'workspace', N'users'))
              AND NOT EXISTS (SELECT 1 FROM mkt.PRB_ActionRights AS rights WHERE rights.fkRightsUserId=@id AND rights.ClientCode=N'DEFAULT' AND rights.MenuCode=menu.MenuCode AND rights.ActionCode=action.ActionCode);
        `);
    }
    await insertPrbAudit(transaction, {
      userId: user.UserId,
      tableName: "mkt.PRB_WebLogin",
      recordId: String(user.UserId),
      action: "INSERT",
      entityType: "authentication",
      recordLabel: user.UserName,
      summary: `Set up web login for ${user.UserName}`,
      newValue: JSON.stringify({ userId: user.UserId, loginId: user.UserLoginId }),
    });
    await transaction.commit();
    transaction = null;

    createSessionCookie(response, user);
    response.status(201).json(authSession(user, false, companies));
  } catch (error) {
    if (transaction) await transaction.rollback().catch(() => undefined);
    sendAuthError(response, error);
  }
});

router.post("/auth/login", async (request, response) => {
  setNoStore(response);
  const parsed = LoginPrismUserBody.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: "Provide a valid login and password." });
    return;
  }
  const { UserLoginId, password, CompanyId } = parsed.data;

  let transaction: sql.Transaction | null = null;
  try {
    const pool = requirePrismPool();
    await assertPrbSchema(pool);
    if (!(await webUserManagementInstalled())) {
      throw new ApiError(503, "Run the reviewed user-account migration before signing in.");
    }
    const companies = await listCompanies();
    const requestedCompany = CompanyId ?? (companies.length === 1 ? companies[0]?.id : undefined);
    if (!requestedCompany) throw new ApiError(400, "Select a company.");
    const userResult = await pool
      .request()
      .input("UserLoginId", sql.VarChar(20), UserLoginId.trim())
      .query<{ UserId: number; UserName: string; UserLoginId: string; AdminFlg: string }>(`
        SELECT [pkUserId] AS [UserId], [UserName], [UserLoginId], [AdminFlg]
        FROM [dbo].[mUser]
        WHERE [UserLoginId] = @UserLoginId AND [Active] = 'Y'
      `);
    const userRow = userResult.recordset[0];
    if (!userRow) {
      response.status(401).json({ error: "Invalid login or password." });
      return;
    }
    const companyId = await resolveCompany(Number(userRow.UserId), requestedCompany);
    if (companyId === null) {
      response.status(401).json({ error: "Invalid login or password." });
      return;
    }

    const loginResult = await pool
      .request()
      .input("UserId", sql.BigInt, userRow.UserId)
      .query<{
        PwdHash: string;
        LockedFlg: string;
        LockedUntil: Date | null;
        ActiveFlg: string;
      }>(`
        SELECT [PwdHash], [LockedFlg], [LockedUntil], [ActiveFlg]
        FROM [mkt].[PRB_WebLogin]
        WHERE [fkLoginUserId] = @UserId
      `);
    const login = loginResult.recordset[0];
    if (
      !login ||
      login.ActiveFlg.trim().toUpperCase() !== "Y" ||
      (login.LockedFlg.trim().toUpperCase() === "Y" &&
        login.LockedUntil !== null &&
        login.LockedUntil.getTime() > Date.now())
    ) {
      response.status(401).json({ error: "Invalid login or password." });
      return;
    }

    if (!verifyWebPassword(password, login.PwdHash)) {
      await pool
        .request()
        .input("UserId", sql.BigInt, userRow.UserId)
        .query(`
          UPDATE [mkt].[PRB_WebLogin]
          SET [FailedLoginCount] = [FailedLoginCount] + 1,
              [LockedFlg] = CASE WHEN [FailedLoginCount] + 1 >= 5 THEN 'Y' ELSE 'N' END,
              [LockedUntil] = CASE
                WHEN [FailedLoginCount] + 1 >= 5 THEN DATEADD(MINUTE, 15, SYSUTCDATETIME())
                ELSE NULL
              END,
              [ModifiedDate] = SYSUTCDATETIME()
          WHERE [fkLoginUserId] = @UserId
        `);
      response.status(401).json({ error: "Invalid login or password." });
      return;
    }

    transaction = new sql.Transaction(pool);
    await transaction.begin();
    await transaction
      .request()
      .input("UserId", sql.BigInt, userRow.UserId)
      .query(`
        UPDATE [mkt].[PRB_WebLogin]
        SET [LastLogin] = SYSUTCDATETIME(),
            [FailedLoginCount] = 0,
            [LockedFlg] = 'N',
            [LockedUntil] = NULL,
            [ModifiedDate] = SYSUTCDATETIME()
        WHERE [fkLoginUserId] = @UserId
      `);
    await transaction.commit();
    transaction = null;

    const user = { ...toAuthUser(userRow), CompanyId: companyId };
    createSessionCookie(response, user);
    response.json(authSession(user, false, companies));
  } catch (error) {
    if (transaction) await transaction.rollback().catch(() => undefined);
    sendAuthError(response, error);
  }
});

router.post("/auth/change-password", async (request, response) => {
  setNoStore(response);
  const parsed = ChangePrismPasswordBody.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: "Provide the login, current password, and a new password with at least 12 characters." });
    return;
  }

  const input = parsed.data;
  const sessionUser = getSessionUser(request);
  let transaction: sql.Transaction | null = null;
  try {
    const pool = requirePrismPool();
    await assertPrbSchema(pool);
    if (!(await webUserManagementInstalled())) {
      throw new ApiError(503, "Run the reviewed user-account migration before changing passwords.");
    }

    const userResult = await pool.request()
      .input("loginId", sql.VarChar(20), input.UserLoginId.trim())
      .query<{ UserId: number; UserName: string; UserLoginId: string; AdminFlg: string }>(`
        SELECT pkUserId AS UserId, UserName, UserLoginId, AdminFlg
        FROM dbo.mUser
        WHERE UserLoginId=@loginId AND Active='Y'
      `);
    const userRow = userResult.recordset[0];
    if (!userRow) {
      response.status(401).json({ error: "The current password could not be verified for this PRISM account." });
      return;
    }

    const userId = Number(userRow.UserId);
    const companyId = await resolveCompany(userId, input.CompanyId);
    if (companyId === null) {
      response.status(401).json({ error: "The current password could not be verified for this PRISM account." });
      return;
    }
    if (sessionUser && (sessionUser.UserId !== userId || sessionUser.CompanyId !== companyId)) {
      response.status(403).json({ error: "You can change only your own PRISM web password." });
      return;
    }

    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    const activeUserResult = await transaction.request()
      .input("userId", sql.BigInt, userId)
      .input("loginId", sql.VarChar(20), input.UserLoginId.trim())
      .query<{ Active: string }>(`
        SELECT Active
        FROM dbo.mUser WITH (UPDLOCK, HOLDLOCK)
        WHERE pkUserId=@userId AND UserLoginId=@loginId
      `);
    if (activeUserResult.recordset[0]?.Active.trim().toUpperCase() !== "Y") {
      await transaction.commit();
      transaction = null;
      response.status(401).json({ error: "The current password could not be verified for this PRISM account." });
      return;
    }

    const loginResult = await transaction.request()
      .input("userId", sql.BigInt, userId)
      .query<{
        PwdHash: string;
        LockedFlg: string;
        LockedUntil: Date | null;
        ActiveFlg: string;
      }>(`
        SELECT PwdHash, LockedFlg, LockedUntil, ActiveFlg
        FROM mkt.PRB_WebLogin WITH (UPDLOCK, HOLDLOCK)
        WHERE fkLoginUserId=@userId
      `);
    const login = loginResult.recordset[0];
    if (
      !login ||
      login.ActiveFlg.trim().toUpperCase() !== "Y" ||
      (login.LockedFlg.trim().toUpperCase() === "Y" &&
        login.LockedUntil !== null &&
        login.LockedUntil.getTime() > Date.now())
    ) {
      await transaction.commit();
      transaction = null;
      response.status(401).json({ error: "The current password could not be verified for this PRISM account." });
      return;
    }

    if (!verifyWebPassword(input.currentPassword, login.PwdHash)) {
      await transaction.request()
        .input("userId", sql.BigInt, userId)
        .query(`
          UPDATE mkt.PRB_WebLogin
          SET FailedLoginCount=FailedLoginCount + 1,
              LockedFlg=CASE WHEN FailedLoginCount + 1 >= 5 THEN 'Y' ELSE 'N' END,
              LockedUntil=CASE
                WHEN FailedLoginCount + 1 >= 5 THEN DATEADD(MINUTE, 15, SYSUTCDATETIME())
                ELSE NULL
              END,
              ModifiedDate=SYSUTCDATETIME()
          WHERE fkLoginUserId=@userId
        `);
      await transaction.commit();
      transaction = null;
      response.status(401).json({ error: "The current password could not be verified for this PRISM account." });
      return;
    }

    const passwordHash = hashWebPassword(input.newPassword);
    await transaction.request()
      .input("userId", sql.BigInt, userId)
      .input("passwordHash", sql.NVarChar(512), passwordHash)
      .query(`
        UPDATE mkt.PRB_WebLogin
        SET PwdHash=@passwordHash, FailedLoginCount=0, LockedFlg='N',
            LockedUntil=NULL, ModifiedDate=SYSUTCDATETIME()
        WHERE fkLoginUserId=@userId
      `);
    await insertPrbAudit(transaction, {
      userId,
      tableName: "mkt.PRB_WebLogin",
      recordId: String(userId),
      action: "UPDATE",
      entityType: "authentication",
      recordLabel: userRow.UserName.trim(),
      summary: `Changed PRISM web password for ${userRow.UserName.trim()}`,
      newValue: JSON.stringify({ userId, loginId: userRow.UserLoginId.trim(), credential: "web" }),
    });
    await transaction.commit();
    transaction = null;

    response.json(ChangePrismPasswordResponse.parse({ changed: true }));
  } catch (error) {
    if (transaction) await transaction.rollback().catch(() => undefined);
    sendAuthError(response, error);
  }
});

router.post("/auth/logout", (_request, response) => {
  setNoStore(response);
  clearSessionCookie(response);
  response.status(204).end();
});

export default router;
