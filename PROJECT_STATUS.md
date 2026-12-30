## Current Snapshot

The v1.0.9 Windows x64 build on `release/v1.0.9` passed regression and isolated package checks. See [release notes](RELEASE_NOTES_v1.0.9_CN.md) and [verification scope](docs/v1.0.9-validation.md). No in-place installation was performed.

## Previous snapshot · v1.0.8

- Last Updated: 2026-08-11
- Branch: `fix/v1.0.8-update-download-retry`, created from the committed v1.0.8 update-check and search-clear work.
- Worktree: The focused packaged-logger `EPIPE` fix and regression coverage are verified on top of the committed update-download hardening; `dist/` remains ignored.
- Superpowers Phase: Not active for this release.
- Superpowers Plan: None; existing plans describe earlier releases and features.
- Goal: Make installed update downloads recover automatically from transient GitHub/CDN, proxy, and large-file connection failures.
- Phase: Retry controller, manual retry, full-installer fallback, friendly errors, and persistent logging are implemented and verified; packaged console output is disabled to prevent an uncaught `EPIPE` while development terminal logging remains available.
- Result: The updater no longer fails permanently after one interrupted download. It retries non-blockingly after 5, 20, and 60 seconds, switches away from differential download after the first failure, supports immediate/manual retry, and records raw diagnostics while showing concise Chinese status text.
- Dependencies: Electron 43.1.0, electron-builder 26.15.7, electron-updater 6.8.9, and a `brace-expansion` 5.0.9 security override; `npm audit` reports zero vulnerabilities.
- External verification: The user's installed v1.0.6 reproduced both an API 403 and a later automatic-download failure. Direct checks confirmed v1.0.7 metadata, blockmap, full installer, redirects, and a 1 MB range request currently succeed; the intermittent failure is therefore treated as a recoverable network/CDN path issue rather than a missing Release asset.

## Verification Evidence

