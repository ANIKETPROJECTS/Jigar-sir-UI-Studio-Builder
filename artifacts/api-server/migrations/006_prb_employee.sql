-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Administrator-reviewed employee storage. Run after migration 005.
  Existing users are not moved or assigned an owner. No dbo tables change.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;
  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 5)
    RAISERROR ('Install PRB schema version 5 before this migration.', 16, 1);

  IF OBJECT_ID(N'mkt.Employee', N'U') IS NULL
  BEGIN
    CREATE TABLE mkt.Employee (
      EmployeeId bigint IDENTITY(1,1) NOT NULL CONSTRAINT PK_Employee PRIMARY KEY,
      WebUserId bigint NOT NULL CONSTRAINT UQ_Employee_WebUser UNIQUE,
      EmployeeName nvarchar(200) NOT NULL,
      ContactNumber nvarchar(30) NOT NULL,
      OwnerAdminUserId bigint NOT NULL,
      ArchivedFlg char(1) NOT NULL CONSTRAINT DF_Employee_Archived DEFAULT ('N'),
      PreviousActiveFlg char(1) NULL,
      CreatedAt datetime2(3) NOT NULL,
      ModifiedAt datetime2(3) NOT NULL,
      CONSTRAINT CK_Employee_Archived CHECK (ArchivedFlg IN ('Y','N')),
      CONSTRAINT FK_Employee_WebUser FOREIGN KEY (WebUserId) REFERENCES mkt.PRB_WebUser (WebUserId),
      CONSTRAINT FK_Employee_Owner FOREIGN KEY (OwnerAdminUserId) REFERENCES mkt.PRB_WebUser (WebUserId)
    );
    CREATE INDEX IX_Employee_Owner ON mkt.Employee (OwnerAdminUserId, WebUserId);
  END;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 6)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (6, N'Administrator-owned employee profiles');

  GRANT SELECT, INSERT, UPDATE ON OBJECT::mkt.Employee TO prism_app_crud;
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
