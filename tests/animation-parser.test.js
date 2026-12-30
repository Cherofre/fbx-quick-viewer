const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { deflateSync } = require('node:zlib');
const fflate = require('../libs/fflate.min.js');
let inflates = 0;
const context = { THREE: require('../libs/three.min.js'), TextDecoder, console,
    fflate: { unzlibSync(...args) { inflates++; return fflate.unzlibSync(...args); } } };
const source = fs.readFileSync(require.resolve('../libs/FBXLoader.js'), 'utf8');
vm.runInNewContext(source.replace('THREE.FBXLoader = FBXLoader;',
    'Object.assign(globalThis, { BinaryParser, BinaryReader, AnimationParser });'), context);
const { BinaryParser, BinaryReader, AnimationParser } = context;

function packed(values, count = values.length) {
    const raw = Buffer.alloc(values.length * 8);
    values.forEach((v, i) => raw.writeBigInt64LE(BigInt(v), i * 8));
    const data = deflateSync(raw, { level: 0 });
    const head = Buffer.alloc(13);
    head.write('l');
    head.writeUInt32LE(count, 1);
    head.writeUInt32LE(1, 5);
    head.writeUInt32LE(data.length, 9);
    return Uint8Array.from(Buffer.concat([head, data])).buffer;
}
const prop = (parser, data, name = 'KeyTime') => parser.parseProperty(new BinaryReader(data), name);
const parser = new BinaryParser();
parser.fastAnimation = true;
const raw = packed([0, 1, 46186158000]);
const changed = packed([0, 2, 46186158000]);
assert.equal(changed.byteLength, raw.byteLength);
const ticks = prop(parser, raw);
assert.equal(prop(parser, raw.slice(0)), ticks);
assert.equal(inflates, 1);
assert.deepEqual([...prop(parser, changed)], [0, 2, 46186158000]);
assert.equal(inflates, 2);
prop(parser, changed, 'Other');
assert.equal(inflates, 3);
assert.throws(() => prop(parser, packed([0, 2, 46186158000], 4)), /Invalid compressed array size/);
const original = new BinaryParser();
assert.notEqual(prop(original, raw), prop(original, raw));
assert.deepEqual([...ticks], [0, 1, 46186158000]);

const before = new AnimationParser(false);
const after = new AnimationParser(true);
const axis = (times, values = times.map((_,i) => i * 8)) => ({ times, values });
const shared = [0, .5, 1, 2];
const tests = [
    { x: axis(shared), y: axis(shared), z: axis(shared) },
    { x: axis([0, 3]), y: axis([0, 3]), z: axis([0, 3]) },
    { z: axis([0]) }, { x: axis([-2, -1]), z: axis([-2, -1]) },
    { x: axis([0, 1]), y: axis([0, 2]) },
    { x: axis([0, 1, 1, 2]), z: axis([0, 1, 2]) },
    { y: axis([3, 1, 2, 1]) }, { x: axis([]), z: axis([2, 3]) },
    { x: axis(shared, [0, 360, -360, 720]), y: axis(shared), z: axis(shared) }
];
for (const [i, curves] of tests.entries()) {
    assert.equal(!!after.alignedValues(curves, [1,2,3]), i < 4 || i === 8);
    for (const rotation of [true, false]) {
        const build = p => rotation
            ? p.generateRotationTrack('骨骼', structuredClone(curves), [.01,.02,.03], [8,10,-25], [0,10,20], 'ZYX')
            : p.generateVectorTrack('骨骼', structuredClone(curves), [13,14,15], 'position');
        const a = build(before), b = build(after);
        assert.equal(a.name, b.name);
        assert.equal(a.getInterpolation(), b.getInterpolation());
        assert.deepEqual(a.times, b.times);
        assert.deepEqual(a.values, b.values);
    }
}
const rot = { x: axis(shared, [0, 360, -360, 720]), y: axis(shared) };
after.generateRotationTrack('骨骼', rot, [0,0,0], undefined, undefined, 'XYZ');
assert.notEqual(rot.x.times, shared);
assert.deepEqual(rot.y.times, [0,.5,1,2]);
console.log('FBX exact timeline reuse, aligned tracks, rotation interpolation and original fallback passed');
