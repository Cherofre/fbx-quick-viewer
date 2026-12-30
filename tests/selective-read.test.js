const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const fixture = require('./model-fixture');
const { readDdsPreview } = require('../fbx-selective');

const read = name => fs.readFileSync(path.join(__dirname, '../libs', name + '.js'), 'utf8');
const THREE = { ...require('../libs/three.min.js') };
new Function('THREE', 'fflate', read('FBXLoader'))(THREE, require('../libs/fflate.min.js'));
new Function('THREE', read('FBXPreviewLoader').replace('THREE.FBXPreviewLoader = FBXPreviewLoader;',
    'THREE.expand = expandPreview;'))(THREE);
let response;
const worker = { postMessage(msg, transfer) { response = structuredClone(msg, { transfer }); } };
new Function('THREE', 'self', 'importScripts', read('FBXParseCache') + '\n' + read('FBXWorker'))(THREE, worker, () => {});
function send(data) {
    response = null;
    worker.onmessage({ data: { key: 'x', version: 'v1', fastStatic: true, owned: true, ...data } });
    return response;
}

async function test(file) {
    const MiB = 1024 * 1024;
    const dds = Buffer.alloc(17 * MiB, 9);
    dds.write('DDS ');
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
    const videos = [{ name: '嵌入.DDS', content: dds }, { name: '图片.png', content: png }];
    for (const version of [7400, 7500]) {
        const original = fixture(1, 2, { videos, version });
        fs.writeFileSync(file, original);
        const size = original.length;
        const part = await readDdsPreview(file, size);
        const offset = original.indexOf('DDS ');
        assert.deepEqual(part.holes, [[offset, dds.length]]);
        assert(part.readBytes < 64 * 1024);
        assert.equal(part.bytes.byteLength, size - dds.length);
        assert.throws(() => THREE.expand({ ...part, bytes: part.bytes.slice(1) }, size));
        assert.throws(() => THREE.expand({ ...part, holes: [...part.holes, ...part.holes] }, size));
        const buffer = THREE.expand(part, size);
        original.fill(0, offset, offset + dds.length);
        assert(Buffer.from(buffer).equals(original));
        const first = send({ buffer, holes: part.holes });
        assert.equal(first.error, undefined);
        assert.equal(first.cacheStats.hit, false);
        assert.equal(first.cacheStats.sourceBytes, size);
        assert(first.cacheStats.bytes < MiB);
        assert.equal(first.images[0][3], null);
        assert(Buffer.from(first.images[1][3]).equals(png));
        first.images[1][3].fill(0);
        const hit = send({ probe: true });
        assert.equal(hit.cacheStats.hit, true);
        assert(Buffer.from(hit.images[1][3]).equals(png));
        assert(send({ probe: true, version: 'v2' }).miss);
        // Even identical zero bytes must never validate a partial entry.
        assert.equal(send({ buffer, version: null }).cacheStats.hit, false);
        assert(send({ buffer, holes: [[offset + 1, dds.length]] }).error);
        const type = THREE.FBXLoader.embeddedImageType;
        THREE.FBXLoader.embeddedImageType = () => 'image/dds';
        try { assert(send({ buffer, holes: part.holes }).error); }
        finally { THREE.FBXLoader.embeddedImageType = type; }
        assert(send({ probe: true }).miss);
        assert.equal(await readDdsPreview(file, size + 1), null);
        await assert.rejects(readDdsPreview(file, size, () => false), /cancelled/);
        original.writeUInt32LE(size + 1, 27);
        fs.writeFileSync(file, original);
        await assert.rejects(readDdsPreview(file, size), /bounds/);
    }
    for (const relative of ['图.png', '图.dds']) {
        if (relative.endsWith('dds')) dds.write('NOPE');
        const data = fixture(1, 2, { videos: [{ ...videos[0], relative }] });
        fs.writeFileSync(file, data);
        assert.equal(await readDdsPreview(file, data.length), null);
    }
    for (const size of [16 * MiB, 64 * MiB + 1, NaN]) assert.equal(await readDdsPreview(file, size), null);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'FBX 局部读取-'));
test(path.join(dir, '混合 贴图.fbx')).finally(() => fs.rmSync(dir, { recursive: true }))
    .then(() => console.log('Selective FBX 7400/7500 read, mixed images, bounds and version cache passed'));
