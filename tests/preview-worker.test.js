// Deterministic message ordering and failure injection. Electron smoke tests
// exercise the same scripts with a real worker and local file protocol.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const fixture = require('./model-fixture');
const THREE = { ...require('../libs/three.min.js') };
const timers = new Map();
const workers = [];
const requests = [];
const run = (name, scope) => vm.runInNewContext(
    fs.readFileSync(require.resolve('../libs/' + name), 'utf8'), scope);
const context = { THREE, TextDecoder, fflate: require('../libs/fflate.min.js'), console };
run('FBXLoader.js', context);

class TestWorker {
    constructor() { workers.push(this); }
    postMessage(buffer, transfer) {
        this.buffer = transfer?.length ? structuredClone(buffer, { transfer }) : buffer;
        this.sent = (this.sent || 0) + 1;
    }
    complete() {
        const self = { postMessage: (data, transfer) => {
            this.onmessage({ data: structuredClone(data, { transfer }) });
        }};
        run('FBXWorker.js', { ...context, self, importScripts() {} });
        self.onmessage({ data: this.buffer });
    }
    terminate() { this.stopped = true; }
}
THREE.FileLoader = class extends THREE.FileLoader {
    load(url, success, progress, fail) { requests.push({ success, progress, fail }); }
};
const scope = { THREE, Worker: TestWorker, console: { warn() {}, error: console.error },
    setTimeout(fn, delay) { timers.set(fn, delay); return fn; },
    clearTimeout(fn) { timers.delete(fn); } };
run('FBXPreviewLoader.js', scope);

async function test() {
    const bytes = fixture(2, 3);
    const changed = Buffer.from(bytes);
    changed.write('Other0', changed.lastIndexOf('Patch0'));
    const outputs = [], errors = [], progress = [];
    const viewer = new THREE.FBXPreviewLoader();
    let sync = 0;
    const original = viewer.parse.bind(viewer);
    viewer.parse = (...args) => { ++sync; return original(...args); };
    const request = label => {
        viewer.load('中文/相同文件名.fbx', model => outputs.push([label, model.children[0].name]),
            () => progress.push(label), e => errors.push(e));
        return requests.at(-1);
    };
    const load = (label, source = bytes) => request(label).success(Uint8Array.from(source).buffer);
    const flush = () => new Promise(resolve => setImmediate(resolve));

    const late = request('late');
    load('A');
    late.progress();
    late.fail(Error('stale'));
    late.success(Uint8Array.from(bytes).buffer);
    load('B', changed);
    assert.equal(workers.length, 2, 'same path and size but different content');
    load('return');
    assert.equal(workers[0].sent, 1, 'reattach only to byte-identical work');
    workers[0].complete();
    await flush();
    workers[1].complete();
    await flush();
    assert.deepEqual(outputs, [['return', 'Patch0']]);
    assert.deepEqual(progress, []);
    assert.deepEqual(errors, []);
    load('edited', changed);
    workers[0].complete();
    await flush();
    assert.deepEqual(outputs.at(-1), ['edited', 'Other0']);
    assert.equal(workers.length, 2);
    assert.equal(sync, 0);

    load('obsolete');
    load('another', changed);
    load('latest', fixture(1, 2));
    assert(workers[0].stopped && viewer.parsers.length === 2);
    workers.at(-1).complete();
    await flush();
    assert.equal(outputs.at(-1)[0], 'latest');
    for (const [fn, delay] of [...timers]) if (delay === 500) fn();
    assert(workers[1].stopped);

    load('error');
    workers.at(-1).onmessage({ data: { error: 'unsupported' } });
    await flush();
    load('bad response');
    workers.at(-1).onmessage({ data: {} });
    await flush();
    load('timeout');
    viewer.parsers.find(p => p.job).timer();
    await flush();
    load('crash');
    workers.at(-1).onerror({ preventDefault() {} });
    await flush();
    // A private large preview transfers its bytes. Simulate losing the
    // worker after transfer and ensure the retry reads fresh, exactly once.
    const large = new THREE.FBXPreviewLoader();
    large.cacheEnabled = large.fastStatic = large.fastPrepare = true;
    large.fileVersion = async () => 'v1';
    const local = 'fbx-local://file/token/large.fbx';
    const loaded = [];
    await large.load(local, model => loaded.push(model.children[0].name));
    const input = new ArrayBuffer(16 * 1024 * 1024 + 1);
    const initial = requests.length;
    requests.at(-1).success(input);
    await flush();
    assert.equal(input.byteLength, 0);
    assert.equal(workers.at(-1).buffer.owned, true);
    assert.equal(workers.at(-1).buffer.fastPrepare, true);
    workers.at(-1).onerror({ preventDefault() {} });
    await flush();
    assert.equal(requests.length, initial + 1);
    requests.at(-1).success(Uint8Array.from(bytes).buffer);
    await flush();
    assert.deepEqual(loaded, ['Patch0']);
    assert.equal(requests.length, initial + 1);

    const shared = new ArrayBuffer(16 * 1024 * 1024 + 1);
    large.fastPrepare = false;
    large.prepareAsync(shared, local, 'v1');
    assert(shared.byteLength > 0);
    assert.equal(workers.at(-1).buffer.owned, false);
    assert.equal(workers.at(-1).buffer.fastPrepare, false);
    large.cancel();
    scope.Worker = undefined;
    load('unavailable');
    await flush();
    assert.equal(sync, 5);
    assert.deepEqual(outputs.slice(3).map(o => o[0]), ['error','bad response','timeout','crash','unavailable']);
    assert.deepEqual(errors, []);
    load('corrupt', Buffer.alloc(16));
    await flush();
    assert.equal(errors.length, 1);
    assert.equal(outputs.length, 8);
    console.log('FBX preview reuse, supersession, changed bytes, worker failures and fallback passed');
}
test().catch(error => { console.error(error); process.exitCode = 1; });
