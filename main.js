const { app, BrowserWindow, ipcMain, dialog, shell, protocol, net, nativeImage } = require('electron');
const { autoUpdater } = require('electron-updater');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');
const { scanFolder, cancelScan, RustScanner } = require('./folder-scan');
const { findRelatedMeshPath } = require('./mesh-path');
const { findOpenFbxPath } = require('./open-fbx');
const { createAutoUpdateController } = require('./auto-update');
const { createUpdateLogger } = require('./update-logger');
const { compareVersions, fetchLatestRelease, normalizeVersion } = require('./release-check');

let mainWindow;
let lastFocusedWindow;
const appWindows = new Set();
const rendererOpenFileReady = new Set();
const initialOpenFbxPaths = new Map();
const pendingOpenFbxPaths = new Map();
const activeScans = new Map();
const rustScanner = process.platform === 'win32' && process.env.FBX_QUICK_VIEWER_RUST_SCAN !== '0'
    ? new RustScanner({
        index: process.env.FBX_QUICK_VIEWER_SCAN_INDEX !== '0',
        binary: app.isPackaged ? path.join(process.resourcesPath, 'fbx-scan.exe') : undefined,
        warn: app.isPackaged ? () => {} : console.warn
    }) : null;
const smokeScans = process.env.FBX_QUICK_VIEWER_SMOKE === '1' ? [] : null;
let cachedDataDir = null;
let cachedThumbnailDataDir = null;
let thumbnailCachePromptedThisSession = false;
let dragIcon = null;
let autoUpdateController = null;
let initialProcessFbxPath = findOpenFbxPath(process.argv);
const LOCAL_FILE_SCHEME = 'fbx-local';
const THUMBNAIL_CACHE_CONFIG_NAME = 'thumbnail-cache-dir.json';
const ALLOWED_LOCAL_FILE_EXTENSIONS = new Set(['.fbx', '.png', '.jpg', '.jpeg', '.bmp', '.gif', '.dds', '.tga']);
const localFileTokens = new Map();
const localFilePathToToken = new Map();

function configureDevelopmentSessionPaths() {
    if (app.isPackaged) return;
    const hasExplicitUserDataDir = process.argv.some(arg => /^--user-data-dir(?:=|$)/i.test(String(arg)));
    if (hasExplicitUserDataDir) return;

    const devUserDataPath = path.join(app.getPath('appData'), 'fbx-quick-viewer-dev');
    app.setPath('userData', devUserDataPath);
    app.setPath('sessionData', path.join(devUserDataPath, 'Session Data'));
}

configureDevelopmentSessionPaths();

protocol.registerSchemesAsPrivileged([
    {
        scheme: LOCAL_FILE_SCHEME,
        privileges: {
            standard: true,
            secure: true,
            supportFetchAPI: true,
            corsEnabled: true,
            stream: true
        }
    }
]);

const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
    app.quit();
} else {
    app.on('second-instance', (_event, commandLine) => {
        const filePath = findOpenFbxPath(commandLine);
        const focusResult = focusMainWindow();
        if (filePath) {
            const delayMs = focusResult?.wasRevealed ? 160 : 0;
            setTimeout(() => queueOpenFbxPath(filePath, focusResult?.targetWindow), delayMs);
        }
    });
}

function focusMainWindow() {
    const targetWindow = getActiveWindow();
    if (!targetWindow) return null;

    const wasMinimized = targetWindow.isMinimized();
    const wasHidden = !targetWindow.isVisible();
    if (wasMinimized) targetWindow.restore();
    else if (wasHidden) targetWindow.show();
    if (!targetWindow.isFocused()) targetWindow.focus();
    if (!targetWindow.webContents.isDestroyed() && typeof targetWindow.webContents.invalidate === 'function') {
        targetWindow.webContents.invalidate();
    }
    return { targetWindow, wasRevealed: wasMinimized || wasHidden };
}

function getActiveWindow() {
    if (lastFocusedWindow && !lastFocusedWindow.isDestroyed()) return lastFocusedWindow;
    if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
    return [...appWindows].find(window => !window.isDestroyed()) || null;
}

function queueOpenFbxPath(filePath, preferredWindow = null) {
    if (!filePath) return;
    const targetWindow = preferredWindow && !preferredWindow.isDestroyed() ? preferredWindow : getActiveWindow();
    if (!targetWindow) return;

    const senderId = targetWindow.webContents.id;
    if (rendererOpenFileReady.has(senderId)) {
        targetWindow.webContents.send('open-fbx-file', filePath);
        return;
    }

    const pendingPaths = pendingOpenFbxPaths.get(senderId) || [];
    pendingPaths.push(filePath);
    pendingOpenFbxPaths.set(senderId, pendingPaths);
}

// --- 新增：获取窗口配置文件路径 ---
function getWindowStatePath() {
    // 🟢 改为存到 Data 目录
    return path.join(getDataDir(), 'window-state.json');
}


// --- 新增：保存窗口状态 ---
function saveWindowState(targetWindow = getActiveWindow()) {
    if (!targetWindow || targetWindow.isDestroyed()) return;
    try {
        const isMaximized = targetWindow.isMaximized();
        // 如果最大化了，获取的是最大化前的 bounds，还是需要保存 maximized 标记
        const bounds = targetWindow.getBounds();
        
        const state = {
            width: bounds.width,
            height: bounds.height,
            x: bounds.x,
            y: bounds.y,
            isMaximized: isMaximized
        };
        
        fs.writeFileSync(getWindowStatePath(), JSON.stringify(state));
    } catch (e) {
        console.error("Failed to save window state:", e);
    }
}

// --- 新增：读取窗口状态 ---
function loadWindowState() {
    try {
        const statePath = getWindowStatePath();
        if (fs.existsSync(statePath)) {
            const data = fs.readFileSync(statePath, 'utf8');
            return JSON.parse(data);
        }
    } catch (e) {
        console.error("Failed to load window state:", e);
    }
    // 默认值
    return { width: 1440, height: 900, isMaximized: false };
}

