// Exercise actual file reads, concurrent selections and object isolation inside
// the disposable profile. All rewrites target only a fixture created here.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const fixture = require('./model-fixture');

module.exports = async function checkCache({ run, items, measure, fingerprint, contents, switchModels }) {
    assert.equal(process.cwd(), process.env.PORTABLE_EXECUTABLE_DIR);
    assert(path.basename(process.cwd()).startsWith('fbx-list-bench-'));
    const dir = fs.mkdtempSync(path.join(process.cwd(), '中文 缓存-'));
    const name = '同名 模型.fbx';
    const fullPath = path.join(dir, name);
    const date = new Date('2024-01-01T00:00:00Z');
    const item = { isTemporary: true, name, relativePath: name, fullPath, date: +date };
    const bytes = fixture(2, 3);
    fs.writeFileSync(fullPath, bytes, { flag: 'wx' });
    fs.utimesSync(fullPath, date, date);
    async function check(hit, mesh, input = item) {
        const result = await measure(input, 'after');
        assert.equal(result.hit, hit);
        if (process.env.MODEL_FAST_READ_BENCH === '1') {
            assert.equal(result.skippedRead, hit);
            assert.equal(result.reads, hit ? 0 : 1);
        }
        assert.equal(await run(() => currentModel.children[0].name), mesh);
        return result;
    }
    await check(false, 'Patch0');
    await run(() => {
        currentModel.children[0].geometry.attributes.position.array.fill(0);
        currentModel.children[0].geometry.attributes.uv.array.fill(0);
    });
    await check(true, 'Patch0');
    assert(await run(() => ['position','uv'].every(key => currentModel.children[0].geometry.attributes[key].array.some(Boolean))));
    const changed = Buffer.from(bytes);
    assert(changed.lastIndexOf('Patch0') > 0);
    changed.write('Other0', changed.lastIndexOf('Patch0'));
    fs.writeFileSync(fullPath, changed);
    fs.utimesSync(fullPath, date, date);
    const stat = fs.statSync(fullPath);
    assert.equal(stat.size, bytes.length);
    assert.equal(stat.mtimeMs, +date);
    await check(false, 'Other0');
    await check(true, 'Other0');
    if (process.env.MODEL_FAST_READ_BENCH === '1') {
        const fd = fs.openSync(fullPath, 'r+');
        try {
            const busy = await measure(item, 'after');
            assert(busy.hit && !busy.skippedRead && busy.reads === 1, 'active writer must force byte check');
        } finally {
            fs.closeSync(fd);
        }
        const refresh = await measure(item, 'after');
        assert(refresh.hit && !refresh.skippedRead && refresh.reads === 1, 'revalidate an unstamped entry');
        await check(true, 'Other0');
        // Reproduce a file changing between the first probe and the worker
        // response by returning the real previous version just once.
        await run(async () => {
            const url = await window.electronAPI.invoke('create-local-file-url', currentFullFilePath);
            const probe = loader.fileVersion;
            const previous = await probe(url);
            if (!previous || await probe(url + '/other.fbx') || await probe(currentFullFilePath)) {
                throw Error('unexpected version for a non-issued URL');
            }
            loader.fileVersion = () => { loader.fileVersion = probe; return previous; };
        });
        fs.writeFileSync(fullPath, bytes);
        fs.utimesSync(fullPath, date, date);
        await check(false, 'Patch0');
        await check(true, 'Patch0');
        await run(() => {
            const probe = loader.fileVersion;
            loader.fileVersion = () => { loader.fileVersion = probe; throw Error('probe failure'); };
        });
        const failed = await measure(item, 'after');
        assert(failed.hit && !failed.skippedRead && failed.reads === 1, 'probe failure must read the file');
        console.log('Version checks passed: active writer, revalidation, stale reply, URL restrictions and IPC failure');
    }
    fs.unlinkSync(fullPath);
    const missing = await contents.executeJavaScript('(' + (async file => {
        const url = await window.electronAPI.invoke('create-local-file-url', file);
        if (!url) return true;
        return new Promise(resolve => loader.load(url, () => resolve(false), undefined, () => resolve(true)));
    }).toString() + ')(' + JSON.stringify(fullPath) + ')');
    assert(missing, 'deleted file must never be served from cache');
    fs.writeFileSync(fullPath, fixture(3, 2), { flag: 'wx' });
    await check(false, 'Patch0');
    assert.equal(await run(() => currentModel.children.length), 9);
    for (let i = 0; i < 9; i++) {
        const file = path.join(dir, i + '.fbx');
        fs.writeFileSync(file, bytes, { flag: 'wx' });
        const stats = await check(false, 'Patch0', { ...item, fullPath: file });
        assert.equal(stats.entries, Math.min(2+i, 8));
    }
    await check(false, 'Patch0');
    await run(() => loader.clearCache());
    const large = items.at(-1);
    const first = JSON.stringify([[large], 'after', true]);
    await contents.executeJavaScript('(' + switchModels + ')(...' + first + ')');
    const sig = await run(fingerprint);
    await measure(item, 'after');
    const args = JSON.stringify([[large, item, large], 'after', true]);
    const rapid = await contents.executeJavaScript('(' + switchModels + ')(...' + args + ')');
    assert.equal(rapid.sync, 0);
    await new Promise(resolve => setTimeout(resolve, 600));
    assert.deepEqual(await run(fingerprint), sig);
    if (process.env.MODEL_FAST_READ_BENCH === '1') {
        const big = fixture();
        const target = big.lastIndexOf('Patch1023');
        assert(target > big.length * 0.95);
        const largeFile = path.join(dir, '大模型.fbx');
        const largeItem = { ...item, fullPath: largeFile, name: '大模型.fbx' };
        fs.writeFileSync(largeFile, big, { flag: 'wx' });
        fs.utimesSync(largeFile, date, date);
        await check(false, 'Patch0', largeItem);
        await check(true, 'Patch0', largeItem);
        // Change one byte near the end, preserving the size and write time.
        const fd = fs.openSync(largeFile, 'r+');
        try { fs.writeSync(fd, Buffer.from('X'), 0, 1, target); }
        finally { fs.closeSync(fd); }
        fs.utimesSync(largeFile, date, date);
        assert.equal(fs.statSync(largeFile).mtimeMs, +date);
        assert.equal(fs.statSync(largeFile).size, big.length);
        await check(false, 'Patch0', largeItem);
        await check(true, 'Patch0', largeItem);
        assert(await run(() => !!currentModel.getObjectByName('Xatch1023')));
        console.log('Large model single-byte edit passed', target, big.length);
        if (await run(() => !!loader.readPreview && !!loader.fastStatic)) {
            const content = Buffer.alloc(17 * 1024 * 1024);
            content.write('DDS ');
            const embedded = fixture(1, 2, { videos: [{ name: '测试.dds', content }] });
            const file = path.join(dir, '内嵌 DDS.fbx');
            const input = { ...item, fullPath: file, name: path.basename(file) };
            fs.writeFileSync(file, embedded, { flag: 'wx' });
            fs.utimesSync(file, date, date);
            async function selectiveMiss() {
                const result = await measure(input, 'after');
                assert.equal(result.hit, false);
                assert.equal(result.reads, 0);
                assert.equal(result.omittedImages, 1);
                assert.equal(result.previewBytes, embedded.length - content.length);
                await check(true, 'Patch0', input);
            }
            await selectiveMiss();
            assert(await run(async () => {
                const url = await window.electronAPI.invoke('create-local-file-url', currentFullFilePath);
                const v = await loader.fileVersion(url);
                return !!v && await loader.readPreview(currentFullFilePath, v) === null &&
                    await loader.readPreview(url + '?suffix', v) === null &&
                    await loader.readPreview(url, 'stale') === null;
            }));
            const writer = fs.openSync(file, 'r+');
            try {
                fs.writeSync(writer, Buffer.of(1), 0, 1, embedded.indexOf('DDS ') + 4096);
            } finally { fs.closeSync(writer); }
            fs.utimesSync(file, date, date);
            assert.equal(fs.statSync(file).mtimeMs, +date);
            assert.equal(fs.statSync(file).size, embedded.length);
            await selectiveMiss();
            const busy = fs.openSync(file, 'r+');
            try { await check(false, 'Patch0', input); }
            finally { fs.closeSync(busy); }
            await run(() => {
                loader.clearCache();
                const read = loader.readPreview;
                loader.readPreview = async (...args) => {
                    loader.readPreview = read;
                    const part = await read(...args);
                    if (part) part.holes[0][0]++; // Worker must reject this gap.
                    window.badGapTest = !!part;
                    return part;
                };
            });
            await check(false, 'Patch0', input);
            assert(await run(() => window.badGapTest));
            console.log('Selective preview, version changes, busy writer and full retry passed');
        }
        const path64 = path.join(dir, '静态网格.fbx');
        const batchItem = { ...item, fullPath: path64, name: '静态网格.fbx' };
        fs.writeFileSync(path64, fixture(8, 3), { flag: 'wx' });
        await check(false, 'Patch0', batchItem);
        console.log('Scene checks passed:', await run(require('./scene-interactions')));
        await check(true, 'Patch0', batchItem);
        assert(await run(() => currentModel.children[0].geometry.attributes.position.array.some(Boolean)));
    }
    console.log('Cache checks passed: mutations, same-size/mtime rewrite, delete, replacement, LRU and rapid switching');
};
