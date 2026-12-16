-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

RAISERROR ('Migration 008 is a draft and must not be run yet.', 16, 1);
RETURN;

/*
  DRAFT — DO NOT RUN: the application and data migration are not complete.
  Intended storage for web pre-projects. This script only adds new mkt objects;
  it does not move or delete any existing project records.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;
  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 7)
    RAISERROR ('Install PRB schema version 7 before this migration.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_PreProject', N'U') IS NULL
  BEGIN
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
  END;

  IF OBJECT_ID(N'mkt.PRB_PreProjectEmployee', N'U') IS NULL
  BEGIN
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
  END;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 8)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (8, N'Web pre-project storage');

  GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::mkt.PRB_PreProject TO prism_app_crud;
  GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::mkt.PRB_PreProjectEmployee TO prism_app_crud;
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
