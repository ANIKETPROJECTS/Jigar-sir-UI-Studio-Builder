-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  PRISM web action permissions and recoverable Archive.
  Requires schema version 4. Creates mkt tables and grants the app role
  object-level DELETE for explicit, API-guarded permanent Archive purges.
  An administrator must review and execute this migration in SSMS.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;
  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 4)
    RAISERROR ('Install PRB schema version 4 before this migration.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_ActionRights', N'U') IS NULL
  BEGIN
    CREATE TABLE mkt.PRB_ActionRights (
      fkRightsUserId bigint NOT NULL,
      ClientCode nvarchar(40) NOT NULL,
      MenuCode nvarchar(80) NOT NULL,
      ActionCode nvarchar(16) NOT NULL,
      AllowFlg char(1) NOT NULL,
      fkUserIDO bigint NOT NULL,
      fkUserID bigint NOT NULL,
      CreateDate datetime2(3) NOT NULL,
      ModifiedDate datetime2(3) NOT NULL,
      CONSTRAINT PK_PRB_ActionRights PRIMARY KEY (fkRightsUserId, ClientCode, MenuCode, ActionCode),
      CONSTRAINT CK_PRB_ActionRights_Allow CHECK (AllowFlg IN ('Y', 'N')),
      CONSTRAINT CK_PRB_ActionRights_Action CHECK (ActionCode IN (N'create', N'edit', N'delete'))
    );
  END;
  IF OBJECT_ID(N'mkt.PRB_Archive', N'U') IS NULL
  BEGIN
    CREATE TABLE mkt.PRB_Archive (
      EntityType nvarchar(24) NOT NULL,
      EntityId bigint NOT NULL,
      ParentId bigint NOT NULL CONSTRAINT DF_PRB_Archive_ParentId DEFAULT (0),
      CreatorUserId bigint NOT NULL,
      ArchivedByUserId bigint NOT NULL,
      ArchivedAt datetime2(3) NOT NULL,
      PreviousActive char(1) NULL,
      CONSTRAINT PK_PRB_Archive PRIMARY KEY (EntityType, EntityId, ParentId),
      CONSTRAINT CK_PRB_Archive_Entity CHECK
        (EntityType IN (N'client', N'contact', N'project', N'enquiry', N'quote'))
    );
  END;
  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 5)
  BEGIN
    INSERT INTO mkt.PRB_ActionRights
      (fkRightsUserId, ClientCode, MenuCode, ActionCode, AllowFlg,
       fkUserIDO, fkUserID, CreateDate, ModifiedDate)
    SELECT r.fkRightsUserId, r.ClientCode, r.MenuCode, a.ActionCode, 'Y',
           r.fkUserIDO, r.fkUserID, SYSUTCDATETIME(), SYSUTCDATETIME()
    FROM mkt.PRB_UserRights AS r
    INNER JOIN mkt.PRB_WebUser AS u ON u.WebUserId = r.fkRightsUserId
    CROSS JOIN (SELECT N'create' AS ActionCode UNION ALL SELECT N'edit' UNION ALL SELECT N'delete') AS a
    WHERE r.AllowFlg = 'Y'
      AND (a.ActionCode <> N'delete' OR (u.AdminFlg = 'Y' AND r.MenuCode NOT IN (N'workspace', N'users')))
      AND NOT EXISTS (
        SELECT 1 FROM mkt.PRB_ActionRights AS existing
        WHERE existing.fkRightsUserId = r.fkRightsUserId
          AND existing.ClientCode = r.ClientCode AND existing.MenuCode = r.MenuCode
          AND existing.ActionCode = a.ActionCode
      );
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (5, N'Per-section action permissions and recoverable archive');
  END;
  GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::mkt.PRB_ActionRights TO prism_app_crud;
  GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::mkt.PRB_Archive TO prism_app_crud;
  GRANT DELETE ON OBJECT::mkt.PRB_WebClient TO prism_app_crud;
  GRANT DELETE ON OBJECT::mkt.PRB_WebContact TO prism_app_crud;
  /*
    These object-level DELETE grants support only explicit, user-confirmed
    permanent deletion from Archive. The API verifies section permission,
    ownership, Archive membership, and linked-record safety before deleting.
  */
  GRANT DELETE ON OBJECT::dbo.mCustomer TO prism_app_crud;
  GRANT DELETE ON OBJECT::dbo.mContact TO prism_app_crud;
  GRANT DELETE ON OBJECT::dbo.mProject TO prism_app_crud;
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