- Screenshot reproduction identified an uncaught `EPIPE: broken pipe, write` at the updater logger's packaged `console.log` call in `dist/win-unpacked/resources/app.asar/main.js`.
- Packaged-logger regression: the injected packaged logger tolerated a simulated `EPIPE` file-write failure without calling `console`; the complete `npm test` suite passed afterward.
- Rebuilt `win-unpacked` smoke exited with code 0 under isolated user data, produced `logs/update.log`, and packaged `app.asar` contains `update-logger.js` with the packaged console guard.
- v1.0.8 download hardening: `npm test` passed after the final logger and retry UI changes, including automatic retry, full-installer fallback, manual retry, and Electron smoke assertions.
- `npm audit --audit-level=high` reports zero known vulnerabilities.
- `npm run pack` succeeded; packaged `app.asar` reports version 1.0.8 and contains the retry policy, full-download fallback, and retry IPC.
- Packaged v1.0.8 smoke exited with code 0 using isolated user data, and the packaged runtime created a writable `logs/update.log` containing the update-controller startup entry.
- Live v1.0.7 checks returned HTTP 200 for `latest.yml`, installer blockmap, and installer, plus HTTP 206 for a 1 MB Range request.
- Chromium visual checks confirmed the retrying panel shows “下载中断，正在自动重试” with “立即重试”, while the exhausted state shows “自动下载失败” with “重试下载”.
- v1.0.8 search clear: targeted discoverability assertions and the complete `npm test` suite passed, including Electron smoke.
- Chromium visual check at the normal 312px sidebar width confirmed empty, typed, hover, and cleared states. Input height remained 29px; the clear action stayed inside the input with a 4px right inset.
- Interaction check confirmed the button is absent from the accessibility tree when empty, appears as “清除搜索” when populated, clears results immediately, and restores focus to `search-input`.
- v1.0.8 `npm test`: all suites passed, including the new API-success, API-403/web-fallback, total-failure message, Electron smoke, and legacy regressions.
- Live rate-limit reproduction: the GitHub REST endpoint returned 403 with zero remaining anonymous requests, while `fetchLatestRelease()` returned tag `1.0.7` from `github-web-fallback`.
- `npm audit --audit-level=high`: zero known vulnerabilities.
- `npm run pack`: succeeded with electron-builder 26.15.7; packaged `app.asar` reports version 1.0.8 and contains the 4,163-byte `release-check.js` fallback module.
- Packaged v1.0.8 smoke: exited with code 0 using an isolated user-data directory.
- `electron-updater` 6.8.9 inspection confirms public GitHub updates use the Releases Atom feed, public latest-release route, and direct release asset downloads rather than the rate-limited REST endpoint.
- Release tag `1.0.7` is annotated and resolves to commit `2879e49` (`docs: record v1.0.7 release candidate`).
- `master`, `release/v1.0.7`, and tag `1.0.7` were pushed to `Cherofre/fbx-quick-viewer`; both remote branches pointed to `2879e49` at publication time.
- GitHub Release: `https://github.com/Cherofre/fbx-quick-viewer/releases/tag/1.0.7` (published, not draft or prerelease).
- GitHub latest-release API returns `1.0.7`.
- All four remote assets are present; their file sizes and GitHub SHA-256 digests exactly match the local installer, portable executable, `latest.yml`, and installer blockmap.
- v1.0.7 `npm test`: all suites passed, including UV2 discovery/search, development profile isolation, legacy regressions, multi-window creation, and Electron smoke.
- `npm audit --audit-level=high`: zero known vulnerabilities after refreshing `fast-uri` to 3.1.5, `js-yaml` to 4.3.1, and `undici` to 7.29.0.
- `npm run dist`: produced the v1.0.7 NSIS installer, portable executable, `latest.yml`, and installer blockmap.
- Packaged `app.asar`: version 1.0.7; required runtime files are present and `tests/` is excluded.
- Packaged `app-update.yml`: GitHub provider points to `Cherofre/fbx-quick-viewer`.
- `latest.yml` references `fbx-quick-viewer.Setup.1.0.7.exe`; its SHA-512 exactly matches the installer.
- Final portable asset smoke: exited with code 0 after 13.13 seconds using an isolated user-data directory while the installed application remained available.
- Installer SHA-256: `1E34FED0E186C601C036414C8FF57E05933BC70A687E0EFF4F6C7ECDA1A1DF2D`.
- Portable SHA-256: `70B8E581FD0DBE0761C975612FD5B466A22A065A73F99F37B57D377764C426EF`.
- `latest.yml` SHA-256: `58D1FD04C8164F618CEDED8129C4FFE9226CD76FDFB5CB0261BC9482B44C976C`.
- Installer blockmap SHA-256: `CC367ECE4877B4E2CEBAA65F52A006B5A24466C8528B776ECC42F78D5B458498`.
- Release-candidate commit: `30f0ed9` (`release: prepare v1.0.7`).
- `npm test` passed on 2026-08-11, including the new UV metadata discovery regression and Electron smoke assertions for UV2 search plus separate temporary/UV2 badges.
- With the installed v1.0.6 process still running, `FBX_QUICK_VIEWER_SMOKE=1 npm start` launched the development build successfully with no Chromium cache `0x5` errors and completed its smoke check.
- `npm run pack` passed after development profile isolation; packaged builds retain their normal user-data and session-data paths.
- Real model check: `G:/SU_Master/asset/client/gfx/tx_mesh/ceshi_uv2_001/fbx/ceshiuv2_001.fbx` displayed UV2 before an extra selection click.
- Visual check in list and grid modes confirmed `临时` and `UV2` render separately; grid mode places them side by side at the upper-left without colliding with the favorite control.
- Grid mode reuses UV data from thumbnail FBX parsing. Existing cached thumbnails queue metadata-only parsing, avoiding a second parse for newly generated thumbnails.
- v1.0.6 `npm test`: all suites passed, including texture rotation, default-app behavior, multi-window isolation, legacy regressions, and Electron smoke.
- Electron smoke requested and created a real second `BrowserWindow` inside the single application process.
- `npm audit --audit-level=high`: zero known vulnerabilities after updating electron-builder to 26.15.7 and overriding vulnerable `brace-expansion` versions with 5.0.9.
- `npm run dist`: produced the v1.0.6 NSIS installer, portable executable, `latest.yml`, and installer blockmap.
- Packaged `app.asar`: version 1.0.6; `main.js`, `open-fbx.js`, `preload.js`, and `index.html` are present.
- Packaged `app-update.yml`: GitHub provider points to `Cherofre/fbx-quick-viewer`.
- `latest.yml` references `fbx-quick-viewer.Setup.1.0.6.exe`; its SHA-512 exactly matches the installer.
- Installer SHA-256: `403A74D12040E75F13FBFD2A6438770C1C99FE2C5CD56193B66081BEFB2CA1C3`.
- Portable SHA-256: `4CCAFDF1A1D67FA65C851020A5EA5530BEC749EBCEE878ED099C545D5869D350`.
- `latest.yml` SHA-256: `B6ABC88594D657F1E03C826BF310201268C3AB27F2334065744BDA41C9A34486`.
- Installer blockmap SHA-256: `55B2A6E48BED96F69816F41DA79F27C81B14040B2BB2D8F5AFF628C08542F652`.
- `git diff --check` passed; `git status` contains no `dist/`, cache, log, or runtime-data files.
- Release-candidate commit: `13acc2956906c002557d8483c770b3f352e25163` (`release: prepare v1.0.6`).
- Release ledger commit and tag target: `10c1787` (`docs: record v1.0.6 release candidate`).
- Tag: `1.0.6`, annotated and published from commit `10c1787`.
- GitHub Release: `https://github.com/Cherofre/fbx-quick-viewer/releases/tag/1.0.6` (published, not draft or prerelease).
- GitHub latest-release API returns `1.0.6`.
- All four remote assets are uploaded and their file sizes and SHA-256 digests match the local release artifacts.

