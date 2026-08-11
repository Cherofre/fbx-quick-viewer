## Active Decisions

### Keep packaged updater diagnostics file-only

- Status: active
- Date: 2026-08-11
- Decision: Write updater diagnostics to `update.log` in packaged builds without mirroring them to `console`; keep terminal mirroring only in development.
- Reason: A GUI-packaged Electron process can have no live stdout/stderr pipe. Writing updater messages through `console.log` after that pipe closes raises an uncaught `EPIPE` and shows a main-process JavaScript error dialog.

### Retry update downloads and fall back to the full installer

- Status: active
- Date: 2026-08-11
- Decision: Let the first installed-build download use electron-updater's differential path. On failure, retry after 5, 20, and 60 seconds, force full-installer download from the second attempt onward, expose an immediate/manual retry action, and persist updater diagnostics in the application log directory.
- Reason: GitHub release assets support range requests, but large downloads can be interrupted by regional networks, proxies, or the release-assets CDN. Retrying without blocking the UI and abandoning fragile differential requests after the first failure improves reliability without embedding credentials or trusting an uncontrolled third-party mirror.

### Fall back from the GitHub API to the public latest-release redirect

- Status: active
- Date: 2026-08-11
- Decision: Use the GitHub Releases REST API first so full release notes remain available. If that request fails, resolve the public `github.com/Cherofre/fbx-quick-viewer/releases/latest` redirect, validate its host and repository path, and use its tag for version comparison while leaving downloads to `electron-updater`.
- Reason: Anonymous GitHub API quota is shared by public IP and can return 403 even though Release assets remain reachable. The public redirect avoids that quota, requires no embedded credential, and preserves the existing background download and install workflow.

### Refresh vulnerable transitive dependencies for v1.0.7

- Status: active
- Date: 2026-08-11
- Decision: Keep the existing direct Electron/electron-builder/electron-updater versions and refresh the lockfile to `fast-uri 3.1.5`, `js-yaml 4.3.1`, and `undici 7.29.0` using npm's non-breaking audit fix.
- Reason: The pre-release audit identified newly disclosed high-severity issues in those transitive packages. The patched versions require no direct API migration and restore the audit to zero known vulnerabilities.

### Release the UV2 fixes as v1.0.7

- Status: active
- Date: 2026-08-11
- Decision: Prepare the UV2 metadata discovery, UV-aware search, non-overlapping status badges, and unpackaged development-profile isolation as patch release v1.0.7.
- Reason: These changes correct visible behavior and development startup conflicts without changing user data formats or removing existing capabilities, so a patch release is appropriate.

### Isolate the unpackaged development Chromium profile

- Status: active
- Date: 2026-08-11
- Decision: Before requesting Electron's single-instance lock, unpackaged runs without an explicit `--user-data-dir` use `%APPDATA%/fbx-quick-viewer-dev` for `userData` and its `Session Data` child for Chromium session/cache files. Packaged and explicitly isolated test runs keep their existing paths.
- Reason: An installed copy and `npm start` otherwise share Chromium cache files and the same single-instance scope, producing access-denied cache errors and causing the development process to exit. Separating only the unpackaged profile preserves production settings and allows side-by-side validation.

### Detect UV metadata without requiring model selection

- Status: active
- Date: 2026-08-11
- Decision: In list mode, inspect uncached UV metadata sequentially for up to 300 models during normal browsing. In grid mode, reuse the FBX object already parsed for thumbnail generation and run metadata-only parsing only when a thumbnail is cached. An explicit UV search queues all remaining unknown items and refreshes matching results as metadata becomes available.
- Reason: UV2 badges and UV-aware search must work before selection, while large production folders must not trigger unlimited concurrent FBX parsing or duplicate normal thumbnail work.

### Group temporary and UV badges in one layout container

- Status: active
- Date: 2026-08-11
- Decision: Render grid status badges in a single upper-left flex group, ordered as temporary status followed by the detected UV channel badge.
- Reason: Independent absolute positioning placed both badges at the same coordinates. A shared container gives deterministic spacing and keeps the right side free for the favorite action.

