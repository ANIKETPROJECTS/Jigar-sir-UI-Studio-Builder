-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Grant the PRISM application role the narrowly scoped DELETE permissions needed
  for permanent removal of archived employee profiles and their project
  assignments. The application preserves dbo.mUser accounts and PRB audit rows.
  This changes permissions only; it does not alter tables or delete data.
  A database administrator must review and run this script.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=19)
    RAISERROR ('Run migration 019 before migration 020.', 16, 1);

  IF OBJECT_ID(N'mkt.Employee', N'U') IS NULL
    RAISERROR ('Employee storage is missing. Install and review migration 006 first.', 16, 1);

  IF DATABASE_PRINCIPAL_ID(N'prism_app_crud') IS NULL
    RAISERROR ('Database role prism_app_crud is missing. Review migration 002 first.', 16, 1);

  GRANT DELETE ON OBJECT::mkt.Employee TO prism_app_crud;

  IF OBJECT_ID(N'mkt.PRB_ProjectEmployee', N'U') IS NOT NULL
    GRANT DELETE ON OBJECT::mkt.PRB_ProjectEmployee TO prism_app_crud;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=20)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (20, N'Allow app to permanently delete archived employee profiles');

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
