## Now

- [x] Reproduce UV2 appearing only after selection and the temporary/UV2 grid-badge overlap with a real production FBX.
- [x] Add bounded background UV metadata detection, thumbnail-parser reuse, cached-thumbnail fallback, and UV-aware search.
- [x] Place temporary and UV badges in a stable horizontal group and add Electron smoke plus static regression coverage.
- [x] Pass the full `npm test` suite and visually verify list/grid behavior with a real UV2 model.
- [x] Isolate unpackaged development user/session data and verify `npm start` works while the installed v1.0.6 remains running.
- [ ] Have the user validate the fix in the normal production folder and search `uv2` across representative assets.
- [ ] If accepted, prepare v1.0.7 by bumping the version, updating release notes/checklist, packaging, and publishing only after explicit approval.

## Handoff Notes

- Start here: Run the app from `fix/v1.0.7-uv2-badges`, open the production asset folder, confirm UV2 badges appear without selecting each model, then search `uv2`.
- Do not redo: The UV metadata queue, search integration, grid badge layout, development profile isolation, full automated suite, Electron smoke, package build, and local real-model visual checks are complete.
- Verify next: User validation on a large representative folder, especially models beyond cached thumbnails and mixed filename/UV2 search matches.
- Do not claim: v1.0.7 is not released, and preservation of a custom v1.0.5 install directory/data during the already-live v1.0.6 update has not been separately audited. The unpackaged build now has an independent Chromium profile and may show first-run setup once.