function createWindow(options = {}) {
    const isPrimaryWindow = !mainWindow || options.primary === true;
    // 1. 加载保存的状态
    const state = loadWindowState();
    const shouldShowWindow = process.env.FBX_QUICK_VIEWER_SMOKE !== '1';
    const activeWindow = getActiveWindow();
    const activeBounds = activeWindow && !activeWindow.isDestroyed() ? activeWindow.getBounds() : null;

    // 2. 使用保存的宽、高、位置创建窗口
    const browserWindow = new BrowserWindow({
        width: isPrimaryWindow ? state.width : (activeBounds?.width || state.width),
        height: isPrimaryWindow ? state.height : (activeBounds?.height || state.height),
        x: isPrimaryWindow ? state.x : (activeBounds ? activeBounds.x + 24 : undefined),
        y: isPrimaryWindow ? state.y : (activeBounds ? activeBounds.y + 24 : undefined),
        title: "FBX 快速预览器",
        backgroundColor: '#404040',
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            nodeIntegration: false,
            contextIsolation: true,
            webSecurity: true,
            backgroundThrottling: process.env.FBX_QUICK_VIEWER_SMOKE !== '1'
        },
        show: false // 先隐藏，设置好最大化状态后再显示，避免闪烁
    });
    const senderId = browserWindow.webContents.id;
    appWindows.add(browserWindow);
    lastFocusedWindow = browserWindow;
    if (!mainWindow || mainWindow.isDestroyed()) mainWindow = browserWindow;
    if (options.initialFbxPath) initialOpenFbxPaths.set(senderId, options.initialFbxPath);

    // 3. 恢复最大化状态
    if (isPrimaryWindow && state.isMaximized) {
        browserWindow.maximize();
    }
    
    // 准备好后再显示窗口
    if (shouldShowWindow) browserWindow.show();

    browserWindow.setMenu(null);
    browserWindow.loadFile(path.join(__dirname, 'index.html'));

    browserWindow.webContents.setWindowOpenHandler(({ url }) => {
        if (isAllowedExternalUrl(url)) {
            shell.openExternal(url).catch(error => console.error('打开外部链接失败:', error));
        }
        return { action: 'deny' };
    });

    browserWindow.webContents.on('will-navigate', (event, url) => {
        const targetUrl = String(url || '');
        if (targetUrl && targetUrl !== browserWindow.webContents.getURL()) {
            event.preventDefault();
        }
    });
    
    // 打开开发者工具（可选）
    // mainWindow.webContents.openDevTools();

    // --- 新增：监听关闭事件，保存状态 ---
    browserWindow.on('focus', () => {
        lastFocusedWindow = browserWindow;
    });

    browserWindow.on('close', () => {
        if (isPrimaryWindow) saveWindowState(browserWindow);
    });

    browserWindow.on('closed', () => {
        appWindows.delete(browserWindow);
        rendererOpenFileReady.delete(senderId);
        initialOpenFbxPaths.delete(senderId);
        pendingOpenFbxPaths.delete(senderId);
        const scanState = activeScans.get(senderId);
        if (scanState) cancelScan(scanState);
        activeScans.delete(senderId);
        if (mainWindow === browserWindow) mainWindow = [...appWindows][0] || null;
        if (lastFocusedWindow === browserWindow) lastFocusedWindow = mainWindow;
    });

    browserWindow.webContents.on('did-finish-load', () => {
        initCacheDirectory().catch(error => console.error('初始化缩略图缓存目录失败:', error));
        if (isPrimaryWindow) runSmokeAssertions(browserWindow);
    });

    return browserWindow;
}

