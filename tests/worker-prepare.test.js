const assert = require('node:assert/strict');
const fs = require('node:fs');
const { deflateSync } = require('node:zlib');
const THREE = { ...require('../libs/three.min.js') };
const fflate = require('../libs/fflate.min.js');
let inflates = 0;
const src = fs.readFileSync(require.resolve('../libs/FBXLoader.js'), 'utf8');
const { BinaryParser, BinaryReader, GeometryParser } = new Function('THREE', 'fflate',
    src.replace('THREE.FBXLoader = FBXLoader;',
        'Object.assign(THREE, { BinaryParser, BinaryReader, GeometryParser });') + '\nreturn THREE;'
)(THREE, { unzlibSync(...args) { ++inflates; return fflate.unzlibSync(...args); } });

// A single FBX leaf. Both the type of its parent and the exact leaf layout matter.
function leaf(name, parent, kind, { version = 7400, fast = true, compressed = true,
    tag = 'i', child = false, wrongLength = false } = {}) {
    const values = tag === 'd' ? Float64Array.of(1, 2, 3) :
        tag === 'f' ? Float32Array.of(1, 2, 3) : Int32Array.of(1, 2, 3);
    const bytes = Buffer.from(values.buffer);
    const data = compressed ? deflateSync(bytes) : bytes;
    const width = version >= 7500 ? 8 : 4;
    const header = 3 * width + 1;
    const pos = header + name.length;
    const b = Buffer.alloc(pos + 13 + data.length + (child ? header : 0));
    b.writeUInt32LE(b.length);
    b.writeUInt32LE(1, width);
    b.writeUInt32LE(13 + data.length, 2 * width);
    b[header - 1] = name.length;
    b.write(name, header);
    b.write(tag, pos);
    b.writeUInt32LE(values.length, pos + 1);
    b.writeUInt32LE(+compressed, pos + 5);
    b.writeUInt32LE(data.length + Number(wrongLength), pos + 9);
    data.copy(b, pos + 13);
    const parser = new BinaryParser();
    parser.fastPrepare = fast;
    const reader = new BinaryReader(Uint8Array.from(b).buffer);
    const node = parser.parseNode(reader, version, parent, kind);
    assert.equal(reader.getOffset(), b.length);
    return node;
}
for (const version of [7400, 7500]) {
    for (const [name, parent, kind, tag] of [
        ['Points', 'Geometry', 'Line', 'd'], ['PointsIndex', 'Geometry', 'Line', 'i'],
        ['Edges', 'Geometry', 'Mesh', 'i'], ['KeyAttrDataFloat', 'AnimationCurve', '', 'f'],
        ['KeyAttrFlags', 'AnimationCurve', '', 'i'], ['KeyAttrRefCount', 'AnimationCurve', '', 'i']
    ]) {
        const args = [name, parent, kind];
        inflates = 0;
        assert.equal(leaf(...args, { tag, version }), null);
        assert.equal(inflates, 0);
        assert.deepEqual(leaf(...args, { tag, version, fast: false }).propertyList[0], [1, 2, 3]);
        assert.equal(inflates, 1);
        assert.equal(leaf(...args, { tag, version, compressed: false }), null);
        assert(leaf(...args, { tag, version, child: true }));
        assert(leaf(...args, { tag, version, compressed: false, wrongLength: true }));
    }
    for (const [name, parent, kind] of [
        ['Points', 'Geometry', 'NurbsCurve'], ['Points', 'Geometry', 'Mesh'],
        ['Points', 'Model', 'Line'], ['KeyTime', 'AnimationCurve', ''],
        ['KeyValueFloat', 'AnimationCurve', ''], ['KeyAttrFlags', 'Other', '']
    ]) assert.deepEqual(leaf(name, parent, kind, { version }).propertyList[0], [1, 2, 3]);
}

const old = new GeometryParser(), next = new GeometryParser();
old.fastBinary = next.fastBinary = old.fastStatic = next.fastStatic = next.fastPrepare = true;
const layer = { MappingInformationType: 'ByVertice', ReferenceInformationType: 'Direct' };
const model = {
    Vertices: { a: [1 / 3, 2, -1, 1, -0, 2, -3, 5, 7, 1, 2, 4] },
    PolygonVertexIndex: { a: [0, 1, ~2, 0, 2, ~3, 2, 1, ~3] },
    LayerElementNormal: [{ ...layer, Normals: { a: [3, 4, 0, -1, 0, 0, 1, 2, 3, 0, 0, 0] } }],
    LayerElementUV: [{ ...layer, UV: { a: [1, 0, 0, 0, 1, 1, 1 / 3, 0.75] } }]
};
const transform = new THREE.Matrix4().makeRotationY(0.37).scale(new THREE.Vector3(-1.5, 0.75, 2));
transform.setPosition(0.25, -10, 3);
const info = next.parseGeoNode(model, null);
assert(next.controlPointBuffers(info, transform));
for (const change of [
    { color: {} }, { material: {} }, { normal: undefined }, { uv: [...info.uv, ...info.uv] },
    { normal: { ...info.normal, referenceType: 'IndexToDirect' } },
    { normal: { ...info.normal, buffer: [] } }, { uv: [{ ...info.uv[0], mappingType: 'ByPolygonVertex' }] },
    { vertexIndices: [0, 1, 2, ~3, 0, 2, ~3, 1, ~0] },
    { vertexIndices: [0, 1, ~4, 0, 2, ~3, 1, 2, ~3] }
]) assert.equal(next.controlPointBuffers({ ...info, ...change }, transform), undefined);
for (const matrix of [transform, new THREE.Matrix4(), new THREE.Matrix4().makeScale(0, 1, 2)]) {
    const reference = old.genGeometry(model, null, [], matrix);
    const optimized = next.genGeometry(model, null, [], matrix);
    for (const name of ['position', 'normal', 'uv']) {
        const a = reference.attributes[name], b = optimized.attributes[name];
        assert.equal(a.itemSize, b.itemSize);
        assert(Buffer.from(a.array.buffer).equals(Buffer.from(b.array.buffer)), name);
    }
}
console.log('Worker preparation passed: selective arrays, curve preservation, exact transformed triangles and fallback');
