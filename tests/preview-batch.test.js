const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const THREE = { ...require('../libs/three.min.js') };
vm.runInNewContext(fs.readFileSync(require.resolve('../libs/FBXPreviewBatch.js'), 'utf8'), { THREE, Float32Array });
const standard = new THREE.MeshStandardMaterial();
const group = new THREE.Group();
const geo = new Map();
for (let i = 0; i < 64; ++i) {
    const attrs = ['position', 'normal'].map(name => [name, {
        itemSize: 3, array: new Float32Array(9).fill(i)
    }]);
    geo.set(i, { attributes: attrs, groups: [], morphs: [] });
}
const transfer = [];
const packed = THREE.packPreviewAttributes(geo, transfer);
assert.equal(transfer.length, 2);
for (const g of geo.values()) {
    const geometry = new THREE.BufferGeometry();
    for (const [key, a] of g.attributes) geometry.setAttribute(key, new THREE.BufferAttribute(packed.get(a), 3));
    group.add(new THREE.Mesh(geometry, standard));
}
const build = () => THREE.createPreviewBatch(group, standard);
const batch = build();
assert(batch);
assert.deepEqual(batch.geometry.groups, [
    { start: 0, count: 96, materialIndex: 0 }, { start: 96, count: 96, materialIndex: 0 }
]);
const positions = batch.geometry.attributes.position;
assert.equal(positions.count, 192);
assert.equal(positions.getX(3), 1);
assert.equal(positions.getX(191), 63);
positions.setX(0, 42);
assert.equal(geo.get(0).attributes[0][1].array[0], 0, 'worker copy must stay independent');
assert.equal(group.children[1].geometry.attributes.position.getX(0), 1);

const mesh = group.children[0];
for (const [target,key,value] of [
    [mesh, 'isSkinnedMesh', true], [mesh, 'visible', false], [mesh, 'isInstancedMesh', true],
    [mesh.geometry, 'morphAttributes', { position: [] }], [mesh.geometry, 'index', {}],
    [mesh.geometry, 'groups', [{}]], [mesh.geometry.drawRange, 'count', 3],
    [standard, 'transparent', true], [standard, 'map', {}], [group, 'animations', [{}]],
    [mesh, 'material', new THREE.MeshBasicMaterial()], [mesh, 'children', [{}]]
]) {
    const original = target[key];
    target[key] = value;
    assert.equal(build(), null, key);
    target[key] = original;
}
group.children.reverse();
assert.equal(build(), null, 'out-of-order views');
group.children.reverse();
assert(build());
const last = geo.get(63);
last.attributes.pop();
assert.equal(THREE.packPreviewAttributes(geo, []), null);
geo.delete(63);
assert.equal(THREE.packPreviewAttributes(geo, []), null);
console.log('Static preview packing, isolation and unsupported mesh fallback passed');
