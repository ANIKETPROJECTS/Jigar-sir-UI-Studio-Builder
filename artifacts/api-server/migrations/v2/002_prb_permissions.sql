-- Set both values, then select the target database in SSMS before execution.
DECLARE @ExpectedDatabase sysname = N'Prism';
DECLARE @PrismSqlUser sysname = N'prism_app';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Least-privilege access for PRISM Pre-Booking.
  For a new web schema, run after 001_prb_schema.sql. A database with the
  complete existing mkt tables listed below may skip 001; this script checks
  the required objects directly instead of relying on a version marker.
  This grants no DDL rights on dbo and does not revoke existing desktop grants.
*/
IF USER_ID(@PrismSqlUser) IS NULL
BEGIN
  RAISERROR ('The configured PRISM application database user was not found in the selected database. Map the SQL login to this database user, then rerun this script.', 16, 1);
  RETURN;
END;

IF SCHEMA_ID(N'mkt') IS NULL
BEGIN
  RAISERROR ('The mkt web-module schema is missing. Run 001_prb_schema.sql for a new web schema; existing dbo desktop tables alone are not a replacement.', 16, 1);
  RETURN;
END;

DECLARE @RequiredMktTables TABLE ([TableName] sysname NOT NULL PRIMARY KEY);
INSERT INTO @RequiredMktTables ([TableName])
VALUES
  (N'PRB_Enquiry'),
  (N'PRB_EnquiryInteraction'),
  (N'PRB_QuoteMain'),
  (N'PRB_QuoteDet'),
  (N'PRB_ProjectMkt'),
  (N'PRB_StatusMap'),
  (N'PRB_ProjectEstimate'),
  (N'PRB_ProjectRole'),
  (N'PRB_ProjectSocial'),
  (N'PRB_MessageOut'),
  (N'PRB_MsgTemplate'),
  (N'PRB_Lookup'),
  (N'PRB_Config'),
  (N'PRB_WebLogin'),
  (N'PRB_UserRights'),
  (N'PRB_NumberSeries'),
  (N'PRB_IdCounter'),
  (N'PRB_AuditLog');

IF EXISTS (
  SELECT 1
  FROM @RequiredMktTables AS requiredTable
  WHERE OBJECT_ID(N'mkt.' + QUOTENAME(requiredTable.[TableName]), N'U') IS NULL
)
BEGIN
  RAISERROR ('One or more required mkt.PRB tables are missing. Run 001_prb_schema.sql for a new web schema; do not run it over existing application data without DBA review.', 16, 1);
  RETURN;
END;

SET XACT_ABORT ON;
BEGIN TRY
BEGIN TRANSACTION;

IF DATABASE_PRINCIPAL_ID(N'prism_app_crud') IS NULL
BEGIN
  EXEC(N'CREATE ROLE [prism_app_crud] AUTHORIZATION [dbo]');
END;

IF NOT EXISTS (
  SELECT 1
  FROM sys.database_role_members AS membership
  INNER JOIN sys.database_principals AS rolePrincipal
    ON rolePrincipal.principal_id = membership.role_principal_id
  INNER JOIN sys.database_principals AS memberPrincipal
    ON memberPrincipal.principal_id = membership.member_principal_id
  WHERE rolePrincipal.[name] = N'prism_app_crud'
    AND memberPrincipal.[name] = @PrismSqlUser
)
BEGIN
  EXEC sys.sp_addrolemember @rolename = N'prism_app_crud', @membername = @PrismSqlUser;
END;

GRANT SELECT ON SCHEMA::[mkt] TO [prism_app_crud];

GRANT INSERT ON OBJECT::[mkt].[PRB_Enquiry] TO [prism_app_crud];
GRANT UPDATE ON OBJECT::[mkt].[PRB_Enquiry] TO [prism_app_crud];
GRANT INSERT ON OBJECT::[mkt].[PRB_EnquiryInteraction] TO [prism_app_crud];
GRANT UPDATE ON OBJECT::[mkt].[PRB_EnquiryInteraction]
  ([DeliveryStatus], [NegApprovalStatus], [fkUserID], [ModifiedDate]) TO [prism_app_crud];