function runSmokeAssertions(targetWindow) {
    if (process.env.FBX_QUICK_VIEWER_SMOKE !== '1' || !targetWindow || targetWindow.isDestroyed()) return;

    const smokeFilePath = JSON.stringify(process.env.FBX_QUICK_VIEWER_SMOKE_FILE || '');
    targetWindow.webContents.executeJavaScript(`
        (async () => {
            if (!window.electronAPI || !window.electronAPI.invoke || !window.pathAPI || !window.pathAPI.join) {
                return { ok: false, reason: 'preload APIs are not available in renderer' };
            }

            const smokeFile = ${smokeFilePath};
            const scanDir = ${JSON.stringify(process.env.FBX_QUICK_VIEWER_SMOKE_SCAN || '')};
            for (const requestId of scanDir ? ['smoke-1', 'smoke-2'] : []) {
                // The invoke reply and the progress event can arrive in either order.
                let unsubscribe, timer;
                const reported = new Promise(resolve => {
                    unsubscribe = window.electronAPI.onScanProgress(value => {
                        if (value.requestId === requestId && value.foundCount === 1) resolve(value);
                    });
                    timer = setTimeout(() => resolve(null), 2000);
                });
                const scan = await window.electronAPI.invoke('scan-folder', scanDir, requestId);
                const progress = await reported;
                clearTimeout(timer);
                unsubscribe();
                if (scan.requestId !== requestId || scan.canceled || scan.files.length !== 1
                    || scan.files[0].fullPath !== smokeFile || progress?.foundCount !== 1) {
                    return { ok: false, reason: 'folder scan IPC or progress mismatch' };
                }
            }
            if (smokeFile) {
                const localUrl = await window.electronAPI.invoke('create-local-file-url', smokeFile);
                if (!localUrl || !localUrl.startsWith('${LOCAL_FILE_SCHEME}://')) {
                    return { ok: false, reason: 'local file URL was not created' };
                }

                const response = await fetch(localUrl);
                const body = await response.text();
                if (!response.ok || !body.includes('SMOKE_LOCAL_FILE')) {
                    return { ok: false, reason: 'local file protocol did not return smoke content' };
                }
            }

            const fixture = ${JSON.stringify(process.env.FBX_QUICK_VIEWER_SMOKE_MODEL || '')};
            if (fixture) {
                const expectWorker = ${process.env.FBX_QUICK_VIEWER_MODEL_WORKER !== '0'};
                if ((loader instanceof THREE.FBXPreviewLoader) !== expectWorker) {
                    return { ok: false, reason: 'wrong preview loader' };
                }
                const url = await window.electronAPI.invoke('create-local-file-url', fixture);
                const original = loader.parse;
                let sync = false;
                loader.parse = function(...args) { sync = true; return original.apply(this, args); };
                const model = await new Promise((resolve, reject) => loader.load(url, resolve, undefined, reject));
                if (expectWorker && ${process.env.FBX_QUICK_VIEWER_MODEL_CACHE !== '0'}) {
                    if (loader.cacheStats?.hit !== false) return { ok: false, reason: 'missing initial cache miss' };
                    const again = await new Promise((resolve, reject) => loader.load(url, resolve, undefined, reject));
                    if (!loader.cacheStats?.hit || again.children[0].geometry === model.children[0].geometry) {
                        return { ok: false, reason: 'FBX cache hit or isolation failed' };
                    }
                    const expectFastRead = ${JSON.stringify(process.env.FBX_QUICK_VIEWER_SMOKE_FAST_READ || '')};
                    if (expectFastRead && loader.cacheStats.skippedRead !== (expectFastRead === '1')) {
                        return { ok: false, reason: 'wrong FBX read path' };
                    }
                } else if (loader.cacheStats) return { ok: false, reason: 'unexpected FBX cache use' };
                loader.parse = original;
                if (sync === expectWorker || model.children.length !== 4 ||
                    model.children.some(mesh => mesh.geometry.attributes.uv.count !== 54)) {
                    return { ok: false, reason: 'worker or synchronous FBX fixture failed' };
                }
            }

            if (typeof getUVControlState !== 'function' || typeof undoUVChange !== 'function' || typeof redoUVChange !== 'function') {
                return { ok: false, reason: 'UV history controls are not available' };
            }

            const tileUInput = document.getElementById('tileU');
            const rotationAngleInput = document.getElementById('rotationAngle');
            const rotationSpeedInput = document.getElementById('rotationSpeed');
            if (!tileUInput || !rotationAngleInput || !rotationSpeedInput || !matUV || !matUV.map) {
                return { ok: false, reason: 'UV preview controls are not initialized' };
            }

            if (renderer.info.render.frame < 1) {
                return { ok: false, reason: 'initial 3D frame was not rendered' };
            }
            if (!Number.isInteger(animationFrameRequestId) || animationFrameRequestId <= 0) {
                return { ok: false, reason: 'animation frame callback was not scheduled' };
            }

            const originalUVState = getUVControlState();
            clearUVHistory();
            tileUInput.value = '1.25';
            updateUVMax();
            const tileUResetButton = document.querySelector('.uv-reset-btn[data-reset-input="tileU"]');
            if (!tileUResetButton || !tileUResetButton.classList.contains('visible')) {
                return { ok: false, reason: 'changed UV value did not expose its reset action' };
            }
            resetUVControl('tileU');
            if (Number(tileUInput.value) !== 1 || tileUResetButton.classList.contains('visible')) {
                return { ok: false, reason: 'individual UV reset did not restore and hide correctly' };
            }
            clearUVHistory();
            tileUInput.value = '0';
            updateUVMax();
            if (matUV.map.repeat.x !== 0) {
                return { ok: false, reason: 'UV tiling zero value was not applied' };
            }

            const zeroUVState = getUVControlState();
            tileUInput.value = '1.25';
            updateUVMax();
            pushUVUndoState(zeroUVState);
            if (!undoUVChange() || Number(tileUInput.value) !== 0) {
                return { ok: false, reason: 'UV undo did not restore zero' };
            }
            if (!redoUVChange() || Number(tileUInput.value) !== 1.25) {
                return { ok: false, reason: 'UV redo did not restore the edited value' };
            }

            rotationAngleInput.value = '90';
            rotationSpeedInput.value = '0';
            updateUVMax();
            if (Math.abs(matUV.map.center.x - 0.5) > 0.000001 || Math.abs(matUV.map.center.y - 0.5) > 0.000001 || Math.abs(matUV.map.rotation - Math.PI / 2) > 0.000001) {
                return { ok: false, reason: 'texture angle was not applied around the texture center' };
            }
            resetUVRotationPhase();
            rotationAngleInput.value = '15';
            rotationSpeedInput.value = '60';
            advanceUVRotation(0.5);
            if (Number(rotationAngleInput.value) !== 15 || Math.abs(matUV.map.rotation - Math.PI / 4) > 0.000001) {
                return { ok: false, reason: 'texture rotation speed did not remain independent from the fixed angle' };
            }
            resetUVRotationPhase();
            applyUVControlState(originalUVState);
            clearUVHistory();

            if (typeof collectModelUVChannels !== 'function' || typeof doesItemMatchSearch !== 'function' || typeof syncGridBadges !== 'function') {
                return { ok: false, reason: 'UV metadata discovery helpers are not available' };
            }
            const smokeGeometry = new THREE.BufferGeometry();
            smokeGeometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
            smokeGeometry.setAttribute('uv2', new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1], 2));
            const smokeMaterial = new THREE.MeshBasicMaterial();
            const smokeUVModel = new THREE.Group();
            smokeUVModel.add(new THREE.Mesh(smokeGeometry, smokeMaterial));
            const smokeUVChannels = collectModelUVChannels(smokeUVModel);
            const smokeUVItem = {
                name: 'plain-model.fbx',
                relativePath: 'plain-model.fbx',
                uvChannels: smokeUVChannels,
                uvMetadataStatus: 'detected',
                isTemporary: true
            };
            if (!doesItemMatchSearch(smokeUVItem, 'uv2')) {
                return { ok: false, reason: 'UV2 metadata was not included in search matching' };
            }
            const smokeBadgeHost = document.createElement('div');
            const smokeBadgeGroup = syncGridBadges(smokeBadgeHost, smokeUVItem);
            if (!smokeBadgeGroup || smokeBadgeGroup.children.length !== 2
                || smokeBadgeGroup.children[0].textContent !== '临时'
                || smokeBadgeGroup.children[1].textContent !== 'UV2') {
                return { ok: false, reason: 'temporary and UV2 badges did not render separately' };
            }
            smokeGeometry.dispose();
            smokeMaterial.dispose();

            if (typeof handleAutoUpdateStatus !== 'function' || typeof renderUpdateDownloadStatus !== 'function') {
                return { ok: false, reason: 'update status UI helpers are not available' };
            }
            latestUpdateResult = {
                updateAvailable: true,
                latestVersion: '9.9.9',
                autoUpdateSupported: true,
                releaseUrl: 'https://github.com/Cherofre/fbx-quick-viewer/releases/tag/9.9.9'
            };
            handleAutoUpdateStatus({
                supported: true,
                status: 'retrying',
                version: '9.9.9',
                attempt: 1,
                maxAttempts: 4,
                retryInMs: 5000,
                error: '网络连接中断，请稍后重试'
            });
            if (document.getElementById('update-download-title')?.textContent !== '下载中断，正在自动重试'
                || document.getElementById('update-status-action-btn')?.textContent !== '立即重试') {
                return { ok: false, reason: 'update retrying status was not rendered correctly' };
            }
            handleAutoUpdateStatus({
                supported: true,
                status: 'error',
                attempt: 4,
                maxAttempts: 4,
                retryInMs: 0,
                error: '网络连接中断，请稍后重试'
            });
            if (document.getElementById('update-download-title')?.textContent !== '自动下载失败'
                || document.getElementById('update-status-action-btn')?.textContent !== '重试下载') {
                return { ok: false, reason: 'update exhausted-error status was not rendered correctly' };
            }
            handleAutoUpdateStatus({ supported: true, status: 'idle', percent: 0, error: '' });
            latestUpdateResult = null;

            if (smokeFile) {
                localStorage.setItem('fbx_first_run_setup_v1', '1');
                const opened = await window.electronAPI.invoke('open-fbx-in-new-window', smokeFile);
                if (!opened) {
                    return { ok: false, reason: 'new preview window request failed' };
                }
            }

            return { ok: true };
        })()
    `).then(async result => {
        if (!result || !result.ok) {
            console.error('Smoke check failed:', result && result.reason ? result.reason : result);
            app.exit(1);
            return;
        }

        if (process.env.FBX_QUICK_VIEWER_SMOKE_FILE) {
            const deadline = Date.now() + 5000;
            while (appWindows.size < 2 && Date.now() < deadline) {
                await new Promise(resolve => setTimeout(resolve, 50));
            }
            const secondaryWindow = [...appWindows].find(browserWindow => browserWindow !== targetWindow && !browserWindow.isDestroyed());
            if (!secondaryWindow || secondaryWindow.webContents.isDestroyed()) {
                console.error('Smoke check failed: new preview window was not created');
                app.exit(1);
                return;
            }
        }
        if (app.isPackaged && process.env.FBX_QUICK_VIEWER_SMOKE_SCAN) {
            fs.writeFileSync(path.join(app.getPath('userData'), 'scan-smoke.json'), JSON.stringify({
                portable: !!process.env.PORTABLE_EXECUTABLE_DIR, scans: smokeScans
            }));
        }
        rustScanner?.close();
        console.log('Smoke check passed: preload APIs and local file protocol are available');
        app.exit(0);
    }).catch(error => {
        console.error('Smoke check failed:', error);
        app.exit(1);
    });
}

