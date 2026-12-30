const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const THREE = require('../libs/three.min.js');
const fflate = require('../libs/fflate.min.js');
const fixture = require('./model-fixture');

// Exercise the shipped parser, including its bundled decompressor, without a DOM.
const scope = { THREE, fflate, TextDecoder, console };
const source = fs.readFileSync(require.resolve('../libs/FBXLoader.js'), 'utf8');
vm.runInNewContext(source.replace('THREE.FBXLoader = FBXLoader;',
    'Object.assign(globalThis, { BinaryParser, BinaryReader, GeometryParser, FBXLoader });'), scope);
const buffer = bytes => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
const parse = bytes => new scope.FBXLoader().parse(buffer(bytes), '');
const reader = new scope.BinaryReader(buffer(Buffer.from('模型\0abc尾')));
assert.equal(reader.getString(10), '模型');
assert.equal(reader.getString(3), '尾');
assert.throws(() => reader.getString(1));

// All compressed FBX array tags should match their uncompressed equivalents.
const parser = new scope.BinaryParser();
for (const [tag, values] of [
    ['b', Uint8Array.of(0, 1)], ['c', Uint8Array.of(1, 0)],
    ['d', Float64Array.of(0.125, -0.25)], ['f', Float32Array.of(-2, 3.5)],
    ['i', Int32Array.of(-1, 4)], ['l', BigInt64Array.of(-2n, 4294967300n)]
]) {
    const read = encoding => {
        const bytes = Buffer.from(values.buffer);
        const payload = encoding ? require('node:zlib').deflateSync(bytes) : bytes;
        const header = Buffer.alloc(13);
        header.write(tag);
        header.writeUInt32LE(values.length, 1);
        header.writeUInt32LE(encoding, 5);
        header.writeUInt32LE(payload.length, 9);
        return parser.parseProperty(new scope.BinaryReader(buffer(Buffer.concat([header, payload]))));
    };
    assert.deepEqual(read(1), read(0), tag);
}

const small = parse(fixture(2, 3));
assert.equal(small.children.length, 4);
const attrs = small.children[0].geometry.attributes;
assert.equal(attrs.position.count, 54);
assert.equal(attrs.normal.count, 54);
assert.deepEqual([...attrs.uv.array.slice(0, 6)], [0, 0, 0, Math.fround(1/3), Math.fround(1/3), 0]);
const positions = attrs.position.array.slice();
// A single position array exceeds the shared 256 KiB buffer.
const large = parse(fixture(1, 110));
assert.equal(large.children[0].geometry.attributes.position.count, 110 * 110 * 6);
assert.deepEqual(attrs.position.array, positions);

for (const delta of [-1, 1]) {
    const bytes = fixture(1, 3);
    const tag = bytes.indexOf('Verticesd');
    assert(tag >= 0);
    const length = tag + 'Verticesd'.length;
    bytes.writeUInt32LE(bytes.readUInt32LE(length) + delta, length);
    assert.throws(() => parse(bytes), /Invalid compressed array size/);
}

const geom = new scope.GeometryParser();
const vertexPositions = [0,0,0, 1,0,0, 1,1,0, 0,1,0];
const quad = geom.genBuffers({ vertexPositions, vertexIndices: [0,1,2,~3] });
assert.deepEqual([...quad.vertex], [0,0,0, 1,0,0, 1,1,0, 0,0,0, 1,1,0, 0,1,0]);
const info = {
    vertexPositions, vertexIndices: [0,1,~2, 0,2,~3],
    normal: { mappingType: 'ByPolygon', dataSize: 3, buffer: [1,0,0, 0,1,0] },
    uv: [
        { mappingType: 'ByPolygonVertex', referenceType: 'IndexToDirect', dataSize: 2,
          buffer: [0,0, 1,0, 1,1, 0,1], indices: [0,1,2, 0,2,3] },
        { mappingType: 'ByVertice', dataSize: 2, buffer: [0,0, 2,0, 2,2, 0,2] }
    ]
};
const fast = geom.genBuffers(info);
// Vertex color forces the original face builder for the same triangles.
const slow = geom.genBuffers({ ...info, color: { mappingType: 'ByVertice', dataSize: 4, buffer: Array(16).fill(.5) } });
assert.equal(slow.alphas.length, 18);
for (const key of ['vertex', 'normal']) assert.deepEqual([...fast[key]], [...slow[key]]);
for (let i = 0; i < 2; i++) assert.deepEqual([...fast.uvs[i]], [...slow.uvs[i]]);
console.log('FBX loader regression checks passed');
