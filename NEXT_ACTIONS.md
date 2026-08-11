## Now

- [x] Accept the UV2/search/badge fix and create `release/v1.0.7` from the verified fix commits.
- [x] Bump package, lockfile, AGENTS, README, changelog, version assertions, release notes, and release checklist to 1.0.7.
- [x] Run the complete automated suite and dependency audit; refresh newly vulnerable transitive packages and return to 0 known vulnerabilities.
- [x] Build the final installer, portable executable, `latest.yml`, and blockmap; inspect packaged contents and hashes.
- [x] Verify the final portable package smoke, UV2 search assertions, update metadata, and artifact integrity.
- [ ] Commit the release candidate; merge, tag, push, and publish only after explicit user approval.

## Handoff Notes

- Start here: Review the final diff, commit the local release candidate on `release/v1.0.7`, then wait for explicit approval before merging, tagging, pushing, or publishing.
- Do not redo: UV2 detection/search, badge layout, development profile isolation, full tests, dependency audit, dist build, asar inspection, metadata validation, artifact hashes, and portable smoke are complete.
- Verify next: After GitHub publication, exercise the real installed 1.0.6-to-1.0.7 background-update and restart-install path.
- Do not claim: v1.0.7 is not merged, tagged, pushed, or published. The real 1.0.6-to-1.0.7 updater path can only be exercised after GitHub publication.
