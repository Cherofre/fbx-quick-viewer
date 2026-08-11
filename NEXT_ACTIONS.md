## Now

- [x] Reproduce the installed v1.0.6 `403` and confirm the GitHub anonymous API quota is exhausted.
- [x] Create `fix/v1.0.8-update-check-403`, add a public Release redirect fallback, sanitize the user-facing error, and bump development metadata to 1.0.8.
- [x] Add regression coverage for API success, API 403 fallback, redirect validation, and complete service failure.
- [x] Run the full `npm test` suite, including Electron smoke and legacy UV2/update behavior.
- [x] Run dependency audit and package v1.0.8; inspect `app.asar` for the new runtime module and complete packaged smoke.
- [x] Review and commit the hotfix; do not merge, tag, push, or publish without explicit user approval.

## Handoff Notes

- Start here: Review the local hotfix commit on `fix/v1.0.8-update-check-403`; wait for explicit approval before merging or publishing.
- Do not redo: The 403 diagnosis, fallback implementation, live fallback check, full automated suite, audit, packaging inspection, and packaged smoke are complete.
- Verify next: After a v1.0.8 installer is built, manually click “检查更新” under an exhausted API quota and confirm it reports the published latest version without an error dialog.
- Do not claim: Published v1.0.6 or v1.0.7 binaries are fixed in place; they retain the old API-only behavior until they update or are replaced.
