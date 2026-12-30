const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { deflateSync } = require('node:zlib');
const fflate = require('../libs/fflate.min.js');
let inflates = 0;
const context = { THREE: require('../libs/three.min.js'), TextDecoder, console,
    fflate: { unzlibSync(...args) { ++inflates; return fflate.unzlibSync(...args); } } };
const source = fs.readFileSync(require.resolve('../libs/FBXLoader.js'), 'utf8');
vm.runInNewContext(source.replace('THREE.FBXLoader = FBXLoader;',
    'Object.assign(globalThis, { GeometryParser, BinaryParser, BinaryReader });'), context);
const { GeometryParser, BinaryParser, BinaryReader } = context;

function payload(type, values, count = values.length) {
    const raw = Buffer.from(values.buffer);
    const data = deflateSync(raw, { level: 0 });
    const head = Buffer.alloc(13);
    head.write(type);
    head.writeUInt32LE(count, 1);
    head.writeUInt32LE(1, 5);
    head.writeUInt32LE(data.length, 9);
    return Uint8Array.from(Buffer.concat([head, data])).buffer;
}
const parser = new BinaryParser();
parser.fastStatic = true;
parser.geometryArrays = new Map();
const decode = (data, name = 'PolygonVertexIndex') => {
    const reader = new BinaryReader(data);
    const result = parser.parseProperty(reader, name);
    assert.equal(reader.getOffset(), data.byteLength);
    return result;
};
const indices = payload('i', Int32Array.of(0, 1, ~2));
const changed = payload('i', Int32Array.of(1, 0, ~2));
const uv = payload('d', Float64Array.of(0.3, 0.7));
assert.equal(indices.byteLength, changed.byteLength);
const first = decode(indices);
decode(uv, 'UV');
const other = decode(indices.slice(0));
assert.notEqual(first, other);
other[0] = 99;
assert.deepEqual([...decode(indices)], [0, 1, ~2]);
assert.deepEqual([...decode(uv, 'UV')], [0.3, 0.7]);
assert.equal(inflates, 2);
assert.deepEqual([...decode(changed)], [1, 0, ~2]);
assert.equal(inflates, 3);
decode(changed, 'Other');
assert.equal(inflates, 4);
assert.throws(() => decode(payload('i', Int32Array.of(1, 0, ~2), 4)), /Invalid compressed array size/);
const fixture = Uint8Array.from(require('./model-fixture')(2, 3)).buffer;
const parse = () => { inflates = 0; parser.parse(fixture); return inflates; };
assert.equal(parse(), 10);
assert.equal(parse(), 10, 'reuse is scoped to one file');
parser.fastStatic = false;
assert.equal(parse(), 16);

const old = new GeometryParser(), fast = new GeometryParser();
fast.fastStatic = true;
const layer = (dataSize, mappingType, indexed = false) => ({
    dataSize, mappingType, referenceType: indexed ? 'IndexToDirect' : 'Direct',
    indices: Array.from({ length: 12 }, (_, i) => 11 - i),
    buffer: Array.from({ length: dataSize * 12 }, (_, i) => i / 17)
});
const geo = { vertexPositions: Array.from({ length: 15 }, (_, i) => i / 7),
    vertexIndices: [0, 1, 2, ~3, 4, 1, ~0, 0, 2, 4, 1, ~3],
    color: layer(4, 'ByPolygonVertex', true), normal: layer(3, 'ByPolygonVertex', true),
    uv: [layer(2, 'ByPolygonVertex', true), layer(2, 'ByVertice')] };
function check(input, direct) {
    const ref = old.genBuffers(input), next = fast.genBuffers(input);
    assert.equal(ArrayBuffer.isView(next.vertex), direct);
    for (const key of ['vertex','normal','colors','alphas','materialIndex']) {
        assert.deepEqual(Float32Array.from(next[key] || []), Float32Array.from(ref[key] || []), key);
    }
    const uvs = value => Array.from(value.uvs, a => Float32Array.from(a));
    assert.deepEqual(uvs(next), uvs(ref));
}
check(geo, true);
check({ ...geo, color: null }, true);
check({ ...geo, color: null, vertexIndices: [0, 1, ~2, 1, 3, ~4],
    normal: layer(3, 'ByVertice'), uv: [layer(2, 'ByVertice')] }, true);
check({ ...geo, material: layer(1, 'ByPolygon') }, false);
check({ ...geo, color: layer(3, 'ByVertice') }, false);
check({ ...geo, vertexIndices: [0, 1, 2] }, false);
check({ ...geo, vertexIndices: [0, 1, ~8] }, false);
console.log('Static FBX polygons, RGBA, direct and indexed layers, exact array reuse and fallback passed');
