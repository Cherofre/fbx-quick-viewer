// Executed entirely in the disposable Electron window, with a real 8x8 FBX.
module.exports = function checkScene() {
    const model = currentModel;
    const mesh = model.children[0];
    function check(condition, label) {
        if (!condition) throw Error('Preview batch: ' + label);
    }
    check(model.children.length === 64 && model.visible, 'original hierarchy');
    if (!loader.fastScene) {
        renderFrame();
        check(!previewBatch && renderer.info.render.calls === 65, 'disabled mode');
        return 'disabled, individual meshes';
    }
    const gl = renderer.getContext();
    function pixels() {
        const out = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
        gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, out);
        check(gl.getError() === gl.NO_ERROR, 'readback');
        return out;
    }
    function compare() {
        check(previewBatch && previewBatch.geometry.attributes.position.array.buffer ===
            mesh.geometry.attributes.position.array.buffer, 'packed positions');
        renderFrame();
        check(renderer.info.render.calls === 3 && model.visible && !previewBatch.parent, 'batched calls and restored graph');
        const actual = pixels();
        renderer.render(scene, camera);
        const expected = pixels();
        check(renderer.info.render.calls === 65 && expected.every((v,i) => v === actual[i]), 'identical framebuffer');
    }
    compare();
    toggleOriginMode();
    compare();
    toggleDoubleSided();
    compare();
    toggleDoubleSided();
    toggleOriginMode();

    let disposed = 0;
    previewBatch.geometry.addEventListener('dispose', () => disposed++);
    toggleF3Mode();
    renderFrame();
    check(!previewBatch && disposed === 1 && mesh.material === matWire, 'F3 and cleanup');
    toggleF4Mode();
    renderFrame();
    check(!previewBatch && mesh.getObjectByName('__wireframe_overlay__'), 'F4');
    toggleF4Mode();
    toggleNormals();
    renderFrame();
    check(normalsHelpers.length === 64, 'normal helpers');
    toggleNormals();
    for (const type of ['uv', 'vertexColor', 'vertexAlpha']) {
        setBaseMaterial(type);
        renderFrame();
        check(!previewBatch && mesh.material === (type === 'uv' ? matUV : matVertexColor), type);
    }
    setBaseMaterial('standard');
    compare();

    // Simulate an incompatible transform and a failure on the batched draw.
    mesh.position.x++;
    mesh.updateMatrix();
    updateMaterialState();
    check(!previewBatch, 'mixed transforms');
    mesh.position.x--;
    mesh.updateMatrix();
    updateMaterialState();
    const draw = renderer.render;
    let attempts = 0;
    renderer.render = function(...args) {
        if (++attempts === 1) throw Error('injected draw failure');
        return draw.apply(this, args);
    };
    try { renderFrame(); } finally { renderer.render = draw; }
    check(attempts === 2 && !previewBatch && model.visible && renderer.info.render.calls === 65, 'draw recovery');
    updateMaterialState();
    compare();
    mesh.geometry.attributes.position.array.fill(0);
    return 'full pixels, transforms, sides, F3/F4, normals, UV, colors, cleanup and draw recovery';
};
