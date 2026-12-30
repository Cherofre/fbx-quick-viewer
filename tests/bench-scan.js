const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { scanFolder, RustScanner } = require('../folder-scan');

const event = { sender: { isDestroyed: () => false, send() {} } };
const scanners = { js: null, once: new RustScanner({ reuse: false }), warm: new RustScanner() };
let sharedPid;

async function measure(root, mode) {
    const scanner = mode === 'cold' ? new RustScanner() : scanners[mode];
    const state = { requestId: 1, processedCount: 0, foundCount: 0, lastProgressAt: 0, canceled: false };
    try {
        const start = performance.now();
        const files = await scanFolder(root, state, event, scanner);
        const ms = performance.now() - start;
        assert.equal(state.backend, mode === 'js' ? 'js' : 'rust', 'benchmark cannot use fallback');
        assert.equal(files.length, state.foundCount);
        if (mode === 'warm') {
            assert(state.workerPid);
            sharedPid ??= state.workerPid;
            assert.equal(state.workerPid, sharedPid, 'expected the original worker');
        }
        return { ms, files, processed: state.processedCount };
    } finally {
        if (mode === 'cold') scanner.close();
    }
}

function median(values) {
    const sorted = values.toSorted((a, b) => a - b);
    const mid = sorted.length / 2;
    return (sorted[mid - 1] + sorted[mid]) / 2;
}

async function compare(root) {
    const baseline = await measure(root, 'js');
    const samples = { js: [], once: [], cold: [], warm: [] };
    const check = result => {
        assert.equal(result.processed, baseline.processed);
        assert.equal(result.files.length, baseline.files.length);
        result.files.forEach((file, i) => assert.deepEqual(file, baseline.files[i]));
    };
    for (const mode of ['once', 'cold', 'warm']) check(await measure(root, mode));
    // Rotate the starting position so each mode runs twice in each position.
    const order = Object.keys(samples);
    for (let round = 0; round < 8; round++) {
        for (const mode of order) {
            const result = await measure(root, mode);
            check(result);
            samples[mode].push(result.ms);
        }
        order.push(order.shift());
    }
    console.log(baseline.processed, 'entries,', baseline.files.length, 'FBX, exact match, shared PID', sharedPid);
    for (const [mode, values] of Object.entries(samples)) {
        console.log(mode, 'median', median(values).toFixed(2), 'ms |', values.map(v => v.toFixed(2)).join(' '));
    }
}

async function main() {
    const roots = process.argv.slice(2).map(dir => path.resolve(dir));
    assert(roots.length, 'npm run bench:scan -- "D:\\path\\to\\assets"');
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'fbx-empty-'));
    try {
        console.log('Empty directory');
        await compare(empty);
        for (const [i, root] of roots.entries()) {
            assert(fs.statSync(root).isDirectory());
            console.log('Directory', i + 1);
            await compare(root);
        }
    } finally {
        scanners.once.close();
        scanners.warm.close();
        fs.rmdirSync(empty);
    }
}

main().catch(error => { console.error(error); process.exitCode = 1; });
