// Runs inside the same disposable Electron profile as bench-list.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

function setupModels() {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const inflate = fflate.unzlibSync;
    if (!window.switchBenchmark) fflate.unzlibSync = (...args) => {
        const t = performance.now();
        const data = inflate(...args);
        const stats = window.modelBench?.timings;
        if (stats) {
            stats.inflate = (stats.inflate || 0) + performance.now() - t;
            stats.arrays = (stats.arrays || 0) + 1;
        }
        return data;
    };
    const draw = renderer.render.bind(renderer);
    const pixels = (s, c, view) => {
        const out = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
        gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, out);
        if (gl.getError() !== gl.NO_ERROR) throw Error('Cannot read WebGL framebuffer');
        if (window.staticChecks && window.staticCheckPath === currentFullFilePath && !currentModel.animations?.length) {
            // Record the real multisampled canvas separately. Repeated draws
            // on the unmodified static scene can differ by one color level.
            const key = currentFullFilePath + ':' + view;
            const reference = window.staticChecks.get(key);
            if (reference) {
                let channels = 0, max = 0;
                for (let i = 0; i < out.length; ++i) {
                    if (reference[i] === out[i]) continue;
                    channels++;
                    max = Math.max(max, Math.abs(reference[i] - out[i]));
                }
                if (channels) window.modelBench.timings['canvas' + view] = { channels, max };
            } else window.staticChecks.set(key, out.slice());

            // Also compare an exact full-resolution, single-sample render.
            // This extra pass is outside the timed loads.
            const target = new THREE.WebGLRenderTarget(gl.drawingBufferWidth, gl.drawingBufferHeight);
            const previous = renderer.getRenderTarget();
            try {
                renderer.setRenderTarget(target);
                draw(s, c);
                renderer.readRenderTargetPixels(target, 0, 0, target.width, target.height, out);
                if (gl.getError() !== gl.NO_ERROR) throw Error('Cannot read comparison target');
            } finally {
                renderer.setRenderTarget(previous);
                target.dispose();
            }
        }
        return out;
    };
    const update = scene.updateMatrixWorld.bind(scene);
    scene.updateMatrixWorld = (...args) => {
        const t = performance.now();
        update(...args);
        if (window.modelBench?.rotating) window.modelBench.world += performance.now() - t;
    };
    renderer.render = (s, c) => {
        const t = performance.now();
        draw(s, c);
        const b = window.modelBench;
        if (!b || s !== scene || !currentModel || !s.children.includes(currentModel)) return;
        const elapsed = performance.now() - t;
        if (!b.submitted && b.parsed && currentModel !== b.previous) {
            b.submit = elapsed;
            b.calls = renderer.info.render.calls;
            b.triangles = renderer.info.render.triangles;
            b.submitted = performance.now() - b.start;
            // Force completion of the first framebuffer, without waiting for the monitor.
            gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
            b.first = performance.now() - b.start;
            if (b.capture) window.modelImages = [pixels(s, c, 0)];
        } else if (b.capture && b.captureNext) {
            window.modelImages.push(pixels(s, c, 1));
            b.captureNext = false;
        }
        if (b.rotating) {
            b.draws.push(elapsed);
            b.calls = renderer.info.render.calls;
        }
    };
    return [gl.drawingBufferWidth, gl.drawingBufferHeight, ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)];
}

