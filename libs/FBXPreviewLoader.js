// Only the main preview uses this loader. Thumbnail and UV jobs keep their
// independent synchronous loaders, and never share a worker or scene state.
(function () {
    const tracks = { vector: THREE.VectorKeyframeTrack, quaternion: THREE.QuaternionKeyframeTrack,
        number: THREE.NumberKeyframeTrack };

    function attribute(a) {
        const attr = new THREE.BufferAttribute(a.array, a.itemSize, a.normalized);
        attr.name = a.name;
        return attr;
    }

    function restore({ tree, geometries, animations, images, boneTransforms }, buffer) {
        for (const [id, offset, size, bytes] of images) {
            if (bytes !== null) tree.Objects.Video[id].Content = bytes || new Uint8Array(buffer, offset, size);
        }
        for (const [id, data] of geometries) {
            if (!data) continue;
            const geo = new THREE.BufferGeometry();
            geo.name = data.name;
            if (data.index) geo.setIndex(attribute(data.index));
            for (const [key, a] of data.attributes) geo.setAttribute(key, attribute(a));
            for (const [key, list] of data.morphs) geo.morphAttributes[key] = list.map(attribute);
            geo.morphTargetsRelative = data.relative;
            geo.groups = data.groups;
            if (data.skin) geo.FBX_Deformer = data.skin;
            geometries.set(id, geo);
        }
        const clips = animations.map(clip => new THREE.AnimationClip(clip.name, clip.duration,
            clip.tracks.map(t => {
                const times = clip.samples ? clip.samples.subarray(t.start, t.split) : t.times;
                const values = clip.samples ? clip.samples.subarray(t.split, t.end) : t.values;
                return new tracks[t.type](t.name, times, values, t.interpolation);
            }), clip.blendMode));
        return { tree, geometries, clips, boneTransforms };
    }

    // Recreate the original offsets, without providing a modified file to
    // synchronous readers. The worker verifies all gaps before admitting it.
    function expandPreview({ size, holes, bytes }, expected) {
        if (size !== expected || size > 64 * 1024 * 1024 || !holes.length || holes.length > 64) {
            throw Error('Invalid preview layout');
        }
        const source = new Uint8Array(bytes);
        const result = new Uint8Array(size);
        let from = 0, to = 0;
        for (const [offset, length] of [...holes, [size, 0]]) {
            const count = offset - to;
            if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(length) ||
                length < 0 || from + count > source.length) throw Error('Invalid preview range');
            result.set(source.subarray(from, from + count), to);
            from += count;
            to = offset + length;
        }
        if (from !== source.length) throw Error('Unexpected preview length');
        return result.buffer;
    }

    // Reuse in-flight work only for identical bytes. Limit comparison time
    // on the UI thread, especially for files containing large embedded images.
    function sameInput(a, b) {
        if (a === b) return true;
        if (a.byteLength !== b.byteLength || a.byteLength > 16 * 1024 * 1024) return false;
        const count = Math.floor(a.byteLength / 4);
        const x = new Uint32Array(a, 0, count), y = new Uint32Array(b, 0, count);
        for (let i = 0; i < count; ++i) if (x[i] !== y[i]) return false;
        const tail = new Uint8Array(b, count * 4);
        return new Uint8Array(a, count * 4).every((v, i) => v === tail[i]);
    }

    class Parser {
        constructor() {
            this.worker = new Worker('libs/FBXWorker.js');
            this.worker.onmessage = ({ data }) => this.finish(data.error ? Error(data.error) : null, data);
            this.worker.onmessageerror = () => this.stop(Error('FBX worker message error'));
            this.worker.onerror = event => {
                event.preventDefault();
                this.stop(Error(event.message || 'FBX worker unavailable'));
            };
            this.idle();
        }

        idle() {
            this.timer = setTimeout(() => this.stop(), 60000);
        }

        finish(error, data) {
            if (data?.cacheStats) this.hasCache = data.cacheStats.entries > 0;
            const job = this.job;
            this.job = null;
            clearTimeout(this.timer);
            if (this.worker) this.idle();
            if (error) job?.reject(error);
            else job?.resolve(data);
        }

        stop(error) {
            this.worker?.terminate();
            this.worker = null;
            this.finish(error);
        }

        parse(buffer, key, version, fastScene, fastAnimation, fastBinary, fastTransfer, fastStatic, owned = false, holes, fastPrepare) {
            clearTimeout(this.timer);
            return new Promise((resolve, reject) => {
                const reuse = !!this.job;
                this.job?.resolve();
                this.job = { buffer, size: buffer?.byteLength, resolve, reject };
                this.timer = setTimeout(() => this.stop(Error('FBX worker timeout')), 60000);
                if (reuse) return; // identical in-flight input, new subscriber
                // Only the versioned, uniquely requested main preview can
                // relinquish its bytes. UV and thumbnail readers may share
                // ordinary FileLoader responses, so leave those attached.
                try {
                    const message = key || fastAnimation || fastBinary || fastStatic || fastPrepare
                        ? { key, buffer, version, fastScene, fastAnimation, fastBinary, fastTransfer, fastStatic, owned, holes, fastPrepare, probe: buffer === null } : buffer;
                    this.worker.postMessage(message, owned ? [buffer] : []);
                }
                catch (error) { this.stop(error); }
            });
        }
    }

    let readId = 0;
    class FBXPreviewLoader extends THREE.FBXLoader {
        constructor(manager) {
            super(manager);
            this.sequence = 0;
            this.parsers = [];
            this.cacheEnabled = false;
        }

        clearCache() {
            this.cacheStats = null;
            const parser = this.parsers[0];
            if (parser) parser.hasCache = false;
            try { parser?.worker?.postMessage({ clearCache: true }); }
            catch (error) { parser.stop(error); }
        }

        cancel() {
            this.sequence++;
            for (const parser of this.parsers) {
                if (!parser.job || parser.job.canceled) continue;
                parser.job.canceled = true;
                parser.job.resolve();
                // A short grace period lets a quick return to the same file
                // pick up its in-flight parse. Never display a stale result.
                clearTimeout(parser.timer);
                parser.timer = setTimeout(() => parser.stop(), 500);
            }
        }

        warmup() {
            this.parsers = this.parsers.filter(p => p.worker);
            if (this.disabled || this.parsers.length) return;
            try { this.parsers.push(new Parser()); }
            catch (error) {
                this.disabled = true;
                console.warn('FBX worker unavailable', error);
            }
        }

        prepareAsync(buffer, url, version, exclusive = false, holes) {
            this.parsers = this.parsers.filter(p => p.worker);
            const match = !holes && this.parsers.find(p => p.job?.buffer && sameInput(p.job.buffer, buffer));
            if (match) return match.parse(buffer);

            // During fast switching use one spare lane, never a backlog. Avoid
            // holding two large inputs at once and evict the oldest busy job.
            for (const p of this.parsers) {
                if (p.job?.buffer && p.job.size + buffer.byteLength > 32 * 1024 * 1024) p.stop();
            }
            this.parsers = this.parsers.filter(p => p.worker);
            let parser = this.parsers.find(p => !p.job);
            if (!parser) {
                if (this.parsers.length >= 2) this.parsers.shift().stop();
                parser = new Parser();
                this.parsers.push(parser);
            }
            // A spare parser must never double the window's cache budget.
            const key = this.cacheEnabled && parser === this.parsers[0] ? url : null;
            const owned = !!(key && version && exclusive && this.fastStatic && !THREE.Cache.enabled &&
                buffer.byteLength > 16 * 1024 * 1024);
            if (holes && !owned) throw Error('Missing exclusive preview input');
            return parser.parse(buffer, key, version, this.fastScene, this.fastAnimation,
                this.fastBinary, this.fastTransfer, this.fastStatic, owned, holes, this.fastPrepare);
        }

        async version(url) {
            try { return await this.fileVersion(url); }
            catch { return null; }
        }

        async load(url, onLoad, onProgress, onError) {
            this.cancel();
            this.cacheStats = null;
            this.warmup();
            const id = this.sequence;
            const path = this.path || THREE.LoaderUtils.extractUrlBase(url);
            const fast = this.fileVersion && !this.disabled && this.cacheEnabled && url.startsWith('fbx-local://file/');
            let version = fast ? await this.version(url) : null;
            if (id !== this.sequence) return;
            const parser = this.parsers[0];
            let cached;
            if (version && parser?.hasCache && parser.worker && !parser.job) {
                try {
                    const data = await parser.parse(null, url, version, this.fastScene);
                    if (id !== this.sequence) return;
                    if (!data.miss) {
                        const current = await this.version(url);
                        if (id !== this.sequence) return;
                        if (current === version) {
                            this.cacheStats = data.cacheStats;
                            cached = this.buildScene(path, restore(data, null));
                        }
                        version = current;
                    }
                } catch (error) {
                    if (id !== this.sequence) return;
                    this.clearCache();
                    console.warn('FBX cache lookup failed, reading file', error);
                }
            }
            // Only try the selective reader on a verified, large local file.
            // Failure always drops through to a real FileLoader read.
            if (!cached && version && this.readPreview && this.fastStatic && !THREE.Cache.enabled &&
                parser?.worker && !parser.job) {
                const size = Number(version.split(':')[6]);
                if (size > 16 * 1024 * 1024 && size <= 64 * 1024 * 1024) {
                    try {
                        const part = await this.readPreview(url, version);
                        if (id !== this.sequence) return;
                        if (part) {
                            const buffer = expandPreview(part, size);
                            const current = await this.version(url);
                            if (id !== this.sequence) return;
                            if (current === version) {
                                const data = await this.prepareAsync(buffer, url, version, true, part.holes);
                                if (id !== this.sequence) return;
                                const final = await this.version(url);
                                if (id !== this.sequence) return;
                                if (final === version) {
                                    this.cacheStats = { ...data.cacheStats, sourceBytes: size,
                                        previewBytes: part.bytes.byteLength, readBytes: part.readBytes,
                                        omittedImages: part.holes.length };
                                    cached = this.buildScene(path, restore(data, null));
                                } else {
                                    this.clearCache();
                                    version = final;
                                }
                            } else version = current;
                        }
                    } catch (error) {
                        if (id !== this.sequence) return;
                        this.clearCache();
                        console.warn('Selective FBX read failed, reading full file', error);
                    }
                }
            }
            if (cached) {
                this.manager.itemStart(url);
                try {
                    const total = this.cacheStats.sourceBytes;
                    onProgress?.(new ProgressEvent('progress', { lengthComputable: true, loaded: total, total }));
                    if (id === this.sequence) onLoad(cached);
                } catch (error) {
                    this.manager.itemError(url);
                    if (onError) onError(error);
                    else console.error(error);
                } finally {
                    this.manager.itemEnd(url);
                }
                return;
            }
            const file = new THREE.FileLoader(this.manager);
            file.setPath(this.path).setResponseType('arraybuffer');
            file.setRequestHeader(this.requestHeader).setWithCredentials(this.withCredentials);
            // Never attach a new version to an older in-flight FileLoader
            // request for the same path (including thumbnail and UV requests).
            const read = (sync = false) => file.load(fast ? url + '?preview=' + (++readId) : url, async buffer => {
                if (id !== this.sequence) return;
                if (version) {
                    const current = await this.version(url);
                    if (id !== this.sequence) return;
                    if (current && current !== version) {
                        version = null;
                        return read(sync); // changed during I/O: retry once without a stamp
                    }
                    version = current;
                }
                this.manager.itemStart(url);
                try {
                    let model;
                    const size = buffer.byteLength;
                    if (!this.disabled && !sync) {
                        try {
                            const data = await this.prepareAsync(buffer, url, version, fast);
                            if (id !== this.sequence) return;
                            this.cacheStats = data.cacheStats;
                            if (data.input) buffer = data.input;
                            model = this.buildScene(path, restore(data, buffer));
                        } catch (error) {
                            if (id !== this.sequence) return;
                            if (this.cacheStats) this.clearCache();
                            console.warn('FBX worker failed, retrying with the original loader', error);
                            // A crashed worker may own the only full input.
                            // Re-read once with the original synchronous parser.
                            if (size && !buffer.byteLength) return read(true);
                        }
                    }
                    onLoad(model || this.parse(buffer, path));
                } catch (error) {
                    this.manager.itemError(url);
                    if (onError) onError(error);
                    else console.error(error);
                } finally {
                    this.manager.itemEnd(url);
                }
            }, event => {
                if (id === this.sequence) onProgress?.(event);
            }, error => {
                if (id === this.sequence) onError?.(error);
            });
            read();
        }
    }
    THREE.FBXPreviewLoader = FBXPreviewLoader;
})();
