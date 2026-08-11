## Now

- [x] Preserve committed v1.0.8 update-check fallback commit `2242095` as the base of the UI branch.
- [x] Add an inline search clear button that is hidden when empty and keeps the field height stable.
- [x] Clear the query, refresh results, and restore input focus when the action is used.
- [x] Run targeted and full automated tests, then visually inspect empty, typed, hover, and focus states.
- [x] Review and commit the search-clear change; do not merge, push, tag, or publish without explicit approval.

## Handoff Notes

- Start here: Review the local search-clear commit on `feature/v1.0.8-search-clear`; wait for explicit approval before merging or publishing.
- Do not redo: The v1.0.8 update-check diagnosis, fallback implementation, live check, tests, audit, packaging inspection, and packaged smoke remain complete in base commit `2242095`.
- Verify next: When preparing v1.0.8, keep the update-check hotfix and search-clear commit together and repeat the final package smoke.
- Do not claim: The search-clear change is not yet merged, pushed, or published.
