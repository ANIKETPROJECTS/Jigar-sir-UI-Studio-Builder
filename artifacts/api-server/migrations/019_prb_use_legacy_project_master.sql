-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Make dbo.mProject the only PRISM project master and mkt.PRB_ProjectEmployee
  the only assignment table. Existing pre-project rows are copied into the
  legacy project master and their assignments are copied before the old tables
  are dropped. PRB_ProjectMkt, enquiry links, archive entries and project IDs
  remain unchanged.

  Back up and rehearse on a restored database before DBA approval. Run while the
  application is stopped so the old release cannot write pre-project rows.
  This script is not executed by the application or release installer.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=18)
    RAISERROR ('Run migration 018 before migration 019.', 16, 1);

  IF EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=19)
  BEGIN
    IF OBJECT_ID(N'mkt.PRB_PreProject', N'U') IS NULL
       AND OBJECT_ID(N'mkt.PRB_PreProjectEmployee', N'U') IS NULL
    BEGIN
      COMMIT TRANSACTION;
      RETURN;
    END;
    RAISERROR ('Version 019 is recorded but pre-project tables remain. Review the database manually.', 16, 1);
  END;

  IF OBJECT_ID(N'mkt.PRB_PreProject', N'U') IS NULL
     AND OBJECT_ID(N'mkt.PRB_PreProjectEmployee', N'U') IS NULL
  BEGIN
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (19, N'Use dbo.mProject for all PRISM projects');
    COMMIT TRANSACTION;
    RETURN;
  END;

  IF OBJECT_ID(N'mkt.PRB_PreProject', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_PreProjectEmployee', N'U') IS NULL
    RAISERROR ('Only one pre-project table exists. Review the installation manually.', 16, 1);

  IF OBJECT_ID(N'dbo.mProject', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_ProjectMkt', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_StatusMap', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_ProjectEmployee', N'U') IS NULL
    RAISERROR ('Required legacy project, PRISM project, assignment, or pre-project tables are missing.', 16, 1);

  IF EXISTS (
    SELECT 1
    FROM mkt.PRB_PreProject AS source
    LEFT JOIN dbo.mProject AS legacy ON legacy.pkProjId=source.ProjectId
    WHERE legacy.pkProjId IS NOT NULL
  )
  BEGIN
    SELECT source.ProjectId AS ConflictingProjectId
    FROM mkt.PRB_PreProject AS source
    INNER JOIN dbo.mProject AS legacy ON legacy.pkProjId=source.ProjectId
    ORDER BY source.ProjectId;
    RAISERROR ('A pre-project ID already exists in dbo.mProject. Review these projects before retrying.', 16, 1);
  END;

  IF EXISTS (
    SELECT 1
    FROM mkt.PRB_PreProject AS source
    LEFT JOIN mkt.PRB_ProjectMkt AS projectMkt ON projectMkt.fkProjId=source.ProjectId
    LEFT JOIN mkt.PRB_StatusMap AS statusMap
      ON statusMap.ClientCode=N'DEFAULT'
      AND statusMap.MktStatus=projectMkt.MktStatus
      AND statusMap.Active='Y'
    WHERE projectMkt.fkProjId IS NULL OR statusMap.fkProjStatusId IS NULL
  )
  BEGIN
    SELECT source.ProjectId AS ProjectId,
           projectMkt.MktStatus,
           statusMap.fkProjStatusId
    FROM mkt.PRB_PreProject AS source
    LEFT JOIN mkt.PRB_ProjectMkt AS projectMkt ON projectMkt.fkProjId=source.ProjectId
    LEFT JOIN mkt.PRB_StatusMap AS statusMap
      ON statusMap.ClientCode=N'DEFAULT'
      AND statusMap.MktStatus=projectMkt.MktStatus
      AND statusMap.Active='Y'
    WHERE projectMkt.fkProjId IS NULL OR statusMap.fkProjStatusId IS NULL
    ORDER BY source.ProjectId;
    RAISERROR ('A pre-project has no PRISM status or active desktop status mapping. Fix the mapping before retrying.', 16, 1);
  END;

  IF EXISTS (
    SELECT 1
    FROM mkt.PRB_PreProjectEmployee AS source
    INNER JOIN mkt.PRB_ProjectEmployee AS target ON target.fkProjId=source.fkProjId
  )
  BEGIN
    SELECT source.fkProjId AS ConflictingAssignmentProjectId
    FROM mkt.PRB_PreProjectEmployee AS source
    INNER JOIN mkt.PRB_ProjectEmployee AS target ON target.fkProjId=source.fkProjId
    ORDER BY source.fkProjId;
    RAISERROR ('An assignment already exists in PRB_ProjectEmployee for a pre-project. Review before retrying.', 16, 1);
  END;

  IF EXISTS (
    SELECT 1
    FROM sys.foreign_keys AS fk
    WHERE fk.referenced_object_id IN (
      OBJECT_ID(N'mkt.PRB_PreProject'),
      OBJECT_ID(N'mkt.PRB_PreProjectEmployee')
    )
      AND fk.parent_object_id <> OBJECT_ID(N'mkt.PRB_PreProjectEmployee')
  )
  BEGIN
    SELECT
      OBJECT_SCHEMA_NAME(fk.parent_object_id) AS ReferencingSchema,
      OBJECT_NAME(fk.parent_object_id) AS ReferencingTable,
      fk.name AS ForeignKeyName
    FROM sys.foreign_keys AS fk
    WHERE fk.referenced_object_id IN (
      OBJECT_ID(N'mkt.PRB_PreProject'),
      OBJECT_ID(N'mkt.PRB_PreProjectEmployee')
    )
      AND fk.parent_object_id <> OBJECT_ID(N'mkt.PRB_PreProjectEmployee')
    ORDER BY ReferencingSchema, ReferencingTable, ForeignKeyName;
    RAISERROR ('Other tables still have foreign keys to a pre-project table. Review the result before retrying.', 16, 1);
  END;

  IF EXISTS (
    SELECT 1
    FROM sys.sql_expression_dependencies AS dependency
    INNER JOIN sys.sql_modules AS sqlModule
      ON sqlModule.object_id=dependency.referencing_id
    WHERE dependency.referenced_id IN (
      OBJECT_ID(N'mkt.PRB_PreProject'),
      OBJECT_ID(N'mkt.PRB_PreProjectEmployee')
    )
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
    WHERE dependency.referenced_id IN (
      OBJECT_ID(N'mkt.PRB_PreProject'),
      OBJECT_ID(N'mkt.PRB_PreProjectEmployee')
    )
    ORDER BY SchemaName, ModuleName;
    RAISERROR ('A database module still depends on a pre-project table. Update that module before retrying.', 16, 1);
  END;

  INSERT INTO dbo.mProject
    (pkProjId, fkCustId, fkContId, ProjName, ProjAlias, ProjType,
     DealHrs, DealMin, Notes, Active, fkUserIDO, fkUserID,
     CreateDate, ModifiedDate, fkProjStatusId)
  SELECT source.ProjectId, source.fkCustId, source.fkContId, source.ProjName,
         source.ProjAlias, source.ProjType, source.DealHrs, source.DealMin,
         source.Notes, source.Active, source.fkUserIDO, source.fkUserID,
         source.CreateDate, source.ModifiedDate, statusMap.fkProjStatusId
  FROM mkt.PRB_PreProject AS source
  INNER JOIN mkt.PRB_ProjectMkt AS projectMkt ON projectMkt.fkProjId=source.ProjectId
  INNER JOIN mkt.PRB_StatusMap AS statusMap
    ON statusMap.ClientCode=N'DEFAULT'
    AND statusMap.MktStatus=projectMkt.MktStatus
    AND statusMap.Active='Y';

  INSERT INTO mkt.PRB_ProjectEmployee
    (fkProjId, fkEmployeeWebUserId, fkAssignedByAdminUserId, CreatedAt, ModifiedAt)
  SELECT fkProjId, fkEmployeeWebUserId, fkAssignedByAdminUserId, CreatedAt, ModifiedAt
  FROM mkt.PRB_PreProjectEmployee;

  DROP TABLE mkt.PRB_PreProjectEmployee;
  DROP TABLE mkt.PRB_PreProject;

  INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
  VALUES (19, N'Use dbo.mProject for all PRISM projects');

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  DECLARE @ErrorMessage nvarchar(4000) = ERROR_MESSAGE();
  DECLARE @ErrorSeverity int = ERROR_SEVERITY();
  DECLARE @ErrorState int = ERROR_STATE();
  RAISERROR (@ErrorMessage, @ErrorSeverity, @ErrorState);
END CATCH;
