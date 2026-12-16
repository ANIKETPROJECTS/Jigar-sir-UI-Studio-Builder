-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Administrator-reviewed migration for independent PRISM web users.
  Creates and changes only mkt objects; reads existing dbo users solely to
  preserve already-created web logins. Run 001 and 002 first.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 1)
    RAISERROR ('Install PRB schema version 1 before this migration.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_WebUser', N'U') IS NULL
  BEGIN
    CREATE TABLE mkt.PRB_WebUser (
      WebUserId bigint NOT NULL CONSTRAINT PK_PRB_WebUser PRIMARY KEY,
      LoginId nvarchar(80) NOT NULL CONSTRAINT UQ_PRB_WebUser_LoginId UNIQUE,
      DisplayName nvarchar(200) NOT NULL,
      AdminFlg char(1) NOT NULL,
      MarketingFlg char(1) NOT NULL,
      ActiveFlg char(1) NOT NULL,
      CreatedAt datetime2(3) NOT NULL,
      ModifiedAt datetime2(3) NOT NULL,
      CONSTRAINT CK_PRB_WebUser_Admin CHECK (AdminFlg IN ('Y','N')),
      CONSTRAINT CK_PRB_WebUser_Marketing CHECK (MarketingFlg IN ('Y','N')),
      CONSTRAINT CK_PRB_WebUser_Active CHECK (ActiveFlg IN ('Y','N'))
    );
  END;

  INSERT INTO mkt.PRB_WebUser
    (WebUserId, LoginId, DisplayName, AdminFlg, MarketingFlg, ActiveFlg, CreatedAt, ModifiedAt)
  SELECT u.pkUserId, u.UserLoginId, u.UserName,
         CASE WHEN u.AdminFlg = 'Y' THEN 'Y' ELSE 'N' END,
         'N', CASE WHEN u.Active = 'Y' THEN 'Y' ELSE 'N' END,
         SYSUTCDATETIME(), SYSUTCDATETIME()
  FROM dbo.mUser AS u
  INNER JOIN mkt.PRB_WebLogin AS l ON l.fkLoginUserId = u.pkUserId
  WHERE NOT EXISTS (SELECT 1 FROM mkt.PRB_WebUser AS existing WHERE existing.WebUserId = u.pkUserId);

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 3)
  INSERT INTO mkt.PRB_UserRights
    (fkRightsUserId, ClientCode, MenuCode, AllowFlg, ScopeFlg, fkUserIDO, fkUserID, CreateDate, ModifiedDate)
  SELECT u.WebUserId, N'DEFAULT', menu.MenuCode, 'Y', N'all',
         u.WebUserId, u.WebUserId, SYSUTCDATETIME(), SYSUTCDATETIME()
  FROM mkt.PRB_WebUser AS u
  CROSS JOIN (VALUES (N'workspace'),(N'enquiries'),(N'quotes'),(N'clients'),
                     (N'contacts'),(N'projects'),(N'users')) AS menu(MenuCode)
  WHERE u.AdminFlg = 'Y'
    AND NOT EXISTS (SELECT 1 FROM mkt.PRB_UserRights AS r
                    WHERE r.fkRightsUserId = u.WebUserId
                      AND r.ClientCode = N'DEFAULT' AND r.MenuCode = menu.MenuCode);

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_IdCounter WHERE CounterName = N'WebUser')
    INSERT INTO mkt.PRB_IdCounter (CounterName, LastId) VALUES (N'WebUser', 0);

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 3)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (3, N'Independent PRISM web users and configurable access');

  GRANT SELECT, INSERT, UPDATE ON OBJECT::mkt.PRB_WebUser TO prism_app_crud;
  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  DECLARE @ErrorMessage nvarchar(4000) = ERROR_MESSAGE();
  DECLARE @ErrorSeverity int = ERROR_SEVERITY();
  DECLARE @ErrorState int = ERROR_STATE();
  RAISERROR (@ErrorMessage, @ErrorSeverity, @ErrorState);
END CATCH;
GO
