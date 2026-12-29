-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  PRB_MessageOut and PRB_MsgTemplate were prepared for outbound messaging,
  which the current PRISM application does not implement. The application
  records conversations in PRB_EnquiryInteraction instead. This migration
  removes only these two tables and only when they are empty and have no
  external database dependencies. Back up and rehearse on a restored database.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=24)
     AND OBJECT_ID(N'mkt.PRB_MessageOut', N'U') IS NULL
     AND OBJECT_ID(N'mkt.PRB_MsgTemplate', N'U') IS NULL
  BEGIN
    COMMIT TRANSACTION;
    RETURN;
  END;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=23)
    RAISERROR ('Run migration 023 before migration 024.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_MessageOut', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_MsgTemplate', N'U') IS NULL
  BEGIN
    RAISERROR ('One or both message tables are missing without a completed version-24 migration. Review the database before retrying.', 16, 1);
  END;

  IF EXISTS (
    SELECT 1
    FROM sys.foreign_keys
    WHERE referenced_object_id IN (
      OBJECT_ID(N'mkt.PRB_MessageOut'),
      OBJECT_ID(N'mkt.PRB_MsgTemplate')
    )
  )
    RAISERROR ('Another table has a foreign key to a message table. Review it before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM sys.sql_expression_dependencies AS dependency
    WHERE dependency.referenced_id IN (
      OBJECT_ID(N'mkt.PRB_MessageOut'),
      OBJECT_ID(N'mkt.PRB_MsgTemplate')
    )
      AND dependency.referencing_id NOT IN (
        OBJECT_ID(N'mkt.PRB_MessageOut'),
        OBJECT_ID(N'mkt.PRB_MsgTemplate')
      )
      AND NOT EXISTS (
        SELECT 1 FROM sys.objects AS ownedConstraint
        WHERE ownedConstraint.object_id=dependency.referencing_id
          AND ownedConstraint.parent_object_id IN (
            OBJECT_ID(N'mkt.PRB_MessageOut'),
            OBJECT_ID(N'mkt.PRB_MsgTemplate')
          )
          AND ownedConstraint.type IN (N'C', N'D', N'F', N'PK', N'UQ')
      )
  )
    RAISERROR ('A database module still references a message table. Remove or migrate that dependency before retrying.', 16, 1);

  IF EXISTS (
    SELECT 1 FROM sys.sql_modules
    WHERE definition LIKE N'%PRB_MessageOut%'
       OR definition LIKE N'%PRB_MsgTemplate%'
  ) OR EXISTS (
    SELECT 1 FROM sys.synonyms
    WHERE base_object_name LIKE N'%PRB_MessageOut%'
       OR base_object_name LIKE N'%PRB_MsgTemplate%'
  )
    RAISERROR ('A database module or synonym references a message table. Review it before retrying.', 16, 1);

  -- Defer table queries until execution, so the completed-migration path also
  -- compiles when these objects have already been dropped.
  EXEC sys.sp_executesql N'
    IF EXISTS (SELECT 1 FROM mkt.PRB_MessageOut)
      RAISERROR (''PRB_MessageOut contains data. Export or review it; no table was dropped.'', 16, 1);

    IF EXISTS (SELECT 1 FROM mkt.PRB_MsgTemplate)
      RAISERROR (''PRB_MsgTemplate contains data. Export or review it; no table was dropped.'', 16, 1);

    DROP TABLE mkt.PRB_MessageOut;
    DROP TABLE mkt.PRB_MsgTemplate;
  ';

  INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
  VALUES (24, N'Retire unused outbound message tables');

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
