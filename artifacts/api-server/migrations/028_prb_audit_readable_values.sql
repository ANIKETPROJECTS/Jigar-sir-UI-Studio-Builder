-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Add human-readable audit value columns beside the original JSON columns.
  The API writes the display values for new records. Existing JSON remains
  unchanged and can be backfilled using the packaged backfill command.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=27)
    RAISERROR ('Run migration 027 before migration 028.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_AuditLog', N'U') IS NULL
     OR COL_LENGTH(N'mkt.PRB_AuditLog', N'OldValue') IS NULL
     OR COL_LENGTH(N'mkt.PRB_AuditLog', N'NewValue') IS NULL
     OR COL_LENGTH(N'mkt.PRB_AuditLog', N'fkCompanyId') IS NULL
    RAISERROR ('PRB_AuditLog does not match the expected version-27 schema.', 16, 1);

  IF DATABASE_PRINCIPAL_ID(N'prism_app_crud') IS NULL
    RAISERROR ('Database role prism_app_crud is missing. Run migration 002 first.', 16, 1);

  IF EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=28)
  BEGIN
    IF COL_LENGTH(N'mkt.PRB_AuditLog', N'OldValueText') IS NOT NULL
       AND COL_LENGTH(N'mkt.PRB_AuditLog', N'NewValueText') IS NOT NULL
    BEGIN
      COMMIT TRANSACTION;
      RETURN;
    END;
    RAISERROR ('Version 028 is recorded but one or more display columns are missing. Review the database manually.', 16, 1);
  END;

  IF COL_LENGTH(N'mkt.PRB_AuditLog', N'OldValueText') IS NULL
    ALTER TABLE mkt.PRB_AuditLog ADD OldValueText nvarchar(max) NULL;

  IF COL_LENGTH(N'mkt.PRB_AuditLog', N'NewValueText') IS NULL
    ALTER TABLE mkt.PRB_AuditLog ADD NewValueText nvarchar(max) NULL;

  GRANT UPDATE ON OBJECT::mkt.PRB_AuditLog (OldValueText, NewValueText)
    TO prism_app_crud;

  INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
  VALUES (28, N'Add readable audit value columns');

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
