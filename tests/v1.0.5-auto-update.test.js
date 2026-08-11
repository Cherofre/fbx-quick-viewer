const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');

const root = path.resolve(__dirname, '..');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const preloadJs = fs.readFileSync(path.join(root, 'preload.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const installerNsh = fs.readFileSync(path.join(root, 'build', 'installer.nsh'), 'utf8');
const {
    clampPercent,
    createAutoUpdateController,
    getFriendlyUpdateError,
    isInstalledAutoUpdateBuild
} = require(path.join(root, 'auto-update'));
const { createUpdateLogger } = require(path.join(root, 'update-logger'));

class FakeUpdater extends EventEmitter {
    constructor(options = {}) {
        super();
        this.checkCount = 0;
        this.downloadCount = 0;
        this.failDownloads = Number(options.failDownloads) || 0;
        this.installArgs = null;
    }

    async checkForUpdates() {
        this.checkCount++;
        this.emit('checking-for-update');
        this.emit('update-available', { version: '1.0.6' });
        return { updateInfo: { version: '1.0.6' }, downloadPromise: null };
    }

    async downloadUpdate() {
        this.downloadCount++;
        if (this.failDownloads > 0) {
            this.failDownloads--;
            const error = new Error('socket ECONNRESET');
            this.emit('error', error);
            throw error;
        }
        this.emit('download-progress', {
            percent: 37.5,
            transferred: 375,
            total: 1000,
            bytesPerSecond: 125
        });
        this.emit('update-downloaded', { version: '1.0.6' });
        return ['update.exe'];
    }

    quitAndInstall(...args) {
        this.installArgs = args;
    }
}

function flush() {
    return new Promise(resolve => setImmediate(resolve));
}

async function run() {
    assert.strictEqual(isInstalledAutoUpdateBuild({ isPackaged: true }, {}, 'win32'), true);
    assert.strictEqual(isInstalledAutoUpdateBuild({ isPackaged: true }, { PORTABLE_EXECUTABLE_DIR: 'D:\\app' }, 'win32'), false);
    assert.strictEqual(isInstalledAutoUpdateBuild({ isPackaged: false }, {}, 'win32'), false);
    assert.strictEqual(clampPercent(-4), 0);
    assert.strictEqual(clampPercent(40.5), 40.5);
    assert.strictEqual(clampPercent(140), 100);
    assert.strictEqual(getFriendlyUpdateError(new Error('socket ECONNRESET')), '网络连接中断，请稍后重试');
    assert.strictEqual(getFriendlyUpdateError(new Error('sha512 checksum mismatch')), '安装包校验失败，请重新下载');

    let packagedConsoleWrites = 0;
    const packagedLogger = createUpdateLogger({
        fs: {
            mkdirSync: () => {},
            existsSync: () => false,
            appendFileSync: () => { throw Object.assign(new Error('broken pipe'), { code: 'EPIPE' }); }
        },
        logPath: 'D:\\logs\\update.log',
        isPackaged: true,
        consoleObject: {
            log: () => { packagedConsoleWrites++; throw new Error('console should not be used'); },
            warn: () => { packagedConsoleWrites++; throw new Error('console should not be used'); },
            error: () => { packagedConsoleWrites++; throw new Error('console should not be used'); }
        }
    });
    assert.doesNotThrow(() => packagedLogger.info('Update controller initialized'));
    assert.strictEqual(packagedConsoleWrites, 0);

    const updater = new FakeUpdater();
    const statuses = [];
    const scheduled = [];
    let savedBeforeInstall = 0;
    const controller = createAutoUpdateController({
        app: { isPackaged: true },
        autoUpdater: updater,
        env: {},
        platform: 'win32',
        onStatus: status => statuses.push(status),
        saveBeforeInstall: () => { savedBeforeInstall++; },
        schedule: (callback, delay) => scheduled.push({ callback, delay }),
        logger: null
    });

    controller.setup();
    assert.strictEqual(updater.autoDownload, false);
    assert.strictEqual(updater.autoInstallOnAppQuit, false);
    assert.strictEqual(updater.disableWebInstaller, true);

    const result = await controller.checkForUpdates();
    await flush();
    assert.strictEqual(updater.checkCount, 1);
    assert.strictEqual(updater.downloadCount, 1);
    assert.strictEqual(controller.getState().status, 'downloaded');
    assert.strictEqual(controller.getState().version, '1.0.6');
    assert.strictEqual(controller.getState().percent, 100);
    assert(statuses.some(status => status.status === 'downloading' && status.percent === 37.5));

    assert.strictEqual(controller.installDownloadedUpdate(), true);
    assert.strictEqual(savedBeforeInstall, 1);
    assert.strictEqual(scheduled.length, 1);
    assert.strictEqual(scheduled[0].delay, 150);
    scheduled[0].callback();
    assert.deepStrictEqual(updater.installArgs, [true, true]);

    const retryUpdater = new FakeUpdater({ failDownloads: 1 });
    const retryTasks = [];
    const retryController = createAutoUpdateController({
        app: { isPackaged: true },
        autoUpdater: retryUpdater,
        env: {},
        platform: 'win32',
        retryDelays: [25],
        schedule: (callback, delay) => {
            const task = { callback, delay };
            retryTasks.push(task);
            return task;
        },
        cancelSchedule: () => {},
        logger: null
    });
    await retryController.checkForUpdates();
    await flush();
    assert.strictEqual(retryController.getState().status, 'retrying');
    assert.strictEqual(retryController.getState().retryInMs, 25);
    assert.strictEqual(retryTasks.length, 1);
    retryTasks[0].callback();
    await flush();
    assert.strictEqual(retryUpdater.downloadCount, 2);
    assert.strictEqual(retryUpdater.disableDifferentialDownload, true);
    assert.strictEqual(retryController.getState().status, 'downloaded');

    const manualUpdater = new FakeUpdater({ failDownloads: 1 });
    const manualController = createAutoUpdateController({
        app: { isPackaged: true },
        autoUpdater: manualUpdater,
        env: {},
        platform: 'win32',
        retryDelays: [],
        logger: null
    });
    await manualController.checkForUpdates();
    await flush();
    assert.strictEqual(manualController.getState().status, 'error');
    manualUpdater.failDownloads = 0;
    assert.strictEqual(await manualController.retryDownload(), true);
    await flush();
    assert.strictEqual(manualUpdater.disableDifferentialDownload, true);
    assert.strictEqual(manualController.getState().status, 'downloaded');

    const portableUpdater = new FakeUpdater();
    const portableController = createAutoUpdateController({
        app: { isPackaged: true },
        autoUpdater: portableUpdater,
        env: { PORTABLE_EXECUTABLE_DIR: 'D:\\portable' },
        platform: 'win32'
    });
    assert.strictEqual(portableController.setup().status, 'unsupported');
    await portableController.checkForUpdates();
    assert.strictEqual(portableUpdater.checkCount, 0);

    assert.strictEqual(packageJson.dependencies['electron-updater'], '^6.8.9');
    assert.deepStrictEqual(packageJson.build.publish[0], {
        provider: 'github',
        owner: 'Cherofre',
        repo: 'fbx-quick-viewer'
    });
    assert.strictEqual(packageJson.build.appId, 'com.viewer.fbx');
    assert.strictEqual(packageJson.build.nsis.oneClick, false);
    assert.strictEqual(packageJson.build.nsis.allowToChangeInstallationDirectory, true);
    assert.strictEqual(packageJson.build.nsis.deleteAppDataOnUninstall, false);
    assert.strictEqual(packageJson.build.nsis.include, 'build/installer.nsh');
    assert.strictEqual(packageJson.build.nsis.artifactName, 'fbx-quick-viewer.Setup.${version}.${ext}');
    assert.strictEqual(packageJson.build.portable.artifactName, 'fbx-quick-viewer.${version}.${ext}');
    assert(packageJson.build.files.includes('auto-update.js'));
    assert(packageJson.build.files.includes('update-logger.js'));
    assert(packageJson.build.files.includes('release-check.js'));

    assert(mainJs.includes("require('electron-updater')"));
    assert(mainJs.includes("ipcMain.handle('retry-update-download'"));
    assert(mainJs.includes("ipcMain.handle('install-downloaded-update'"));
    assert(mainJs.includes("logPath: path.join(app.getPath('logs'), 'update.log')"));
    assert(mainJs.includes('isPackaged: app.isPackaged'));
    assert(preloadJs.includes('onUpdateStatus(callback)'));
    assert(preloadJs.includes("'retry-update-download'"));
    assert(indexHtml.includes('id="update-download-status"'));
    assert(indexHtml.includes('正在后台下载'));
    assert(indexHtml.includes('下载中断，正在自动重试'));
    assert(indexHtml.includes('重试下载'));
    assert(indexHtml.includes("dialog.show();"));
    assert(!indexHtml.includes("document.getElementById('update-dialog').showModal()"));
    assert(installerNsh.includes('${if} ${isUpdated}'));
    assert(installerNsh.includes('Rename "$INSTDIR\\FBX_Data" "$INSTDIR.FBX_Data-update-backup"'));
    assert(installerNsh.includes('Rename "$INSTDIR.FBX_Data-update-backup" "$INSTDIR\\FBX_Data"'));

    console.log('v1.0.5 auto-update checks passed');
}

run().catch(error => {
    console.error(error && error.stack ? error.stack : error);
    process.exit(1);
});