function registerLocalFileProtocol() {
    protocol.handle(LOCAL_FILE_SCHEME, async (request) => {
        try {
            const parsed = new URL(request.url);
            if (parsed.hostname !== 'file') return new Response('Not found', { status: 404 });

            const parts = parsed.pathname.split('/').filter(Boolean).map(part => decodeURIComponent(part));
            const token = parts.shift();
            const record = token ? localFileTokens.get(token) : null;
            if (!record) {
                return new Response('Not found', { status: 404 });
            }

            let targetPath = record.filePath;
            const relativeResourcePath = parts.join(path.sep);
            if (relativeResourcePath && relativeResourcePath !== path.basename(record.filePath)) {
                const baseDir = path.dirname(record.filePath);
                const candidatePath = path.resolve(baseDir, relativeResourcePath);
                if (!isPathInsideDirectory(candidatePath, baseDir)) {
                    return new Response('Forbidden', { status: 403 });
                }
                targetPath = candidatePath;
            }

            if (!isAllowedLocalFilePath(targetPath)) {
                return new Response('Not found', { status: 404 });
            }

            return net.fetch(pathToFileURL(targetPath).toString());
        } catch (error) {
            console.error('本地文件协议读取失败:', error);
            return new Response('Local file error', { status: 500 });
        }
    });
}

app.whenReady().then(() => {
    rustScanner?.warmup();
    registerLocalFileProtocol();
    createWindow({ primary: true, initialFbxPath: initialProcessFbxPath });
    initialProcessFbxPath = '';
    const updateLogger = createUpdateLogger({
        fs,
        logPath: path.join(app.getPath('logs'), 'update.log'),
        isPackaged: app.isPackaged
    });
    updateLogger.info('Update controller initialized');
    autoUpdateController = createAutoUpdateController({
        app,
        autoUpdater,
        onStatus: sendAutoUpdateStatus,
        saveBeforeInstall: saveWindowState,
        logger: updateLogger
    });
    autoUpdateController.setup();
});
app.on('will-quit', () => rustScanner?.close());
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });

