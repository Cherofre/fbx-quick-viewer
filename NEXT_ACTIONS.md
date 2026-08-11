## Now

- [x] Accept the UV2/search/badge fix, create `release/v1.0.7`, and update package metadata, docs, assertions, release notes, and checklist to 1.0.7.
- [x] Run the complete automated suite and dependency audit; refresh newly vulnerable transitive packages and return to 0 known vulnerabilities.
- [x] Build the final installer, portable executable, `latest.yml`, and blockmap; inspect packaged contents and hashes.
- [x] Verify the final portable package smoke, UV2 search assertions, update metadata, and artifact integrity.
- [x] Commit the local release candidate as `30f0ed9`, record it as `2879e49`, then merge and publish after explicit user approval.
- [x] Fast-forward `master`, publish `release/v1.0.7` and annotated tag `1.0.7`, and create the GitHub Release with all four verified assets.
- [ ] On an installed v1.0.6 machine, verify background download progress, restart installation, previous-directory reuse, retained data, and launch as v1.0.7.

## Handoff Notes

- Start here: Use an installed v1.0.6 copy to exercise the real background-update and restart-install path against the published v1.0.7 Release.
- Do not redo: UV2 detection/search, badge layout, development profile isolation, tests, audit, packaging, asset integrity, merge, tag, push, Release creation, and latest-release API verification are complete.
- Verify next: Confirm the updater remains non-blocking, reuses the previous install directory, preserves existing data, and starts as v1.0.7 after restart installation.
- Do not claim: The real v1.0.6-to-v1.0.7 installed update and data-preservation flow has not yet been manually completed.
