USE [Prism];
GO

RAISERROR ('This project move script is a draft and must not be run yet.', 16, 1);
RETURN;

/*
  DRAFT — DO NOT RUN. Requires completed application conversion support and
  administrator review. Intended only for web-linked Discussion projects with
  no rows in either desktop booking table. All IDs and marketing records stay
  unchanged. A failed foreign-key check rolls back the entire move.
*/
SET XACT_ABORT ON;
BEGIN TRY
  BEGIN TRANSACTION;
  IF NOT EXISTS (SELECT 1 FROM mkt.PRB_SchemaVersion WHERE VersionNo=8)
    RAISERROR ('Install the completed pre-project schema first.', 16, 1);

  CREATE TABLE #Candidate (ProjectId bigint NOT NULL PRIMARY KEY);

  INSERT INTO #Candidate (ProjectId)
  SELECT p.pkProjId
  FROM dbo.mProject AS p WITH (UPDLOCK, HOLDLOCK)
  INNER JOIN mkt.PRB_ProjectMkt AS pm WITH (UPDLOCK, HOLDLOCK) ON pm.fkProjId=p.pkProjId
  LEFT JOIN dbo.mProjectStatus AS ps ON ps.pkProjStatusId=p.fkProjStatusId
  WHERE pm.MktStatus=N'Discussion'
    AND EXISTS (
      SELECT 1 FROM mkt.PRB_AuditLog AS a
      WHERE a.TableName=N'dbo.mProject + mkt.PRB_ProjectMkt'
        AND a.Action=N'INSERT'
        AND a.RecordId=CONVERT(nvarchar(128), p.pkProjId)
    )
    AND COALESCE(ps.ProjStatusCode, '') NOT IN ('Complete', 'ProfInv', 'Invoice', 'Paid', 'Closed')
    AND NOT EXISTS (SELECT 1 FROM dbo.tBooking_Main WITH (UPDLOCK, HOLDLOCK) WHERE fkProjId=p.pkProjId)
    AND NOT EXISTS (SELECT 1 FROM dbo.tBooking_Main_AT WITH (UPDLOCK, HOLDLOCK) WHERE fkProjId=p.pkProjId);

  IF EXISTS (SELECT 1 FROM #Candidate AS c INNER JOIN mkt.PRB_PreProject AS p ON p.ProjectId=c.ProjectId)
    RAISERROR ('A candidate project already exists in pre-project storage.', 16, 1);

  INSERT INTO mkt.PRB_PreProject
    (ProjectId, fkCustId, fkContId, ProjName, ProjAlias, ProjType, DealHrs, DealMin,
     Notes, Active, fkUserIDO, fkUserID, CreateDate, ModifiedDate)
  SELECT p.pkProjId, p.fkCustId, COALESCE(p.fkContId, -1), p.ProjName, p.ProjAlias,
         p.ProjType, COALESCE(p.DealHrs, 0), COALESCE(p.DealMin, 0), COALESCE(p.Notes, ''),
         p.Active, p.fkUserIDO, p.fkUserID, p.CreateDate, p.ModifiedDate
  FROM dbo.mProject AS p INNER JOIN #Candidate AS c ON c.ProjectId=p.pkProjId;

  INSERT INTO mkt.PRB_PreProjectEmployee
    (fkProjId, fkEmployeeWebUserId, fkAssignedByAdminUserId, CreatedAt, ModifiedAt)
  SELECT e.fkProjId, e.fkEmployeeWebUserId, e.fkAssignedByAdminUserId, e.CreatedAt, e.ModifiedAt
  FROM mkt.PRB_ProjectEmployee AS e INNER JOIN #Candidate AS c ON c.ProjectId=e.fkProjId;

  DELETE e FROM mkt.PRB_ProjectEmployee AS e INNER JOIN #Candidate AS c ON c.ProjectId=e.fkProjId;
  DELETE p FROM dbo.mProject AS p INNER JOIN #Candidate AS c ON c.ProjectId=p.pkProjId;

  SELECT ProjectId AS MovedProjectId FROM #Candidate ORDER BY ProjectId;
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
