/*
  Least-privilege access for PRISM Pre-Booking.
  Run after 001_prb_schema.sql in the Prism database.
  This grants no DDL rights on dbo and does not revoke existing desktop grants.
*/
IF DB_NAME() <> N'Prism'
BEGIN
  THROW 51000, 'Select the Prism database before running this permission script.', 1;
END;

IF DATABASE_PRINCIPAL_ID(N'prism_app_crud') IS NULL
BEGIN
  CREATE ROLE [prism_app_crud] AUTHORIZATION [dbo];
END;

IF USER_ID(N'Aniket') IS NULL
BEGIN
  THROW 51001, 'Database user Aniket was not found in Prism. Map the SQL login to a Prism database user, then rerun this script.', 1;
END;

IF SCHEMA_ID(N'mkt') IS NULL
BEGIN
  THROW 51002, 'Run 001_prb_schema.sql before granting mkt permissions.', 1;
END;

IF NOT EXISTS (
  SELECT 1
  FROM sys.database_role_members AS membership
  INNER JOIN sys.database_principals AS rolePrincipal
    ON rolePrincipal.principal_id = membership.role_principal_id
  INNER JOIN sys.database_principals AS memberPrincipal
    ON memberPrincipal.principal_id = membership.member_principal_id
  WHERE rolePrincipal.[name] = N'prism_app_crud'
    AND memberPrincipal.[name] = N'Aniket'
)
BEGIN
  ALTER ROLE [prism_app_crud] ADD MEMBER [Aniket];
END;

GRANT SELECT ON SCHEMA::[mkt] TO [prism_app_crud];

GRANT INSERT ON OBJECT::[mkt].[PRB_Enquiry] TO [prism_app_crud];
GRANT UPDATE ON OBJECT::[mkt].[PRB_Enquiry] TO [prism_app_crud];
GRANT INSERT ON OBJECT::[mkt].[PRB_EnquiryInteraction] TO [prism_app_crud];
GRANT UPDATE ([DeliveryStatus], [NegApprovalStatus], [fkUserID], [ModifiedDate])
  ON OBJECT::[mkt].[PRB_EnquiryInteraction] TO [prism_app_crud];
GRANT INSERT ON OBJECT::[mkt].[PRB_QuoteMain] TO [prism_app_crud];
GRANT UPDATE ([QuoteStatus], [ApprovalStatus], [fkUserID], [ModifiedDate])
  ON OBJECT::[mkt].[PRB_QuoteMain] TO [prism_app_crud];
GRANT INSERT ON OBJECT::[mkt].[PRB_QuoteDet] TO [prism_app_crud];
GRANT INSERT, UPDATE ON OBJECT::[mkt].[PRB_ProjectMkt] TO [prism_app_crud];
GRANT INSERT, UPDATE ON OBJECT::[mkt].[PRB_StatusMap] TO [prism_app_crud];
GRANT INSERT, UPDATE, DELETE ON OBJECT::[mkt].[PRB_ProjectEstimate] TO [prism_app_crud];
GRANT INSERT, UPDATE, DELETE ON OBJECT::[mkt].[PRB_ProjectRole] TO [prism_app_crud];
GRANT INSERT, UPDATE, DELETE ON OBJECT::[mkt].[PRB_ProjectSocial] TO [prism_app_crud];
GRANT INSERT ON OBJECT::[mkt].[PRB_MessageOut] TO [prism_app_crud];
GRANT UPDATE ([Status], [ProviderRef], [SentDate], [fkUserID], [ModifiedDate])
  ON OBJECT::[mkt].[PRB_MessageOut] TO [prism_app_crud];
GRANT INSERT, UPDATE, DELETE ON OBJECT::[mkt].[PRB_MsgTemplate] TO [prism_app_crud];
GRANT INSERT, UPDATE ON OBJECT::[mkt].[PRB_Lookup] TO [prism_app_crud];
GRANT INSERT, UPDATE ON OBJECT::[mkt].[PRB_Config] TO [prism_app_crud];
GRANT INSERT, UPDATE ON OBJECT::[mkt].[PRB_WebLogin] TO [prism_app_crud];
GRANT INSERT, UPDATE, DELETE ON OBJECT::[mkt].[PRB_UserRights] TO [prism_app_crud];
GRANT INSERT, UPDATE ON OBJECT::[mkt].[PRB_NumberSeries] TO [prism_app_crud];
GRANT UPDATE ON OBJECT::[mkt].[PRB_IdCounter] TO [prism_app_crud];
GRANT INSERT ON OBJECT::[mkt].[PRB_AuditLog] TO [prism_app_crud];

GRANT SELECT ON OBJECT::[dbo].[mCustomer] TO [prism_app_crud];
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
