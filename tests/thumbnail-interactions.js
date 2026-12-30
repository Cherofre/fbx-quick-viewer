// Same disposable renderer as list-interactions. Control file completion order
// without relying on the workstation's disk speed or modifying user models.
module.exports = async function checkThumbnailInteractions() {
    const check = (ok, label) => { if (!ok) throw Error(label); };
    const tick = () => new Promise(resolve => setTimeout(resolve, 0));
    const grid = document.getElementById('file-grid');
    const items = Array.from({ length: 305 }, (_, i) => {
        const name = '中文缩略图' + String(i).padStart(3, '0') + '.fbx';
        return { name, relativePath: name, fullPath: 'D:\\目录\\' + name, date: 1700000000000,
            uvMetadataStatus: 'detected', uvChannels: [] };
    });
    const loads = [], rendered = [];
    let releaseOldHit;
    ipcRenderer = { ...ipcRenderer, async invoke(channel, file) {
        if (channel === 'check-thumbnail') {
            if (file === items[0].fullPath && !releaseOldHit) {
                return new Promise(resolve => { releaseOldHit = resolve; });
            }
            return null;
        }
        if (channel === 'create-local-file-url') return file;
        return true;
    }};
    thumbLoader.load = (url, done, progress, fail) => loads.push({ url, done, fail });
    renderThumbnail = (obj, item) => rendered.push(item);
    allFilesData = items.slice(0, 5);
    toggleViewMode();
    await tick();
    check(activeThumbLoads === 1 && loads.length === 1 && thumbQueue.length === 3, 'first image priority');
    // Reuse the same DOM ids and file keys, including a late cache hit.
    allFilesData = items.slice(0, 4).map(item => ({ ...item }));
    renderFileList();
    releaseOldHit('data:image/png;base64,AAAA');
    loads[0].done({});
    await tick();
    check(!rendered.length && !thumbnailCache.has(getThumbnailCacheKey(items[0])), 'stale result');
    check(loads.length === 2 && activeThumbLoads === 1, 'new queue started');
    loads[1].fail(new Error('test parse failure'));
    await tick();
    check(activeThumbLoads === 2 && loads.length === 4 && thumbQueue.length === 1, 'bounded loads');
    loads[2].done({});
    loads[3].done({});
    await tick();
    check(loads.length === 5 && rendered.length === 2, 'continue after error');
    loads[4].done({});
    await tick();
    check(!isThumbProcessing && !thumbQueue.length && rendered.length === 3 &&
        rendered.every(item => allFilesData.includes(item)), 'new queue drained');

    ctxTargetIndex = 0;
    forceRegenerate();
    await tick();
    check(loads.length === 6, 'single regeneration');
    currentModel = new THREE.Group();
    manualSnapshot();
    currentModel = null;
    loads[5].done({});
    await tick();
    check(rendered.length === 3 && grid.querySelector('.thumb-img').src.startsWith('data:image/png'),
        'late render after manual snapshot');

    allFilesData = items;
    for (const item of items) thumbnailCache.set(getThumbnailCacheKey(item), grid.querySelector('.thumb-img').src);
    renderFileList();
    const buttons = document.querySelectorAll('#progress-info .progress-action-btn');
    check(buttons.length === 2 && grid.children.length === 305, 'large grid controls');
    buttons[0].click();
    check(activeThumbLoads + thumbQueue.length === 300, 'first 300');
    toggleViewMode();
    await tick();
    check(!thumbQueue.length && !isThumbProcessing, 'switch to list');
    toggleViewMode();
    generatePausedThumbnails(true, true);
    check(activeThumbLoads + thumbQueue.length === 305, 'all');
    toggleViewMode();
    await tick();
    check(!thumbQueue.length && !isThumbProcessing, 'cancel all');
    return { rendered: rendered.length, batch: items.length };
};