### Register as an FBX default-app candidate without overriding Windows consent

- Status: active
- Date: 2026-07-31
- Decision: The installed build registers a per-user ProgID, OpenWith entry, capabilities, and RegisteredApplications record for `.fbx`, but never writes the protected `UserChoice` key. The portable build does not register associations.
- Reason: Users need to select the viewer as their FBX default application, while Windows must retain final control over the default-app choice and uninstall cleanup must remain predictable.

### Keep current-window preview as the default external-open behavior

- Status: active
- Date: 2026-07-31
- Decision: FBX files opened from Explorer default to a temporary item in the current window while preserving the current directory. Preferences can switch future external opens to a new window; cold start always uses the first window.
- Reason: The viewer is primarily an asset browser, so preserving the current directory is less disruptive. A configurable new-window mode supports comparison workflows without forcing every user into multi-window behavior.

### Run preview windows in one process with per-window scan state

- Status: active
- Date: 2026-07-31
- Decision: Keep Electron's single-instance lock and create additional `BrowserWindow` instances inside the same process. Track renderer readiness, pending file opens, initial paths, and active scans by `webContents.id`.
- Reason: Separate application processes would increase updater and shared-data conflicts. Per-window state inside one process preserves shared preferences and cache while preventing scans and file-open queues from canceling each other.

### Separate fixed texture angle from continuous rotation speed

- Status: active
- Date: 2026-07-31
- Decision: Treat the angle input as a fixed base angle and maintain continuous rotation in a separate phase driven by degrees per second. Loading a replacement texture keeps all current preview parameters.
- Reason: Artists need a stable orientation value and an independent motion preview; changing the angle field during animation makes the control unpredictable and difficult to reset or undo.

### Release these changes as v1.0.6

- Status: active
- Date: 2026-07-31
- Decision: Package the Windows association, external-open modes, multi-window isolation, texture rotation, and related UI fixes as version 1.0.6.
- Reason: The feature set is backward compatible but materially extends v1.0.5. A newer version is also required to exercise the installed 1.0.5 automatic-update path end to end.

### Add automatic downloads to the v1.0.5 installer

- Status: active
- Date: 2026-07-14
- Decision: Replace the undownloaded v1.0.5 installer asset with a build that uses `electron-updater` for non-blocking background downloads. Portable builds remain manual-download only.
- Reason: The user expects the installed application to download updates directly instead of only opening GitHub. Existing v1.0.5 release assets had zero downloads, so correcting the same release avoids leaving an obsolete installer in circulation.

### Preserve the previous install location and data during updates

- Status: active
- Date: 2026-07-14
- Decision: Keep the existing app identity and NSIS install mode so upgrades reuse the registered `InstallLocation`. Preserve AppData and move an install-adjacent `FBX_Data` to a same-volume backup before the old files are removed, then restore it after installation.
- Reason: Users may install outside the default directory and may keep runtime cache beside the executable. Updates must not ask them to locate the old folder or discard existing data.

### Release the verified unsigned v1.0.5 artifacts

- Status: active
- Date: 2026-07-14
- Decision: Publish the current installer and portable executable after the user's real 3ds Max verification, without adding code signing in this release.
- Reason: The user explicitly authorized merging and publishing v1.0.5 after validating the Max workflow. Code signing remains a future release improvement; the unsigned status is documented in the release checklist and project risks.

### v1.0.5 is a focused patch release

- Status: active
- Date: 2026-07-13
- Decision: Complete and harden the existing Electron native file drag implementation without adding a 3ds Max plugin or silent-import bridge.
- Reason: The requested behavior is equivalent to dragging a real FBX from Explorer. Electron `webContents.startDrag()` already provides that Windows-native file payload.

### Real-file drag remains single-file

- Status: active
- Date: 2026-07-13
- Decision: Drag one model item at a time in v1.0.5.
- Reason: The current viewer has no multi-selection model, and adding one would expand the release beyond the requested scope.

### Upgrade the Electron release toolchain