### Published v1.0.5 baseline

- `npm test`: passed on Electron 43.1.0.
- `npm run pack`: passed with electron-builder 26.15.3.
- `npm run dist`: produced the v1.0.5 NSIS installer and portable executable.
- Packaged `app.asar`: version, drag IPC, preload API, and inline script syntax verified.
- `npm audit --audit-level=high`: zero vulnerabilities.
- Final verification rerun on 2026-07-14: all `npm test` suites passed and the dependency audit again reported zero vulnerabilities.
- Real project path check: `0mmf/fbx/test_liexi_002.fbx` resolves to `0mmf/test_liexi_002.mesh`.
- Electron smoke verifies UV tiling `0`, undo back to `0`, and redo to `1.25` against the initialized material.
- Electron smoke verifies an initial 3D frame rendered and the continuous animation callback was scheduled; the smoke now uses an isolated Chromium user-data directory and waits for graceful process exit.
- Packaged-app manual check: a production FBX displayed immediately, and a viewport mouse drag rotated both the model and ViewCube.
- Final portable artifact smoke: `dist/fbx-quick-viewer.1.0.5.exe` exited with code `0` after `12.91` seconds and left no viewer process running.
- Real 3ds Max verification: passed according to the user's production-machine test; release of the current unsigned artifacts was explicitly authorized.
- Release commit: `43a3989734094df72871b6c2107a15f3bed9cb6a`.
- Tag: `1.0.5`, pointing to the release commit.
- GitHub Release: `https://github.com/Cherofre/fbx-quick-viewer/releases/tag/1.0.5` (published, not draft or prerelease).
- GitHub latest-release API returns `1.0.5`; the installer, portable executable, `latest.yml`, and installer blockmap SHA-256 digests all match the final local artifacts.
- Browser UI review at 1280×800 verified the help dialog, F1 shortcut, list/grid hover affordances, shared “⋯” menu, one-time hint persistence, UV hint, selected-model `.mesh` button, and toast feedback without overlap.
- Browser interaction simulation verified middle-button pan changes the controls target while preserving the camera offset, then pressing Alt during the same drag preserves the target and changes the camera offset for rotation.
- Browser UI review verified first-run choices persist (`.mesh`, navigation mode, list/grid view, help), preferences reopen from a dedicated gear button, operation mode uses stable segmented controls, search is below sorting, the compact `M` button aligns with other path actions, and update release notes render in a bounded dialog.
- Browser UI review verified changed UV values expose a compact `↶` reset action beside the persistent `↔` drag cue. The U field and row remain exactly `18px` before and after the reset action becomes visible, while the reserved button remains `16px`. Search focus uses a muted amber `rgb(169,143,73)` border, returns to `rgb(85,85,85)`, and moves focus to `BODY` after a canvas click.
- Auto-update unit checks verify installed/portable capability gating, background progress state, silent restart installation arguments, stable GitHub publish metadata, and data-preserving NSIS hooks.
- Browser review at 1280×800 verified the bottom-right download progress and downloaded states do not block canvas interaction; update details use a non-modal dialog.
- Packaged `app-update.yml` targets `Cherofre/fbx-quick-viewer`; generated `latest.yml` points to `fbx-quick-viewer.Setup.1.0.5.exe` and the installer blockmap is produced.
- electron-builder's NSIS upgrade path reads HKCU/HKLM `InstallLocation` and assigns the previous directory to `$INSTDIR` before installing.
- Final replacement packaged smoke exited with code `0` after `5.54` seconds.
- Installer SHA-256: `CDBEF4EFF8EB60395CBFBE1BAFB2CAEAC8436B12A0EEB626CF4270C88C93BE01`.
- Portable SHA-256: `FCE9B48B334F2A5DF77DACADEDF380A3D5AE199ADC6A86BF385893FED6B008CE`.
- `latest.yml` SHA-256: `EC60EB3D21BD988A92FBB29E57198955905B37DA76EB4C674D97F4965E7F81DF`.
- Installer blockmap SHA-256: `63258ABE3890CFA6D9ECC333E184C1F35B8BD29734D8057E465915690D268AD8`.

