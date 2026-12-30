const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require.resolve('../libs/FBXLoader.js'), 'utf8');
const warnings = [];
const context = { THREE: require('../libs/three.min.js'), TextDecoder,
    console: { warn: message => warnings.push(message) } };
vm.runInNewContext(source.replace('THREE.FBXLoader = FBXLoader;',
    'Object.assign(globalThis, { BinaryReader, GeometryParser });'), context);
const { BinaryReader, GeometryParser } = context;

// Same length, first, middle and last bytes, different contents.
const words = ['abXdef', 'acXdef', 'acXdef', '骨骼.左手', '骨骼.左手',
    '', 'a\0xyz', 'a\0xyz', '\uFEFF名称', 'P', 'P', '材质'.repeat(30)];
const bytes = Uint8Array.from(Buffer.from(words.join('')));
const reader = new BinaryReader(bytes.buffer);
reader.bytes = bytes;
reader.strings = new Array(2048);
for (const word of words) {
    assert.equal(reader.getString(Buffer.byteLength(word)), word.split('\0')[0].replace(/^\uFEFF/, ''));
}
assert.throws(() => reader.getString(1), { name: 'RangeError' });
assert.equal(reader.getOffset(), bytes.length);

for (const type of ['Int32', 'Float32', 'Float64']) {
    const width = type === 'Float64' ? 8 : 4;
    for (const little of [true, false]) {
        const data = new DataView(new ArrayBuffer(1 + 300 * width));
        for (let i = 0; i < 300; ++i) data['set' + type](1 + i * width, (i - 150) * Math.PI, little);
        const read = fast => {
            const r = new BinaryReader(data.buffer, little);
            r.fastBinary = fast;
            r.skip(1);
            const values = r['get' + type + 'Array'](300);
            assert.equal(r.getOffset(), data.byteLength);
            assert.throws(() => r['get' + type + 'Array'](0xffffffff), { name: 'RangeError' });
            return values;
        };
        assert.deepEqual(read(true), read(false));
    }
}

const layer = (dataSize, mappingType, indexed = false) => ({
    dataSize, mappingType, referenceType: indexed ? 'IndexToDirect' : 'Direct',
    indices: Array.from({ length: 12 }, (_, i) => 11 - i),
    buffer: Array.from({ length: dataSize * 12 }, (_, i) => i / 31)
});
const weights = (...items) => items.map((weight, id) => ({ weight, id }));
const info = {
    skeleton: {}, material: { mappingType: 'AllSame' },
    vertexPositions: Array.from({ length: 15 }, (_, i) => i / 7),
    vertexIndices: [0, 1, 2, ~3, 4, 1, ~0, 0, 2, 4, 1, ~3],
    color: layer(4, 'ByPolygonVertex', true), normal: layer(3, 'ByPolygon'),
    uv: [layer(2, 'ByPolygonVertex'), layer(2, 'ByVertice', true)],
    weightTable: {
        0: weights(0.2, 0.2, 0.2, 0.2, 0.20000000001, 0.2),
        1: weights(0, 0.8, 0.2), 2: weights(0.1, 0.4, 0.2, 0.3),
        3: weights(0, 0.3, 0.1, 0.6, 0.1)
    }
};
const old = new GeometryParser(), fast = new GeometryParser();
fast.fastBinary = true;
function compare(input, direct) {
    warnings.length = 0;
    const ref = old.genBuffers(input);
    const actual = fast.genBuffers(input);
    assert.equal(ArrayBuffer.isView(actual.vertex), direct);
    for (const key of Object.keys(ref)) {
        const convert = array => key === 'uvs' ? Array.from(array, uv => Float32Array.from(uv)) :
            key === 'weightsIndices' ? Uint16Array.from(array) : Float32Array.from(array);
        assert.deepEqual(convert(actual[key]), convert(ref[key]), key);
    }
    assert.equal(warnings.length, 2);
    assert.equal(warnings[0], warnings[1]);
}
compare(info, true);
compare({ ...info, color: layer(3, 'ByVertice'), normal: layer(3, 'ByPolygonVertex', true) }, true);
compare({ ...info, normal: null, color: null, uv: null }, true);
compare({ ...info, material: layer(1, 'ByPolygon') }, false);
compare({ ...info, vertexIndices: [0, 1, ~2, 1, 2] }, false);
compare({ ...info, vertexIndices: [0, ~1] }, false);
compare({ ...info, vertexIndices: [0, 1, ~9] }, false);
console.log('FBX binary decoding, skin fan attributes and fallback passed');
