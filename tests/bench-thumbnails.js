const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

function setupGrid() {
    toggleViewMode();
    const api = ipcRenderer;
    ipcRenderer = { ...api, async invoke(channel, ...args) {
        const stats = window.thumbStats;
        if (!stats || !['check-thumbnail', 'save-thumbnail', 'create-local-file-url'].includes(channel)) {
            return api.invoke(channel, ...args);
        }
        stats.pending++;
        const t = performance.now();
        try {
            const value = await api.invoke(channel, ...args);
            if (channel === 'check-thumbnail') {
                stats.checks++;
                if (value) stats.hits++;
                stats.cacheEnd = performance.now() - stats.start;
            } else if (channel === 'save-thumbnail') {
                if (value) stats.saves++;
            } else {
                stats.url += performance.now() - t;
            }
            return value;
        } finally {
            stats.pending--;
        }
    }};
    const load = thumbLoader.load.bind(thumbLoader);
    thumbLoader.load = (url, done, ...rest) => {
        const stats = window.thumbStats;
        const t = performance.now();
        stats.loads++;
        return load(url, obj => {
            stats.load += performance.now() - t;
            let mesh = false;
            obj.traverse(o => { if (o.isMesh) mesh = true; });
            if (!mesh) stats.noMesh++;
            done(obj);
        }, rest[0], error => {
            stats.errors.push(String(error.message || error).slice(0, 120));
            rest[1](error);
        });
    };
    for (const [object, method] of [[thumbRenderer, 'render'], [thumbRenderer.domElement, 'toDataURL']]) {
        const original = object[method].bind(object);
        object[method] = (...args) => {
            const t = performance.now();
            const result = original(...args);
            window.thumbStats[method] += performance.now() - t;
            return result;
        };
    }
}

async function measureGrid(mode, scroll) {
    const frame = () => new Promise(requestAnimationFrame);
    const grid = document.getElementById('file-grid');
    if (document.hidden) throw Error('Keep benchmark visible');
    if (!scroll) {
        grid.scrollTop = 0;
        if (mode !== 'memory') thumbnailCache.clear();
        if (mode === 'cold') modelUVMetadata.clear();
    }
    const s = window.thumbStats = { checks: 0, hits: 0, noMesh: 0, errors: [], loads: 0, saves: 0, load: 0, url: 0,
        render: 0, toDataURL: 0, pending: 0, cacheEnd: 0 };
    const oldSize = thumbnailCache.size;
    s.start = performance.now();
    const probe = scroll === 'probe';
    if (scroll) grid.scrollTop = grid.scrollHeight / (probe ? 2 : 4);
    else {
        const original = scanFiles;
        let done;
        scanFiles = root => (done = original(root));
        try {
            await handleOpenFolder();
            if (!await done) throw Error('Folder selection or scan failed');
        } finally {
            scanFiles = original;
        }
    }
    s.dom = performance.now() - s.start;
    const bounds = grid.getBoundingClientRect();
    const visible = [];
    for (const card of grid.children) {
        const rect = card.getBoundingClientRect();
        if (rect.top >= bounds.bottom) break;
        if (rect.bottom > bounds.top) visible.push(card.querySelector('.thumb-img'));
    }
    if (!visible.length) throw Error('Empty grid');
    s.visible = visible.length;
    let idle = 0;
    do {
        await frame();
        const now = performance.now() - s.start;
        const count = visible.filter(img => img.complete && img.naturalWidth === 128 && img.src.startsWith('data:image/png')).length;
        if (count && !s.first) s.first = now;
        if (count === visible.length && !s.screen) s.screen = now;
        s.ready = count;
        const drained = !s.pending && !thumbQueue.length && !isThumbProcessing;
        const failed = s.errors.length + s.noMesh;
        if ((s.screen || (probe && failed)) && drained &&
            (mode === 'memory' || s.checks === s.saves + s.hits + failed)) idle++;
        else idle = 0;
        if (now > 30000 || (!probe && failed && drained)) throw Error(JSON.stringify({ ...s, queue: thumbQueue.length }));
    } while (idle < 2);
    s.batch = performance.now() - s.start;
    s.created = thumbnailCache.size - oldSize;
    delete s.start;
    return s;
}

const digest = bytes => require('node:crypto').createHash('sha256').update(bytes).digest('hex');

