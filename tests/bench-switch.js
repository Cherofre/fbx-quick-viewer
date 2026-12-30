// Run in the real renderer. Timers model input waiting for the event loop;
// the rAF probe measures frame opportunities, not physical display latency.
async function switchModels(items, mode, capture) {
    const frame = () => new Promise(requestAnimationFrame);
    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
    if (document.hidden) throw Error('Test window hidden');
    loader = window.switchLoaders[mode];
    const b = window.modelBench = { timings: {}, previous: currentModel, capture };
    const original = loader.load;
    const parse = loader.parse;
    let sync = 0, completed = 0, lastSelection, error, maxInputDelay = 0;
    loader.parse = function(...args) {
        sync++;
        return parse.apply(this, args);
    };
    loader.load = function(url, done, progress, fail) {
        const id = loadSequenceId;
        return original.call(this, url, obj => {
            if (id !== loadSequenceId) throw Error('Outdated model delivered');
            completed++;
            b.parsed = id === finalID;
            const start = performance.now();
            done(obj);
            b.setup = performance.now() - start;
            b.attached = performance.now() - b.start;
        }, progress, e => { error = String(e.stack || e); fail(e); });
    };
    const finalID = loadSequenceId + items.length;
    const interval = 100;
    const due = (items.length - 1) * interval;
    await frame();
    let gap = 0, lag = 0, tick, raf;
    b.start = performance.now();
    let lastFrame = b.start, lastTick = b.start;
    function pulse() {
        const now = performance.now();
        lag = Math.max(lag, now - lastTick - 8);
        lastTick = now;
        tick = setTimeout(pulse, 8);
    }
    function probe() {
        const now = performance.now();
        gap = Math.max(gap, now - lastFrame);
        lastFrame = now;
        raf = requestAnimationFrame(probe);
    }
    pulse();
    probe();
    try {
        await Promise.all(items.map(async (item, i) => {
            if (i) await wait(i * interval);
            lastSelection = performance.now() - b.start;
            maxInputDelay = Math.max(maxInputDelay, lastSelection - i * interval);
            selectModelItem(item);
        }));
        while (!b.first) {
            await frame();
            if (error || performance.now() - b.start > 60000) throw Error(error || 'Model timeout');
        }
        await frame();
        await wait(10);
    } finally {
        clearTimeout(tick);
        cancelAnimationFrame(raf);
        loader.load = original;
        loader.parse = parse;
    }
    if (document.hidden || currentFullFilePath !== items.at(-1).fullPath || !currentModel) throw Error('Wrong selection');
    if (capture) {
        const offset = camera.position.clone().sub(controls.target);
        offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 3);
        camera.position.copy(controls.target).add(offset);
        b.captureNext = true;
        await frame();
        await frame();
        if (window.modelImages.length !== 2) throw Error('Expected two frames');
    }
    window.modelBench = null;
    return { first: b.first - due, gap, lag, maxInputDelay, inputDelay: lastSelection - due,
        afterSelection: b.first - lastSelection, completed, sync,
        ...b.timings, setup: b.setup, submit: b.submit, fence: b.first - b.submitted,
        waitFrame: b.submitted - b.submit - b.attached,
        calls: b.calls, triangles: b.triangles, rest: b.first - loader.phases?.ready };
}

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
module.exports = async function({ roots, contents, run, fingerprint, settle, rounds }) {
    const items = roots.map(fullPath => ({
        fullPath, name: path.basename(fullPath), relativePath: path.basename(fullPath),
        isTemporary: true, date: fs.statSync(fullPath).mtimeMs
    }));
    if (process.env.MODEL_CACHE_BENCH === '1') {
        return require('./bench-cache')({ items, contents, run, switchModels, fingerprint, settle, rounds });
    }
    if (process.env.MODEL_PIN === '1') {
        const previous = fs.readFileSync(path.resolve(__dirname,
            '../dist/model-performance-1.0.8/win-unpacked/resources/app.asar/libs/FBXLoader.js'), 'utf8');
        assert.equal(require('node:crypto').createHash('sha256').update(previous).digest('hex'),
            '35ecb6f7d91785f72f138c6fd408dba6f573a3a9fa1ae453232e89fbde53cda6');
        await contents.executeJavaScript(previous.replace('THREE.FBXLoader = FBXLoader;', 'window.syncBaseline = FBXLoader;'));
    }
    const modes = await run(() => {
        window.switchLoaders = { sync: new (window.syncBaseline || THREE.FBXLoader)() };
        if (THREE.FBXPreviewLoader && loader instanceof THREE.FBXPreviewLoader) {
            // Keep the original switch benchmark focused on parsing every time.
            loader.cacheEnabled = false;
            window.switchLoaders.worker = loader;
        }
        return Object.keys(window.switchLoaders);
    });
    assert.deepEqual(modes, ['sync', 'worker']);
    const measure = async (list, mode, capture) => {
        const result = await contents.executeJavaScript('(' + switchModels + ')(...' + JSON.stringify([list,mode,capture]) + ')');
        if (mode === 'worker') assert.equal(result.sync, 0, 'unexpected synchronous fallback');
        return result;
    };
    const expected = new Map();
    for (const item of items) {
        for (const mode of modes) {
            const result = await measure([item], mode, true);
            const sig = await run(fingerprint);
            assert(sig.meshes.length);
            if (mode === 'sync') expected.set(item.fullPath, sig);
            else assert.deepEqual(sig, expected.get(item.fullPath), 'geometry, tracks or image mismatch: ' + item.name);
            console.log('Warmup', item.name, mode, JSON.stringify(result));
            await run(settle);
        }
    }
    const cases = items.map(item => [item]);
    if (items.length >= 2) cases.push([items[0], items.at(-1), items[1], items[0], items.at(-2)]);
    if (items.length >= 3) cases.push([items[0], items.at(-1), items[0]]);
    if (items.length >= 3) cases.push([items[0], items.at(-1), items.at(-2), items[1]]);
    const samples = new Map();
    for (let i = 0; i < rounds; ++i) {
        for (const mode of i % 2 ? modes.toReversed() : modes) {
            for (const list of cases) {
                const key = (list.length > 1 ? 'burst' + list.length : list[0].name) + ' ' + mode;
                const result = await measure(list, mode, list.length > 1);
                if (list.length > 1) {
                    // Include late worker replies in the correctness check only.
                    await new Promise(resolve => setTimeout(resolve, 550));
                    const sig = await run(fingerprint);
                    assert.deepEqual(sig, expected.get(list.at(-1).fullPath), 'wrong final model');
                }
                console.log('Round', i+1, key, JSON.stringify(result));
                if (!samples.has(key)) samples.set(key, []);
                samples.get(key).push(result);
            }
        }
    }
    for (const [key, rows] of samples) {
        const med = {};
        for (const k of Object.keys(rows[0])) {
            const v = rows.map(row => row[k]).sort((a,b) => a-b);
            med[k] = +((v[Math.floor((rounds-1)/2)] + v[Math.floor(rounds/2)])/2).toFixed(2);
        }
        console.log('Median', key, JSON.stringify(med));
    }
};
