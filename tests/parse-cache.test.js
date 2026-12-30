const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = name => fs.readFileSync(require.resolve('../libs/' + name), 'utf8');
const Cache = vm.runInThisContext('(() => {' + source('FBXParseCache.js') + ';return FBXParseCache})()');
const input = Uint8Array.of(1, 2, 3, 4, 5, 6, 7).buffer;
const data = new Float32Array(1024);
const value = { attrs: [data, data.subarray(1)], tree: new Map([[1, '共享']]) };
const size = new Cache().sizeOf('a', input, value);
assert(size > data.byteLength && size < data.byteLength * 2, 'backing buffer charged once');
const cache = new Cache(size * 2, size, 8);
for (const key of ['a', 'b']) assert(cache.put(key, input, value));
assert.equal(cache.bytes, size * 2);
assert.equal(cache.get('a', input.slice(0)), value);
cache.put('c', input, value);
assert(!cache.get('b', input), 'least recently used entry evicted by byte budget');
assert(!cache.put('d', input, new Uint8Array(size)), 'oversized entry bypassed');
assert.equal(cache.bytes, size * 2);
assert.equal(cache.get('c', input), value);
for (let i = 0; i < input.byteLength; i++) {
    cache.put('a', input, value);
    const modified = input.slice(0);
    new Uint8Array(modified)[i] ^= 1;
    assert.equal(cache.get('a', modified), undefined);
    assert.equal(cache.bytes, size);
}
assert.equal(cache.get('c', new ArrayBuffer(8)), undefined);
assert.equal(cache.bytes, 0);

// Exercise the actual message boundary, including transfer detachment and
// embedded image offsets, without relying on external assets.
let parses = 0, response;
const scope = {
    ArrayBuffer, Uint8Array, Map, console: { warn() {} }, importScripts() {},
    self: { postMessage(message, transfer) { response = structuredClone(message, { transfer }); } },
    THREE: { FBXLoader: class {
        static embeddedImageType(video) { return video.Filename === 'a.png' ? 'image/png' : undefined; }
        prepare(buffer) {
            parses++;
            const attr = { array: Float32Array.of(1,2,3), itemSize: 3 };
            return { tree: { Objects: { Video: {
                1: { Filename: 'a.png', Content: new Uint8Array(buffer, 2, 3) },
                2: { Filename: 'b.dds', Content: new Uint8Array(buffer, 0, 2) }
            } } },
                geometries: new Map([[0, { attributes: { position: attr }, morphAttributes: { position: [attr] } }]]),
                clips: [{ tracks: [{ times: Float32Array.of(0), values: Float32Array.of(7), getInterpolation() {} }] }] };
        }
    }}
};
vm.runInNewContext(source('FBXParseCache.js') + '\n' + source('FBXWorker.js'), scope);
const send = () => scope.self.onmessage({ data: { buffer: input.slice(0), key: 'file' } });
send();
assert.equal(response.cacheStats.hit, false);
assert.deepEqual(response.images, [['1', 2, 3], ['2', 0, 2]]);
response.geometries.get(0).attributes[0][1].array.fill(0);
response.animations[0].tracks[0].values[0] = -1;
send();
assert.equal(response.cacheStats.hit, true);
assert.equal(parses, 1);
assert.equal(response.geometries.get(0).attributes[0][1].array[0], 1);
assert.equal(response.animations[0].tracks[0].values[0], 7);
const probe = version => scope.self.onmessage({ data: { probe: true, key: 'file', version } });
probe(undefined);
assert(response.miss);
scope.self.onmessage({ data: { buffer: input.slice(0), key: 'file', version: 'v1' } });
probe('v2');
assert(response.miss);
probe('v1');
assert(response.cacheStats.skippedRead);
assert.deepEqual(response.images[0][3], Uint8Array.of(3, 4, 5));
assert.equal(response.images[1][3], null);
response.images[0][3].fill(0);
probe('v1');
assert.deepEqual(response.images[0][3], Uint8Array.of(3, 4, 5));
assert.equal(parses, 1);
scope.self.onmessage({ data: { clearCache: true } });
probe('v1');
assert(response.miss);
send();
assert.equal(parses, 2);
scope.self.onmessage({ data: { buffer: input.slice(0), key: 'owned', owned: true, version: 'fresh' } });
assert.equal(response.cacheStats.skippedRead, false);
assert.equal(response.cacheStats.owned, true);
assert.deepEqual(response.images[0][3], Uint8Array.of(3, 4, 5));
assert.equal(response.images[1][3], null);
response.images[0][3].fill(0);
scope.self.onmessage({ data: { buffer: input.slice(0), key: 'owned', owned: true } });
assert.equal(response.cacheStats.hit, true);
assert.equal(response.cacheStats.skippedRead, false);
assert.deepEqual(response.images[0][3], Uint8Array.of(3, 4, 5));
vm.runInNewContext('cache.put = () => { throw Error("injected cache failure") }', scope);
scope.self.onmessage({ data: { buffer: input.slice(0), key: 'other', owned: true } });
assert(response.geometries && !response.error);
assert.deepEqual(new Uint8Array(response.input), new Uint8Array(input));
console.log('FBX cache byte limit, LRU, exact bytes, transfer isolation and failure recovery passed');
