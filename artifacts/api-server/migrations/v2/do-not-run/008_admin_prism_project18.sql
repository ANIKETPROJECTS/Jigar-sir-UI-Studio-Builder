-- DISABLED: preserved only as a filename for compatibility with old release notes.
-- The original was destructive and is preserved in ../v1/do-not-run/.
DECLARE @ExpectedDatabase sysname = N'Prism';
IF DB_NAME() <> @ExpectedDatabase
BEGIN
  RAISERROR ('Selected database does not match @ExpectedDatabase.', 16, 1);
  RETURN;
END;
RAISERROR ('DISABLED: this customer-specific migration deleted legacy dbo project data. Do not run it.', 16, 1);
RETURN;
