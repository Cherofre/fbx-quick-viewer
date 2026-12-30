const { contextBridge, ipcRenderer, webUtils } = require('electron');

const pathSeparator = '\\';

function joinPath(...parts) {
    const filtered = parts
        .map(part => String(part || '').trim())
        .filter(Boolean);
    if (filtered.length === 0) return '';

    return filtered
        .join(pathSeparator)
        .replace(/[\\/]+/g, pathSeparator)
        .replace(/^([A-Za-z]:)\\?/, '$1\\');
}

const allowedInvokeChannels = new Set([
    'load-favorites',
    'save-favorites',
    'load-uv-metadata',
    'save-uv-metadata',
    'scan-folder',
    'cancel-scan',
    'get-file-info',
    'consume-open-fbx-path',
    'open-fbx-in-new-window',
    'create-local-file-url',
    'get-fbx-version',
    'read-fbx-preview',
    'check-thumbnail',
    'save-thumbnail',
    'check-for-updates',
    'get-update-state',
    'retry-update-download',
    'install-downloaded-update',
    'open-external-url',
    'open-folder-dialog',
    'reveal-in-explorer',
    'find-related-mesh-path'
]);

contextBridge.exposeInMainWorld('electronAPI', {
    modelWorker: process.env.FBX_QUICK_VIEWER_MODEL_WORKER !== '0',
    modelFastScene: process.env.FBX_QUICK_VIEWER_FAST_SCENE !== '0',
    modelFastAnimation: process.env.FBX_QUICK_VIEWER_FAST_ANIMATION !== '0',
    modelFastBinary: process.env.FBX_QUICK_VIEWER_FAST_BINARY !== '0',
    modelFastTransfer: process.env.FBX_QUICK_VIEWER_FAST_TRANSFER !== '0',
    modelFastPrepare: process.env.FBX_QUICK_VIEWER_FAST_PREPARE !== '0',
    modelFastStatic: process.env.FBX_QUICK_VIEWER_FAST_STATIC !== '0',
    modelSelectiveRead: process.env.FBX_QUICK_VIEWER_SELECTIVE_READ !== '0',
    modelCache: process.env.FBX_QUICK_VIEWER_MODEL_CACHE !== '0',
    modelFastRead: process.env.FBX_QUICK_VIEWER_FAST_READ !== '0' && process.env.FBX_QUICK_VIEWER_RUST_SCAN !== '0',
    invoke(channel, ...args) {
        if (!allowedInvokeChannels.has(channel)) {
            return Promise.reject(new Error(`Blocked IPC invoke channel: ${channel}`));
        }
        return ipcRenderer.invoke(channel, ...args);
    },

    startFbxDrag(filePath) {
        if (!filePath || typeof filePath !== 'string') return false;
        ipcRenderer.send('start-fbx-drag', filePath);
        return true;
    },

    onScanProgress(callback) {
        if (typeof callback !== 'function') return () => {};
        const listener = (_event, payload) => callback(payload || {});
        ipcRenderer.on('scan-progress', listener);
        return () => ipcRenderer.removeListener('scan-progress', listener);
    },

    onUpdateStatus(callback) {
        if (typeof callback !== 'function') return () => {};
        const listener = (_event, payload) => callback(payload || {});
        ipcRenderer.on('update-status', listener);
        return () => ipcRenderer.removeListener('update-status', listener);
    },

    onOpenFbxFile(callback) {
        if (typeof callback !== 'function') return () => {};
        const listener = (_event, filePath) => callback(typeof filePath === 'string' ? filePath : '');
        ipcRenderer.on('open-fbx-file', listener);
        return () => ipcRenderer.removeListener('open-fbx-file', listener);
    },

    notifyOpenFbxReady() {
        ipcRenderer.send('renderer-open-file-ready');
    },

    getPathForFile(file) {
        let resolvedPath = '';
        try {
            if (webUtils && typeof webUtils.getPathForFile === 'function') {
                resolvedPath = webUtils.getPathForFile(file);
            }
        } catch (error) {
            resolvedPath = '';
        }
        return resolvedPath || (file && typeof file.path === 'string' ? file.path : '');
    }
});

contextBridge.exposeInMainWorld('pathAPI', {
    sep: pathSeparator,
    join(...parts) {
        return joinPath(...parts);
    }
});