## Risks

- Update downloads still use GitHub as the only origin. The retry and full-installer fallback recover many transient failures, but true source failover requires a separately controlled CDN or object store such as Cloudflare R2 or OSS.
- Already published v1.0.6 and v1.0.7 clients still contain the API-only check and cannot receive this fallback until an API check succeeds once or v1.0.8 is installed manually.
- Normal list browsing automatically inspects at most the first 300 uncached models; an explicit UV search queues remaining unknown models and may populate results progressively on very large folders.
- The real installed v1.0.6-to-v1.0.7 background download, restart installation, non-default install-directory reuse, and data preservation path still needs a post-release manual check.
- The installer, portable executable, and unpacked executable remain unsigned.
- The first development launch after this change uses a new `fbx-quick-viewer-dev` Chromium profile and may show first-run preferences once; the installed application's profile remains unchanged.
- Final installed-package checks remain for current-window/new-window Explorer opens and the window-restore black-frame mitigation.
- A real 1.0.5-to-1.0.6 update was observed on another computer, but preservation of a non-default install directory and existing data still needs an explicit audit.
- 3ds Max controls whether dropping an FBX opens an import dialog.
- Windows blocks drag-and-drop from a lower-integrity process into an elevated 3ds Max process.
- Three.js r128 and the vendored loaders remain old and should be upgraded only with model-rendering regression coverage.
- Several non-drag IPC handlers do not yet apply `isTrustedSender` consistently; current navigation and preload restrictions reduce exposure, but a future hardening pass is recommended.
- Thumbnail and settings paths still use synchronous main-process file IO, which may cause brief stalls on slow disks.
- The installer, portable executable, and unpacked application executable are unsigned; Windows may show an unknown-publisher or SmartScreen warning.