ipcMain.handle('consume-open-fbx-path', (event) => {
    if (!isTrustedSender(event)) return '';
    const senderId = event.sender.id;
    const filePath = initialOpenFbxPaths.get(senderId) || '';
    initialOpenFbxPaths.delete(senderId);
    return filePath;
});

ipcMain.on('renderer-open-file-ready', (event) => {
    if (!isTrustedSender(event)) return;
    const senderId = event.sender.id;
    rendererOpenFileReady.add(senderId);
    const pendingPaths = pendingOpenFbxPaths.get(senderId) || [];
    pendingOpenFbxPaths.delete(senderId);
    pendingPaths.forEach(filePath => event.sender.send('open-fbx-file', filePath));
});

ipcMain.handle('open-fbx-in-new-window', async (event, filePath) => {
    if (!isTrustedSender(event)) return false;
    const info = getFbxFileInfo(filePath);
    if (!info) return false;
    createWindow({ initialFbxPath: info.fullPath });
    return true;
});

// 获取真实 EXE 所在目录 (保持原样)
function getRealExeDir() {
    if (process.env.PORTABLE_EXECUTABLE_DIR) return process.env.PORTABLE_EXECUTABLE_DIR;
    if (process.execPath) return path.dirname(process.execPath);
    return process.cwd();
}

function canWriteDirectory(dir) {
    try {
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        const testFile = path.join(dir, '.permission_test');
        fs.writeFileSync(testFile, 'ok');
        fs.unlinkSync(testFile);
        return true;
    } catch (e) {
        return false;
    }
}

function getPortableDataDir() {
    return path.join(getRealExeDir(), 'FBX_Data');
}

function isAllowedLocalFilePath(filePath) {
    try {
        if (!filePath || typeof filePath !== 'string') return false;
        const resolvedPath = path.resolve(filePath);
        const ext = path.extname(resolvedPath).toLowerCase();
        if (!ALLOWED_LOCAL_FILE_EXTENSIONS.has(ext)) return false;
        const stat = fs.statSync(resolvedPath);
        return stat.isFile();
    } catch (error) {
        return false;
    }
}

function getDraggableFbxPath(filePath) {
    try {
        if (!filePath || typeof filePath !== 'string' || !path.isAbsolute(filePath)) return '';
        const resolvedPath = path.resolve(filePath);
        if (path.extname(resolvedPath).toLowerCase() !== '.fbx') return '';
        return fs.statSync(resolvedPath).isFile() ? resolvedPath : '';
    } catch (error) {
        return '';
    }
}

function getDragIcon() {
    if (dragIcon) return dragIcon;

    const iconPath = path.join(__dirname, 'icon.png');
    const sourceIcon = nativeImage.createFromPath(iconPath);
    dragIcon = sourceIcon.isEmpty()
        ? iconPath
        : sourceIcon.resize({ width: 32, height: 32, quality: 'best' });
    return dragIcon;
}

function createLocalFileUrl(filePath) {
    if (!isAllowedLocalFilePath(filePath)) return '';

    const resolvedPath = path.resolve(filePath);
    const pathKey = resolvedPath.toLowerCase();
    let token = localFilePathToToken.get(pathKey);

    if (!token) {
        token = crypto.randomUUID();
        localFilePathToToken.set(pathKey, token);
    }

    localFileTokens.set(token, {
        filePath: resolvedPath,
        updatedAt: Date.now()
    });

    const displayName = encodeURIComponent(path.basename(resolvedPath));
    return `${LOCAL_FILE_SCHEME}://file/${token}/${displayName}`;
}

function issuedFbxPath(event, url) {
    if (!rustScanner || !isTrustedSender(event) || typeof url !== 'string' ||
        process.env.FBX_QUICK_VIEWER_FAST_READ === '0') return null;
    // Only the exact main file URL issued by createLocalFileUrl is eligible.
    const prefix = LOCAL_FILE_SCHEME + '://file/';
    if (!url.startsWith(prefix)) return null;
    const token = url.slice(prefix.length).split('/', 1)[0];
    const file = localFileTokens.get(token)?.filePath;
    if (!file || !/\.fbx$/i.test(file) ||
        url !== prefix + token + '/' + encodeURIComponent(path.basename(file))) return null;
    return file;
}

ipcMain.handle('get-fbx-version', (event, url) => {
    const file = issuedFbxPath(event, url);
    return file ? rustScanner.version(file) : null;
});

const pendingPreviews = new WeakMap();
ipcMain.handle('read-fbx-preview', async (event, url, version) => {
    const file = issuedFbxPath(event, url);
    if (!file || process.env.FBX_QUICK_VIEWER_SELECTIVE_READ === '0' ||
        typeof version !== 'string' || version.length > 192) return null;
    const request = {};
    const current = () => pendingPreviews.get(event.sender) === request && !event.sender.isDestroyed();
    pendingPreviews.set(event.sender, request);
    try {
        if (await rustScanner.version(file) !== version || !current()) return null;
        const size = Number(version.split(':')[6]);
        return await require('./fbx-selective').readDdsPreview(file, size, current);
    } catch {
        return null; // Unsupported layout, file changed or cancelled: keep normal loading.
    } finally {
        if (pendingPreviews.get(event.sender) === request) pendingPreviews.delete(event.sender);
    }
});

function isTrustedSender(event) {
    if (!event || !event.sender) return false;
    const senderWindow = BrowserWindow.fromWebContents(event.sender);
    return !!senderWindow && appWindows.has(senderWindow) && !senderWindow.isDestroyed();
}

function isPathInsideDirectory(candidatePath, parentDir) {
    const relativePath = path.relative(parentDir, candidatePath);
    return relativePath === '' || (!!relativePath && !relativePath.startsWith('..') && !path.isAbsolute(relativePath));
}

