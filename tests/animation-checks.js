// Renderer-only validation, outside the timed selections. Compare both the
// skeleton driving the mesh and the actual framebuffer at fixed clip times.
module.exports = async function sampleClips() {
    const root = currentModel;
    const bones = [], skins = [];
    root.traverse(node => {
        if (node.isBone) bones.push(node);
        if (node.isSkinnedMesh) skins.push(node);
    });
    const layout = bones.map(bone => [bone.ID, bone.name, bone.parent?.ID]);
    const bind = skins.map(mesh => mesh.skeleton.bones.map(bone => bones.indexOf(bone)));
    const clips = [];
    if (!root.animations?.length) return { layout, bind, clips };
    const gl = renderer.getContext();
    const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
    const hash = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)));
    // The normal viewer overrides FBX materials. For animated readbacks
    // enable GPU skinning explicitly, without changing the live material.
    const originals = skins.map(mesh => mesh.material);
    const animated = matStandard.clone();
    animated.skinning = true;
    for (const mesh of skins) mesh.material = animated;
    try {
        for (const clip of root.animations) {
            const mixer = new THREE.AnimationMixer(root);
            const action = mixer.clipAction(clip);
            action.setLoop(THREE.LoopOnce, 1);
            action.clampWhenFinished = true;
            action.play();
            const samples = [];
            try {
                for (const fraction of [0, .25, .5, .75, 1]) {
                    mixer.setTime(clip.duration * fraction);
                    root.updateMatrixWorld(true);
                    const pose = [];
                    for (const bone of bones) pose.push(...bone.matrixWorld.elements);
                    for (const mesh of skins) {
                        mesh.skeleton.update();
                        for (const value of mesh.skeleton.boneMatrices) pose.push(value);
                    }
                    if (!pose.every(Number.isFinite)) throw Error('Non-finite bone transform');
                    renderFrame();
                    gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
                    if (gl.getError() !== gl.NO_ERROR) throw Error('Animation readback failed');
                    samples.push([await hash(new Float64Array(pose)), await hash(pixels)]);
                }
            } finally {
                mixer.stopAllAction();
                mixer.uncacheRoot(root);
                root.updateMatrixWorld(true);
            }
            clips.push({ name: clip.name, duration: clip.duration, blendMode: clip.blendMode,
                tracks: clip.tracks.map(t => [t.ValueTypeName, t.getInterpolation(), t.times.length]), samples });
        }
    } finally {
        skins.forEach((mesh, i) => { mesh.material = originals[i]; });
        animated.dispose();
    }
    return { layout, bind, clips };
};
