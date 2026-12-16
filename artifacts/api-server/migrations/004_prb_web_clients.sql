-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Separate client/contact storage for independent PRISM web accounts.
  This migration creates mkt.PRB_Web* objects only and does not read or write
  any legacy dbo table. Run 001, 002, and 003 first.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 3)
    RAISERROR ('Install PRB schema version 3 before this migration.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_WebClient', N'U') IS NULL
  BEGIN
    CREATE TABLE mkt.PRB_WebClient (
      WebClientId bigint NOT NULL CONSTRAINT PK_PRB_WebClient PRIMARY KEY,
      CustName varchar(50) NOT NULL,
      CustAlias varchar(15) NOT NULL,
      PanNum varchar(20) NOT NULL,
      GstNum varchar(20) NOT NULL,
      CustAddress varchar(250) NOT NULL,
      CustMail varchar(35) NOT NULL,
      ContactPerson varchar(30) NOT NULL,
      Mobile varchar(20) NOT NULL,
      CustTele varchar(30) NOT NULL,
      Notes varchar(500) NOT NULL,
      Active char(1) NOT NULL,
      fkUserIDO bigint NOT NULL,
      fkUserID bigint NOT NULL,
      CreateDate datetime2(3) NOT NULL,
      ModifiedDate datetime2(3) NOT NULL,
      CONSTRAINT CK_PRB_WebClient_Active CHECK (Active IN ('Y','N'))
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_WebContact', N'U') IS NULL
  BEGIN
    CREATE TABLE mkt.PRB_WebContact (
      WebContactId bigint NOT NULL CONSTRAINT PK_PRB_WebContact PRIMARY KEY,
      ContType varchar(15) NOT NULL,
      ContPerson varchar(30) NOT NULL,
      ContAddress varchar(250) NOT NULL,
      ContMobile1 varchar(30) NOT NULL,
      ContMobile2 varchar(30) NOT NULL,
      ContTele1 varchar(30) NOT NULL,
      ContTele2 varchar(30) NOT NULL,
      ContMail1 varchar(35) NOT NULL,
      ContMail2 varchar(35) NOT NULL,
      Notes varchar(500) NOT NULL,
      Active char(1) NOT NULL,
      fkUserIDO bigint NOT NULL,
      fkUserID bigint NOT NULL,
      CreateDate datetime2(3) NOT NULL,
      ModifiedDate datetime2(3) NOT NULL,
      CONSTRAINT CK_PRB_WebContact_Active CHECK (Active IN ('Y','N'))
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_WebClientContact', N'U') IS NULL
  BEGIN
    CREATE TABLE mkt.PRB_WebClientContact (
      fkWebClientId bigint NOT NULL,
      cpkSrno int NOT NULL,
      fkWebContactId bigint NOT NULL,
      DefaultFlg char(1) NOT NULL CONSTRAINT DF_PRB_WebClientContact_DefaultFlg DEFAULT ('N'),
      fkUserIDO bigint NOT NULL,
      fkUserID bigint NOT NULL,
      CreateDate datetime2(3) NOT NULL,
      ModifiedDate datetime2(3) NOT NULL,
      CONSTRAINT PK_PRB_WebClientContact PRIMARY KEY (fkWebClientId, cpkSrno),
      CONSTRAINT UQ_PRB_WebClientContact_Contact UNIQUE (fkWebClientId, fkWebContactId),
      CONSTRAINT FK_PRB_WebClientContact_Client FOREIGN KEY (fkWebClientId)
        REFERENCES mkt.PRB_WebClient (WebClientId),
      CONSTRAINT FK_PRB_WebClientContact_Contact FOREIGN KEY (fkWebContactId)
        REFERENCES mkt.PRB_WebContact (WebContactId),
      CONSTRAINT CK_PRB_WebClientContact_Default CHECK (DefaultFlg IN ('Y','N'))
    );
  END;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_IdCounter WHERE CounterName = N'WebClient')
    INSERT INTO mkt.PRB_IdCounter (CounterName, LastId) VALUES (N'WebClient', 0);
  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_IdCounter WHERE CounterName = N'WebContact')
    INSERT INTO mkt.PRB_IdCounter (CounterName, LastId) VALUES (N'WebContact', 0);

  IF NOT EXISTS (SELECT 1 FROM sys.indexes
                 WHERE object_id = OBJECT_ID(N'mkt.PRB_WebClient')
                   AND name = N'IX_PRB_WebClient_Owner')
    CREATE INDEX IX_PRB_WebClient_Owner ON mkt.PRB_WebClient (fkUserIDO, Active, CustName);
  IF NOT EXISTS (SELECT 1 FROM sys.indexes
                 WHERE object_id = OBJECT_ID(N'mkt.PRB_WebContact')
                   AND name = N'IX_PRB_WebContact_Owner')
    CREATE INDEX IX_PRB_WebContact_Owner ON mkt.PRB_WebContact (fkUserIDO, Active, ContPerson);

  GRANT SELECT, INSERT, UPDATE ON OBJECT::mkt.PRB_WebClient TO prism_app_crud;
  GRANT SELECT, INSERT, UPDATE ON OBJECT::mkt.PRB_WebContact TO prism_app_crud;
  GRANT SELECT, INSERT, UPDATE, DELETE ON OBJECT::mkt.PRB_WebClientContact TO prism_app_crud;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 4)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (4, N'Independent web client and contact records');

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
