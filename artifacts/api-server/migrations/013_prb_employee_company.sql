-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Add the company ID to web employee profiles without changing desktop tables.
  Back up the database and have a Prism administrator review and run this
  script after migration 012. Existing employee company assignments are read
  from the company membership table. The migration aborts rather than guessing
  if an employee or their owning administrator has an inconsistent assignment.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=12)
    RAISERROR ('Run company isolation migration 012 first.', 16, 1);
  IF OBJECT_ID(N'mkt.Employee', N'U') IS NULL
    RAISERROR ('Install employee migration 006 first.', 16, 1);

  IF COL_LENGTH(N'mkt.Employee', N'fkCompId') IS NULL
    ALTER TABLE mkt.Employee ADD fkCompId bigint NULL;

  EXEC sys.sp_executesql N'
    IF EXISTS (
      SELECT 1 FROM mkt.Employee AS employee
      LEFT JOIN mkt.PRB_CompanyMembership AS membership ON membership.fkWebUserId=employee.WebUserId
      LEFT JOIN mkt.PRB_CompanyMembership AS owner ON owner.fkWebUserId=employee.OwnerAdminUserId
      WHERE membership.fkCompanyId IS NULL OR owner.fkCompanyId IS NULL
         OR membership.fkCompanyId<>owner.fkCompanyId
         OR (employee.fkCompId IS NOT NULL AND employee.fkCompId<>membership.fkCompanyId)
    )
      RAISERROR (''Employee and administrator company assignments do not match. Review them before continuing.'', 16, 1);

    UPDATE employee SET fkCompId=membership.fkCompanyId
    FROM mkt.Employee AS employee
    INNER JOIN mkt.PRB_CompanyMembership AS membership ON membership.fkWebUserId=employee.WebUserId
    WHERE employee.fkCompId IS NULL;

    ALTER TABLE mkt.Employee ALTER COLUMN fkCompId bigint NOT NULL;
    IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id=OBJECT_ID(N''mkt.Employee'') AND name=N''FK_Employee_CompanyMembership'')
      ALTER TABLE mkt.Employee WITH CHECK ADD CONSTRAINT FK_Employee_CompanyMembership
        FOREIGN KEY (fkCompId, WebUserId) REFERENCES mkt.PRB_CompanyMembership (fkCompanyId, fkWebUserId);
    IF NOT EXISTS (SELECT 1 FROM sys.foreign_keys WHERE parent_object_id=OBJECT_ID(N''mkt.Employee'') AND name=N''FK_Employee_OwnerCompany'')
      ALTER TABLE mkt.Employee WITH CHECK ADD CONSTRAINT FK_Employee_OwnerCompany
        FOREIGN KEY (fkCompId, OwnerAdminUserId) REFERENCES mkt.PRB_CompanyMembership (fkCompanyId, fkWebUserId);
  ';

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=13)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (13, N'Company ID on employee profiles');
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
