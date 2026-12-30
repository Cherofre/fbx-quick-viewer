const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanFolder, RustScanner } = require('../folder-scan');

async function test() {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'fbx-增量索引-'));
    const root = path.join(tmp, '模型 🦊');
    const file = name => path.join(root, name);
    function put(name, data = 'a') {
        fs.mkdirSync(path.dirname(file(name)), { recursive: true });
        fs.writeFileSync(file(name), data);
    }
    const scanner = new RustScanner({ index: true });
    const stats = {};
    async function check(label, expected = 'partial', retries = 8) {
        const state = { processedCount: 0, foundCount: 0, lastProgressAt: 0 };
        // Always request the indexed result immediately after the mutation.
        const files = await scanFolder(root, state, null, scanner);
        const js = { processedCount: 0, foundCount: 0, lastProgressAt: 0 };
        const reference = await scanFolder(root, js, null, null);
        assert.equal(state.backend, 'rust');
        assert.equal(state.processedCount, js.processedCount, label);
        assert.deepEqual(files, reference, label);
        const { directoriesRead: read, directoriesReused: reused } = state;
        stats[label] = [read, reused];
        // Recently closed handles can still report redundant metadata updates.
        // Check every intermediate response before requiring an idle hit.
        if (expected === 'hit' && read > 0 && retries > 0) return check(label, expected, retries - 1);
        if (expected === 'hit') assert(read === 0 && reused > 0, label);
        if (expected === 'partial') assert(read > 0 && reused > 0, label + ' ' + [read, reused]);
        if (expected === 'full') assert(read > 0 && reused === 0, label);
        return files;
    }
    try {
        for (let i = 0; i < 16; i++) put('分类' + i + '/a.fbx');
        put('角色/衣服/同名.FBX');
        put('旧名.fbx');
        await check('build', 'full');
        await check('unchanged', 'hit');
        put('角色/衣服/新增.fBx');
        await check('add');
        fs.unlinkSync(file('分类2/a.fbx'));
        await check('delete');
        const model = file('角色/衣服/同名.FBX');
        const before = fs.statSync(model).mtimeMs;
        fs.writeFileSync(model, 'b');
        fs.utimesSync(model, 1650000000, 1650000000.321);
        const changed = await check('same-size rewrite');
        assert.notEqual(changed.find(f => f.fullPath === model).mtime, before);
        fs.writeFileSync(model, 'c');
        await check('same-size write without utimes');
        fs.renameSync(file('旧名.fbx'), file('分类1/移入.fbx'));
        await check('move file');
        fs.renameSync(file('分类1/移入.fbx'), file('分类1/移入.txt'));
        await check('extension');
        fs.renameSync(file('角色'), file('改名'));
        await check('rename tree');
        fs.renameSync(file('改名'), path.join(tmp, 'old'));
        put('改名/衣服/替换.fbx');
        await check('replace subtree');
        put('新建/多层/文件.fbx');
        await check('new subtree');
        put('.git/隐藏.fbx');
        put('分类1/fbx_cache/忽略.FBX');
        put('node_modules/nested/a.fbx');
        await check('excluded', 'any');
        for (let i = 0; i < 48; i++) {
            const name = '分类' + i % 16 + '/突发.fbx';
            put(name, String(i));
            fs.utimesSync(file(name), 1650000000, 1650000000 + i);
            fs.writeFileSync(file('旧名.fbx'), String(i));
            fs.unlinkSync(file('旧名.fbx'));
            await check('immediate mixed changes');
        }
        // Force a notification buffer overflow. The resulting snapshot must be complete.
        const longName = 'x'.repeat(120);
        for (let i = 0; i < 400; i++) put('分类3/' + longName + i + '.FBX');
        await check('overflow', 'full');
        await check('recovered', 'hit');
        fs.renameSync(root, path.join(tmp, '原目录'));
        put('只有新目录/新文件.fbx');
        await check('root replacement', 'full');
        await check('replacement hit', 'hit');
        console.log('Index compared to JS after each change [read, reused]', stats);
    } finally {
        scanner.close();
        fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    }
}

test().catch(error => { console.error(error); process.exitCode = 1; });
