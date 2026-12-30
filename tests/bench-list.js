// Exercise the real window in a disposable profile with controlled folder choices.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const rounds = 16;

async function launch() {
    const compare = process.argv[2] === '--compare-renderers';
    const compareIndex = process.argv[2] === '--compare-index';
    const paint = process.argv[2] === '--compare-paint';
    const check = process.argv[2] === '--check';
    const thumbs = process.argv[2] === '--thumbnails';
    const cache = process.argv[2] === '--model-cache';
    const switching = cache || process.argv[2] === '--switch';
    const models = switching || process.argv[2] === '--models';
    const roots = check ? [] : process.argv.slice(compare || thumbs || compareIndex || paint || models ? 3 : 2).map(dir => path.resolve(dir));
    const fixtureOnly = models && !roots.length && process.env.MODEL_STRESS === '1';
    const valid = models
        ? file => /\.fbx$/i.test(file) && fs.statSync(file).isFile()
        : dir => fs.statSync(dir).isDirectory();
    assert(check || fixtureOnly || (roots.length && roots.every(valid)),
        models ? 'npm run bench:model -- file.fbx' : 'npm run bench:list -- "D:\\small" "D:\\large"');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fbx-list-bench-'));
    try {
        const child = require('node:child_process').spawnSync(require('electron'),
            ['--user-data-dir=' + path.join(tmp, 'profile'), __filename], {
                cwd: tmp, stdio: 'inherit', timeout: thumbs || models ? 600000 : 180000,
                env: { ...process.env, FBX_BENCH_DIRS: JSON.stringify(roots), FBX_COMPARE_LIST: compare ? '1' : '0',
                    FBX_BENCH_THUMBS: thumbs ? '1' : '0',
                    FBX_BENCH_MODELS: models ? '1' : '0',
                    MODEL_SWITCH: switching ? '1' : '0',
                    MODEL_CACHE_BENCH: cache ? '1' : '0',
                    FBX_COMPARE_INDEX: compareIndex ? '1' : '0',
                    FBX_COMPARE_PAINT: paint ? '1' : '0',
                    FBX_QUICK_VIEWER_SCAN_INDEX: compareIndex || paint ? '1' : '0',
                    FBX_QUICK_VIEWER_RUST_SCAN: '1', FBX_QUICK_VIEWER_SMOKE: '0',
                    PORTABLE_EXECUTABLE_DIR: tmp }
            });
        if (child.error) throw child.error;
        assert.equal(child.status, 0, 'Electron list benchmark failed');
    } finally {
        // On Windows an Electron subprocess may briefly retain the working directory.
        await fs.promises.rm(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    }
}

// These functions execute in the application's renderer.
async function setup() {
    const deadline = performance.now() + 10000;
    while (!document.getElementById('first-run-dialog').open) {
        if (performance.now() > deadline) throw Error('First run dialog not ready');
        await new Promise(resolve => setTimeout(resolve, 25));
    }
    localStorage.setItem('fbx_update_last_check', Date.now());
    localStorage.setItem(ONBOARDING_HINT_KEYS.folderActions, '1');
    document.getElementById('setup-open-help').checked = false;
    savePreferencesDialog();
    return [innerWidth, innerHeight, devicePixelRatio];
}

async function openAndMeasure() {
    const deadline = performance.now() + 3000;
    while (document.hidden && performance.now() < deadline) {
        await new Promise(resolve => setTimeout(resolve, 100));
    }
    if (isGridView || document.hidden || !PerformanceObserver.supportedEntryTypes.includes('element')) {
        throw Error('Cannot measure list: ' + JSON.stringify({ isGridView, hidden: document.hidden,
            elementTiming: PerformanceObserver.supportedEntryTypes.includes('element') }));
    }
    const list = document.getElementById('file-list');
    list.scrollTop = 0;
    const id = 'list-' + (activeScanRequestId + 1);
    const original = scanFiles;
    const render = renderFileList;
    let started, scan, observer, timer, build;
    renderFileList = () => {
        const start = performance.now();
        render();
        build = performance.now() - start;
    };
    scanFiles = dir => {
        started = performance.now();
        scan = original(dir);
        return scan;
    };
    try {
        await handleOpenFolder();
        if (!await scan) throw Error('Folder selection or scan failed');
        const dom = performance.now() - started;
        const first = list.querySelector('.file-name-span');
        if (!first) throw Error('Select a non-empty FBX directory');
        const painted = new Promise((resolve, reject) => {
            observer = new PerformanceObserver(records => {
                const entry = records.getEntries().find(e => e.identifier === id);
                if (entry) resolve(entry.renderTime);
            });
            observer.observe({ type: 'element' });
            timer = setTimeout(() => reject(Error('No filename paint was observed')), 15000);
        });
        // Element Timing reports a given node only once. Give both versions a
        // fresh first filename so a reused list still has to present this frame.
        const marker = first.cloneNode(true);
        marker.setAttribute('elementtiming', id);
        first.replaceWith(marker);
        const total = (await painted) - started;
        const items = list.querySelectorAll('.file-item');
        if (total <= 0 || document.hidden || !marker.getBoundingClientRect().width ||
            !items[items.length - 1].offsetHeight || items.length !== allFilesData.length ||
            Number(document.getElementById('file-count').textContent) !== items.length) {
            throw Error('List was not fully laid out');
        }
        const rows = Array.from(items, (row, i) => {
            const file = currentDisplayList[i];
            if (row.querySelector('.file-name-span').textContent !== file.name ||
                row.title.split('\n')[0] !== file.relativePath || Number(row.dataset.index) !== i) {
                throw Error('Displayed row mismatch at ' + i);
            }
            return [file.fullPath, file.date];
        });
        return { total, dom, build, rows };
    } finally {
        observer?.disconnect();
        clearTimeout(timer);
        scanFiles = original;
        renderFileList = render;
    }
}

function report(samples) {
    const median = xs => {
        const sorted = xs.toSorted((a, b) => a - b);
        const mid = sorted.length / 2;
        return ((sorted[mid - 1] + sorted[mid]) / 2).toFixed(2);
    };
    for (const [mode, runs] of Object.entries(samples)) {
        assert.equal(runs.length, rounds);
        const times = runs.map(r => r.total);
        console.log(mode, 'median ms', {
            scan: median(runs.map(r => r.scan)), throughDOM: median(runs.map(r => r.dom)),
            buildList: median(runs.map(r => r.build)), afterDOM: median(runs.map(r => r.total - r.dom)),
            throughDOMOutsideScan: median(runs.map(r => r.dom - r.scan)),
            throughPaint: median(times), outsideScan: median(runs.map(r => r.total - r.scan)),
            paintP90: times.toSorted((a, b) => a - b)[Math.ceil(rounds * 0.9) - 1].toFixed(2)
        }, 'paint samples:', times.map(t => t.toFixed(2)).join(' '));
    }
}

async function settle() {
    while (hasPendingUVMetadataDetection() || uvMetadataSaveTimer) {
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
}

// Pin the original list renderer, keeping the current scanner, IPC and window.
// Only the benchmark loads this function. No old code ships with the app.
async function installBaseline(contents) {
    const html = require('node:child_process').execFileSync('git',
        ['show', '555d9d23bcadcade6920e45cd3734d132e0ab273:index.html'],
        { cwd: __dirname, encoding: 'utf8', windowsHide: true });
    const start = html.indexOf('function renderFileList()');
    const end = html.indexOf('function selectFile(', start);
    assert(start > 0 && end > start);
    await contents.executeJavaScript('window.benchLists = { after: renderFileList, before: ' +
        html.slice(start, end) + ' }; void 0');
}

async function installPaintBaseline(contents) {
    const html = fs.readFileSync(path.resolve(__dirname,
        '../dist/incremental-scan-1.0.8/win-unpacked/resources/app.asar/index.html'), 'utf8');
    assert.equal(require('node:crypto').createHash('sha256').update(html).digest('hex'),
        '338f40fe81df4c81ab0daf63337fe80cf52766d04f492f85e1e08a600778eadf');
    const names = ['createFileRow', 'renderListRows', 'renderFileList', 'animate'];
    const baseline = names.map(name => {
        const fn = html.match(new RegExp('^        function ' + name + '\\([^]*?^        \\}', 'm'));
        assert(fn, name);
        return name + ': ' + fn[0];
    });
    await contents.executeJavaScript('window.paintVersions = {after: {' + names + '}, before: {' + baseline + '}}; void 0');
    return mode => contents.executeJavaScript('cancelAnimationFrame(animationFrameRequestId); invalidatePreview();' +
        names.map(name => name + ' = window.paintVersions.' + mode + '.' + name).join(';') +
        '; animationFrameRequestId = requestAnimationFrame(animate); void 0');
}

async function loadBenchmarkModel() {
    selectFileByIndex(0);
    const deadline = performance.now() + 15000;
    while (!currentModel) {
        if (performance.now() > deadline) throw Error('Failed to load model for paint comparison');
        await new Promise(resolve => setTimeout(resolve, 25));
    }
    const frames = renderer.info.render.frame;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    if (!scene.children.includes(currentModel) || renderer.info.render.frame === frames) {
        throw Error('Model preview stopped rendering');
    }
    return document.getElementById('stat-verts').textContent;
}

async function benchmark() {
    const { app, BrowserWindow, dialog, ipcMain } = require('electron');
    const { once } = require('node:events');
    const roots = JSON.parse(process.env.FBX_BENCH_DIRS);
    const compare = process.env.FBX_COMPARE_LIST === '1';
    const compareIndex = process.env.FBX_COMPARE_INDEX === '1';
    const paint = process.env.FBX_COMPARE_PAINT === '1';
    const modes = compareIndex ? ['full', 'indexed'] : compare || paint ? ['before', 'after'] : ['js', 'rust'];
    const scans = require('../folder-scan');
    const original = scans.scanFolder;
    const missing = new scans.RustScanner({ binary: path.join(process.cwd(), 'missing.exe') });
    const full = new scans.RustScanner({ binary: process.env.FBX_SCAN_BASELINE, index: false });
    if (compareIndex) {
        full.warmup();
        app.on('will-quit', () => full.close());
    }
    let trial, pid, fullPid;
    dialog.showOpenDialog = async (_, options) => {
        assert.deepEqual(options.properties, ['openDirectory']);
        return { canceled: false, filePaths: [trial.root] };
    };
    scans.scanFolder = async (root, state, event, scanner) => {
        assert.equal(root, trial.root);
        const start = performance.now();
        const backend = trial.mode === 'fallback' ? missing : trial.mode === 'js' ? null :
            trial.mode === 'full' ? full : scanner;
        const files = await original(root, state, event, backend);
        trial.scan = performance.now() - start;
        trial.backend = state.backend;
        trial.pid = state.workerPid;
        trial.read = state.directoriesRead;
        trial.reused = state.directoriesReused;
        trial.files = files;
        return files;
    };
    const ready = once(ipcMain, 'renderer-open-file-ready');
    require('../main');
    await app.whenReady();
    const contents = BrowserWindow.getAllWindows()[0].webContents;
    if (!roots.length || process.env.FBX_BENCH_MODELS === '1') contents.setBackgroundThrottling(false);
    await once(contents, 'did-finish-load');
    const run = fn => contents.executeJavaScript('(' + fn.toString() + ')()');
    console.log('Electron', process.versions.electron, 'viewport and scale', await run(setup));
    await ready;
    if (process.env.FBX_BENCH_MODELS === '1') {
        await require('./bench-model')({ roots, contents, run, settle });
        return;
    }

    if (!roots.length) {
        console.log('List interaction checks passed', await run(require('./list-interactions')));
        console.log('Thumbnail checks passed', await run(require('./thumbnail-interactions')));
        return;
    }
    if (process.env.FBX_BENCH_THUMBS === '1') {
        await require('./bench-thumbnails')({ roots, contents, run, settle,
            select: root => (trial = { root, mode: 'rust' }) });
        return;
    }
    if (compare) await installBaseline(contents);
    const changePaint = paint && await installPaintBaseline(contents);
    const cases = roots.map(root => ({ root, samples: Object.fromEntries(modes.map(m => [m, []])) }));
    for (let round = -1; round < rounds; round++) {
        for (const mode of round >= 0 && round % 2 ? modes.toReversed() : modes) {
            if (paint) {
                await changePaint(mode);
                await run(settle);
            }
            if (compare) {
                // Include the real cost of removing this renderer's previous folder.
                await contents.executeJavaScript('renderFileList = window.benchLists.' + mode + '; renderFileList()');
                await run(settle);
            }
            for (const item of cases) {
                trial = { root: item.root, mode };
                // Sample different points in a display refresh cycle, equally for both modes.
                await new Promise(resolve => setTimeout(resolve, (round + 1) * 7 % 17));
                const { total, dom, build, rows } = await run(openAndMeasure);
                assert.equal(trial.backend, compare || compareIndex || paint ? 'rust' : mode, 'unexpected fallback');
                if (mode === 'full') {
                    fullPid ??= trial.pid;
                    assert(fullPid && trial.pid === fullPid && !trial.reused);
                } else if (trial.backend === 'rust') {
                    assert(trial.pid);
                    pid ??= trial.pid;
                    assert.equal(trial.pid, pid, 'Rust process changed');
                }
                if (mode === 'indexed' || paint) {
                    if (round < 0) console.log(rows.length, mode, 'warmup ms', trial.scan.toFixed(2), 'read', trial.read);
                    else assert(trial.read === 0 && trial.reused > 0, 'Expected unchanged, indexed local NTFS folders');
                }
                assert.equal(rows.length, trial.files.length);
                item.baseline ??= { files: trial.files, rows };
                assert.deepEqual(trial.files, item.baseline.files);
                assert.deepEqual(rows, item.baseline.rows);
                if (round >= 0) item.samples[mode].push({ total, dom, build, scan: trial.scan });
                if (paint && process.env.FBX_PAINT_MODEL === '1' && round < 0 && mode === 'before' && item === cases[0]) {
                    console.log('Preview model vertices', await run(loadBenchmarkModel));
                }
                // Let UV discovery and its debounced save finish outside measured time.
                await run(settle);
            }
        }
        console.log(round === -1 ? 'Warmup complete' : 'Round ' + (round + 1));
    }
    if (compare) await contents.executeJavaScript('renderFileList = window.benchLists.after; void 0');
    if (paint) await changePaint('after');
    trial = { root: cases[0].root, mode: 'fallback' };
    const fallback = await run(openAndMeasure);
    assert.equal(trial.backend, 'js');
    assert.deepEqual(fallback.rows, cases[0].baseline.rows);
    console.log('Missing worker: JS fallback displayed identical rows');
    for (const item of cases) {
        console.log(item.baseline.rows.length, 'FBX, exact match, worker PID', pid);
        report(item.samples);
    }
}

if (process.versions.electron) {
    const { app } = require('electron');
    if (process.env.MODEL_CACHE_BENCH === '1' || process.env.FBX_BENCH_DIRS === '[]') {
        app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
        app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
    }
    const longRun = process.env.FBX_BENCH_THUMBS === '1' || process.env.FBX_BENCH_MODELS === '1';
    const timeout = setTimeout(() => app.exit(1), longRun ? 580000 : 165000);
    benchmark().then(() => {
        clearTimeout(timeout);
        app.quit();
    }).catch(error => {
        console.error(error);
        app.exit(1);
    });
} else {
    launch().catch(error => { console.error(error); process.exitCode = 1; });
}
