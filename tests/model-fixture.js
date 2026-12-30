// Deterministic, self-contained binary FBX fixture. Coordinates are in cm.
// A grid of separate patches stresses both triangulation and per-mesh draw submission.
const { deflateSync } = require('node:zlib');

function int(n) {
    const b = Buffer.alloc(4);
    b.writeInt32LE(n);
    return b;
}
function property(v) {
    if (Buffer.isBuffer(v)) return Buffer.concat([Buffer.from('R'), int(v.length), v]);
    if (typeof v === 'number') return Buffer.concat([Buffer.from('I'), int(v)]);
    if (typeof v === 'string') {
        const bytes = Buffer.from(v);
        return Buffer.concat([Buffer.from('S'), int(bytes.length), bytes]);
    }
    const compressed = deflateSync(Buffer.from(v.buffer), { level: 1 });
    return Buffer.concat([Buffer.from(v instanceof Int32Array ? 'i' : 'd'), int(v.length),
        int(1), int(compressed.length), compressed]);
}

module.exports = function stressFBX(side = 32, resolution = 12, { videos = [], version = 7400 } = {}) {
    const width = version >= 7500 ? 8 : 4;
    const header = width * 3 + 1;
    const out = [];
    let offset = 0;
    function append(b) { out.push(b); offset += b.length; }
    function node(name, values, children) {
        const h = Buffer.alloc(header);
        const props = values.map(property);
        h.writeUInt32LE(props.length, width);
        h.writeUInt32LE(props.reduce((n, b) => n + b.length, 0), 2 * width);
        h[header - 1] = name.length;
        append(h);
        append(Buffer.from(name));
        props.forEach(append);
        if (children) {
            children();
            append(Buffer.alloc(header));
        }
        h.writeUInt32LE(offset);
    }
    append(Buffer.from('Kaydara FBX Binary  \0\x1a\0'));
    append(int(version));
    const stride = resolution + 1;
    const uv = new Float64Array(stride * stride * 2);
    const indices = new Int32Array(resolution * resolution * 6);
    for (let z = 0; z < stride; z++) {
        for (let x = 0; x < stride; x++) {
            const p = x + z * stride;
            uv.set([x / resolution, z / resolution], 2 * p);
            if (x < resolution && z < resolution) {
                indices.set([p, p + stride, ~(p + 1), p + 1, p + stride, ~(p + stride + 1)],
                    6 * (x + z * resolution));
            }
        }
    }
    node('Objects', [], () => {
        for (let i = 0; i < side * side; i++) {
            const pos = new Float64Array(stride * stride * 3);
            const normals = new Float64Array(pos.length);
            for (let k = 0; k < stride * stride; k++) {
                const x = (i % side + uv[2*k] - side/2) * 50;
                const z = (Math.floor(i / side) + uv[2*k+1] - side/2) * 50;
                pos.set([x, 30 * Math.sin(x / 60) + 50 * Math.cos(z / 100), z], k * 3);
                normals.set([-.5 * Math.cos(x / 60), 1, .5 * Math.sin(z / 100)], k * 3);
            }
            const id = 2*i + 1;
            node('Geometry', [id, 'Patch' + i, 'Mesh'], () => {
                node('Vertices', [pos]);
                node('PolygonVertexIndex', [indices]);
                for (const [name, key, values] of [['Normal', 'Normals', normals], ['UV', 'UV', uv]]) {
                    node('LayerElement' + name, [0], () => {
                        node('MappingInformationType', ['ByVertice']);
                        node('ReferenceInformationType', ['Direct']);
                        node(key, [values]);
                    });
                }
            });
            node('Model', [id + 1, 'Patch' + i, 'Mesh']);
        }
        videos.forEach(({ name, relative, content }, i) => node('Video', [100000 + i, 'Video' + i, 'Clip'], () => {
            node('Filename', [name]);
            if (relative) node('RelativeFilename', [relative]);
            node('Content', [content]);
        }));
    });
    node('Connections', [], () => {
        for (let i = 0; i < side * side; i++) {
            node('C', ['OO', 2*i+1, 2*i+2]);
            node('C', ['OO', 2*i+2, 0]);
        }
    });
    append(Buffer.alloc(header + 160));
    return Buffer.concat(out);
};
