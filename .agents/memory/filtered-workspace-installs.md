---
name: Filtered workspace installs
description: Scope dependency installation to the app being set up in the monorepo.
---

When only one artifact is needed, install that workspace package and its workspace dependencies with pnpm's filter instead of installing every package in the monorepo.

**Why:** A full workspace install can be blocked by a dependency needed only by an unrelated service, while the target artifact can install and run independently.

**How to apply:** Use `pnpm install --filter <workspace-package>...` when setting up one app; install all workspace packages only when the requested work needs them.