- Status: active
- Date: 2026-07-13
- Decision: Upgrade Electron from 28 to 43.1.0 and electron-builder from 24 to 26.15.3 in v1.0.5.
- Reason: The release audit reported 11 high-severity dependency findings, including the direct Electron runtime. The upgraded dependency tree passes existing smoke and packaging checks and reports zero known vulnerabilities.

### Defer Three.js upgrade

- Status: active
- Date: 2026-07-13
- Decision: Keep the vendored Three.js r128 stack unchanged in v1.0.5.
- Reason: Loader and rendering changes can alter FBX parsing, materials, UVs, animation, and thumbnail output. That upgrade needs a dedicated model fixture matrix rather than being bundled into the drag-out patch.

### Resolve `.mesh` files by walking parent directories

- Status: active
- Date: 2026-07-13
- Decision: For a selected FBX, check for a same-name `.mesh` in the FBX directory first, then walk upward one directory at a time until the drive root.
- Reason: The production tree contains both same-directory pairs and layouts such as `xxx/fbx/model.fbx` with `xxx/model.mesh`. Direct ancestor checks are deterministic and avoid an expensive recursive search across the full asset tree.

### Keep UV history at interaction granularity

- Status: active
- Date: 2026-07-13
- Decision: Record one undo entry per drag, direct-input edit, checkbox change, individual reset, or full reset, with a 50-entry limit.
- Reason: Recording every mousemove would make `Ctrl+Z` noisy and memory-heavy. Interaction-level history lets one shortcut undo the complete adjustment the user just made.

### Start the app after all renderer declarations

- Status: active
- Date: 2026-07-13
- Decision: Invoke `initApp()` at the end of the renderer script, after configuration constants, state, functions, and event handlers are initialized.
- Reason: Starting midway through the script allowed synchronous initialization to access a later `const` in its temporal dead zone, stopping before `animate()` and disabling continuous rendering and mouse camera updates.

### Teach hidden actions contextually

- Status: active
- Date: 2026-07-14
- Decision: Keep expert shortcuts and right-click actions, while adding visible hover affordances, a compact `?` / `F1` quick reference, and dismissible one-time hints.
- Reason: The tool is shared with first-time users, but permanent tutorials or large onboarding modals would reduce model-list and viewport space for daily users.

### Make headless smoke independent of hidden-window frame throttling

- Status: active
- Date: 2026-07-14
- Decision: In Electron smoke, verify the initial rendered frame and scheduled animation callback instead of requiring hidden-window frame advancement after a fixed delay.
- Reason: Chromium may suspend `requestAnimationFrame` for a hidden BrowserWindow. The new assertion still catches initialization failures without treating platform background throttling as a product regression.

### Keep first-run setup short and editable

- Status: active
- Date: 2026-07-14
- Decision: Ask for `.mesh` visibility, navigation mode, resource view, and whether to open help in one compact first-run dialog; expose the same choices again from a dedicated gear button in the directory bar.
- Reason: New users need a clear starting configuration, while experienced users should not face repeated onboarding or be locked into their first choices.

### Switch Max middle-button behavior inside OrbitControls

- Status: active
- Date: 2026-07-14
- Decision: Extend the vendored OrbitControls mouse state so a held middle-button drag can switch between pan and rotate when Alt changes.
- Reason: Remapping `mouseButtons.MIDDLE` on keydown only affects future presses because OrbitControls stores the active drag state privately at pointer-down time.

### Display release notes as untrusted text

- Status: active
- Date: 2026-07-14
- Decision: Return a bounded GitHub Release body through IPC and display it with `textContent` in the update dialog.
- Reason: Users need the update summary before opening the release page, and treating remote release content as plain text avoids executing HTML or script from the network response.

### Reveal UV gestures without permanent instructions

- Status: active
- Date: 2026-07-14
- Decision: Keep a subtle `↔` on each U/V scrub label and show a compact `↶` reset action only when that value differs from its default.
- Reason: The controls need to teach horizontal dragging and individual reset at the point of use without adding a permanent instruction block to the already dense UV panel.
