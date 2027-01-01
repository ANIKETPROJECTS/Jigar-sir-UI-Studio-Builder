-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Add employee-only profile fields required by the Users screen.
  Backfill ShortName from the linked legacy alias when available, otherwise
  from the employee name. Email remains nullable and is not inferred.
  No account or employee rows are deleted, and no dbo.mUser columns are added.
  The app role receives only the AdminFlg update permission needed for existing
  Admin users to grant or remove password-change authority.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=28)
    RAISERROR ('Run migrations through version 028 before migration 029.', 16, 1);

  IF OBJECT_ID(N'mkt.Employee', N'U') IS NULL
     OR OBJECT_ID(N'dbo.mUser', N'U') IS NULL
    RAISERROR ('The employee or legacy user table is missing.', 16, 1);

  IF COL_LENGTH(N'mkt.Employee', N'EmployeeName') IS NULL
     OR COL_LENGTH(N'mkt.Employee', N'WebUserId') IS NULL
     OR COL_LENGTH(N'dbo.mUser', N'UserAlias') IS NULL
     OR DATABASE_PRINCIPAL_ID(N'prism_app_crud') IS NULL
    RAISERROR ('Required employee/account columns or prism_app_crud role are missing.', 16, 1);

  IF EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=29)
    RAISERROR ('Migration 029 is already recorded. No migration was run.', 16, 1);

  IF COL_LENGTH(N'mkt.Employee', N'ShortName') IS NULL
    ALTER TABLE mkt.Employee ADD ShortName nvarchar(15) NULL;
  IF COL_LENGTH(N'mkt.Employee', N'Email') IS NULL
    ALTER TABLE mkt.Employee ADD Email nvarchar(254) NULL;

  IF NOT EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id=OBJECT_ID(N'mkt.Employee') AND name=N'ShortName'
      AND TYPE_NAME(user_type_id)=N'nvarchar' AND max_length=30
  )
     OR NOT EXISTS (
    SELECT 1 FROM sys.columns
    WHERE object_id=OBJECT_ID(N'mkt.Employee') AND name=N'Email'
      AND TYPE_NAME(user_type_id)=N'nvarchar' AND max_length=508
  )
    RAISERROR ('Employee ShortName or Email has an unexpected definition. No migration was run.', 16, 1);

  /*
    Compile these statements after the guarded ADD statements have run.
    SQL Server otherwise binds Employee.ShortName against the pre-migration
    table shape while compiling this batch, producing "Invalid column name".
  */
  EXEC sys.sp_executesql N'
    UPDATE employee
    SET ShortName = COALESCE(
      NULLIF(LTRIM(RTRIM(prismUser.UserAlias)), ''''),
      NULLIF(LEFT(LTRIM(RTRIM(employee.EmployeeName)), 15), N''''),
      N''Employee''
    )
    FROM mkt.Employee AS employee
    LEFT JOIN dbo.mUser AS prismUser ON prismUser.pkUserId=employee.WebUserId
    WHERE employee.ShortName IS NULL OR LTRIM(RTRIM(employee.ShortName))=N'''';

    ALTER TABLE mkt.Employee ALTER COLUMN ShortName nvarchar(15) NOT NULL;
  ';

  GRANT UPDATE ON OBJECT::dbo.mUser (AdminFlg) TO prism_app_crud;

  INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
  VALUES (29, N'Separate account and employee profile fields');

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
