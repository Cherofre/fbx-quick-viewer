function isInstalledAutoUpdateBuild(app, env = process.env, platform = process.platform) {
    return platform === 'win32' && !!app && app.isPackaged === true && !env.PORTABLE_EXECUTABLE_DIR;
}

function clampPercent(value) {
    const numeric = Number(value);
    if (!Number.isFinite(numeric)) return 0;
    return Math.max(0, Math.min(100, numeric));
}

function getFriendlyUpdateError(error) {
    const message = error && error.message ? error.message : String(error || '');
    if (/ENOSPC|not enough space|disk full/i.test(message)) return '磁盘空间不足，请清理空间后重试';
    if (/checksum|sha512|integrity|signature/i.test(message)) return '安装包校验失败，请重新下载';
    if (/certificate|CERT_|SSL|TLS/i.test(message)) return '安全连接失败，请检查代理或系统时间';
    if (/proxy|tunnel|407/i.test(message)) return '代理连接失败，请检查网络代理设置';
    if (/timeout|timed out|ECONNRESET|ECONNREFUSED|ENETUNREACH|EAI_AGAIN|socket|network/i.test(message)) {
        return '网络连接中断，请稍后重试';
    }
    return '下载更新失败，请稍后重试';
}

function createAutoUpdateController(options) {
    const {
        app,
        autoUpdater,
        env = process.env,
        platform = process.platform,
        onStatus = () => {},
        saveBeforeInstall = () => {},
        schedule = setTimeout,
        cancelSchedule = clearTimeout,
        retryDelays = [5000, 20000, 60000],
        logger = console
    } = options;

    let initialized = false;
    let checkPromise = null;
    let downloadPromise = null;
    let retryTimer = null;
    let downloadAttempt = 0;
    let hasUpdateInfo = false;
    let forceFullDownload = false;
    const normalizedRetryDelays = retryDelays
        .map(delay => Number(delay))
        .filter(delay => Number.isFinite(delay) && delay >= 0);
    const maxAttempts = normalizedRetryDelays.length + 1;
    let state = {
        supported: isInstalledAutoUpdateBuild(app, env, platform),
        status: 'idle',
        version: '',
        percent: 0,
        transferred: 0,
        total: 0,
        bytesPerSecond: 0,
        attempt: 0,
        maxAttempts,
        retryInMs: 0,
        downloadMode: '',
        error: ''
    };

    function getState() {
        return { ...state };
    }

    function setState(status, patch = {}) {
        state = {
            ...state,
            ...patch,
            status,
            supported: state.supported
        };
        onStatus(getState());
        return getState();
    }

    function setup() {
        if (initialized) return getState();
        initialized = true;

        if (!state.supported) {
            state.status = 'unsupported';
            return getState();
        }

        autoUpdater.logger = logger;
        autoUpdater.autoDownload = false;
        autoUpdater.autoInstallOnAppQuit = false;
        autoUpdater.autoRunAppAfterInstall = true;
        autoUpdater.allowPrerelease = false;
        autoUpdater.disableWebInstaller = true;

        autoUpdater.on('checking-for-update', () => {
            if (state.status !== 'downloading' && state.status !== 'downloaded') {
                setState('checking', { error: '' });
            }
        });

        autoUpdater.on('update-available', info => {
            hasUpdateInfo = true;
            setState('checking', {
                version: String(info && info.version ? info.version : ''),
                percent: 0,
                transferred: 0,
                total: 0,
                bytesPerSecond: 0,
                attempt: 0,
                retryInMs: 0,
                error: ''
            });
        });

        autoUpdater.on('download-progress', progress => {
            setState('downloading', {
                percent: clampPercent(progress && progress.percent),
                transferred: Number(progress && progress.transferred) || 0,
                total: Number(progress && progress.total) || 0,
                bytesPerSecond: Number(progress && progress.bytesPerSecond) || 0,
                error: ''
            });
        });

        autoUpdater.on('update-downloaded', info => {
            clearRetryTimer();
            setState('downloaded', {
                version: String(info && info.version ? info.version : state.version),
                percent: 100,
                transferred: state.total || state.transferred,
                error: ''
            });
        });

        autoUpdater.on('update-not-available', info => {
            hasUpdateInfo = false;
            setState('idle', {
                version: String(info && info.version ? info.version : ''),
                percent: 0,
                transferred: 0,
                total: 0,
                bytesPerSecond: 0,
                attempt: 0,
                retryInMs: 0,
                error: ''
            });
        });

        autoUpdater.on('error', error => {
            if (logger && typeof logger.error === 'function') logger.error(error && error.stack ? error.stack : error);
            if (downloadPromise) return;
            setState('error', {
                retryInMs: 0,
                error: getFriendlyUpdateError(error)
            });
        });

        return getState();
    }

    function clearRetryTimer() {
        if (!retryTimer) return;
        cancelSchedule(retryTimer);
        retryTimer = null;
    }

    function startDownloadAttempt() {
        if (!state.supported || !hasUpdateInfo || downloadPromise || state.status === 'downloaded') return false;

        clearRetryTimer();
        downloadAttempt++;
        const useFullDownload = forceFullDownload || downloadAttempt > 1;
        autoUpdater.disableDifferentialDownload = useFullDownload;
        setState('downloading', {
            attempt: downloadAttempt,
            maxAttempts,
            retryInMs: 0,
            downloadMode: useFullDownload ? 'full' : 'differential',
            error: ''
        });

        downloadPromise = Promise.resolve()
            .then(() => autoUpdater.downloadUpdate())
            .catch(error => {
                const rawError = error && error.message ? error.message : String(error || 'Unknown update error');
                if (logger && typeof logger.warn === 'function') {
                    logger.warn(`Update download attempt ${downloadAttempt}/${maxAttempts} failed: ${rawError}`);
                }

                if (downloadAttempt < maxAttempts) {
                    const delay = normalizedRetryDelays[downloadAttempt - 1];
                    setState('retrying', {
                        attempt: downloadAttempt,
                        maxAttempts,
                        retryInMs: delay,
                        downloadMode: 'full',
                        error: getFriendlyUpdateError(error)
                    });
                    retryTimer = schedule(() => {
                        retryTimer = null;
                        startDownloadAttempt();
                    }, delay);
                    return;
                }

                setState('error', {
                    attempt: downloadAttempt,
                    maxAttempts,
                    retryInMs: 0,
                    error: getFriendlyUpdateError(error)
                });
            })
            .finally(() => {
                downloadPromise = null;
            });
        return true;
    }

    function startDownloadSequence(options = {}) {
        if (!state.supported || !hasUpdateInfo || downloadPromise || state.status === 'downloaded') return false;
        clearRetryTimer();
        downloadAttempt = 0;
        forceFullDownload = options.forceFull === true;
        return startDownloadAttempt();
    }

    async function checkForUpdates() {
        setup();
        if (!state.supported) return { result: null, state: getState() };
        if (state.status === 'downloading' || state.status === 'retrying' || state.status === 'downloaded') {
            return { result: null, state: getState() };
        }
        if (checkPromise) return checkPromise;

        setState('checking', { error: '' });
        checkPromise = autoUpdater.checkForUpdates()
            .then(result => {
                if (!result && state.status === 'checking') setState('idle');
                if (hasUpdateInfo) startDownloadSequence();
                return { result, state: getState() };
            })
            .finally(() => {
                checkPromise = null;
            });

        return checkPromise;
    }

    async function retryDownload() {
        setup();
        if (!state.supported || state.status === 'downloaded' || downloadPromise) return false;
        clearRetryTimer();
        if (!hasUpdateInfo) {
            await checkForUpdates();
            return hasUpdateInfo;
        }
        return startDownloadSequence({ forceFull: true });
    }

    function installDownloadedUpdate() {
        setup();
        if (!state.supported || state.status !== 'downloaded') return false;

        saveBeforeInstall();
        schedule(() => autoUpdater.quitAndInstall(true, true), 150);
        return true;
    }

    return {
        setup,
        getState,
        checkForUpdates,
        retryDownload,
        installDownloadedUpdate
    };
}

module.exports = {
    clampPercent,
    createAutoUpdateController,
    getFriendlyUpdateError,
    isInstalledAutoUpdateBuild
};
