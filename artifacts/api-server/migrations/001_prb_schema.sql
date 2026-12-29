-- Set this to the exact target database, then select that database in SSMS.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase. No migration was run.', 16, 1);
  RETURN;
END;

/*
  PRISM Pre-Booking schema, version 1.
  Every module-owned object uses the mkt.PRB_ prefix.
  This script only creates objects in the new mkt schema; it does not alter
  existing Prism tables or views.

  Set @ExpectedDatabase at the top, select that database in SSMS, and run the
  entire file with an administrative account. The application login does not
  currently have CREATE SCHEMA rights.
*/
IF SCHEMA_ID(N'mkt') IS NULL
BEGIN
  EXEC(N'CREATE SCHEMA [mkt] AUTHORIZATION [dbo]');
END;

SET XACT_ABORT ON;

BEGIN TRY
  BEGIN TRANSACTION;

  IF (OBJECT_ID(N'mkt.PRB_EnquiryInteraction', N'U') IS NOT NULL
      AND COL_LENGTH(N'mkt.PRB_EnquiryInteraction', N'fkInteractionUserId') IS NULL)
    OR (OBJECT_ID(N'mkt.PRB_WebLogin', N'U') IS NOT NULL
      AND COL_LENGTH(N'mkt.PRB_WebLogin', N'fkLoginUserId') IS NULL)
    OR (OBJECT_ID(N'mkt.PRB_UserRights', N'U') IS NOT NULL
      AND COL_LENGTH(N'mkt.PRB_UserRights', N'fkRightsUserId') IS NULL)
  BEGIN
    RAISERROR ('Existing PRB tables use an incompatible schema. Stop and review them; no changes were made by this transaction.', 16, 1);
  END;

  IF OBJECT_ID(N'mkt.PRB_SchemaVersion', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_SchemaVersion] (
      [VersionNo] int NOT NULL CONSTRAINT [PK_PRB_SchemaVersion] PRIMARY KEY,
      [Description] nvarchar(200) NOT NULL,
      [AppliedAt] datetime2(3) NOT NULL CONSTRAINT [DF_PRB_SchemaVersion_AppliedAt] DEFAULT SYSUTCDATETIME()
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_IdCounter', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_IdCounter] (
      [CounterName] nvarchar(80) NOT NULL CONSTRAINT [PK_PRB_IdCounter] PRIMARY KEY,
      [LastId] bigint NOT NULL CONSTRAINT [DF_PRB_IdCounter_LastId] DEFAULT (0),
      [ModifiedAt] datetime2(3) NOT NULL CONSTRAINT [DF_PRB_IdCounter_ModifiedAt] DEFAULT SYSUTCDATETIME()
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_Enquiry', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_Enquiry] (
      [pkEnquiryId] bigint NOT NULL CONSTRAINT [PK_PRB_Enquiry] PRIMARY KEY,
      [fkCompId] bigint NULL,
      [fkCustId] bigint NOT NULL,
      [fkContId] bigint NULL,
      [EnqNo] nvarchar(40) NOT NULL,
      [EnqDate] datetime2(3) NOT NULL,
      [Source] nvarchar(40) NOT NULL,
      [Requirement] nvarchar(max) NOT NULL,
      [ExpectedValue] decimal(18,2) NOT NULL CONSTRAINT [DF_PRB_Enquiry_ExpectedValue] DEFAULT (0),
      [ExpectedStartDate] date NULL,
      [Stage] nvarchar(40) NOT NULL,
      [PrevStage] nvarchar(40) NULL,
      [OutcomeFlg] nvarchar(12) NULL,
      [fkOwnerUserId] bigint NOT NULL,
      [NextFollowUpDate] datetime2(3) NULL,
      [FollowUpNote] nvarchar(2000) NOT NULL CONSTRAINT [DF_PRB_Enquiry_FollowUpNote] DEFAULT (N''),
      [LostReason] nvarchar(100) NOT NULL CONSTRAINT [DF_PRB_Enquiry_LostReason] DEFAULT (N''),
      [LostNotes] nvarchar(2000) NOT NULL CONSTRAINT [DF_PRB_Enquiry_LostNotes] DEFAULT (N''),
      [HoldResumeDate] datetime2(3) NULL,
      [HoldNote] nvarchar(2000) NOT NULL CONSTRAINT [DF_PRB_Enquiry_HoldNote] DEFAULT (N''),
      [fkProjId] bigint NULL,
      [UnreadFlg] varchar(2) NOT NULL CONSTRAINT [DF_PRB_Enquiry_UnreadFlg] DEFAULT ('N'),
      [LastActivityDate] datetime2(3) NOT NULL,
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL,
      CONSTRAINT [UQ_PRB_Enquiry_EnqNo] UNIQUE ([EnqNo])
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_EnquiryInteraction', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_EnquiryInteraction] (
      [pkInteractionId] bigint NOT NULL CONSTRAINT [PK_PRB_EnquiryInteraction] PRIMARY KEY,
      [fkEnquiryId] bigint NOT NULL,
      [cpkSrno] int NOT NULL,
      [Kind] nvarchar(24) NOT NULL,
      [Direction] nvarchar(32) NULL,
      [Channel] nvarchar(24) NULL,
      [InteractionType] nvarchar(40) NULL,
      [Subject] nvarchar(500) NOT NULL CONSTRAINT [DF_PRB_EnquiryInteraction_Subject] DEFAULT (N''),
      [Body] nvarchar(max) NOT NULL CONSTRAINT [DF_PRB_EnquiryInteraction_Body] DEFAULT (N''),
      [AttachmentsJson] nvarchar(max) NOT NULL CONSTRAINT [DF_PRB_EnquiryInteraction_AttachmentsJson] DEFAULT (N'[]'),
      [fkInteractionUserId] bigint NOT NULL,
      [InteractionDate] datetime2(3) NOT NULL,
      [DeliveryStatus] nvarchar(24) NULL,
      [fkQuoteId] bigint NULL,
      [fkCorrectsId] bigint NULL,
      [CorrectedFlg] varchar(2) NOT NULL CONSTRAINT [DF_PRB_EnquiryInteraction_CorrectedFlg] DEFAULT ('N'),
      [RateAsked] decimal(18,2) NULL,
      [RateOffered] decimal(18,2) NULL,
      [DiscReqAmt] decimal(18,2) NULL,
      [DiscReqPct] decimal(9,4) NULL,
      [DiscApprAmt] decimal(18,2) NULL,
      [DiscApprPct] decimal(9,4) NULL,
      [NegotiationReason] nvarchar(2000) NULL,
      [NegApprovalStatus] nvarchar(24) NULL,
      [CallDurationMin] int NULL,
      [CallOutcome] nvarchar(100) NULL,
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL,
      CONSTRAINT [UQ_PRB_EnquiryInteraction_Sequence] UNIQUE ([fkEnquiryId], [cpkSrno])
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_QuoteMain', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_QuoteMain] (
      [pkQuoteId] bigint NOT NULL CONSTRAINT [PK_PRB_QuoteMain] PRIMARY KEY,
      [fkEnquiryId] bigint NOT NULL,
      [QuoteNo] nvarchar(40) NOT NULL,
      [VersionNo] int NOT NULL,
      [QuoteDate] datetime2(3) NOT NULL,
      [ValidTill] date NOT NULL,
      [QuoteStatus] nvarchar(24) NOT NULL,
      [ApprovalStatus] nvarchar(24) NOT NULL,
      [ScopeOfWork] nvarchar(max) NOT NULL,
      [InternalRemarks] nvarchar(max) NOT NULL CONSTRAINT [DF_PRB_QuoteMain_InternalRemarks] DEFAULT (N''),
      [Terms] nvarchar(max) NOT NULL,
      [DiscountAmt] decimal(18,2) NOT NULL CONSTRAINT [DF_PRB_QuoteMain_DiscountAmt] DEFAULT (0),
      [DiscountAdjustFlg] varchar(2) NOT NULL CONSTRAINT [DF_PRB_QuoteMain_DiscountAdjustFlg] DEFAULT ('N'),
      [DiscountDeferredFlg] varchar(2) NOT NULL CONSTRAINT [DF_PRB_QuoteMain_DiscountDeferredFlg] DEFAULT ('N'),
      [CreditAppliedAmt] decimal(18,2) NOT NULL CONSTRAINT [DF_PRB_QuoteMain_CreditAppliedAmt] DEFAULT (0),
      [GstTreatment] varchar(16) NOT NULL CONSTRAINT [DF_PRB_QuoteMain_GstTreatment] DEFAULT ('INTRA'),
      [GstRate] decimal(5,2) NOT NULL CONSTRAINT [DF_PRB_QuoteMain_GstRate] DEFAULT (18),
      [SubTotal] decimal(18,2) NOT NULL CONSTRAINT [DF_PRB_QuoteMain_SubTotal] DEFAULT (0),
      [TotalAmt] decimal(18,2) NOT NULL CONSTRAINT [DF_PRB_QuoteMain_TotalAmt] DEFAULT (0),
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL,
      CONSTRAINT [UQ_PRB_QuoteMain_Version] UNIQUE ([fkEnquiryId], [QuoteNo], [VersionNo])
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_QuoteDet', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_QuoteDet] (
      [fkQuoteId] bigint NOT NULL,
      [cpkSrno] int NOT NULL,
      [AccServiceType] nvarchar(80) NOT NULL,
      [EstHrs] int NOT NULL,
      [EstMin] int NOT NULL,
      [Rate] decimal(18,2) NOT NULL,
      [Amount] decimal(18,2) NOT NULL,
      [AmountManualFlg] varchar(2) NOT NULL CONSTRAINT [DF_PRB_QuoteDet_AmountManualFlg] DEFAULT ('N'),
      [LineDiscountAmt] decimal(18,2) NOT NULL CONSTRAINT [DF_PRB_QuoteDet_LineDiscountAmt] DEFAULT (0),
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL,
      CONSTRAINT [PK_PRB_QuoteDet] PRIMARY KEY ([fkQuoteId], [cpkSrno])
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_ProjectMkt', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_ProjectMkt] (
      [fkProjId] bigint NOT NULL CONSTRAINT [PK_PRB_ProjectMkt] PRIMARY KEY,
      [fkEnquiryId] bigint NULL,
      [MktStatus] nvarchar(40) NOT NULL,
      [FullProjName] nvarchar(200) NOT NULL,
      [fkInChargeUserId] bigint NOT NULL,
      [PackageFlg] varchar(2) NOT NULL CONSTRAINT [DF_PRB_ProjectMkt_PackageFlg] DEFAULT ('N'),
      [DiscountGiven] decimal(18,2) NOT NULL CONSTRAINT [DF_PRB_ProjectMkt_DiscountGiven] DEFAULT (0),
      [DiscountToAdjust] decimal(18,2) NOT NULL CONSTRAINT [DF_PRB_ProjectMkt_DiscountToAdjust] DEFAULT (0),
      [DiscountAdjusted] decimal(18,2) NOT NULL CONSTRAINT [DF_PRB_ProjectMkt_DiscountAdjusted] DEFAULT (0),
      [Credits] nvarchar(max) NOT NULL CONSTRAINT [DF_PRB_ProjectMkt_Credits] DEFAULT (N''),
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_StatusMap', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_StatusMap] (
      [ClientCode] nvarchar(40) NOT NULL,
      [MktStatus] nvarchar(40) NOT NULL,
      [fkProjStatusId] bigint NULL,
      [AllowJobEntry] varchar(2) NOT NULL CONSTRAINT [DF_PRB_StatusMap_AllowJobEntry] DEFAULT ('N'),
      [AllowChallan] varchar(2) NOT NULL CONSTRAINT [DF_PRB_StatusMap_AllowChallan] DEFAULT ('N'),
      [SortOrder] int NOT NULL,
      [Active] varchar(2) NOT NULL CONSTRAINT [DF_PRB_StatusMap_Active] DEFAULT ('Y'),
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL,
      CONSTRAINT [PK_PRB_StatusMap] PRIMARY KEY ([ClientCode], [MktStatus])
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_ProjectEstimate', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_ProjectEstimate] (
      [fkProjId] bigint NOT NULL,
      [cpkSrno] int NOT NULL,
      [AccServiceType] nvarchar(80) NOT NULL,
      [EstHrs] decimal(10,2) NOT NULL,
      [LimitValue] decimal(18,2) NOT NULL,
      [PackageFlg] varchar(2) NOT NULL CONSTRAINT [DF_PRB_ProjectEstimate_PackageFlg] DEFAULT ('N'),
      [AlertPct] decimal(5,2) NOT NULL CONSTRAINT [DF_PRB_ProjectEstimate_AlertPct] DEFAULT (80),
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL,
      CONSTRAINT [PK_PRB_ProjectEstimate] PRIMARY KEY ([fkProjId], [cpkSrno])
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_ProjectRole', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_ProjectRole] (
      [fkProjId] bigint NOT NULL,
      [cpkSrno] int NOT NULL,
      [RoleCode] nvarchar(80) NOT NULL,
      [PersonName] nvarchar(120) NOT NULL,
      [fkContId] bigint NULL,
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL,
      CONSTRAINT [PK_PRB_ProjectRole] PRIMARY KEY ([fkProjId], [cpkSrno])
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_ProjectSocial', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_ProjectSocial] (
      [fkProjId] bigint NOT NULL,
      [cpkSrno] int NOT NULL,
      [LinkType] nvarchar(40) NOT NULL,
      [Url] nvarchar(2048) NOT NULL,
      [Notes] nvarchar(1000) NOT NULL CONSTRAINT [DF_PRB_ProjectSocial_Notes] DEFAULT (N''),
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL,
      CONSTRAINT [PK_PRB_ProjectSocial] PRIMARY KEY ([fkProjId], [cpkSrno])
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_MessageOut', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_MessageOut] (
      [pkMsgId] bigint NOT NULL CONSTRAINT [PK_PRB_MessageOut] PRIMARY KEY,
      [ClientCode] nvarchar(40) NOT NULL,
      [fkEnquiryId] bigint NOT NULL,
      [Channel] nvarchar(24) NOT NULL,
      [ToAddress] nvarchar(320) NOT NULL,
      [TemplateCode] nvarchar(80) NULL,
      [Subject] nvarchar(500) NOT NULL CONSTRAINT [DF_PRB_MessageOut_Subject] DEFAULT (N''),
      [Body] nvarchar(max) NOT NULL,
      [Status] nvarchar(24) NOT NULL,
      [ProviderRef] nvarchar(200) NULL,
      [SentDate] datetime2(3) NULL,
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_MsgTemplate', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_MsgTemplate] (
      [ClientCode] nvarchar(40) NOT NULL,
      [TemplateCode] nvarchar(80) NOT NULL,
      [Channel] nvarchar(24) NOT NULL,
      [Subject] nvarchar(500) NOT NULL CONSTRAINT [DF_PRB_MsgTemplate_Subject] DEFAULT (N''),
      [Body] nvarchar(max) NOT NULL,
      [Active] varchar(2) NOT NULL CONSTRAINT [DF_PRB_MsgTemplate_Active] DEFAULT ('Y'),
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL,
      CONSTRAINT [PK_PRB_MsgTemplate] PRIMARY KEY ([ClientCode], [TemplateCode], [Channel])
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_Lookup', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_Lookup] (
      [ClientCode] nvarchar(40) NOT NULL,
      [Purpose] nvarchar(80) NOT NULL,
      [Code] nvarchar(80) NOT NULL,
      [Name] nvarchar(120) NOT NULL,
      [SortOrder] int NOT NULL CONSTRAINT [DF_PRB_Lookup_SortOrder] DEFAULT (0),
      [Active] varchar(2) NOT NULL CONSTRAINT [DF_PRB_Lookup_Active] DEFAULT ('Y'),
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL,
      CONSTRAINT [PK_PRB_Lookup] PRIMARY KEY ([ClientCode], [Purpose], [Code])
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_Config', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_Config] (
      [ClientCode] nvarchar(40) NOT NULL,
      [ConfigKey] nvarchar(100) NOT NULL,
      [ConfigValue] nvarchar(max) NOT NULL,
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL,
      CONSTRAINT [PK_PRB_Config] PRIMARY KEY ([ClientCode], [ConfigKey])
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_WebLogin', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_WebLogin] (
      [fkLoginUserId] bigint NOT NULL CONSTRAINT [PK_PRB_WebLogin] PRIMARY KEY,
      [PwdHash] nvarchar(512) NOT NULL,
      [LastLogin] datetime2(3) NULL,
      [LockedFlg] varchar(2) NOT NULL CONSTRAINT [DF_PRB_WebLogin_LockedFlg] DEFAULT ('N'),
      [FailedLoginCount] int NOT NULL CONSTRAINT [DF_PRB_WebLogin_FailedLoginCount] DEFAULT (0),
      [LockedUntil] datetime2(3) NULL,
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_UserRights', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_UserRights] (
      [fkRightsUserId] bigint NOT NULL,
      [ClientCode] nvarchar(40) NOT NULL,
      [MenuCode] nvarchar(80) NOT NULL,
      [AllowFlg] varchar(2) NOT NULL CONSTRAINT [DF_PRB_UserRights_AllowFlg] DEFAULT ('N'),
      [ScopeFlg] nvarchar(16) NOT NULL CONSTRAINT [DF_PRB_UserRights_ScopeFlg] DEFAULT (N'own'),
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL,
      CONSTRAINT [PK_PRB_UserRights] PRIMARY KEY ([fkRightsUserId], [ClientCode], [MenuCode])
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_NumberSeries', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_NumberSeries] (
      [ClientCode] nvarchar(40) NOT NULL,
      [SeriesCode] nvarchar(40) NOT NULL,
      [FaYear] nvarchar(12) NOT NULL,
      [LastNo] bigint NOT NULL CONSTRAINT [DF_PRB_NumberSeries_LastNo] DEFAULT (0),
      [FormatStr] nvarchar(100) NOT NULL,
      [fkUserIDO] bigint NOT NULL,
      [fkUserID] bigint NOT NULL,
      [CreateDate] datetime2(3) NOT NULL,
      [ModifiedDate] datetime2(3) NOT NULL,
      CONSTRAINT [PK_PRB_NumberSeries] PRIMARY KEY ([ClientCode], [SeriesCode], [FaYear])
    );
  END;

  IF OBJECT_ID(N'mkt.PRB_AuditLog', N'U') IS NULL
  BEGIN
    CREATE TABLE [mkt].[PRB_AuditLog] (
      [LogId] bigint NOT NULL CONSTRAINT [PK_PRB_AuditLog] PRIMARY KEY,
      [LogDate] datetime2(3) NOT NULL,
      [fkUserId] bigint NOT NULL,
      [TableName] nvarchar(128) NOT NULL,
      [RecordId] nvarchar(128) NOT NULL,
      [Action] nvarchar(12) NOT NULL,
      [OldValue] nvarchar(max) NULL,
      [NewValue] nvarchar(max) NULL,
      [OldValueText] nvarchar(max) NULL,
      [NewValueText] nvarchar(max) NULL
    );
  END;

  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE [object_id] = OBJECT_ID(N'mkt.PRB_Enquiry')
      AND [name] = N'IX_PRB_Enquiry_Stage_FollowUp'
  )
    CREATE INDEX [IX_PRB_Enquiry_Stage_FollowUp]
      ON [mkt].[PRB_Enquiry] ([Stage], [NextFollowUpDate], [LastActivityDate]);

  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE [object_id] = OBJECT_ID(N'mkt.PRB_EnquiryInteraction')
      AND [name] = N'IX_PRB_EnquiryInteraction_EnquiryDate'
  )
    CREATE INDEX [IX_PRB_EnquiryInteraction_EnquiryDate]
      ON [mkt].[PRB_EnquiryInteraction] ([fkEnquiryId], [InteractionDate], [cpkSrno]);

  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE [object_id] = OBJECT_ID(N'mkt.PRB_QuoteMain')
      AND [name] = N'IX_PRB_QuoteMain_EnquiryVersion'
  )
    CREATE INDEX [IX_PRB_QuoteMain_EnquiryVersion]
      ON [mkt].[PRB_QuoteMain] ([fkEnquiryId], [QuoteNo], [VersionNo] DESC);

  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE [object_id] = OBJECT_ID(N'mkt.PRB_ProjectMkt')
      AND [name] = N'IX_PRB_ProjectMkt_StatusOwner'
  )
    CREATE INDEX [IX_PRB_ProjectMkt_StatusOwner]
      ON [mkt].[PRB_ProjectMkt] ([MktStatus], [fkInChargeUserId]);

  IF NOT EXISTS (
    SELECT 1 FROM sys.indexes
    WHERE [object_id] = OBJECT_ID(N'mkt.PRB_MessageOut')
      AND [name] = N'IX_PRB_MessageOut_EnquiryDate'
  )
    CREATE INDEX [IX_PRB_MessageOut_EnquiryDate]
      ON [mkt].[PRB_MessageOut] ([fkEnquiryId], [CreateDate]);

  DECLARE @ClientCode nvarchar(40) = N'DEFAULT';
  DECLARE @SystemUserId bigint = 0;
  DECLARE @SeededAt datetime2(3) = SYSUTCDATETIME();

  INSERT INTO [mkt].[PRB_Lookup]
    ([ClientCode], [Purpose], [Code], [Name], [SortOrder], [Active],
     [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
  SELECT @ClientCode, seeds.[Purpose], seeds.[Code], seeds.[Name], seeds.[SortOrder],
         'Y', @SystemUserId, @SystemUserId, @SeededAt, @SeededAt
  FROM (VALUES
    (N'Source', N'Call', N'Call', 1),
    (N'Source', N'WhatsApp', N'WhatsApp', 2),
    (N'Source', N'Email', N'Email', 3),
    (N'Source', N'Walk-in', N'Walk-in', 4),
    (N'Source', N'Reference', N'Reference', 5),
    (N'Stage', N'New', N'New', 1),
    (N'Stage', N'Contacted', N'Contacted', 2),
    (N'Stage', N'Requirement Understood', N'Requirement Understood', 3),
    (N'Stage', N'Quote Sent', N'Quote Sent', 4),
    (N'Stage', N'Negotiation', N'Negotiation', 5),
    (N'Stage', N'Won', N'Won', 6),
    (N'Stage', N'Lost', N'Lost', 7),
    (N'Stage', N'On Hold', N'On Hold', 8),
    (N'ContType', N'Manager', N'Manager', 1),
    (N'ContType', N'Accounts', N'Accounts', 2),
    (N'ContType', N'Post Production', N'Post Production', 3),
    (N'ContType', N'Coordinating Of', N'Coordinating Of', 4),
    (N'Channel', N'Call', N'Call', 1),
    (N'Channel', N'WhatsApp', N'WhatsApp', 2),
    (N'Channel', N'Email', N'Email', 3),
    (N'Channel', N'SMS', N'SMS', 4),
    (N'Channel', N'Meeting', N'Meeting', 5),
    (N'InteractionType', N'Pitch', N'Pitch', 1),
    (N'InteractionType', N'Client Feedback', N'Client Feedback', 2),
    (N'InteractionType', N'Quote Sent', N'Quote Sent', 3),
    (N'InteractionType', N'Negotiation', N'Negotiation', 4),
    (N'InteractionType', N'Revised Quote', N'Revised Quote', 5),
    (N'InteractionType', N'Follow-up', N'Follow-up', 6),
    (N'InteractionType', N'Confirmation', N'Confirmation', 7),
    (N'InteractionType', N'Rejection', N'Rejection', 8),
    (N'QuoteStatus', N'Draft', N'Draft', 1),
    (N'QuoteStatus', N'Sent', N'Sent', 2),
    (N'QuoteStatus', N'Revised', N'Revised', 3),
    (N'QuoteStatus', N'Accepted', N'Accepted', 4),
    (N'QuoteStatus', N'Rejected', N'Rejected', 5),
    (N'QuoteStatus', N'Expired', N'Expired', 6),
    (N'ProjType', N'Advertise', N'Advertise', 1),
    (N'ProjType', N'Movie', N'Movie', 2),
    (N'ProjType', N'Serial', N'Serial', 3),
    (N'ProjType', N'Teaser', N'Teaser', 4),
    (N'ProjType', N'Web Series', N'Web Series', 5),
    (N'ProjType', N'Triology', N'Triology', 6),
    (N'RoleCode', N'DOP', N'DOP', 1),
    (N'RoleCode', N'Postproduction Person', N'Postproduction Person', 2),
    (N'RoleCode', N'Producer', N'Producer', 3),
    (N'RoleCode', N'Director', N'Director', 4),
    (N'RoleCode', N'Creative Person', N'Creative Person', 5),
    (N'RoleCode', N'Agency', N'Agency', 6),
    (N'AccServiceType', N'Sound & Music', N'Sound & Music', 1),
    (N'AccServiceType', N'Video', N'Video', 2),
    (N'AccServiceType', N'VFX', N'VFX', 3),
    (N'AccServiceType', N'Editing', N'Editing', 4)
  ) AS seeds([Purpose], [Code], [Name], [SortOrder])
  WHERE NOT EXISTS (
    SELECT 1
    FROM [mkt].[PRB_Lookup] AS existing
    WHERE existing.[ClientCode] = @ClientCode
      AND existing.[Purpose] = seeds.[Purpose]
      AND existing.[Code] = seeds.[Code]
  );

  INSERT INTO [mkt].[PRB_StatusMap]
    ([ClientCode], [MktStatus], [fkProjStatusId], [AllowJobEntry],
     [AllowChallan], [SortOrder], [Active], [fkUserIDO], [fkUserID],
     [CreateDate], [ModifiedDate])
  SELECT @ClientCode, seeds.[MktStatus], legacy.[pkProjStatusId],
         seeds.[AllowJobEntry], seeds.[AllowChallan], seeds.[SortOrder],
         'Y', @SystemUserId, @SystemUserId, @SeededAt, @SeededAt
  FROM (VALUES
    (N'Discussion', N'WIP', 'N', 'N', 1),
    (N'Project Approved', N'WIP', 'N', 'N', 2),
    (N'Work In Progress', N'WIP', 'Y', 'Y', 3),
    (N'Work Done', N'Complete', 'N', 'Y', 4),
    (N'Closed', N'Closed', 'N', 'N', 5)
  ) AS seeds([MktStatus], [DesktopStatusCode], [AllowJobEntry], [AllowChallan], [SortOrder])
  OUTER APPLY (
    SELECT TOP (1) ps.[pkProjStatusId]
    FROM [dbo].[mProjectStatus] AS ps
    WHERE ps.[ProjStatusCode] = seeds.[DesktopStatusCode]
      AND seeds.[DesktopStatusCode] IS NOT NULL
    ORDER BY ps.[SortOrder], ps.[pkProjStatusId]
  ) AS legacy
  WHERE NOT EXISTS (
    SELECT 1
    FROM [mkt].[PRB_StatusMap] AS existing
    WHERE existing.[ClientCode] = @ClientCode
      AND existing.[MktStatus] = seeds.[MktStatus]
  );

  INSERT INTO [mkt].[PRB_Config]
    ([ClientCode], [ConfigKey], [ConfigValue], [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
  SELECT @ClientCode, seeds.[ConfigKey], seeds.[ConfigValue],
         @SystemUserId, @SystemUserId, @SeededAt, @SeededAt
  FROM (VALUES
    (N'ClientCode', N'DEFAULT'),
    (N'DiscountApprovalThresholdPct', N'10')
  ) AS seeds([ConfigKey], [ConfigValue])
  WHERE NOT EXISTS (
    SELECT 1 FROM [mkt].[PRB_Config] AS existing
    WHERE existing.[ClientCode] = @ClientCode
      AND existing.[ConfigKey] = seeds.[ConfigKey]
  );

  DECLARE @FaYear nvarchar(12) =
      RIGHT(CONVERT(nvarchar(4), YEAR(GETDATE()) - CASE WHEN MONTH(GETDATE()) < 4 THEN 1 ELSE 0 END), 2)
      + N'-' +
      RIGHT(CONVERT(nvarchar(4), YEAR(GETDATE()) + CASE WHEN MONTH(GETDATE()) >= 4 THEN 1 ELSE 0 END), 2)
    ;

  INSERT INTO [mkt].[PRB_NumberSeries]
    ([ClientCode], [SeriesCode], [FaYear], [LastNo], [FormatStr],
     [fkUserIDO], [fkUserID], [CreateDate], [ModifiedDate])
  SELECT @ClientCode, seeds.[SeriesCode], @FaYear, 0, seeds.[FormatStr],
         @SystemUserId, @SystemUserId, @SeededAt, @SeededAt
  FROM (VALUES
    (N'ENQ', N'ENQ/{FY}/{0000}'),
    (N'QUOTE', N'QT/{FY}/{0000}')
  ) AS seeds([SeriesCode], [FormatStr])
  WHERE NOT EXISTS (
    SELECT 1 FROM [mkt].[PRB_NumberSeries] AS existing
    WHERE existing.[ClientCode] = @ClientCode
      AND existing.[SeriesCode] = seeds.[SeriesCode]
      AND existing.[FaYear] = @FaYear
  );

  INSERT INTO [mkt].[PRB_IdCounter] ([CounterName], [LastId])
  SELECT seed.[CounterName], 0
  FROM (VALUES
    (N'Enquiry'), (N'Interaction'), (N'Quote'), (N'Message'), (N'AuditLog')
  ) AS seed([CounterName])
  WHERE NOT EXISTS (
    SELECT 1 FROM [mkt].[PRB_IdCounter] AS currentCounter
    WHERE currentCounter.[CounterName] = seed.[CounterName]
  );

  IF NOT EXISTS (
    SELECT 1 FROM [mkt].[PRB_SchemaVersion] WHERE [VersionNo] = 1
  )
  BEGIN
    INSERT INTO [mkt].[PRB_SchemaVersion] ([VersionNo], [Description])
    VALUES (1, N'Initial PRISM Pre-Booking tables using PRB_ names');
  END;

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
