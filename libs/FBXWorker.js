// Classic worker, loaded from the same packaged libs directory as the viewer.
importScripts('three.min.js', 'fflate.min.js', 'FBXLoader.js');

// Store one dense sample block per clip. Each response transfers a fresh
// copy, so edits in a preview never change a later cache hit.
function packClip(clip) {
    if (clip.tracks.length < 32) return clip;
    let count = 0;
    for (const t of clip.tracks) {
        if (!(t.times instanceof Float32Array && t.values instanceof Float32Array)) return clip;
        count += t.times.length + t.values.length;
    }
    if (count > 8 * 1024 * 1024) return clip;
    const samples = new Float32Array(count);
    let pos = 0;
    const tracks = clip.tracks.map(({ type, name, times, values, interpolation }) => {
        samples.set(times, pos);
        const start = pos;
        pos += times.length;
        const split = pos;
        samples.set(values, pos);
        pos += values.length;
        return { type, name, interpolation, start, split, end: pos };
    });
    return { ...clip, tracks, samples };
}

// Stage independent typed arrays on this thread. Transfer those copies instead
// of deserializing the entire vertex payload on the renderer's event loop.
function sendCached(value, hit, source, fastScene, preparation) {
    const transfer = [];
    const copy = a => {
        const data = a.slice();
        transfer.push(data.buffer);
        return data;
    };
    let packed;
    if (fastScene && !value.animations.length && value.geometries.size >= 64) {
        try {
            if (!THREE.packPreviewAttributes) importScripts('FBXPreviewBatch.js');
            packed = THREE.packPreviewAttributes(value.geometries, transfer);
        } catch (error) {
            transfer.length = 0;
            console.warn('Using individual FBX attributes', error);
        }
    }
    const attribute = a => ({ ...a, array: packed?.get(a) || copy(a.array) });
    const geometries = new Map();
    for (const [id, geo] of value.geometries) {
        geometries.set(id, geo && {
            ...geo,
            index: geo.index && attribute(geo.index),
            attributes: geo.attributes.map(([name, a]) => [name, attribute(a)]),
            morphs: geo.morphs.map(([name, list]) => [name, list.map(attribute)])
        });
    }
    const animations = value.animations.map(clip => clip.samples ? {
        ...clip, samples: copy(clip.samples)
    } : ({
        ...clip,
        tracks: clip.tracks.map(t => ({ ...t, times: copy(t.times), values: copy(t.values) }))
    }));
    // No input buffer in the renderer on a fast hit. Transfer only the
    // image slices that parseImage can use, never detach the cached input.
    const images = value.partialSize ? value.images.map(([id, offset, size, bytes]) =>
        [id, offset, size, bytes ? copy(bytes) : null]
    ) : source ? value.images.map(([id, offset, size]) => {
        const video = value.tree.Objects.Video[id];
        const bytes = THREE.FBXLoader.embeddedImageType(video)
            ? copy(new Uint8Array(source, offset, size)) : null;
        return [id, offset, size, bytes];
    }) : value.images;
    const cacheStats = { ...cache.stats(hit), skippedRead: !!(source || value.partialSize),
        sourceBytes: value.partialSize || source?.byteLength,
        sampleBlocks: animations.filter(clip => clip.samples).length,
        localTransforms: value.boneTransforms?.size || 0, ...preparation };
    self.postMessage({ ...value, geometries, animations, images, cacheStats }, transfer);
}

