// Compare renderer loads in one disposable window, using the same input bytes,
// camera, render fence and event-loop probes as bench:switch.
const assert = require('node:assert/strict');
module.exports = async function({ items, contents, run, switchModels, fingerprint, settle, rounds }) {
    const prepareBench = process.env.MODEL_PREPARE_BENCH === '1';
    const selective = process.env.MODEL_SELECTIVE_BENCH === '1';
    const staticFirst = process.env.MODEL_STATIC_BENCH === '1';
    const transfer = process.env.MODEL_TRANSFER_BENCH === '1';
    const binary = process.env.MODEL_BINARY_BENCH === '1';
    const previousAnimation = prepareBench || selective || staticFirst || transfer || binary && process.env.MODEL_BINARY_LEGACY !== '1';
    const animation = process.env.MODEL_ANIMATION_BENCH === '1';
    const control = animation && process.env.MODEL_ANIMATION_CONTROL === '1';
    const scene = animation || process.env.MODEL_SCENE_BENCH === '1';
    const fast = scene || process.env.MODEL_FAST_READ_BENCH === '1';
    // Observe actual FBX requests forwarded by the protocol handler, including
    // any incidental renderer reads outside FBXPreviewLoader.
    const { net } = require('electron');
    const fetch = net.fetch.bind(net);
    let reads = 0;
    net.fetch = function(url, ...args) {
        if (/^file:.*\.fbx$/i.test(String(url))) reads++;
        return fetch(url, ...args);
    };
    if (prepareBench || selective || staticFirst || transfer) await run(() => {
        const load = THREE.FileLoader.prototype.load;
        THREE.FileLoader.prototype.load = function(url, done, ...rest) {
            const b = window.modelBench;
            if (!b || !url?.includes('?preview=')) return load.call(this, url, done, ...rest);
            const t = performance.now();
            return load.call(this, url, data => {
                b.timings.fileMs = performance.now() - t;
                b.timings.beforeFile = t - b.start;
                done(data);
            }, ...rest);
        };
    });
    const modes = await run(() => {
        if (!(loader instanceof THREE.FBXPreviewLoader)) throw Error('Worker preview required');
        window.switchLoaders = { before: new THREE.FBXPreviewLoader() };
        window.switchLoaders.before.cacheEnabled = false;
        window.switchLoaders.before.fastAnimation = loader.fastAnimation;
        window.switchLoaders.before.fastBinary = loader.fastBinary;
        window.switchLoaders.before.fastTransfer = loader.fastTransfer;
        window.switchLoaders.before.fastStatic = loader.fastStatic;
        if (loader.cacheEnabled) window.switchLoaders.after = loader;
        for (const preview of Object.values(window.switchLoaders)) {
            const build = preview.buildScene.bind(preview);
            preview.buildScene = (...args) => {
                if (window.modelBench) {
                    const ready = performance.now() - window.modelBench.start;
                    if (preview.cacheStats?.skippedRead) preview.phases = { read: 0, worker: ready };
                    preview.phases.ready = ready;
                }
                const t = performance.now();
                const model = build(...args);
                preview.phases.build = performance.now() - t;
                return model;
            };
            const prepare = preview.prepareAsync.bind(preview);
            preview.prepareAsync = async (...args) => {
                const started = performance.now();
                const stats = window.modelBench;
                const data = await prepare(...args);
                if (window.modelBench === stats && data) {
                    preview.phases = {
                        read: started - stats.start,
                        worker: performance.now() - started
                    };
                }
                return data;
            };
        }
        return Object.keys(window.switchLoaders);
    });
    if (prepareBench || selective) await run(() => {
        if (!loader.readPreview) throw Error('Selective read disabled');
        const read = loader.readPreview;
        loader.readPreview = async (...args) => {
            const b = window.modelBench;
            const start = performance.now();
            const part = await read(...args);
            if (b) b.timings.selectiveMs = performance.now() - start;
            return part;
        };
    });
    else if (!process.env.MODEL_CACHE_CHECK) await run(() => { loader.readPreview = undefined; });
    if (prepareBench) await run(() => {
        if (!loader.fastPrepare) throw Error('Fast preparation disabled');
        window.switchLoaders.before.readPreview = loader.readPreview;
        window.switchLoaders.before.fastPrepare = false;
    });
    else if (!process.env.MODEL_CACHE_CHECK) await run(() => { loader.fastPrepare = false; });
    if (fast) await run(() => { window.switchLoaders.before.cacheEnabled = true; });
    if (scene) await run(() => {
        if (!loader.fastScene) throw Error('Fast scene disabled');
        window.switchLoaders.before.fileVersion = loader.fileVersion;
        window.switchLoaders.before.fastScene = false;
        const time = (key, fn) => function(...args) {
            const t = performance.now();
            const result = fn.apply(this, args);
            if (window.modelBench) window.modelBench.timings[key] = performance.now() - t;
            return result;
        };
        applyModelTransform = time('transform', applyModelTransform);
        autoAdjustGrid = time('grid', autoAdjustGrid);
        updateMaterialState = time('material', updateMaterialState);
        fitCamera = time('camera', fitCamera);
    });
    if (animation) await run(() => {
        if (!loader.fastAnimation) throw Error('Fast animation disabled');
        window.switchLoaders.before.fastScene = loader.fastScene;
        window.switchLoaders.before.fastAnimation = false;
    });
    if (staticFirst) await run(() => {
        if (!loader.fastStatic) throw Error('Static optimization disabled');
        window.switchLoaders.before.fastStatic = false;
    });
    if (transfer) await run(() => {
        if (!loader.fastTransfer) throw Error('Fast transfer disabled');
        window.switchLoaders.before.fastTransfer = false;
    });
    if (binary) await run(() => {
        if (!loader.fastBinary) throw Error('Fast binary disabled');
        window.switchLoaders.before.fastBinary = false;
    });
    // Reverse warm-up and ABBA order to check for timing bias on cache hits.
    if ((prepareBench && process.env.MODEL_PREPARE_REVERSE === '1') ||
        (selective && process.env.MODEL_SELECTIVE_REVERSE === '1') ||
        (staticFirst && process.env.MODEL_STATIC_REVERSE === '1') ||
        (binary && process.env.MODEL_BINARY_REVERSE === '1') ||
        (transfer && process.env.MODEL_TRANSFER_REVERSE === '1')) modes.reverse();
    if (previousAnimation) await run(() => { window.switchLoaders.before.fastAnimation = true; });
    if (animation && process.env.MODEL_STRESS === '1') {
        await contents.executeJavaScript('window.staticCheckPath = ' + JSON.stringify(items.at(-1).fullPath) +
            '; window.staticChecks = new Map(); void 0');
    }
    if (control) await run(() => { window.switchLoaders.after.fastAnimation = false; });
    const expected = new Map();
    const animated = new Set();
    const measure = async (item, mode, capture = false) => {
        const args = JSON.stringify([[item], mode, capture]);
        reads = 0;
        const row = await contents.executeJavaScript('(' + switchModels + ')(...' + args + ')');
        assert.equal(row.sync, 0, 'unexpected synchronous fallback');
        const stats = await run(() => ({ ...loader.phases, ...loader.cacheStats }));
        if (capture) {
            const sig = await run(fingerprint);
            if (animation) {
                sig.poses = await run(require('./animation-checks'));
                if (!expected.has(item)) {
                    const { layout, bind, clips } = sig.poses;
                    if (bind.length && clips.some(clip => clip.tracks.length >= 32)) animated.add(item);
                    console.log('Pose check', item.name, JSON.stringify({ bones: layout.length, skins: bind.length,
                        clips: clips.map(clip => ({
                            tracks: clip.tracks.length, keys: clip.tracks.reduce((n, t) => n + t[2], 0),
                            poses: new Set(clip.samples.map(([hash]) => hash.join(','))).size,
                            images: new Set(clip.samples.map(([,hash]) => hash.join(','))).size
                        })) }));
                }
            }
            for (const delta of [row.canvas0, row.canvas1]) {
                if (!delta) continue;
                console.log('Static readback', mode, item.name, JSON.stringify(delta));
                assert(delta.channels <= 6 && delta.max === 1, 'unexpected canvas difference');
            }
            if (!expected.has(item)) expected.set(item, sig);
            else assert.deepEqual(sig, expected.get(item), 'scene changed: ' + item.name);
        }
        return { ...row, ...stats, reads };
    };
    assert(modes.includes('after'), 'Cache disabled');
    if (process.env.MODEL_CACHE_CHECK) {
        await require('./cache-interactions')({ run, items, measure, fingerprint, contents, switchModels });
        if (process.env.MODEL_CACHE_CHECK === '1') return;
    }
    const groups = new Map();
    let partialReads = 0;
    async function timed(i, scenario, item, mode) {
        const result = await measure(item, mode);
        const key = [scenario, item.name, mode].join(' ');
        if (fast || mode === 'after') assert.equal(result.hit, scenario !== 'miss', 'unexpected cache state: ' + key);
        if (fast) {
            const skipped = (scene || mode === 'after') && scenario !== 'miss';
            assert.equal(result.skippedRead, skipped, 'unexpected file version hit: ' + key);
            if (result.omittedImages) {
                assert(!skipped && (prepareBench || selective && mode === 'after'), key);
                assert(result.owned && result.fastStatic && result.fastTransfer && result.fastBinary, key);
                assert(result.selectiveMs > 0 && result.readBytes >= result.previewBytes && result.readBytes < result.sourceBytes, key);
                partialReads++;
            }
            assert.equal(result.reads, skipped || result.omittedImages ? 0 : 1, 'unexpected protocol reads: ' + key);
        }
        if (scene && process.env.MODEL_STRESS === '1' && item === items.at(-1)) {
            assert.equal(result.calls, !animation && mode === 'before' ? 1025 : 33, 'unexpected draw count: ' + key);
            assert.equal(result.triangles, 294912);
        }
        if (transfer && animated.has(item)) {
            assert.equal(result.sampleBlocks > 0, mode === 'after', 'packed tracks: ' + key);
            assert.equal(result.localTransforms > 0, mode === 'after', 'bone transforms: ' + key);
        }
        if (animation && scenario === 'miss') {
            assert.equal(result.fastAnimation, mode === 'before' ? previousAnimation : !control, key);
            if (prepareBench) {
                assert.equal(result.fastPrepare, mode === 'after', key);
                assert(result.fastBinary && result.fastTransfer && result.fastStatic, key);
            }
            if (staticFirst) {
                assert.equal(result.fastStatic, mode === 'after', key);
                assert.equal(result.owned, mode === 'after' && require('node:fs').statSync(item.fullPath).size > 16 * 1024 * 1024, key);
                assert(result.fastBinary && result.fastTransfer && result.fileMs > 0, key);
            }
            if (binary) assert.equal(result.fastBinary, mode === 'after', key);
            if (transfer) {
                assert.equal(result.fastBinary, true, key);
                assert.equal(result.fastTransfer, mode === 'after', key);
            }
            assert(result.prepareMs > 0, 'missing worker timing: ' + key);
        }
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(result);
        console.log('Round', i + 1, key, JSON.stringify(result));
    }
    for (const item of items) {
        for (const mode of modes) {
            const warm = await measure(item, mode, true);
            console.log('Warmup', item.name, mode, JSON.stringify(warm));
            await run(settle);
        }
    }
    for (let i = 0; i < rounds; ++i) {
        for (const mode of i % 2 ? modes.toReversed() : modes) {
            if (mode === 'after') await run(() => window.switchLoaders.after.clearCache());
            else if (fast) await run(() => window.switchLoaders.before.clearCache());
            for (const item of items) {
                await timed(i, 'miss', item, mode);
                await timed(i, 'repeat', item, mode);
            }
            for (const item of items) await timed(i, 'cycle', item, mode);
            // Verify while still active. The uncached control group may take
            // longer than the preview worker's 60-second idle lifetime.
            if (i === rounds - 1 && (animation || mode === 'after')) {
                for (const item of items) {
                    const row = await measure(item, mode, true);
                    assert.equal(row.hit, true);
                }
                console.log('Verified all cached scenes, tracks and rendered views');
            }
        }
    }
    if ((prepareBench || selective) && process.env.MODEL_REQUIRE_SELECTIVE) {
        assert.equal(partialReads, rounds * (prepareBench ? 2 : 1) * Number(process.env.MODEL_REQUIRE_SELECTIVE), 'missing selective reads');
    }
    for (const [key, samples] of groups) {
        const medians = {};
        for (const field of ['first','read','worker','ready','gap','lag','build','setup','submit','fence','rest']) {
            const a = samples.map(row => row[field]).sort((a,b) => a-b);
            medians[field] = +((a[Math.floor(rounds/2)] + a[Math.floor((rounds-1)/2)])/2).toFixed(2);
        }
        console.log('Median', key, JSON.stringify(medians));
    }
};
