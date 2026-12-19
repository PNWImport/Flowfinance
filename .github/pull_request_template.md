## Summary

<!-- What changes for users, and why. -->

## Verification

<!-- Commands run and results. CI runs lint, format, V2, V3 unit, worker, MCP and browser suites on Chromium, Firefox and WebKit for every push and PR. -->

## Checklist

- [ ] Edited anything under `v3/`? Ran `npm run v3:release` (CI fails on stale manifests)
- [ ] User-facing change has a CHANGELOG entry under `[Unreleased]`
- [ ] New behavior has a test (unit in `test/v3/*.test.mjs`, browser in `test/v3/browser*.mjs`, worker in `test/worker/`)
- [ ] No user data, secrets or real financial records in code, fixtures or screenshots
