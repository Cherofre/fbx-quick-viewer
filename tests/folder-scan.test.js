const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanFolder, cancelScan, RustScanner } = require('../folder-scan');

async function run(root, scanner, cancel = false) {
    const state = { requestId: 17, processedCount: 0, foundCount: 0, lastProgressAt: 0, canceled: false };
    const messages = [];
    const sender = {
        isDestroyed: () => false,
        send(channel, payload) {
            messages.push({ channel, ...payload });
            if (cancel && !state.canceled) cancelScan(state);
        }
    };
    const files = await scanFolder(root, state, { sender }, scanner);
    assert.equal(state.cancelRust, undefined);
    assert.equal(state.canceled, cancel);
    for (const [i, m] of messages.entries()) {
        assert.equal(m.channel, 'scan-progress');
        assert.equal(m.requestId, 17);
        assert(m.processedCount >= (messages[i - 1]?.processedCount || 0));
        assert(m.foundCount >= (messages[i - 1]?.foundCount || 0));
    }
    assert.equal(messages.at(-1).currentDir, root);
    assert.equal(messages.at(-1).foundCount, files.length);
    assert.equal(messages.at(-1).canceled, cancel);
    return { backend: state.backend, files, count: state.processedCount };
}

async function testReuse(root, js, scanner) {
    scanner.warmup();
    const first = scanner.idle;
    const rustResult = { ...js, backend: 'rust' };
    assert.deepEqual(await run(root, scanner), rustResult);
    assert.equal(scanner.idle, first);

    // The same process must see filesystem changes between scans.
    const dir = path.join(root, 'empty');
    const extra = path.join(dir, '新增.FBX');
    fs.writeFileSync(extra, '');
    const changed = await run(dir, scanner);
    assert.equal(changed.backend, 'rust');
    assert.deepEqual(changed.files.map(file => file.fullPath), [extra]);
    fs.unlinkSync(extra);
    assert.deepEqual(await run(root, scanner), rustResult);
    assert.equal(scanner.idle, first);

    // Simulate two windows with identical renderer request IDs.
    const [partial, complete] = await Promise.all([run(root, scanner, true), run(root, scanner)]);
    assert.equal(partial.backend, 'rust');
    assert(partial.files.length > 0 && partial.files.length < js.files.length);
    assert.deepEqual(complete, rustResult);
    assert.equal(scanner.workers.size, 1);
    assert.notEqual(scanner.idle, first);

    // A reply from an unrelated request must invalidate the worker and trigger JS.
    const stale = scanner.idle;
    stale.child.stdin.write(JSON.stringify([0, dir]) + '\n');
    assert.deepEqual(await run(root, scanner), js);
    assert.equal(scanner.workers.size, 0);
    assert.deepEqual(await run(root, scanner), rustResult);

    // Terminate a new process before it can produce a complete result.
    scanner.close();
    const interrupted = run(root, scanner);
    const [active] = scanner.workers;
    active.child.kill();
    assert.deepEqual(await interrupted, js);
    assert.deepEqual(await run(root, scanner), rustResult);
    console.log('reuse, refresh, concurrent cancellation and recovery checks passed');
}

async function test() {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), '扫描 空格-'));
    const rust = process.argv.includes('--rust') ? new RustScanner({ index: true }) : null;
    try {
        const put = name => {
            const file = path.join(root, name);
            fs.mkdirSync(path.dirname(file), { recursive: true });
            fs.writeFileSync(file, '');
        };
        const expected = ['角色/云 🦊.FBX', '道具/云 🦊.FBX', '角色/二级/物件.fBx', 'FBX_CACHE/保留.fbx'];
        expected.forEach(put);
        ['.hidden.fbx', '.git/a.fbx', '角色/.隐藏/b.fbx', 'node_modules/c.fbx',
            '道具/fbx_cache/d.fbx', '道具/a.fbx.bak', 'image.png'].forEach(put);
        fs.mkdirSync(path.join(root, 'empty'));
        if (process.platform === 'win32') {
            fs.symlinkSync(path.join(root, '.git'), path.join(root, '链接'), 'junction');
        }
        for (let i = 0; i < 305; i++) put('模型 ' + i + '.fbx');
        const js = await run(root);
        assert.equal(js.backend, 'js');
        assert.equal(js.files.length, 305 + expected.length);
        for (const name of expected) assert(js.files.some(file => file.relativePath === name));
        const fallback = await run(root, new RustScanner({ binary: path.join(root, 'missing.exe') }));
        assert.deepEqual(fallback, js);
        if (rust) await testReuse(root, js, rust);
        for (const backend of rust ? ['js', 'rust'] : ['js']) {
            const scanner = backend === 'rust' ? rust : null;
            const full = await run(root, scanner);
            assert.equal(full.backend, backend);
            assert.equal(full.count, js.count);
            assert.deepEqual(full.files, js.files);
            const partial = await run(root, scanner, true);
            assert.equal(partial.backend, backend);
            assert(partial.files.length > 0 && partial.files.length < js.files.length);
            assert.deepEqual(partial.files, js.files.slice(0, partial.files.length));
            for (const dir of ['empty', 'missing']) {
                assert.deepEqual(await run(path.join(root, dir), scanner), { backend, files: [], count: 0 });
            }
            console.log(backend, 'scan checks passed');
        }
    } finally {
        rust?.close();
        fs.rmSync(root, { recursive: true, force: true });
    }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
