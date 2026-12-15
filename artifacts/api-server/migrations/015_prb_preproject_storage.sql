/*
  Add separate web pre-project storage.
  This script does not change or move desktop project records.

  Before running, set @ExpectedDatabase to the exact approved target database
  and select that same database in the query window. The placeholder prevents
  accidental execution. No USE or GO statements are used.

  IMPORTANT: This migration has not been integration-tested against SQL Server.
  Review and test it on a representative isolated database before production.
  Stop on any error and investigate; do not rerun against partial state.
*/
DECLARE @ExpectedDatabase sysname = N'REPLACE_WITH_APPROVED_DATABASE_NAME';
IF @ExpectedDatabase = N'REPLACE_' + N'WITH_APPROVED_DATABASE_NAME'
   OR DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Select the approved target database and set its name in the script.', 16, 1);
  RETURN;
END;

SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
    RAISERROR ('Install the base web schema first.', 16, 1);
  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 7)
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 12)
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 13)
    RAISERROR ('Install migrations 007, 012 and 013 first.', 16, 1);
  IF OBJECT_ID(N'mkt.Employee', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_WebUser', N'U') IS NULL
     OR DATABASE_PRINCIPAL_ID(N'prism_app_crud') IS NULL
    RAISERROR ('Required employee, user or application role is missing.', 16, 1);
  IF OBJECT_ID(N'mkt.PRB_PreProject', N'U') IS NOT NULL
     OR OBJECT_ID(N'mkt.PRB_PreProjectEmployee', N'U') IS NOT NULL
     OR EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo IN (8, 15))
    RAISERROR ('Pre-project objects or version records already exist; review the installation manually.', 16, 1);

  CREATE TABLE mkt.PRB_PreProject (
    ProjectId bigint NOT NULL CONSTRAINT PK_PRB_PreProject PRIMARY KEY,
    fkCustId bigint NOT NULL,
    fkContId bigint NOT NULL,
    ProjName varchar(30) NOT NULL,
    ProjAlias varchar(15) NOT NULL,
    ProjType varchar(10) NOT NULL,
    DealHrs int NOT NULL CONSTRAINT DF_PRB_PreProject_DealHrs DEFAULT (0),
    DealMin int NOT NULL CONSTRAINT DF_PRB_PreProject_DealMin DEFAULT (0),
    Notes varchar(500) NOT NULL CONSTRAINT DF_PRB_PreProject_Notes DEFAULT (''),
    Active varchar(2) NOT NULL,
    fkUserIDO bigint NOT NULL,
    fkUserID bigint NOT NULL,
    CreateDate datetime2(3) NOT NULL,
    ModifiedDate datetime2(3) NOT NULL
  );

  CREATE TABLE mkt.PRB_PreProjectEmployee (
    fkProjId bigint NOT NULL CONSTRAINT PK_PRB_PreProjectEmployee PRIMARY KEY,
    fkEmployeeWebUserId bigint NOT NULL,
    fkAssignedByAdminUserId bigint NOT NULL,
    CreatedAt datetime2(3) NOT NULL,
    ModifiedAt datetime2(3) NOT NULL,
    CONSTRAINT FK_PRB_PreProjectEmployee_Project
      FOREIGN KEY (fkProjId) REFERENCES mkt.PRB_PreProject (ProjectId),
    CONSTRAINT FK_PRB_PreProjectEmployee_Employee
      FOREIGN KEY (fkEmployeeWebUserId) REFERENCES mkt.Employee (WebUserId),
    CONSTRAINT FK_PRB_PreProjectEmployee_AssignedBy
      FOREIGN KEY (fkAssignedByAdminUserId) REFERENCES mkt.PRB_WebUser (WebUserId)
  );
  CREATE INDEX IX_PRB_PreProjectEmployee_Employee
    ON mkt.PRB_PreProjectEmployee (fkEmployeeWebUserId, fkProjId);

  GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::mkt.PRB_PreProject TO prism_app_crud;
  GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::mkt.PRB_PreProjectEmployee TO prism_app_crud;
  INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
  VALUES (8, N'Web pre-project storage');
  INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
  VALUES (15, N'Web pre-project storage release');

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  DECLARE @ErrorMessage nvarchar(4000) = ERROR_MESSAGE();
  DECLARE @ErrorSeverity int = ERROR_SEVERITY();
  DECLARE @ErrorState int = ERROR_STATE();
  RAISERROR (@ErrorMessage, @ErrorSeverity, @ErrorState);
END CATCH;
