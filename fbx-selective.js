// A bounded directory walk over binary FBX records, not a second FBX loader.
// Read only headers needed to locate Objects/Video/Content. No source writes.
const fs = require('node:fs/promises');
const MiB = 1024 * 1024;
const magic = Buffer.from('Kaydara FBX Binary  \0\x1a\0', 'latin1');

async function readDdsPreview(file, size, current = () => true) {
    if (!Number.isSafeInteger(size) || size <= 16 * MiB || size > 64 * MiB) return null;
    const handle = await fs.open(file, 'r');
    let readBytes = 0, nodes = 0, start = -1, page;
    const holes = [];

    async function read(target, pos) {
        let done = 0;
        while (done < target.length) {
            if (!current()) throw Error('Preview cancelled');
            const result = await handle.read(target, done, target.length - done, pos + done);
            if (!result.bytesRead) throw Error('Truncated FBX');
            readBytes += result.bytesRead;
            done += result.bytesRead;
        }
    }

    async function peek(pos, length) {
        if (pos < 0 || pos + length > size || length > 8192) throw Error('Invalid FBX header');
        if (!page || pos < start || pos + length > start + page.length) {
            if (readBytes >= MiB) throw Error('FBX header scan limit');
            start = pos;
            page = Buffer.allocUnsafe(Math.min(8192, size - pos));
            await read(page, pos);
        }
        return page.subarray(pos - start, pos - start + length);
    }

    try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size !== size) return null;
        const header = await peek(0, 27);
        if (!header.subarray(0, 23).equals(magic)) return null;
        const version = header.readUInt32LE(23);
        if (version < 6400 || version > 7700) return null;
        const width = version >= 7500 ? 8 : 4;
        const base = width * 3 + 1;
        function number(buf, offset) {
            const value = buf.readUInt32LE(offset);
            if (width === 8 && buf.readUInt32LE(offset + 4)) throw Error('Invalid FBX offset');
            return value;
        }

        async function walk(pos, limit, level) {
            let filename, relative, content;
            while (pos < limit) {
                if (++nodes > 4096 || pos + base > limit) throw Error('Invalid FBX node');
                const h = await peek(pos, base);
                const end = number(h, 0);
                if (end === 0) {
                    if (h.some(Boolean) || (level && pos + base !== limit)) throw Error('Invalid FBX terminator');
                    break;
                }
                const count = number(h, width), length = number(h, width * 2);
                const nameSize = h[base - 1], props = pos + base + nameSize;
                const children = props + length;
                if (end > limit || children > end) throw Error('Invalid FBX bounds');
                const name = (await peek(pos + base, nameSize)).toString('latin1');
                if (level === 0 && name === 'Objects') {
                    await walk(children, end, 1);
                    return;
                }
                if (level === 1 && name === 'Video') await walk(children, end, 2);
                if (level === 2 && (name === 'Filename' || name === 'RelativeFilename')) {
                    if (count !== 1 || length < 5 || length > 4096 || children !== end) return;
                    const value = await peek(props, length);
                    if (value[0] !== 83 || value.readUInt32LE(1) !== length - 5) return;
                    const text = value.toString('utf8', 5).split('\0', 1)[0];
                    if (name === 'Filename') filename = text;
                    else relative = text;
                }
                if (level === 2 && name === 'Content' && length >= 256 * 1024) {
                    if (content || count !== 1 || children !== end) return;
                    const value = await peek(props, 9);
                    if (value[0] !== 82 || value.readUInt32LE(1) !== length - 5 ||
                        value.toString('latin1', 5) !== 'DDS ') return;
                    content = [props + 5, length - 5];
                }
                pos = end;
            }
            if (content && /\.dds$/i.test(relative || filename || '')) holes.push(content);
        }

        await walk(27, size, 0);
        const kept = size - holes.reduce((sum, [, length]) => sum + length, 0);
        if (holes.length > 64 || kept <= 0 || kept > 4 * MiB) return null;
        // Exact-sized standalone storage. Never expose a pooled Node buffer.
        const bytes = new Uint8Array(kept);
        let source = 0, target = 0;
        for (const [offset, length] of [...holes, [size, 0]]) {
            if (offset < source) return null;
            const span = offset - source;
            await read(bytes.subarray(target, target + span), source);
            source = offset + length;
            target += span;
        }
        return { size, holes, bytes: bytes.buffer, readBytes };
    } finally {
        await handle.close();
    }
}

module.exports = { readDdsPreview };
