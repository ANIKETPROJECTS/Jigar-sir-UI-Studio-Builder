import { Router, type IRouter, type Response } from "express";
import sql from "mssql";
import {
  BootstrapPrismAdminBody,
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

function authSession(user: AuthUser | null, setupRequired: boolean) {
  return GetAuthSessionResponse.parse({
    authenticated: Boolean(user),
    user,
    setupRequired,
  });
}

router.get("/auth/session", async (request, response) => {
  setNoStore(response);
  const sessionUser = getSessionUser(request);
  try {
    const pool = requirePrismPool();
    await assertPrbSchema(pool);
    const setupResult = await pool
      .request()
      .query<{ LoginCount: number }>(`
        SELECT COUNT_BIG(*) AS [LoginCount]
        FROM [mkt].[PRB_WebLogin]
      `);
    const setupRequired = Number(setupResult.recordset[0]?.LoginCount ?? 0) === 0;
    if (!sessionUser) {
      response.json(authSession(null, setupRequired));
      return;
    }

    const user = await loadCurrentWebUser(sessionUser.UserId);
    if (!user) {
      clearSessionCookie(response);
      response.json(authSession(null, setupRequired));
      return;
    }
    response.json(authSession(user, setupRequired));
  } catch (error) {
    sendAuthError(response, error);
  }
});

router.post("/auth/bootstrap", async (request, response) => {
  setNoStore(response);
  const parsed = BootstrapPrismAdminBody.safeParse(request.body);
  if (!parsed.success) {
    response.status(400).json({ error: "Provide a valid admin login and password." });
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
    response.status(403).json({ error: "First-admin setup is not enabled." });
    return;
  }

  let transaction: sql.Transaction | null = null;
  try {
    const pool = requirePrismPool();
    await assertPrbSchema(pool);
    transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

    const existingLogins = await transaction.request().query<{ LoginCount: number }>(`
      SELECT COUNT_BIG(*) AS [LoginCount]
      FROM [mkt].[PRB_WebLogin] WITH (UPDLOCK, HOLDLOCK)
    `);
    if (Number(existingLogins.recordset[0]?.LoginCount ?? 0) > 0) {
      throw new ApiError(409, "First-admin setup has already been completed.");
    }

    const userResult = await transaction
      .request()
      .input("UserLoginId", sql.VarChar(20), input.UserLoginId.trim())
      .query<{ UserId: number; UserName: string; UserLoginId: string; AdminFlg: string }>(`
        SELECT [pkUserId] AS [UserId], [UserName], [UserLoginId], [AdminFlg]
        FROM [dbo].[mUser]
        WHERE [UserLoginId] = @UserLoginId
          AND [AdminFlg] = 'Y'
          AND [Active] = 'Y'
      `);
    const userRow = userResult.recordset[0];
    if (!userRow) {
      throw new ApiError(403, "The login must match an active Prism administrator.");
    }

    const user = toAuthUser(userRow);
    const now = new Date();
    const passwordHash = hashWebPassword(input.password);
    await transaction
      .request()
      .input("UserId", sql.BigInt, user.UserId)
      .input("PwdHash", sql.NVarChar(512), passwordHash)
      .input("Now", sql.DateTime2(3), now)
      .query(`
        INSERT INTO [mkt].[PRB_WebLogin]
          ([fkLoginUserId], [PwdHash], [LockedFlg], [FailedLoginCount],
           [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
        VALUES
          (@UserId, @PwdHash, 'N', 0, @UserId, @UserId, @Now, @Now)
      `);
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
    response.status(201).json(authSession(user, false));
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
  const { UserLoginId, password } = parsed.data;

  let transaction: sql.Transaction | null = null;
  try {
    const pool = requirePrismPool();
    await assertPrbSchema(pool);
    const webUsersEnabled = await webUserManagementInstalled();
    const userResult = await pool
      .request()
      .input("UserLoginId", sql.NVarChar(80), UserLoginId.trim())
      .query<{ UserId: number; UserName: string; UserLoginId: string; AdminFlg: string }>(webUsersEnabled ? `
        SELECT WebUserId AS UserId, DisplayName AS UserName, LoginId AS UserLoginId, AdminFlg
        FROM mkt.PRB_WebUser
        WHERE LoginId = @UserLoginId AND ActiveFlg = 'Y'
      ` : `
        SELECT [pkUserId] AS [UserId], [UserName], [UserLoginId], [AdminFlg]
        FROM [dbo].[mUser]
        WHERE [UserLoginId] = @UserLoginId AND [Active] = 'Y'
      `);
    const userRow = userResult.recordset[0];
    if (!userRow) {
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
      }>(`
        SELECT [PwdHash], [LockedFlg], [LockedUntil]
        FROM [mkt].[PRB_WebLogin]
        WHERE [fkLoginUserId] = @UserId
      `);
    const login = loginResult.recordset[0];
    if (
      !login ||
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

    const user = toAuthUser(userRow);
    createSessionCookie(response, user);
    response.json(authSession(user, false));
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
