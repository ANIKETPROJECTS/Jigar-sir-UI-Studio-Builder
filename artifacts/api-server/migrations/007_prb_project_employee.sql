-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Administrator-reviewed project-to-employee assignments. Run after migration 006.
  This creates a new mkt table and does not modify existing Prism tables.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;
  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 6)
    RAISERROR ('Install PRB schema version 6 before this migration.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_ProjectEmployee', N'U') IS NULL
  BEGIN
    CREATE TABLE mkt.PRB_ProjectEmployee (
      fkProjId bigint NOT NULL CONSTRAINT PK_PRB_ProjectEmployee PRIMARY KEY,
      fkEmployeeWebUserId bigint NOT NULL,
      fkAssignedByAdminUserId bigint NOT NULL,
      CreatedAt datetime2(3) NOT NULL,
      ModifiedAt datetime2(3) NOT NULL,
      CONSTRAINT FK_PRB_ProjectEmployee_Project
        FOREIGN KEY (fkProjId) REFERENCES dbo.mProject (pkProjId),
      CONSTRAINT FK_PRB_ProjectEmployee_Employee
        FOREIGN KEY (fkEmployeeWebUserId) REFERENCES mkt.Employee (WebUserId),
      CONSTRAINT FK_PRB_ProjectEmployee_AssignedBy
        FOREIGN KEY (fkAssignedByAdminUserId) REFERENCES mkt.PRB_WebUser (WebUserId)
    );
    CREATE INDEX IX_PRB_ProjectEmployee_Employee
      ON mkt.PRB_ProjectEmployee (fkEmployeeWebUserId, fkProjId);
  END;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 7)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (7, N'Administrator-assigned project employees');

  GRANT SELECT, INSERT, UPDATE, DELETE
    ON OBJECT::mkt.PRB_ProjectEmployee TO prism_app_crud;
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