function isSameDirectory(a, b) {
    try {
        return path.resolve(a).toLowerCase() === path.resolve(b).toLowerCase();
    } catch (error) {
        return false;
    }
}

function copyFileIfMissing(sourceFile, targetFile) {
    if (!fs.existsSync(sourceFile) || fs.existsSync(targetFile)) return false;
    fs.mkdirSync(path.dirname(targetFile), { recursive: true });
    fs.copyFileSync(sourceFile, targetFile);
    return true;
}

function migrateLegacyDataDir(targetDir) {
    if (!targetDir) return;

    const legacyDirs = [
        getPortableDataDir(),
        path.join(process.cwd(), 'FBX_Data')
    ];
    const migratedFiles = ['favorites.json', 'uv-metadata.json', 'window-state.json'];

    for (const sourceDir of legacyDirs) {
        if (!sourceDir || isSameDirectory(sourceDir, targetDir) || !fs.existsSync(sourceDir)) continue;

        try {
            let migratedCount = 0;
            fs.mkdirSync(targetDir, { recursive: true });
            for (const fileName of migratedFiles) {
                if (copyFileIfMissing(path.join(sourceDir, fileName), path.join(targetDir, fileName))) {
                    migratedCount++;
                }
            }
            if (migratedCount > 0) {
                console.log(`Migrated ${migratedCount} data file(s) from ${sourceDir} to ${targetDir}`);
            }
        } catch (error) {
            console.error('迁移旧数据目录失败:', error);
        }
    }
}

// 🟢 新增：获取统一的数据存储目录 (Data 文件夹)
function getDataDir() {
    if (cachedDataDir) return cachedDataDir;

    const portablePath = getPortableDataDir();
    const userDataPath = path.join(app.getPath('userData'), 'FBX_Data');
    const preferredPaths = [];

    if (process.env.PORTABLE_EXECUTABLE_DIR) {
        preferredPaths.push(portablePath, userDataPath);
    } else if (!app.isPackaged) {
        preferredPaths.push(path.join(process.cwd(), 'FBX_Data'), userDataPath, portablePath);
    } else {
        preferredPaths.push(userDataPath, portablePath);
    }

    for (const dataPath of preferredPaths) {
        if (canWriteDirectory(dataPath)) {
            cachedDataDir = dataPath;
            migrateLegacyDataDir(cachedDataDir);
            return cachedDataDir;
        }
    }

    cachedDataDir = userDataPath;
    try {
        fs.mkdirSync(cachedDataDir, { recursive: true });
    } catch (e) {
        console.error("创建数据文件夹失败:", e);
    }
    migrateLegacyDataDir(cachedDataDir);
    return cachedDataDir;
}

function getDefaultThumbnailDataDir() {
    if (process.env.PORTABLE_EXECUTABLE_DIR) {
        return getPortableDataDir();
    }

    if (!app.isPackaged) {
        return path.join(process.cwd(), 'FBX_Data');
    }

    return getPortableDataDir();
}

function getThumbnailCacheConfigPath() {
    return path.join(getDataDir(), THUMBNAIL_CACHE_CONFIG_NAME);
}

function loadConfiguredThumbnailDataDir() {
    try {
        const configPath = getThumbnailCacheConfigPath();
        if (!fs.existsSync(configPath)) return null;

        const config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
        const dataDir = config && typeof config.dataDir === 'string' ? config.dataDir : '';
        return dataDir && canWriteDirectory(dataDir) ? dataDir : null;
    } catch (error) {
        console.error('读取缩略图缓存目录配置失败:', error);
        return null;
    }
}

function saveConfiguredThumbnailDataDir(dataDir) {
    try {
        const configPath = getThumbnailCacheConfigPath();
        fs.writeFileSync(configPath, JSON.stringify({ dataDir }, null, 2), 'utf8');
    } catch (error) {
        console.error('保存缩略图缓存目录配置失败:', error);
    }
}

async function promptForThumbnailDataDir() {
    if (thumbnailCachePromptedThisSession || !mainWindow) return null;
    thumbnailCachePromptedThisSession = true;

    const result = await dialog.showOpenDialog(mainWindow, {
        title: '选择缩略图缓存目录',
        message: '软件目录无法写入缩略图缓存，请选择一个用于存放 FBX_Data 的目录。',
        buttonLabel: '使用此文件夹',
        properties: ['openDirectory', 'createDirectory']
    });

    if (result.canceled || !result.filePaths || !result.filePaths[0]) return null;

    const selectedRoot = result.filePaths[0];
    const selectedDataDir = path.basename(selectedRoot).toLowerCase() === 'fbx_data'
        ? selectedRoot
        : path.join(selectedRoot, 'FBX_Data');
    if (!canWriteDirectory(selectedDataDir)) return null;
    saveConfiguredThumbnailDataDir(selectedDataDir);
    return selectedDataDir;
}

async function getThumbnailDataDir() {
    if (cachedThumbnailDataDir) return cachedThumbnailDataDir;

    const defaultDataDir = getDefaultThumbnailDataDir();
    if (canWriteDirectory(defaultDataDir)) {
        cachedThumbnailDataDir = defaultDataDir;
        return cachedThumbnailDataDir;
    }

    const configuredDataDir = loadConfiguredThumbnailDataDir();
    if (configuredDataDir) {
        cachedThumbnailDataDir = configuredDataDir;
        return cachedThumbnailDataDir;
    }

    const selectedDataDir = await promptForThumbnailDataDir();
    if (selectedDataDir) {
        cachedThumbnailDataDir = selectedDataDir;
        return cachedThumbnailDataDir;
    }

    console.warn('缩略图缓存目录不可用，本次运行将跳过缩略图磁盘缓存。');
    return null;
}