async function measureModel(item, frames, mode, capture) {
    const frame = () => new Promise(requestAnimationFrame);
    if (document.hidden) throw Error('Keep window visible');
    const b = window.modelBench = { previous: currentModel, draws: [], timings: {}, mode, world: 0, capture };
    loader = new window.modelLoaders[mode]();
    const parse = loader.parse.bind(loader);
    loader.parse = (...args) => {
        const t = performance.now();
        b.read = t - b.start;
        const object = parse(...args);
        b.parse = performance.now() - t;
        b.parsed = true;
        return object;
    };
    const load = loader.load.bind(loader);
    loader.load = (url, done, progress, fail) => load(url, obj => {
        const t = performance.now();
        done(obj);
        b.setup = performance.now() - t;
    }, progress, error => { b.error = String(error.stack || error); fail(error); });
    b.start = performance.now();
    await loadModel(item.name, { absolutePath: item.fullPath, item });
    while (!b.first) {
        await frame();
        if (b.error || performance.now() - b.start > 60000) throw Error(b.error || 'Model timeout');
    }
    b.previous = null;
    let vertices = 0, triangles = 0, meshes = 0, skinned = 0;
    const attrs = new Set();
    currentModel.traverse(o => {
        if (!o.isMesh) return;
        meshes++;
        if (o.isSkinnedMesh) skinned++;
        vertices += o.geometry.attributes.position.count;
        triangles += (o.geometry.index || o.geometry.attributes.position).count / 3;
        Object.keys(o.geometry.attributes).forEach(key => attrs.add(key));
    });
    if (!triangles) throw Error('No triangles');
    const result = { vertices, triangles, meshes, skinned, attrs: [...attrs].join(','),
        read: b.read, parse: b.parse, setup: b.setup, submit: b.submit, first: b.first, ...b.timings };
    if (capture) {
        // A fixed second camera pose avoids comparing adjacent animation frames.
        const offset = camera.position.clone().sub(controls.target);
        offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 3);
        camera.position.copy(controls.target).add(offset);
        b.captureNext = true;
        await frame();
        if (b.captureNext) await frame();
        if (window.modelImages.length !== 2) throw Error('Expected two views');
    }
    if (frames) {
        const speed = controls.autoRotateSpeed;
        controls.autoRotate = true;
        controls.autoRotateSpeed = 12;
        try {
            for (let i = 0; i < 12; ++i) await frame();
            const samples = [];
            let previous = await frame();
            const start = previous;
            b.rotating = true;
            for (let i = 0; i < frames; ++i) {
                const now = await frame();
                samples.push(now - previous);
                previous = now;
            }
            b.rotating = false;
            if (document.hidden || b.draws.length !== frames) throw Error('Incomplete rotation ' + b.draws.length);
            const sorted = samples.toSorted((a,c) => a-c);
            Object.assign(result, { fps: 1000 * frames / (previous - start), p95: sorted[Math.ceil(frames * .95) - 1],
                over25: samples.filter(x => x > 25).length, calls: b.calls,
                world: b.world / frames, cpu: b.draws.reduce((a,c) => a + c, 0) / frames });
        } finally {
            controls.autoRotate = false;
            controls.autoRotateSpeed = speed;
        }
    }
    window.modelBench = null;
    return result;
}

async function fingerprint() {
    const hash = async array => {
        const digest = await crypto.subtle.digest('SHA-256', array);
        return Array.from(new Uint8Array(digest)).map(v => v.toString(16).padStart(2,'0')).join('');
    };
    const meshes = [];
    currentModel.traverse(o => { if (o.isMesh) meshes.push(o); });
    const data = [];
    for (const mesh of meshes) {
        const g = mesh.geometry;
        const entry = [mesh.name, mesh.matrixWorld.elements, g.groups];
        if (mesh.isSkinnedMesh) entry.push(mesh.bindMatrix.elements, mesh.bindMatrixInverse.elements,
            mesh.skeleton.bones.map(bone => [bone.name, bone.matrixWorld.elements]),
            mesh.skeleton.boneInverses.map(matrix => matrix.elements));
        for (const key of Object.keys(g.attributes).sort()) {
            const a = g.attributes[key];
            entry.push([key, a.itemSize, a.array.constructor.name, await hash(a.array)]);
        }
        for (const [key, attrs] of Object.entries(g.morphAttributes)) {
            for (const a of attrs) entry.push([key, await hash(a.array)]);
        }
        data.push(entry);
    }
    const animation = [];
    for (const clip of currentModel.animations) {
        for (const track of clip.tracks) animation.push([track.name, await hash(track.times), await hash(track.values)]);
    }
    const images = await Promise.all(window.modelImages.map(hash));
    window.modelImages = null;
    return { meshes: data, animation, images };
}

