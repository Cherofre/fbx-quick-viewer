const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const THREE = { ...require('../libs/three.min.js') };
const source = file => fs.readFileSync(require.resolve('../libs/' + file), 'utf8');
const run = (src, scope) => vm.runInNewContext(src, scope);
const context = { THREE, TextDecoder, console };
run(source('FBXLoader.js').replace('THREE.FBXLoader = FBXLoader;',
    `Object.assign(THREE, { FBXLoader, FBXTreeParser });
     THREE.buildIndex = (parser, skeletons) => {
         fbxTree = { Objects: { Model: {} } };
         parser.parseModels(skeletons);
         fbxTree = undefined;
     };`), context);
run(source('FBXPreviewLoader.js').replace('THREE.FBXPreviewLoader = FBXPreviewLoader;',
    'THREE.restore = restore;'), context);

// The same cluster can be referenced by several skeletons. A lookup must
// retain the old parent order, duplicates and the nested sub-bone chain.
function bind(indexed) {
    const parser = new THREE.FBXTreeParser();
    parser.fastTransfer = indexed;
    const skeleton = ids => ({
        bones: [], rawBones: ids.map(ID => ({ ID, transformLink: new THREE.Matrix4().makeTranslation(ID, 0, 0) }))
    });
    const skeletons = { 1: skeleton([1, 2]), 2: skeleton([2, 3, 2]) };
    if (indexed) {
        THREE.buildIndex(parser, skeletons);
        assert.equal(parser.boneIndex.get(2).length, 3);
    }
    const bone = parser.buildSkeleton({ parents: [{ ID: 2 }, { ID: 1 }, { ID: 7 }] }, skeletons, 8, '骨 骼');
    const chain = [];
    bone.traverse(b => chain.push(b));
    return [chain.map(b => [b.name, b.ID, b.matrixWorld.elements[12]]),
        Object.values(skeletons).map(s => Array.from(s.bones, b => chain.indexOf(b)))];
}
assert.deepEqual(bind(true), bind(false));

const bytes = Uint8Array.of(8, 9, 10);
const tracks = Array.from({ length: 40 }, (_, i) => {
    const t = Float32Array.of(0, 0.25, 1);
    const v = Float32Array.from({ length: 9 }, (_, j) => (10 * i + j) / 31);
    return new THREE.VectorKeyframeTrack('骨骼' + i + '.position', t, v,
        i % 2 ? THREE.InterpolateDiscrete : THREE.InterpolateLinear);
});
const matrix = new THREE.Matrix4().makeRotationY(0.28).elements;
let response, parses = 0;
const scope = {
    Map, ArrayBuffer, Uint8Array, Float32Array, console, importScripts() {},
    self: { postMessage(data, transfer) { response = structuredClone(data, { transfer }); } },
    THREE: { FBXLoader: class {
        prepare(buffer, views, animation, binary, transfer) {
            assert(transfer && views);
            parses++;
            return { tree: { Objects: {} }, geometries: new Map(), boneTransforms: new Map([[6, matrix]]),
                clips: [new THREE.AnimationClip('大', 1, tracks), new THREE.AnimationClip('小', 1, tracks.slice(1, 2))] };
        }
    } }
};
run(source('FBXParseCache.js') + '\n' + source('FBXWorker.js'), scope);
const send = payload => scope.self.onmessage({ data: { key: '中文.fbx', version: 'v1', ...payload } });
for (const mode of ['miss', 'version', 'bytes']) {
    send(mode === 'version' ? { probe: true } : { buffer: bytes.slice().buffer, fastTransfer: true });
    assert.equal(response.cacheStats.hit, mode !== 'miss');
    assert.equal(response.cacheStats.sampleBlocks, 1);
    assert.equal(response.cacheStats.localTransforms, 1);
    const scene = THREE.restore(response, null);
    assert.deepEqual(scene.boneTransforms.get(6), matrix);
    const restored = scene.clips[0].tracks;
    assert.equal(restored.length, tracks.length);
    for (let i = 0; i < tracks.length; i++) {
        const a = restored[i], b = tracks[i];
        assert.equal(a.getInterpolation(), b.getInterpolation());
        assert.equal(a.name, b.name);
        assert.deepEqual(a.times, b.times);
        assert.deepEqual(a.values, b.values);
        assert.equal(a.times.buffer, restored[0].values.buffer);
    }
    restored[0].times.fill(8);
    restored[0].values.fill(-1);
    scene.boneTransforms.get(6).fill(0);
    assert.deepEqual(restored[1].times, tracks[1].times);
    assert.deepEqual(scene.clips[1].tracks[0].values, tracks[1].values);
}
assert.equal(parses, 1);
send({ probe: true, version: 'v2' });
assert(response.miss);
console.log('FBX packed clips, shared bones, exact interpolation, cache isolation and version invalidation passed');
