-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Final cleanup for the retired duplicate account master.
  Run only after version 017 and after confirming application code no longer
  uses mkt.PRB_WebUser. This removes that table and its rows only; it does not
  delete or change dbo.mUser, employee profiles, or other PRISM data.
  Back up and rehearse on a restored database before DBA approval.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=17)
    RAISERROR ('Run migration 017 before retiring PRB_WebUser.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_WebUser', N'U') IS NOT NULL
  BEGIN
    IF EXISTS (
      SELECT 1 FROM sys.foreign_keys
      WHERE referenced_object_id=OBJECT_ID(N'mkt.PRB_WebUser')
    )
      RAISERROR ('Foreign keys still reference PRB_WebUser. Review all dependencies before retrying.', 16, 1);

    IF EXISTS (
      SELECT 1 FROM sys.sql_expression_dependencies
      WHERE referenced_id=OBJECT_ID(N'mkt.PRB_WebUser')
    )
    BEGIN
      SELECT DISTINCT
        SCHEMA_NAME(moduleObject.schema_id) AS SchemaName,
        moduleObject.name AS ModuleName,
        moduleObject.type_desc AS ModuleType
      FROM sys.sql_expression_dependencies AS dependency
      INNER JOIN sys.objects AS moduleObject
        ON moduleObject.object_id=dependency.referencing_id
      INNER JOIN sys.sql_modules AS sqlModule
        ON sqlModule.object_id=moduleObject.object_id
      WHERE dependency.referenced_id=OBJECT_ID(N'mkt.PRB_WebUser')
      ORDER BY SchemaName, ModuleName;

      IF EXISTS (
        SELECT 1
        FROM sys.sql_expression_dependencies AS dependency
        INNER JOIN sys.sql_modules AS sqlModule
          ON sqlModule.object_id=dependency.referencing_id
        WHERE dependency.referenced_id=OBJECT_ID(N'mkt.PRB_WebUser')
      )
        RAISERROR ('A view, procedure, function, or trigger still depends on PRB_WebUser. The result set above identifies it; update that module before retrying.', 16, 1);
    END;

    DROP TABLE mkt.PRB_WebUser;
  END;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=18)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (18, N'Retire duplicate PRB_WebUser account table');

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
