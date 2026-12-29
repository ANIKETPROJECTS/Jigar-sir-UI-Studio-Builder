-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  Moves existing web-only client/contact data into the legacy Prism masters,
  remaps PRISM module references to the newly allocated legacy IDs, then drops
  the separate mkt.PRB_Web* tables.

  This inserts rows in dbo.mCustomer, dbo.mContact, and dbo.mCustomer_Contact
  and advances dbo.IdSerial. It does not update/delete pre-existing dbo master
  or project rows. Audit users are matched to dbo.mUser by web login; unmatched
  legacy audit IDs use an active dbo.mUser account (AdminFlg='Y' preferred).
  Existing dbo.mProject references to negative IDs stop this migration for
  manual review. Back up and test on a restored database first.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
    RAISERROR ('Install the PRISM web schema before migrating web client data.', 16, 1);
  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 5)
     OR NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 12)
    RAISERROR ('Install migrations 005 and 012 before migrating web client data.', 16, 1);
  IF OBJECT_ID(N'mkt.PRB_Enquiry', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_ProjectRole', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_CompanyRecord', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_Archive', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_AuditLog', N'U') IS NULL
     OR OBJECT_ID(N'mkt.PRB_IdCounter', N'U') IS NULL
    RAISERROR ('Required PRISM enquiry, project-role, ownership, archive, audit, or ID-counter table is missing.', 16, 1);

  DECLARE @WebClientObjects int =
    CASE WHEN OBJECT_ID(N'mkt.PRB_WebClient', N'U') IS NULL THEN 0 ELSE 1 END
    + CASE WHEN OBJECT_ID(N'mkt.PRB_WebContact', N'U') IS NULL THEN 0 ELSE 1 END
    + CASE WHEN OBJECT_ID(N'mkt.PRB_WebClientContact', N'U') IS NULL THEN 0 ELSE 1 END;
  IF @WebClientObjects NOT IN (0, 3)
    RAISERROR ('Web client storage is only partially installed. Review the database before continuing.', 16, 1);

  IF @WebClientObjects = 3
  BEGIN
    IF OBJECT_ID(N'dbo.mCustomer', N'U') IS NULL
       OR OBJECT_ID(N'dbo.mContact', N'U') IS NULL
       OR OBJECT_ID(N'dbo.mCustomer_Contact', N'U') IS NULL
       OR OBJECT_ID(N'dbo.IdSerial', N'U') IS NULL
      RAISERROR ('Required legacy Prism customer, contact, link, or ID-serial table is missing.', 16, 1);

    IF NOT EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId = 'MCUSTOMER!PKCUSTID')
       OR NOT EXISTS (SELECT 1 FROM dbo.IdSerial WHERE pkSerialId = 'MCONTACT!PKCONTID')
      RAISERROR ('Legacy customer/contact ID serials are missing. No web rows were migrated.', 16, 1);

    DECLARE @FallbackAuditUserId bigint, @ResolvedAuditUserId bigint;
    SELECT TOP (1) @FallbackAuditUserId = pkUserId
    FROM dbo.mUser
    WHERE Active = 'Y'
    ORDER BY CASE WHEN AdminFlg = 'Y' THEN 0 ELSE 1 END, pkUserId;
    IF @FallbackAuditUserId IS NULL
      RAISERROR ('No active dbo.mUser account is available for migrated customer/contact audit fields.', 16, 1);

    IF COL_LENGTH(N'dbo.mCustomer', N'CustTele') IS NULL
       AND EXISTS (SELECT 1 FROM mkt.PRB_WebClient WHERE LTRIM(RTRIM(CustTele)) <> '')
      RAISERROR ('Legacy mCustomer has no CustTele column but web clients contain telephone values. Review before migrating.', 16, 1);

    CREATE TABLE #WebClientMap (
      OldId bigint NOT NULL PRIMARY KEY,
      NewId bigint NOT NULL UNIQUE
    );
    CREATE TABLE #WebContactMap (
      OldId bigint NOT NULL PRIMARY KEY,
      NewId bigint NOT NULL UNIQUE
    );
    DECLARE @Allocated TABLE (NewId bigint NOT NULL);
    DECLARE @HasCustomerTelephone bit =
      CASE WHEN COL_LENGTH(N'dbo.mCustomer', N'CustTele') IS NULL THEN 0 ELSE 1 END;
    DECLARE @OldClientId bigint, @NewClientId bigint;
    DECLARE @CustName varchar(50), @CustAlias varchar(15), @PanNum varchar(20),
      @GstNum varchar(20), @CustAddress varchar(250), @CustMail varchar(35),
      @ContactPerson varchar(30), @Mobile varchar(20), @CustTele varchar(30),
      @ClientNotes varchar(500), @ClientActive char(1), @ClientOwner bigint,
      @ClientEditor bigint, @ClientCreated datetime2(3), @ClientModified datetime2(3);

    DECLARE web_client_cursor CURSOR LOCAL FAST_FORWARD FOR
      SELECT WebClientId, CustName, CustAlias, PanNum, GstNum, CustAddress,
             CustMail, ContactPerson, Mobile, CustTele, Notes, Active,
             fkUserIDO, fkUserID, CreateDate, ModifiedDate
      FROM mkt.PRB_WebClient
      ORDER BY WebClientId;
    OPEN web_client_cursor;
    FETCH NEXT FROM web_client_cursor INTO @OldClientId, @CustName, @CustAlias,
      @PanNum, @GstNum, @CustAddress, @CustMail, @ContactPerson, @Mobile,
      @CustTele, @ClientNotes, @ClientActive, @ClientOwner, @ClientEditor,
      @ClientCreated, @ClientModified;
    WHILE @@FETCH_STATUS = 0
    BEGIN
      SET @ResolvedAuditUserId = NULL;
      SELECT TOP (1) @ResolvedAuditUserId = legacyUser.pkUserId
      FROM mkt.PRB_WebUser AS webUser
      INNER JOIN dbo.mUser AS legacyUser ON legacyUser.UserLoginId=webUser.LoginId
      WHERE webUser.WebUserId=@ClientOwner
      ORDER BY legacyUser.pkUserId;
      IF @ResolvedAuditUserId IS NOT NULL SET @ClientOwner=@ResolvedAuditUserId;
      ELSE IF NOT EXISTS (SELECT 1 FROM dbo.mUser WHERE pkUserId=@ClientOwner)
        SET @ClientOwner=@FallbackAuditUserId;

      SET @ResolvedAuditUserId = NULL;
      SELECT TOP (1) @ResolvedAuditUserId = legacyUser.pkUserId
      FROM mkt.PRB_WebUser AS webUser
      INNER JOIN dbo.mUser AS legacyUser ON legacyUser.UserLoginId=webUser.LoginId
      WHERE webUser.WebUserId=@ClientEditor
      ORDER BY legacyUser.pkUserId;
      IF @ResolvedAuditUserId IS NOT NULL SET @ClientEditor=@ResolvedAuditUserId;
      ELSE IF NOT EXISTS (SELECT 1 FROM dbo.mUser WHERE pkUserId=@ClientEditor)
        SET @ClientEditor=@FallbackAuditUserId;

      DELETE FROM @Allocated;
      UPDATE dbo.IdSerial WITH (UPDLOCK, ROWLOCK)
      SET LastId = LastId + 1
      OUTPUT INSERTED.LastId INTO @Allocated (NewId)
      WHERE pkSerialId = 'MCUSTOMER!PKCUSTID';
      IF @@ROWCOUNT <> 1
        RAISERROR ('Could not allocate a legacy customer ID. The transaction will roll back.', 16, 1);
      SELECT @NewClientId = NewId FROM @Allocated;

      IF EXISTS (SELECT 1 FROM dbo.mCustomer WHERE pkCustID = @NewClientId)
        RAISERROR ('The customer ID serial returned an ID already in use. The transaction will roll back.', 16, 1);

      IF @HasCustomerTelephone = 1
        INSERT INTO dbo.mCustomer
          (pkCustID, CustName, CustAlias, PanNum, GstNum, CustAddress, CustTele,
           CustMail, ContactPerson, Mobile, Notes, Active, fkUserIDO, fkUserID,
           CreateDate, ModifiedDate)
        VALUES
          (@NewClientId, @CustName, @CustAlias, @PanNum, @GstNum, @CustAddress,
           @CustTele, @CustMail, @ContactPerson, @Mobile, @ClientNotes, @ClientActive,
           @ClientOwner, @ClientEditor, @ClientCreated, @ClientModified);
      ELSE
        INSERT INTO dbo.mCustomer
          (pkCustID, CustName, CustAlias, PanNum, GstNum, CustAddress,
           CustMail, ContactPerson, Mobile, Notes, Active, fkUserIDO, fkUserID,
           CreateDate, ModifiedDate)
        VALUES
          (@NewClientId, @CustName, @CustAlias, @PanNum, @GstNum, @CustAddress,
           @CustMail, @ContactPerson, @Mobile, @ClientNotes, @ClientActive,
           @ClientOwner, @ClientEditor, @ClientCreated, @ClientModified);

      INSERT INTO #WebClientMap (OldId, NewId) VALUES (@OldClientId, @NewClientId);
      FETCH NEXT FROM web_client_cursor INTO @OldClientId, @CustName, @CustAlias,
        @PanNum, @GstNum, @CustAddress, @CustMail, @ContactPerson, @Mobile,
        @CustTele, @ClientNotes, @ClientActive, @ClientOwner, @ClientEditor,
        @ClientCreated, @ClientModified;
    END;
    CLOSE web_client_cursor;
    DEALLOCATE web_client_cursor;

    DECLARE @OldContactId bigint, @NewContactId bigint;
    DECLARE @ContType varchar(15), @ContPerson varchar(30), @ContAddress varchar(250),
      @ContMobile1 varchar(30), @ContMobile2 varchar(30), @ContTele1 varchar(30),
      @ContTele2 varchar(30), @ContMail1 varchar(35), @ContMail2 varchar(35),
      @ContactNotes varchar(500), @ContactActive char(1), @ContactOwner bigint,
      @ContactEditor bigint, @ContactCreated datetime2(3), @ContactModified datetime2(3);

    DECLARE web_contact_cursor CURSOR LOCAL FAST_FORWARD FOR
      SELECT WebContactId, ContType, ContPerson, ContAddress, ContMobile1,
             ContMobile2, ContTele1, ContTele2, ContMail1, ContMail2, Notes,
             Active, fkUserIDO, fkUserID, CreateDate, ModifiedDate
      FROM mkt.PRB_WebContact
      ORDER BY WebContactId;
    OPEN web_contact_cursor;
    FETCH NEXT FROM web_contact_cursor INTO @OldContactId, @ContType, @ContPerson,
      @ContAddress, @ContMobile1, @ContMobile2, @ContTele1, @ContTele2,
      @ContMail1, @ContMail2, @ContactNotes, @ContactActive, @ContactOwner,
      @ContactEditor, @ContactCreated, @ContactModified;
    WHILE @@FETCH_STATUS = 0
    BEGIN
      SET @ResolvedAuditUserId = NULL;
      SELECT TOP (1) @ResolvedAuditUserId = legacyUser.pkUserId
      FROM mkt.PRB_WebUser AS webUser
      INNER JOIN dbo.mUser AS legacyUser ON legacyUser.UserLoginId=webUser.LoginId
      WHERE webUser.WebUserId=@ContactOwner
      ORDER BY legacyUser.pkUserId;
      IF @ResolvedAuditUserId IS NOT NULL SET @ContactOwner=@ResolvedAuditUserId;
      ELSE IF NOT EXISTS (SELECT 1 FROM dbo.mUser WHERE pkUserId=@ContactOwner)
        SET @ContactOwner=@FallbackAuditUserId;

      SET @ResolvedAuditUserId = NULL;
      SELECT TOP (1) @ResolvedAuditUserId = legacyUser.pkUserId
      FROM mkt.PRB_WebUser AS webUser
      INNER JOIN dbo.mUser AS legacyUser ON legacyUser.UserLoginId=webUser.LoginId
      WHERE webUser.WebUserId=@ContactEditor
      ORDER BY legacyUser.pkUserId;
      IF @ResolvedAuditUserId IS NOT NULL SET @ContactEditor=@ResolvedAuditUserId;
      ELSE IF NOT EXISTS (SELECT 1 FROM dbo.mUser WHERE pkUserId=@ContactEditor)
        SET @ContactEditor=@FallbackAuditUserId;

      DELETE FROM @Allocated;
      UPDATE dbo.IdSerial WITH (UPDLOCK, ROWLOCK)
      SET LastId = LastId + 1
      OUTPUT INSERTED.LastId INTO @Allocated (NewId)
      WHERE pkSerialId = 'MCONTACT!PKCONTID';
      IF @@ROWCOUNT <> 1
        RAISERROR ('Could not allocate a legacy contact ID. The transaction will roll back.', 16, 1);
      SELECT @NewContactId = NewId FROM @Allocated;

      IF EXISTS (SELECT 1 FROM dbo.mContact WHERE pkContID = @NewContactId)
        RAISERROR ('The contact ID serial returned an ID already in use. The transaction will roll back.', 16, 1);

      INSERT INTO dbo.mContact
        (pkContID, ContType, ContPerson, ContAddress, ContMobile1, ContMobile2,
         ContTele1, ContTele2, ContMail1, ContMail2, Notes, Active, fkUserIDO,
         fkUserID, CreateDate, ModifiedDate)
      VALUES
        (@NewContactId, @ContType, @ContPerson, @ContAddress, @ContMobile1,
         @ContMobile2, @ContTele1, @ContTele2, @ContMail1, @ContMail2,
         @ContactNotes, @ContactActive, @ContactOwner, @ContactEditor,
         @ContactCreated, @ContactModified);

      INSERT INTO #WebContactMap (OldId, NewId) VALUES (@OldContactId, @NewContactId);
      FETCH NEXT FROM web_contact_cursor INTO @OldContactId, @ContType, @ContPerson,
        @ContAddress, @ContMobile1, @ContMobile2, @ContTele1, @ContTele2,
        @ContMail1, @ContMail2, @ContactNotes, @ContactActive, @ContactOwner,
        @ContactEditor, @ContactCreated, @ContactModified;
    END;
    CLOSE web_contact_cursor;
    DEALLOCATE web_contact_cursor;

    INSERT INTO dbo.mCustomer_Contact
      (cpkCustId, cpkSrno, fkContId, DefaultFlg, fkUserIDO, fkUserID,
       CreateDate, ModifiedDate)
     SELECT clientMap.NewId, link.cpkSrno, contactMap.NewId, link.DefaultFlg,
            COALESCE(mappedOwner.pkUserId, ownerUser.pkUserId, @FallbackAuditUserId),
            COALESCE(mappedEditor.pkUserId, editorUser.pkUserId, @FallbackAuditUserId),
            link.CreateDate, link.ModifiedDate
    FROM mkt.PRB_WebClientContact AS link
    INNER JOIN #WebClientMap AS clientMap ON clientMap.OldId = link.fkWebClientId
     INNER JOIN #WebContactMap AS contactMap ON contactMap.OldId = link.fkWebContactId
     LEFT JOIN dbo.mUser AS ownerUser ON ownerUser.pkUserId=link.fkUserIDO
     LEFT JOIN dbo.mUser AS editorUser ON editorUser.pkUserId=link.fkUserID
     OUTER APPLY (
       SELECT TOP (1) legacyUser.pkUserId
       FROM mkt.PRB_WebUser AS webUser
       INNER JOIN dbo.mUser AS legacyUser ON legacyUser.UserLoginId=webUser.LoginId
       WHERE webUser.WebUserId=link.fkUserIDO
       ORDER BY legacyUser.pkUserId
     ) AS mappedOwner
     OUTER APPLY (
       SELECT TOP (1) legacyUser.pkUserId
       FROM mkt.PRB_WebUser AS webUser
       INNER JOIN dbo.mUser AS legacyUser ON legacyUser.UserLoginId=webUser.LoginId
       WHERE webUser.WebUserId=link.fkUserID
       ORDER BY legacyUser.pkUserId
     ) AS mappedEditor;

    IF EXISTS (
      SELECT 1 FROM mkt.PRB_Enquiry AS e
      WHERE (e.fkCustId < 0 AND NOT EXISTS (SELECT 1 FROM #WebClientMap m WHERE m.OldId=e.fkCustId))
         OR (e.fkContId < -1 AND NOT EXISTS (SELECT 1 FROM #WebContactMap m WHERE m.OldId=e.fkContId))
    )
      RAISERROR ('An enquiry references a negative client/contact ID with no matching web master row. No changes were committed.', 16, 1);

    IF EXISTS (
      SELECT 1 FROM mkt.PRB_ProjectRole AS r
      WHERE r.fkContId < -1
        AND NOT EXISTS (SELECT 1 FROM #WebContactMap m WHERE m.OldId=r.fkContId)
    )
      RAISERROR ('A project role references a negative contact ID with no matching web contact row. No changes were committed.', 16, 1);

    IF OBJECT_ID(N'mkt.PRB_PreProject', N'U') IS NOT NULL
      EXEC sys.sp_executesql N'
        IF EXISTS (
          SELECT 1 FROM mkt.PRB_PreProject AS p
          WHERE (p.fkCustId < 0 AND NOT EXISTS (SELECT 1 FROM #WebClientMap m WHERE m.OldId=p.fkCustId))
             OR (p.fkContId < -1 AND NOT EXISTS (SELECT 1 FROM #WebContactMap m WHERE m.OldId=p.fkContId))
        )
          RAISERROR (''A pre-project references a negative client/contact ID with no matching web master row. No changes were committed.'', 16, 1);
      ';

    UPDATE e
    SET fkCustId = clientMap.NewId
    FROM mkt.PRB_Enquiry AS e
    INNER JOIN #WebClientMap AS clientMap ON clientMap.OldId=e.fkCustId;
    UPDATE e
    SET fkContId = contactMap.NewId
    FROM mkt.PRB_Enquiry AS e
    INNER JOIN #WebContactMap AS contactMap ON contactMap.OldId=e.fkContId;

    IF OBJECT_ID(N'mkt.PRB_PreProject', N'U') IS NOT NULL
      EXEC sys.sp_executesql N'
        UPDATE p
        SET fkCustId = clientMap.NewId
        FROM mkt.PRB_PreProject AS p
        INNER JOIN #WebClientMap AS clientMap ON clientMap.OldId=p.fkCustId;
        UPDATE p
        SET fkContId = contactMap.NewId
        FROM mkt.PRB_PreProject AS p
        INNER JOIN #WebContactMap AS contactMap ON contactMap.OldId=p.fkContId;
      ';

    UPDATE r
    SET fkContId = contactMap.NewId
    FROM mkt.PRB_ProjectRole AS r
    INNER JOIN #WebContactMap AS contactMap ON contactMap.OldId=r.fkContId;

    UPDATE ownership
    SET EntityId = clientMap.NewId
    FROM mkt.PRB_CompanyRecord AS ownership
    INNER JOIN #WebClientMap AS clientMap ON ownership.EntityType=N'client' AND ownership.EntityId=clientMap.OldId;
    UPDATE ownership
    SET EntityId = contactMap.NewId
    FROM mkt.PRB_CompanyRecord AS ownership
    INNER JOIN #WebContactMap AS contactMap ON ownership.EntityType=N'contact' AND ownership.EntityId=contactMap.OldId;
    DELETE FROM mkt.PRB_CompanyRecord
    WHERE EntityType IN (N'client', N'contact') AND EntityId < 0;

    UPDATE archived
    SET EntityId = clientMap.NewId
    FROM mkt.PRB_Archive AS archived
    INNER JOIN #WebClientMap AS clientMap ON archived.EntityType=N'client' AND archived.EntityId=clientMap.OldId;
    UPDATE archived
    SET EntityId = contactMap.NewId
    FROM mkt.PRB_Archive AS archived
    INNER JOIN #WebContactMap AS contactMap ON archived.EntityType=N'contact' AND archived.EntityId=contactMap.OldId;
    UPDATE archived
    SET ParentId = clientMap.NewId
    FROM mkt.PRB_Archive AS archived
    INNER JOIN #WebClientMap AS clientMap ON archived.EntityType=N'contact' AND archived.ParentId=clientMap.OldId;
    DELETE FROM mkt.PRB_Archive
    WHERE EntityType IN (N'client', N'contact') AND EntityId < 0;

    UPDATE audit
    SET TableName=N'dbo.mCustomer', RecordId=CONVERT(nvarchar(128), clientMap.NewId)
    FROM mkt.PRB_AuditLog AS audit
    INNER JOIN #WebClientMap AS clientMap
      ON audit.TableName=N'mkt.PRB_WebClient'
     AND audit.RecordId=CONVERT(nvarchar(128), clientMap.OldId);
    UPDATE audit
    SET TableName=N'dbo.mContact', RecordId=CONVERT(nvarchar(128), contactMap.NewId)
    FROM mkt.PRB_AuditLog AS audit
    INNER JOIN #WebContactMap AS contactMap
      ON audit.TableName=N'mkt.PRB_WebContact'
     AND audit.RecordId=CONVERT(nvarchar(128), contactMap.OldId);
  END;

  IF @WebClientObjects = 0
  BEGIN
    IF EXISTS (SELECT 1 FROM mkt.PRB_Enquiry WHERE fkCustId < 0 OR fkContId < -1)
      RAISERROR ('Negative client/contact references remain but web master tables are unavailable for migration.', 16, 1);
    IF OBJECT_ID(N'mkt.PRB_PreProject', N'U') IS NOT NULL
      EXEC sys.sp_executesql N'
        IF EXISTS (SELECT 1 FROM mkt.PRB_PreProject WHERE fkCustId < 0 OR fkContId < -1)
          RAISERROR (''Negative pre-project client/contact references remain but web master tables are unavailable for migration.'', 16, 1);
      ';
    IF EXISTS (SELECT 1 FROM mkt.PRB_ProjectRole WHERE fkContId < -1)
      RAISERROR ('Negative project-role contact references remain but web master tables are unavailable for migration.', 16, 1);
  END;

  IF EXISTS (SELECT 1 FROM dbo.mProject WHERE fkCustId < 0 OR fkContId < -1)
    RAISERROR ('A desktop project still references a negative client/contact ID. Review it manually; existing dbo project rows were not changed.', 16, 1);

  IF OBJECT_ID(N'mkt.PRB_IdCounter', N'U') IS NOT NULL
    DELETE FROM mkt.PRB_IdCounter
    WHERE CounterName IN (N'WebClient', N'WebContact');

  IF OBJECT_ID(N'mkt.PRB_WebClientContact', N'U') IS NOT NULL
    DROP TABLE mkt.PRB_WebClientContact;
  IF OBJECT_ID(N'mkt.PRB_WebContact', N'U') IS NOT NULL
    DROP TABLE mkt.PRB_WebContact;
  IF OBJECT_ID(N'mkt.PRB_WebClient', N'U') IS NOT NULL
    DROP TABLE mkt.PRB_WebClient;

  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo = 16)
    INSERT INTO mkt.PRB_SchemaVersion (VersionNo, Description)
    VALUES (16, N'Migrate clients and contacts into legacy Prism masters');

  COMMIT TRANSACTION;
END TRY
BEGIN CATCH
  IF CURSOR_STATUS('local', 'web_client_cursor') >= 0 CLOSE web_client_cursor;
  IF CURSOR_STATUS('local', 'web_client_cursor') > -3 DEALLOCATE web_client_cursor;
  IF CURSOR_STATUS('local', 'web_contact_cursor') >= 0 CLOSE web_contact_cursor;
  IF CURSOR_STATUS('local', 'web_contact_cursor') > -3 DEALLOCATE web_contact_cursor;
  IF @@TRANCOUNT > 0 ROLLBACK TRANSACTION;
  DECLARE @ErrorMessage nvarchar(4000) = ERROR_MESSAGE();
  DECLARE @ErrorSeverity int = ERROR_SEVERITY();
  DECLARE @ErrorState int = ERROR_STATE();
  RAISERROR (@ErrorMessage, @ErrorSeverity, @ErrorState);
END CATCH;
GO