let cache;
self.onmessage = ({ data }) => {
    if (data.clearCache) {
        cache = undefined;
        return;
    }
    const key = data.key;
    if (data.probe) {
        try {
            const entry = cache?.lookup(key, data.version);
            if (entry) return sendCached(entry.value, true, entry.buffer, data.fastScene);
        } catch {
            cache = undefined;
        }
        return self.postMessage({ miss: true });
    }
    const buffer = data.buffer ?? data;
    if (key) {
        try {
            if (!cache) {
                if (typeof FBXParseCache === 'undefined') importScripts('FBXParseCache.js');
                cache = new FBXParseCache();
            }
            const hit = !data.holes && cache.get(key, buffer, data.version);
            if (hit) {
                sendCached(hit, true, data.owned ? buffer : null, data.fastScene, { skippedRead: false });
                return;
            }
        } catch (error) {
            cache = undefined;
            console.warn('FBX cache unavailable, parsing normally', error);
        }
    }
    try {
        const start = self.performance?.now();
        const fastPrepare = !!data.fastPrepare;
        const fastStatic = !!data.fastStatic;
        const fastTransfer = !!(key && data.fastTransfer);
        const fastBinary = !!data.fastBinary;
        const fastAnimation = !!data.fastAnimation;
        const { tree, geometries, clips, boneTransforms } = new THREE.FBXLoader().prepare(buffer, !!key, fastAnimation, fastBinary, fastTransfer, fastStatic, fastPrepare);
        // Independently check every gap against what FBXLoader actually
        // parsed. Never hide images if support for embedded DDS is added.
        if (data.holes) {
            if (!key || !data.version || !data.owned || !data.holes.length) throw Error('Invalid preview input');
            const videos = Object.values(tree.Objects.Video || {});
            for (const [offset, length] of data.holes) {
                const match = videos.some(video => video.Content instanceof Uint8Array &&
                    video.Content.buffer === buffer && video.Content.byteOffset === offset &&
                    video.Content.byteLength === length && /\.dds$/i.test(video.RelativeFilename || video.Filename) &&
                    !THREE.FBXLoader.embeddedImageType(video));
                if (!match) throw Error('Unverified embedded image range');
            }
        }
        const preparation = { owned: !!data.owned, skippedRead: false, fastPrepare, fastStatic, fastTransfer, fastBinary, fastAnimation, prepareMs: self.performance?.now() - start };
        const transfer = new Set();
        function attribute({ name, array, itemSize, normalized }) {
            transfer.add(array.buffer);
            return { name, array, itemSize, normalized };
        }
        for (const [id, geo] of geometries) {
            if (!geo) continue;
            const attributes = Object.entries(geo.attributes).map(([key, a]) => [key, attribute(a)]);
            const morphs = Object.entries(geo.morphAttributes).map(([key, list]) => [key, list.map(attribute)]);
            geometries.set(id, { name: geo.name, attributes, morphs, groups: geo.groups,
                relative: geo.morphTargetsRelative, index: geo.index && attribute(geo.index),
                skin: geo.FBX_Deformer?.ID });
        }
        const animations = clips.map(clip => ({
            name: clip.name, duration: clip.duration, blendMode: clip.blendMode,
            tracks: clip.tracks.map(track => {
                transfer.add(track.times.buffer);
                transfer.add(track.values.buffer);
                return { type: track.ValueTypeName, name: track.name, times: track.times,
                    values: track.values, interpolation: track.getInterpolation() };
            })
        }));
        // The renderer still has the identical input. Send offsets, not another
        // full copy of embedded images, and keep only the source bytes in cache.
        const images = [];
        for (const [id, video] of Object.entries(tree.Objects.Video || {})) {
            if (video.Content instanceof Uint8Array && video.Content.buffer === buffer) {
                images.push([id, video.Content.byteOffset, video.Content.byteLength]);
                delete video.Content;
            }
            if (video.Content instanceof ArrayBuffer) transfer.add(video.Content);
        }
        const result = { tree, geometries, animations, images, boneTransforms };
        if (data.holes) {
            // A version-only hit needs image bytes only for supported formats.
            // Do not retain the input or its zero-filled gaps for byte checks.
            result.partialSize = buffer.byteLength;
            for (const image of images) {
                const [id, offset, size] = image;
                image.push(THREE.FBXLoader.embeddedImageType(tree.Objects.Video[id])
                    ? new Uint8Array(buffer, offset, size).slice() : null);
            }
        }
        if (key && cache) {
            try {
                const entry = fastTransfer && animations.length
                    ? { ...result, animations: animations.map(packClip) } : result;
                if (cache.put(key, data.holes ? null : buffer, entry, data.version)) {
                    sendCached(entry, false, data.owned ? buffer : null, data.fastScene, preparation);
                    return;
                }
            } catch (error) {
                cache = undefined;
                console.warn('FBX cache skipped', error);
            }
        }
        if (data.holes) throw Error('Partial preview requires the versioned cache');
        // No cache admission: return ownership, including embedded image offsets.
        if (data.owned) {
            result.input = buffer;
            transfer.add(buffer);
        }
        self.postMessage({ ...result, cacheStats: key && cache?.stats(false) }, [...transfer]);
    } catch (error) {
        if (key) cache?.remove(key);
        self.postMessage({ error: String(error) });
    }
};
