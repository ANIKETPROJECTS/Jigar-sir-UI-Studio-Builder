import sql from "mssql";
import type { AuthUser } from "@workspace/api-zod";
import { ApiError, requirePrismPool } from "./prism-database";
import { getPrismMenuScope } from "./prism-repository";

export async function actionRightsInstalled(): Promise<boolean> {
  const result = await requirePrismPool().request().query<{ installed: number }>(`
    SELECT CASE WHEN OBJECT_ID(N'mkt.PRB_ActionRights', N'U') IS NULL
      THEN 0 ELSE 1 END AS installed
  `);
  return result.recordset[0]?.installed === 1;
}

export async function assertActionRight(
  user: AuthUser,
  section: string,
  action: "create" | "edit" | "delete",
): Promise<void> {
  if ((section === "workspace" || section === "users") && action === "delete") {
    throw new ApiError(403, section === "workspace"
      ? "Conversation history is retained and cannot be deleted."
      : "User accounts are deactivated to preserve their audit history.");
  }
  if (!(await getPrismMenuScope(user, section))) {
    throw new ApiError(403, `You do not have access to ${section}.`);
  }
  const pool = requirePrismPool();
  if (!(await actionRightsInstalled())) {
    throw new ApiError(503, "Install the detailed action-permissions migration before making changes.");
  }
  const result = await pool.request()
    .input("userId", sql.BigInt, user.UserId)
    .input("section", sql.NVarChar(80), section)
    .input("action", sql.NVarChar(16), action)
    .query<{ allowFlg: string | null }>(`
      SELECT AllowFlg AS allowFlg FROM mkt.PRB_ActionRights
      WHERE fkRightsUserId = @userId AND ClientCode = N'DEFAULT'
        AND MenuCode = @section AND ActionCode = @action
    `);
  if (result.recordset[0]?.allowFlg === "Y") return;
  throw new ApiError(403, `You do not have ${action} permission for ${section}.`);
}
