## Now

Review dependency updates separately from the tested v1.0.9 build. The release audit reported 17 findings including development tools and 3 with development dependencies omitted. Electron is a development dependency that also ships in the application. See [v1.0.9 verification](docs/v1.0.9-validation.md) for coverage and limits.

## Previous work · v1.0.8

- [x] Confirm the v1.0.7 Release assets and Range requests are currently reachable, indicating a transient large-download failure.
- [x] Add non-blocking retries, full-installer fallback, friendly errors, persistent logging, manual retry IPC, and retrying/error UI actions.
- [x] Add controller regression coverage and complete the full suite, audit, package inspection, packaged smoke, and update UI visual checks.
- [x] Prevent packaged updater logs from writing to a missing console, while retaining development terminal output and file diagnostics.
- [x] Rebuild `win-unpacked`, verify detached smoke exits without `EPIPE`, and commit the fixes locally without merging or publishing.

## Handoff Notes

- Start here: Review the completed `fix/v1.0.8-update-download-retry` branch and wait for explicit approval before merging or publishing.
- Do not redo: API 403 fallback commit `2242095`, search-clear commit `e740e5b`, download-hardening commit `18dd114`, live Release endpoint checks, and update UI visual checks are complete.
- Verify next: Before publishing v1.0.8, run the final `npm run dist` build and test the installed update path against the published assets.
- Do not claim: No independent mirror/CDN has been configured, and the already-published v1.0.6/v1.0.7 binaries cannot receive these fixes until they successfully update once or v1.0.8 is installed manually.
