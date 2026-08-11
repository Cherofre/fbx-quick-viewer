## Now

- [x] Confirm the v1.0.7 Release assets and Range requests are currently reachable, indicating a transient large-download failure.
- [x] Add non-blocking retries at 5, 20, and 60 seconds and force full-installer download after the first failed differential attempt.
- [x] Add friendly failure categories, persistent `update.log`, manual/immediate retry IPC, and retrying/error UI actions.
- [x] Add controller regression coverage for successful download, automatic retry, full-download fallback, and manual retry.
- [x] Run the complete suite, audit, package inspection, and packaged smoke; visually verify retrying and exhausted-error states.
- [x] Review and commit the download hardening; do not merge, push, tag, or publish without explicit approval.

## Handoff Notes

- Start here: Review the completed `fix/v1.0.8-update-download-retry` branch and wait for explicit approval before merging or publishing.
- Do not redo: API 403 fallback commit `2242095`, search-clear commit `e740e5b`, full test/audit/package/smoke verification, live Release endpoint checks, and update UI visual checks are complete.
- Verify next: Before publishing v1.0.8, run the final `npm run dist` release build and test one installed update path on a machine that can reach the published assets.
- Do not claim: No independent mirror/CDN has been configured, and the already-published v1.0.6/v1.0.7 binaries cannot receive these fixes until they successfully update once or v1.0.8 is installed manually.
