---
name: PRISM IIS static asset releases
description: Diagnose missing hashed JavaScript or CSS assets in Windows/IIS deployments.
---

When a browser says a module script expected JavaScript but received `text/html`, the IIS site likely returned the SPA fallback page for a missing bundle, or the deployed `index.html` and assets came from different releases. PRISM release packages should verify every local asset referenced by `index.html`, include a hashed website manifest, and return 404 for missing `/assets/*` files instead of rewriting them to `index.html`.

**Why:** The browser error showed a bundle hash that did not match the JavaScript referenced by the packaged release, and IIS's catch-all history rule could disguise missing files as successful HTML responses.

**How to apply:** Extract each PRISM release into a clean versioned folder, point IIS to that folder, and keep that release's `index.html` and assets together. Use the browser console's `[PRISM asset load diagnostic]` output and `prism-release-manifest.json` to distinguish stale/mixed files from an IIS path or permission problem.
