-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Allow PRISM to create employee accounts in dbo.mUser.
  The employee profile, PRISM password hash, company membership, and access
  rights are written in the same application transaction.

  The desktop schema stores UserPwd as entered. The PRISM app does not read or
  return that column, and audit rows must not contain the submitted password.
  This permission changes no user rows or table definitions. A database
  administrator must review and run this script.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=20)
    RAISERROR ('Run migrations through version 020 before migration 021.', 16, 1);

  IF OBJECT_ID(N'dbo.mUser', N'U') IS NULL
     OR OBJECT_ID(N'dbo.IdSerial', N'U') IS NULL
     OR OBJECT_ID(N'mkt.Employee', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_WebLogin', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_CompanyMembership', N'U') IS NULL
  BEGIN
    RAISERROR ('Required employee account tables are missing.', 16, 1);
  END;

  IF COL_LENGTH(N'dbo.mUser', N'pkUserId') IS NULL
     OR COL_LENGTH(N'dbo.mUser', N'UserName') IS NULL
     OR COL_LENGTH(N'dbo.mUser', N'UserAlias') IS NULL
     OR COL_LENGTH(N'dbo.mUser', N'UserLoginId') IS NULL
     OR COL_LENGTH(N'dbo.mUser', N'UserPwd') IS NULL
     OR COL_LENGTH(N'dbo.mUser', N'AdminFlg') IS NULL
     OR COL_LENGTH(N'dbo.mUser', N'pkUserId') <> 8
     OR COL_LENGTH(N'dbo.mUser', N'UserName') <> 20
     OR COL_LENGTH(N'dbo.mUser', N'UserAlias') <> 15
     OR COL_LENGTH(N'dbo.mUser', N'UserLoginId') <> 20
     OR COL_LENGTH(N'dbo.mUser', N'UserPwd') <> 20
     OR COL_LENGTH(N'dbo.mUser', N'AdminFlg') <> 2
     OR NOT EXISTS (
       SELECT 1 FROM sys.columns
       WHERE object_id=OBJECT_ID(N'dbo.mUser') AND name=N'UserPwd'
         AND TYPE_NAME(user_type_id)=N'varchar' AND max_length=20 AND is_nullable=0
     )
     OR COLUMNPROPERTY(OBJECT_ID(N'dbo.mUser'), N'pkUserId', 'IsIdentity') <> 0
  BEGIN
    RAISERROR ('dbo.mUser does not match the reviewed PRISM account schema.', 16, 1);
  END;

  IF NOT EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId=N'MUSER!PKUSERID')
    RAISERROR ('The desktop account ID counter is missing.', 16, 1);

  IF DATABASE_PRINCIPAL_ID(N'prism_app_crud') IS NULL
    RAISERROR ('Database role prism_app_crud is missing. Review migration 002 first.', 16, 1);

  GRANT INSERT ON OBJECT::dbo.mUser TO prism_app_crud;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=21)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (21, N'Allow PRISM to create employee accounts');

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
