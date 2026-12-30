// Runs only in the primary preview worker. The payload is the plain scene
// description before restore(), never a live THREE scene or a GPU resource.
class FBXParseCache {
    constructor(limit = 128 * 1024 * 1024, maxEntry = 64 * 1024 * 1024, maxCount = 8) {
        this.limit = limit;
        this.maxEntry = Math.min(limit, maxEntry);
        this.maxCount = maxCount;
        this.entries = new Map();
        this.bytes = 0;
    }

    static identical(a, b) {
        if (a.byteLength !== b.byteLength) return false;
        const words = Math.floor(a.byteLength / 4);
        const x = new Uint32Array(a, 0, words), y = new Uint32Array(b, 0, words);
        for (let i = 0; i < words; i++) if (x[i] !== y[i]) return false;
        const tail = new Uint8Array(b, words * 4);
        return new Uint8Array(a, words * 4).every((v, i) => v === tail[i]);
    }

    // Count backing stores once, including embedded images. JS heap overhead
    // varies by engine, so charge estimates for containers, strings and slots.
    sizeOf(key, buffer, value) {
        const seen = new Set();
        const limit = this.maxEntry;
        let size = (buffer?.byteLength || 0) + 256 + 2 * key.length;
        function visit(v) {
            if (size > limit || v == null) return;
            if (typeof v === 'string') { size += 32 + v.length * 2; return; }
            if (typeof v !== 'object' || seen.has(v)) return;
            seen.add(v);
            size += 128;
            if (v instanceof ArrayBuffer) size += v.byteLength;
            else if (ArrayBuffer.isView(v)) visit(v.buffer);
            else if (Array.isArray(v)) {
                size += 16 * v.length;
                for (let i = 0; i < v.length && size <= limit; ++i) visit(v[i]);
            } else if (v instanceof Map) {
                size += 64 * v.size;
                for (const [k, item] of v) {
                    if (size > limit) break;
                    visit(k);
                    visit(item);
                }
            } else {
                for (const k of Object.keys(v)) {
                    if (size > limit) break;
                    size += 48 + k.length * 2;
                    visit(v[k]);
                }
            }
        }
        visit(value);
        return size;
    }

    remove(key) {
        const entry = this.entries.get(key);
        if (entry) {
            this.entries.delete(key);
            this.bytes -= entry.size;
        }
    }

    lookup(key, version) {
        const entry = this.entries.get(key);
        if (!version || version !== entry?.version) return;
        this.entries.delete(key);
        this.entries.set(key, entry);
        return entry;
    }

    get(key, buffer, version) {
        const entry = this.entries.get(key);
        if (!entry) return;
        // A partial preview is valid only under its original NTFS version.
        // Never compare a zero-filled placeholder with a real file.
        if (!entry.buffer || !FBXParseCache.identical(entry.buffer, buffer)) {
            this.remove(key);
            return;
        }
        entry.version = version;
        this.entries.delete(key);
        this.entries.set(key, entry);
        return entry.value;
    }

    put(key, buffer, value, version) {
        this.remove(key);
        if (!buffer && !version) return false;
        const size = this.sizeOf(key, buffer, value);
        if (size > this.maxEntry || this.maxCount < 1) return false;
        while (this.entries.size >= this.maxCount || this.bytes + size > this.limit) {
            this.remove(this.entries.keys().next().value);
        }
        this.entries.set(key, { buffer, value, size, version });
        this.bytes += size;
        return true;
    }

    stats(hit) {
        return { hit, entries: this.entries.size, bytes: this.bytes };
    }
}