// 初始化缓存目录
async function initCacheDirectory() {
    const thumbnailDataDir = await getThumbnailDataDir();
    if (!thumbnailDataDir) return;

    const cacheDir = path.join(thumbnailDataDir, 'fbx_cache');
    try {
        if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });
        // ...剩下的代码保持不变...
        const testFile = path.join(cacheDir, '.permission_test');
        fs.writeFileSync(testFile, 'ok');
        fs.unlinkSync(testFile);
        console.log("Cache directory ready:", cacheDir);
    } catch (e) {
        // dialog.showErrorBox... (保持原样)
    }
}

// 统一的路径 Hash 算法
async function getCachePath(filePath, mtime) {
    const thumbnailDataDir = await getThumbnailDataDir();
    if (!thumbnailDataDir) return null;

    const cacheDir = path.join(thumbnailDataDir, 'fbx_cache');
    
    const safePath = path.resolve(filePath).toLowerCase(); 
    const safeTime = Math.floor(mtime);
    const hash = crypto.createHash('md5').update(safePath + safeTime).digest('hex');
    
    return {
        dir: cacheDir,
        file: path.join(cacheDir, hash + ".png")
    };
}

function getUVMetadataCachePath() {
    return path.join(getDataDir(), 'uv-metadata.json');
}

function normalizeUVChannel(channel) {
    if (!channel || typeof channel !== 'object') return null;
    const name = String(channel.name || '').trim();
    if (!name) return null;

    return {
        name,
        label: String(channel.label || name).trim() || name,
        meshCount: Number.isFinite(Number(channel.meshCount)) ? Number(channel.meshCount) : 0,
        partial: !!channel.partial
    };
}

function normalizeUVMetadataCache(raw) {
    const source = raw && raw.entries && typeof raw.entries === 'object' ? raw.entries : raw;
    if (!source || typeof source !== 'object' || Array.isArray(source)) return {};

    const normalized = {};
    Object.entries(source).forEach(([key, entry]) => {
        if (!key || !entry || typeof entry !== 'object') return;
        const mtime = Number(entry.mtime);
        if (!Number.isFinite(mtime)) return;

        normalized[key] = {
            mtime,
            channels: Array.isArray(entry.channels) ? entry.channels.map(normalizeUVChannel).filter(Boolean) : [],
            updatedAt: entry.updatedAt || new Date(0).toISOString()
        };
    });
    return normalized;
}

function sendAutoUpdateStatus(status) {
    for (const browserWindow of appWindows) {
        if (browserWindow.isDestroyed() || browserWindow.webContents.isDestroyed()) continue;
        browserWindow.webContents.send('update-status', status);
    }
}

ipcMain.handle('load-favorites', async () => {
    try {
        // 🟢 改为 Data 目录
        const favPath = path.join(getDataDir(), 'favorites.json');
        
        if (fs.existsSync(favPath)) {
            const data = fs.readFileSync(favPath, 'utf-8');
            return JSON.parse(data);
        }
        return [];
    } catch (err) {
        console.error('读取收藏失败:', err);
        return [];
    }
});
ipcMain.handle('save-favorites', async (event, favoritesArray) => {
    try {
        // 🟢 改为 Data 目录
        const favPath = path.join(getDataDir(), 'favorites.json');
        fs.writeFileSync(favPath, JSON.stringify(favoritesArray, null, 2), 'utf-8');
    } catch (err) {
        console.error('保存收藏失败:', err);
    }
});

ipcMain.handle('load-uv-metadata', async () => {
    try {
        const cachePath = getUVMetadataCachePath();
        if (!fs.existsSync(cachePath)) return {};

        const data = fs.readFileSync(cachePath, 'utf-8');
        return normalizeUVMetadataCache(JSON.parse(data));
    } catch (err) {
        console.error('读取 UV 元数据缓存失败:', err);
        return {};
    }
});

ipcMain.handle('save-uv-metadata', async (event, cacheData) => {
    try {
        const cachePath = getUVMetadataCachePath();
        const normalized = normalizeUVMetadataCache(cacheData);
        fs.writeFileSync(cachePath, JSON.stringify({ version: 1, entries: normalized }, null, 2), 'utf-8');
        return true;
    } catch (err) {
        console.error('保存 UV 元数据缓存失败:', err);
        return false;
    }
});

ipcMain.handle('cancel-scan', async event => {
    if (!isTrustedSender(event)) return false;
    const scanState = activeScans.get(event.sender.id);
    if (!scanState) return false;
    cancelScan(scanState);
    return true;
});

ipcMain.handle('scan-folder', async (event, customPath, requestId) => {
    let scanState = null;
    const senderId = event.sender.id;
    try {
        if (!isTrustedSender(event)) return { path: "", files: [], error: 'untrusted sender' };
        // 🔴 修复：如果是首次启动(没有路径)，直接返回空，防止 fs.readdirSync 报错炸掉程序
        if (!customPath) return { path: "", files: [] };

        const previousScan = activeScans.get(senderId);
        if (previousScan) cancelScan(previousScan);
        scanState = {
            requestId,
            canceled: false,
            processedCount: 0,
            foundCount: 0,
            lastProgressAt: 0
        };
        activeScans.set(senderId, scanState);

        const files = await scanFolder(customPath, scanState, event, rustScanner);
        if (smokeScans) smokeScans.push({
            backend: scanState.backend, pid: scanState.workerPid, count: files.length,
            read: scanState.directoriesRead, reused: scanState.directoriesReused
        });
        if (rustScanner && !app.isPackaged) console.log('[fbx-scan]', scanState.backend, files.length, 'FBX', scanState.workerPid);
        return { path: customPath, files, canceled: scanState.canceled, requestId };
    } catch (error) { 
        console.error("Scan error:", error); // 最好打印一下错误
        return { path: "", files: [], error: error.message }; 
    } finally {
        if (activeScans.get(senderId) === scanState) activeScans.delete(senderId);
    }
});