module.exports = async function benchmark({ roots, contents, run, settle }) {
    const rounds = Number(process.env.MODEL_ROUNDS || 4);
    const frames = Number(process.env.MODEL_FRAMES || 120);
    const compare = process.env.MODEL_COMPARE === '1';
    assert(Number.isSafeInteger(frames) && frames > 0 && Number.isSafeInteger(rounds) && rounds > 0);
    const versions = compare ? ['before', 'after'] : ['after'];
    if (process.env.MODEL_SWITCH === '1') await contents.executeJavaScript('window.switchBenchmark = true');
    console.log('WebGL', await run(setupModels));
    if (process.env.MODEL_STRESS === '1') {
        assert.equal(process.env.PORTABLE_EXECUTABLE_DIR, process.cwd());
        assert(path.basename(process.cwd()).startsWith('fbx-list-bench-'));
        const tmp = path.resolve('grid-1024.fbx');
        fs.writeFileSync(tmp, require('./model-fixture')(), { flag: 'wx' });
        roots.push(tmp);
    }
    if (process.env.MODEL_SWITCH === '1') {
        return require('./bench-switch')({ roots, contents, run, fingerprint, settle, rounds });
    }
    await contents.executeJavaScript('window.modelLoaders = {}; void 0');
    if (compare) {
        const html = fs.readFileSync(path.resolve(__dirname, '../dist/list-paint-1.0.8/win-unpacked/resources/app.asar/index.html'), 'utf8');
        assert.equal(crypto.createHash('sha256').update(html).digest('hex'),
            'b86fcf9ac596c355020def623b9a399639585c69ea2eaad0bf992b6bde6e18aa');
        const animate = source => source.match(/^        function animate\(timestamp\)[^]*?^        \}/m)[0];
        assert.equal(animate(fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8')), animate(html),
            'Preview rendering baseline changed');
    }
    for (const mode of versions) {
        const file = mode === 'before' ? '../dist/list-paint-1.0.8/win-unpacked/resources/app.asar/libs/FBXLoader.js' :
            '../libs/FBXLoader.js';
        let source = fs.readFileSync(path.resolve(__dirname, file), 'utf8');
        if (mode === 'before') assert.equal(crypto.createHash('sha256').update(source).digest('hex'),
            'c3396dfc3bff8b1c5e6a408aca12fdf62c23252e09f9bbd7899140f67a337e3f');
        // Instrument bulk phases only. Do not time individual vertices.
        source = source.replace('THREE.FBXLoader = FBXLoader;', 'window.modelLoaders.' + mode + ' = FBXLoader;' + String.raw`
            for (const [type, key, label] of [[BinaryParser,'parse','binary'], [GeometryParser,'parse','geometry'],
                [GeometryParser,'genBuffers','buffers'], [FBXTreeParser,'parseScene','scene'],[FBXTreeParser,'parseModels','models'], [AnimationParser,'parse','animation']]) {
                const original = type.prototype[key];
                type.prototype[key] = function(...args) {
                    const t = performance.now();
                    const result = original.apply(this, args);
                    const stats = window.modelBench.timings;
                    stats[label] = (stats[label] || 0) + performance.now() - t;
                    return result;
                };
            }
        `);
        await contents.executeJavaScript(source);
    }
    for (const fullPath of roots) {
        const stat = fs.statSync(fullPath);
        const item = { fullPath, name: path.basename(fullPath), relativePath: path.basename(fullPath), date: stat.mtimeMs };
        console.log(item.name, stat.size, 'bytes');
        let expected;
        const samples = { before: [], after: [] };
        for (let i = -1; i < rounds; ++i) {
            for (const mode of i >= 0 && i % 2 ? versions.toReversed() : versions) {
                const args = [item, i < 0 ? 0 : frames, mode, compare && i < 0];
                const result = await contents.executeJavaScript('(' + measureModel.toString() + ')(...' + JSON.stringify(args) + ')');
                if (i < 0) {
                    console.log('Warmup', mode, JSON.stringify(result));
                    if (compare) {
                        const sig = await run(fingerprint);
                        expected ??= sig;

                        assert.deepEqual(sig.animation, expected.animation, 'animation tracks differ');
                        assert.deepEqual(sig.meshes, expected.meshes, 'geometry mismatch');
                        assert.deepEqual(sig.images, expected.images, 'rendered views differ');
                        if (mode === 'after') console.log('Exact match: geometry, two views, tracks', sig.animation.length);
                    }
                } else {
                    samples[mode].push(result);
                    console.log('Round', i + 1, mode, JSON.stringify(result));
                }
                await run(settle);
            }
        }
        for (const mode of versions) {
            const rows = samples[mode];
            const medians = {};
            for (const field of Object.keys(rows[0])) {
                if (typeof rows[0][field] !== 'number') continue;
                const v = rows.map(row => row[field]).sort((a,b) => a - b);
                medians[field] = +((v[Math.floor((v.length - 1) / 2)] + v[Math.floor(v.length / 2)]) / 2).toFixed(2);
            }
            medians.slowFramesTotal = rows.reduce((sum, row) => sum + row.over25, 0);
            console.log(mode, JSON.stringify(medians));
        }
    }
};