// Use the exact pre-optimization local build, not a different version from Git HEAD.
async function installComparison(contents) {
    const html = fs.readFileSync(path.resolve(__dirname,
        '../dist/list-rendering-1.0.8/win-unpacked/resources/app.asar/index.html'), 'utf8');
    assert.equal(digest(html), 'eaa54ac7f89cc641a8e67ade0f5f8ebbc519e251ff43b0e24078eef8769b6510');
    const names = ['renderFileList', 'setupLazyThumbnailObserver', 'observeThumbnailItem',
        'queueThumbnailItem', 'checkThumbnailCacheBeforeQueue', 'checkQueueStart', 'processThumbQueue', 'scanFiles'];
    const baseline = names.map(name => {
        const fn = html.match(new RegExp('^        (?:async )?function ' + name + '\\([^]*?^        \\}', 'm'));
        assert(fn, name);
        return name + ': ' + fn[0];
    });
    await contents.executeJavaScript('window.thumbVersions = {after: {' + names + '}, before: {' + baseline + '}}; void 0');
    return version => contents.executeJavaScript(names.map(name =>
        name + ' = window.thumbVersions.' + version + '.' + name).join(';') + '; void 0');
}

async function resetGrid() {
    resetThumbnailObserver();
    document.getElementById('file-grid').replaceChildren();
    currentDisplayList = [];
    allFilesData = [];
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

module.exports = async function benchmarkGrid({ roots, contents, run, settle, select }) {
    const rounds = Number(process.env.THUMB_ROUNDS || 5);
    assert(Number.isInteger(rounds) && rounds > 0);
    const cache = path.join(process.cwd(), 'FBX_Data', 'fbx_cache');
    assert.equal(process.env.PORTABLE_EXECUTABLE_DIR, process.cwd());
    assert(path.basename(process.cwd()).startsWith('fbx-list-bench-'));
    const change = process.env.FBX_THUMB_COMPARE === '1' && await installComparison(contents);
    const versions = change ? ['before', 'after'] : ['after'];
    await run(setupGrid);
    const results = new Map();
    let pid, n = 0;
    for (let i = -1; i < rounds; i++) {
        for (const root of roots) {
            let reference;
            for (const version of i > 0 && i % 2 ? versions.toReversed() : versions) {
                if (change) await change(version);
                await run(resetGrid);
                fs.renameSync(cache, cache + '-' + n++);
                fs.mkdirSync(cache);
                const trial = select(root);
                let saved = 0;
                for (const mode of ['cold', 'disk', 'memory']) {
                    for (const scroll of [false, true]) {
                        if (scroll && trial.files.length <= 300) break;
                        const stats = await contents.executeJavaScript('(' + measureGrid.toString() + ')("' + mode + '",' + scroll + ')');
                        assert.equal(trial.backend, 'rust');
                        assert(trial.pid);
                        pid ??= trial.pid;
                        assert.equal(trial.pid, pid);
                        if (mode === 'cold') {
                            assert.equal(stats.hits, 0);
                            saved += stats.saves;
                        } else assert.equal(stats.loads, 0);
                        if (mode === 'disk') assert(stats.hits && stats.hits === stats.checks);
                        if (mode === 'memory') assert.equal(stats.checks, 0);
                        const key = [trial.files.length, mode, scroll ? 'scroll' : 'open', version].join(' ');
                        if (!results.has(key)) results.set(key, []);
                        if (!scroll) {
                            stats.scan = trial.scan;
                            stats.outsideScan = stats.screen - trial.scan;
                        }
                        if (i >= 0) results.get(key).push(stats);
                        await run(settle);
                    }
                    if (mode === 'cold') {
                        const pngs = fs.readdirSync(cache).filter(f => f.endsWith('.png')).sort()
                            .map(f => [f, digest(fs.readFileSync(path.join(cache, f)))]);
                        assert.equal(pngs.length, saved);
                        reference ??= pngs;
                        assert.deepEqual(pngs, reference, 'Thumbnail names or PNG contents changed');
                    }
                    if (mode === 'memory' && trial.files.length > 300 && i === -1 && process.env.THUMB_PROBE === '1') {
                        const probe = await contents.executeJavaScript('(' + measureGrid.toString() + ')("cold","probe")');
                        console.log('Midpoint diagnostic', version, JSON.stringify(probe));
                        await run(settle);
                    }
                }
            }
        }
        console.log(i < 0 ? 'Warmup complete' : 'Round ' + (i + 1));
    }
    for (const [key, rows] of results) {
        const medians = {};
        for (const field of Object.keys(rows[0])) {
            if (Array.isArray(rows[0][field])) continue;
            const v = rows.map(row => row[field]).sort((a,b) => a - b);
            medians[field] = +((v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)]) / 2).toFixed(2);
        }
        console.log(key, JSON.stringify(medians));
    }
};
