---
name: Windows pnpm staging
description: Avoid a cross-drive path failure during Windows pnpm deployment.
---

For the Windows release packaging workflow, stage pnpm deployment in a uniquely named directory under the repository and pass its relative path to pnpm.

**Why:** A Windows run with the source on D: and the staging folder on C: produced an invalid path combining the repository path and the C: path.

**How to apply:** Keep staging temporary, excluded from version control, and cleaned up after the packaging command. Recheck on Windows when pnpm is upgraded.