function getFbxFileInfo(filePath) {
    try {
        if (!filePath || path.extname(filePath).toLowerCase() !== '.fbx') return null;
        const resolvedPath = path.resolve(filePath);
        const stat = fs.statSync(resolvedPath);
        if (!stat.isFile()) return null;

        return {
            name: path.basename(resolvedPath),
            fullPath: resolvedPath,
            directory: path.dirname(resolvedPath),
            mtime: stat.mtimeMs,
            type: 'fbx'
        };
    } catch (error) {
        console.error("File info error:", error);
        return null;
    }
}

ipcMain.handle('get-file-info', async (event, filePath) => {
    if (!isTrustedSender(event)) return null;
    return getFbxFileInfo(filePath);
});

ipcMain.handle('create-local-file-url', async (event, filePath) => {
    if (!isTrustedSender(event)) return '';
    return createLocalFileUrl(filePath);
});

ipcMain.handle('check-thumbnail', async (event, filePath, mtime) => {
    try {
        const cachePath = await getCachePath(filePath, mtime);
        if (!cachePath) return null;

        const { file } = cachePath;
        if (fs.existsSync(file)) {
            const bitmap = fs.readFileSync(file);
            if (bitmap.length > 0) {
                return `data:image/png;base64,${Buffer.from(bitmap).toString('base64')}`;
            }
        }
    } catch (e) {}
    return null;
});

ipcMain.handle('save-thumbnail', async (event, filePath, mtime, dataUrl) => {
    try {
        if (!filePath || !dataUrl) return false;
        
        const cachePath = await getCachePath(filePath, mtime);
        if (!cachePath) return false;

        const { dir, file } = cachePath;
        
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

        const base64Data = dataUrl.replace(/^data:image\/\w+;base64,/, "");
        const buffer = Buffer.from(base64Data, 'base64');

        fs.writeFileSync(file, buffer);
        return true;
    } catch (e) { 
        console.error("Write Failed:", e); 
        return false;
    }
});

ipcMain.handle('check-for-updates', async event => {
    if (!isTrustedSender(event)) {
        return { ok: false, error: 'untrusted sender' };
    }

    const currentVersion = app.getVersion();

    try {
        const release = await fetchLatestRelease();
        const latestVersion = normalizeVersion(release.tag_name || release.name);
        const updateAvailable = compareVersions(latestVersion, currentVersion) > 0;
        const autoUpdateSupported = !!autoUpdateController && autoUpdateController.getState().supported;
        let updateState = autoUpdateController
            ? autoUpdateController.getState()
            : { supported: false, status: 'unsupported' };
        let autoUpdateError = '';

        if (updateAvailable && autoUpdateSupported) {
            try {
                const updateCheck = await autoUpdateController.checkForUpdates();
                updateState = updateCheck.state;
            } catch (error) {
                autoUpdateError = error && error.message ? error.message : String(error);
                updateState = autoUpdateController.getState();
            }
        }

        return {
            ok: true,
            currentVersion,
            latestVersion,
            updateAvailable,
            releaseName: release.name || release.tag_name || latestVersion,
            releaseUrl: release.html_url || '',
            publishedAt: release.published_at || '',
            releaseNotes: String(release.body || '').slice(0, 12000),
            autoUpdateSupported,
            autoUpdateError,
            updateState
        };
    } catch (error) {
        return {
            ok: false,
            currentVersion,
            latestVersion: '',
            updateAvailable: false,
            releaseName: '',
            releaseUrl: '',
            publishedAt: '',
            releaseNotes: '',
            autoUpdateSupported: false,
            autoUpdateError: '',
            updateState: autoUpdateController
                ? autoUpdateController.getState()
                : { supported: false, status: 'unsupported' },
            error: error.userMessage || '暂时无法连接更新服务，请稍后重试'
        };
    }
});

ipcMain.handle('get-update-state', event => {
    if (!isTrustedSender(event) || !autoUpdateController) {
        return { supported: false, status: 'unsupported' };
    }
    return autoUpdateController.getState();
});

ipcMain.handle('retry-update-download', async event => {
    if (!isTrustedSender(event) || !autoUpdateController) return false;
    return autoUpdateController.retryDownload();
});

ipcMain.handle('install-downloaded-update', event => {
    if (!isTrustedSender(event) || !autoUpdateController) return false;
    return autoUpdateController.installDownloadedUpdate();
});

function isAllowedExternalUrl(url) {
    try {
        const parsed = new URL(String(url || ''));
        return parsed.protocol === 'https:'
            && parsed.hostname === 'github.com'
            && parsed.pathname.startsWith('/Cherofre/fbx-quick-viewer/releases');
    } catch (error) {
        return false;
    }
}

ipcMain.handle('open-external-url', async (event, url) => {
    try {
        if (!isAllowedExternalUrl(url)) return false;
        await shell.openExternal(url);
        return true;
    } catch (error) {
        console.error('打开外部链接失败:', error);
        return false;
    }
});

ipcMain.handle('open-folder-dialog', async event => {
    if (!isTrustedSender(event)) return null;
    const parentWindow = BrowserWindow.fromWebContents(event.sender);
    const result = await dialog.showOpenDialog(parentWindow, { properties: ['openDirectory'] });
    return result.canceled ? null : result.filePaths[0];
});

ipcMain.handle('reveal-in-explorer', (event, fullPath) => {
    if (fullPath) shell.showItemInFolder(fullPath);
});

ipcMain.handle('find-related-mesh-path', async (event, fullPath) => {
    if (!isTrustedSender(event)) return '';
    return findRelatedMeshPath(fullPath);
});

ipcMain.on('start-fbx-drag', (event, fullPath) => {
    if (!isTrustedSender(event)) return;
    const draggablePath = getDraggableFbxPath(fullPath);
    if (!draggablePath) return;

    event.sender.startDrag({
        file: draggablePath,
        icon: getDragIcon()
    });
});
