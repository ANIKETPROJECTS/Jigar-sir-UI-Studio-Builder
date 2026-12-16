USE [Prism];
GO

/*
  MIGRATION FOR ADMINISTRATOR REVIEW — PRISM DATABASE

  This migration creates the web pre-project tables and moves ONLY project 18,
  provided it is still a web-created Discussion project with no desktop
  bookings or booking history. Its project ID and marketing records remain
  unchanged. A SQL error rolls back the entire transaction.

  This script has not been executed against SQL Server by the agent.
  Before executing it, make and verify a SQL Server backup and review the
  application update and this script. Schedule the migration when users and
  desktop booking operations are stopped. This script deletes project 18 from
  dbo.mProject after copying it; a database backup is needed for recovery.
*/
SET NOCOUNT ON;
SET XACT_ABORT ON;

BEGIN TRY
  BEGIN TRANSACTION;

  IF DB_NAME() <> N'Prism'
    RAISERROR ('Wrong database. This script must run in Prism.', 16, 1);
  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 7)
    RAISERROR ('Migration 007 must be installed first.', 16, 1);
  IF OBJECT_ID(N'dbo.tBooking_Main', N'U') IS NULL
     OR OBJECT_ID(N'dbo.tBooking_Main_AT', N'U') IS NULL
    RAISERROR ('Desktop booking tables were not found. No changes made.', 16, 1);
  IF OBJECT_ID(N'mkt.PRB_ProjectEmployee', N'U') IS NULL
     OR OBJECT_ID(N'mkt.Employee', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_WebUser', N'U') IS NULL
    RAISERROR ('Employee assignment tables were not found. No changes made.', 16, 1);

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

  IF EXISTS (SELECT 1 FROM mkt.PRB_PreProject WHERE ProjectId = 18)
     AND EXISTS (SELECT 1 FROM dbo.mProject WHERE pkProjId = 18)
    RAISERROR ('Project 18 exists in both tables. No changes made.', 16, 1);

  IF EXISTS (SELECT 1 FROM dbo.mProject WITH (UPDLOCK, HOLDLOCK) WHERE pkProjId = 18)
  BEGIN
    IF NOT EXISTS (
      SELECT 1
      FROM dbo.mProject AS p WITH (UPDLOCK, HOLDLOCK)
      INNER JOIN mkt.PRB_ProjectMkt AS pm WITH (UPDLOCK, HOLDLOCK)
        ON pm.fkProjId = p.pkProjId
      LEFT JOIN dbo.mProjectStatus AS ps ON ps.pkProjStatusId = p.fkProjStatusId
      WHERE p.pkProjId = 18
        AND pm.MktStatus = N'Discussion'
        AND COALESCE(ps.ProjStatusCode, '') NOT IN
          ('Complete', 'ProfInv', 'Invoice', 'Paid', 'Closed')
        AND EXISTS (
          SELECT 1 FROM mkt.PRB_AuditLog AS a
          WHERE a.TableName = N'dbo.mProject + mkt.PRB_ProjectMkt'
            AND a.[Action] = N'INSERT' AND a.RecordId = N'18'
        )
        AND NOT EXISTS (
          SELECT 1 FROM dbo.tBooking_Main WITH (UPDLOCK, HOLDLOCK) WHERE fkProjId = 18
        )
        AND NOT EXISTS (
          SELECT 1 FROM dbo.tBooking_Main_AT WITH (UPDLOCK, HOLDLOCK) WHERE fkProjId = 18
        )
    )
      RAISERROR ('Project 18 is no longer eligible. No changes made.', 16, 1);

    INSERT INTO mkt.PRB_PreProject
      (ProjectId, fkCustId, fkContId, ProjName, ProjAlias, ProjType, DealHrs, DealMin,
       Notes, Active, fkUserIDO, fkUserID, CreateDate, ModifiedDate)
    SELECT pkProjId, fkCustId, COALESCE(fkContId, -1), ProjName, ProjAlias, ProjType,
           COALESCE(DealHrs, 0), COALESCE(DealMin, 0), COALESCE(Notes, ''),
           Active, fkUserIDO, fkUserID, CreateDate, ModifiedDate
    FROM dbo.mProject WHERE pkProjId = 18;

    INSERT INTO mkt.PRB_PreProjectEmployee
      (fkProjId, fkEmployeeWebUserId, fkAssignedByAdminUserId, CreatedAt, ModifiedAt)
    SELECT fkProjId, fkEmployeeWebUserId, fkAssignedByAdminUserId, CreatedAt, ModifiedAt
    FROM mkt.PRB_ProjectEmployee WHERE fkProjId = 18;

    DELETE FROM mkt.PRB_ProjectEmployee WHERE fkProjId = 18;
    DELETE FROM dbo.mProject WHERE pkProjId = 18;
  END
  ELSE IF NOT EXISTS (SELECT 1 FROM mkt.PRB_PreProject WHERE ProjectId = 18)
    RAISERROR ('Project 18 was not found in either table. No changes made.', 16, 1);

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 8)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (8, N'Web pre-project storage');

  GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::mkt.PRB_PreProject TO prism_app_crud;
  GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::mkt.PRB_PreProjectEmployee TO prism_app_crud;

  COMMIT TRANSACTION;
  SELECT ProjectId, ProjName, N'Web pre-project' AS StorageLocation
  FROM mkt.PRB_PreProject WHERE ProjectId = 18;
END TRY
BEGIN CATCH
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  DECLARE @ErrorMessage nvarchar(4000) = ERROR_MESSAGE();
  DECLARE @ErrorSeverity int = ERROR_SEVERITY();
  DECLARE @ErrorState int = ERROR_STATE();
  RAISERROR (@ErrorMessage, @ErrorSeverity, @ErrorState);
END CATCH;
GO