GRANT INSERT ON OBJECT::[mkt].[PRB_QuoteMain] TO [prism_app_crud];
GRANT UPDATE ON OBJECT::[mkt].[PRB_QuoteMain]
  ([QuoteStatus], [ApprovalStatus], [fkUserID], [ModifiedDate]) TO [prism_app_crud];
GRANT INSERT ON OBJECT::[mkt].[PRB_QuoteDet] TO [prism_app_crud];
GRANT INSERT, UPDATE ON OBJECT::[mkt].[PRB_ProjectMkt] TO [prism_app_crud];
GRANT INSERT, UPDATE ON OBJECT::[mkt].[PRB_StatusMap] TO [prism_app_crud];
GRANT INSERT, UPDATE, DELETE ON OBJECT::[mkt].[PRB_ProjectEstimate] TO [prism_app_crud];
GRANT INSERT, UPDATE, DELETE ON OBJECT::[mkt].[PRB_ProjectRole] TO [prism_app_crud];
GRANT INSERT, UPDATE, DELETE ON OBJECT::[mkt].[PRB_ProjectSocial] TO [prism_app_crud];
GRANT INSERT ON OBJECT::[mkt].[PRB_MessageOut] TO [prism_app_crud];
GRANT UPDATE ON OBJECT::[mkt].[PRB_MessageOut]
  ([Status], [ProviderRef], [SentDate], [fkUserID], [ModifiedDate]) TO [prism_app_crud];
GRANT INSERT, UPDATE, DELETE ON OBJECT::[mkt].[PRB_MsgTemplate] TO [prism_app_crud];
GRANT INSERT, UPDATE ON OBJECT::[mkt].[PRB_Lookup] TO [prism_app_crud];
GRANT INSERT, UPDATE ON OBJECT::[mkt].[PRB_Config] TO [prism_app_crud];
GRANT INSERT, UPDATE ON OBJECT::[mkt].[PRB_WebLogin] TO [prism_app_crud];
GRANT INSERT, UPDATE, DELETE ON OBJECT::[mkt].[PRB_UserRights] TO [prism_app_crud];
GRANT INSERT, UPDATE ON OBJECT::[mkt].[PRB_NumberSeries] TO [prism_app_crud];
GRANT UPDATE ON OBJECT::[mkt].[PRB_IdCounter] TO [prism_app_crud];
GRANT INSERT ON OBJECT::[mkt].[PRB_AuditLog] TO [prism_app_crud];

GRANT SELECT ON OBJECT::[dbo].[mCustomer] TO [prism_app_crud];
GRANT SELECT ON OBJECT::[dbo].[mCompany] TO [prism_app_crud];
GRANT SELECT ON OBJECT::[dbo].[mContact] TO [prism_app_crud];
GRANT SELECT ON OBJECT::[dbo].[mCustomer_Contact] TO [prism_app_crud];
GRANT SELECT ON OBJECT::[dbo].[mProject] TO [prism_app_crud];
GRANT SELECT ON OBJECT::[dbo].[mProjectStatus] TO [prism_app_crud];
GRANT SELECT
  ON OBJECT::[dbo].[mUser]
  ([pkUserId], [UserName], [UserAlias], [UserLoginId], [UserNotes],
   [AdminFlg], [Active], [fkCompId], [fkUserId], [CrtDt], [ModDt])
  TO [prism_app_crud];

GRANT INSERT, UPDATE ON OBJECT::[dbo].[mCustomer] TO [prism_app_crud];
GRANT INSERT, UPDATE ON OBJECT::[dbo].[mContact] TO [prism_app_crud];
GRANT INSERT, UPDATE, DELETE ON OBJECT::[dbo].[mCustomer_Contact] TO [prism_app_crud];
GRANT INSERT, UPDATE ON OBJECT::[dbo].[mProject] TO [prism_app_crud];
GRANT UPDATE ON OBJECT::[dbo].[IdSerial] TO [prism_app_crud];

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
