// A draw-only representation of flat static meshes in the standard viewer.
// No live scene, material or GPU buffer is cached across model changes.
(function () {
    const maxBytes = 24 * 1024 * 1024;
    const minMeshes = 64;
    const keys = ['position', 'normal'];

    // Worker side: lay out the usual detached copies in two buffers. Each
    // original attribute still receives a distinct, non-overlapping view.
    THREE.packPreviewAttributes = function(geometries, transfer) {
        if (geometries.size < minMeshes) return null;
        const columns = new Map(keys.map(key => [key, []]));
        let length = 0;
        for (const geo of geometries.values()) {
            if (!geo || geo.skin != null || geo.index || geo.morphs.length || geo.groups.length) return null;
            let size;
            for (const [name, a] of geo.attributes) {
                if (!columns.has(name)) continue;
                if (!(a.array instanceof Float32Array) || a.itemSize !== 3 || a.normalized ||
                    (size !== undefined && a.array.length !== size)) return null;
                size = a.array.length;
                columns.get(name).push(a);
            }
            if (!size || size % 9) return null;
            length += size;
            if (length * 2 * Float32Array.BYTES_PER_ELEMENT > maxBytes) return null;
        }
        for (const column of columns.values()) if (column.length !== geometries.size) return null;
        const views = new Map();
        for (const column of columns.values()) {
            const array = new Float32Array(length);
            let offset = 0;
            for (const attr of column) {
                array.set(attr.array, offset);
                const end = offset + attr.array.length;
                views.set(attr, array.subarray(offset, end));
                offset = end;
            }
            transfer.push(array.buffer);
        }
        return views;
    };

    function compatible(attribute) {
        return attribute?.isBufferAttribute && attribute.itemSize === 3 &&
            !attribute.normalized && attribute.array instanceof Float32Array;
    }

    THREE.createPreviewBatch = function(model, standard) {
        const meshes = model.children;
        if (!model.isGroup || meshes.length < minMeshes || model.animations?.length ||
            standard.transparent || standard.map || standard.vertexColors || standard.wireframe) return null;
        const transform = meshes[0].matrix;
        let count = 0;
        for (const mesh of meshes) {
            if (!mesh.isMesh || mesh.isSkinnedMesh || mesh.isInstancedMesh || mesh.children.length ||
                !mesh.visible || mesh.material !== standard || mesh.renderOrder !== 0 ||
                mesh.layers.mask !== 1 || !mesh.matrix.equals(transform)) return null;
            const g = mesh.geometry;
            if (g.index || g.groups.length || g.drawRange.start || g.drawRange.count !== Infinity ||
                Object.keys(g.morphAttributes).length) return null;
            const { position, normal } = g.attributes;
            if (!compatible(position) || !compatible(normal) || !position.count ||
                position.count % 3 || normal.count !== position.count) return null;
            count += position.count;
            if (count * 2 * 3 * Float32Array.BYTES_PER_ELEMENT > maxBytes) return null;
        }

        const geometry = new THREE.BufferGeometry();
        for (const key of keys) {
            const buffer = meshes[0].geometry.attributes[key].array.buffer;
            if (buffer.byteLength !== count * 3 * Float32Array.BYTES_PER_ELEMENT) return null;
            let offset = 0;
            for (const mesh of meshes) {
                const source = mesh.geometry.attributes[key].array;
                if (source.buffer !== buffer || source.byteOffset !== offset) return null;
                offset += source.byteLength;
            }
            geometry.setAttribute(key, new THREE.BufferAttribute(new Float32Array(buffer), 3));
        }
        // Keep triangle order at mesh boundaries and avoid a single giant
        // primitive stream. Groups share both vertex buffers and material.
        const meshesPerDraw = 32;
        let start = 0, end = 0;
        for (let i = 0; i < meshes.length; ++i) {
            end += meshes[i].geometry.attributes.position.count;
            if ((i + 1) % meshesPerDraw === 0 || i === meshes.length - 1) {
                geometry.addGroup(start, end - start, 0);
                start = end;
            }
        }
        const batch = new THREE.Mesh(geometry, [standard]);
        batch.matrixAutoUpdate = false;
        batch.frustumCulled = false;
        return batch;
    };
})();
