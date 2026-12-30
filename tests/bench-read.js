// Collect complete, counterbalanced pairs only. Decide whether to keep a pair
// using machine load alone, never any of the model timings.
const os = require('node:os');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const assert = require('node:assert/strict');
const scene = process.argv[2] === '--scene';
const lowLoad = process.env.MODEL_LOW_LOAD === '1';
const prepare = process.argv[2] === '--prepare';
const selective = process.argv[2] === '--selective';
const staticFirst = process.argv[2] === '--static';
const transfer = process.argv[2] === '--transfer';
const binary = process.argv[2] === '--binary';
const animation = prepare || selective || staticFirst || transfer || binary || process.argv[2] === '--animation';
const files = process.argv.slice(scene || animation ? 3 : 2);

function cpu() {
    let idle = 0, total = 0;
    for (const { times } of os.cpus()) {
        idle += times.idle;
        total += Object.values(times).reduce((a,b) => a+b, 0);
    }
    return { idle, total };
}
let previous = cpu();
function sample() {
    const next = cpu();
    const pct = Math.round(100 - 100 * (next.idle - previous.idle) / (next.total - previous.total));
    previous = next;
    return pct;
}
const mean = data => data.reduce((a,b) => a+b, 0) / data.length;
async function pair() {
    const idle = [];
    for (let i = 0; i < 180; ++i) {
        await wait(1000);
        idle.push(sample());
        if (idle.length > 5) idle.shift();
        if (idle.length === 5 && mean(idle) < (lowLoad ? 65 : 75) && Math.max(...idle) < (lowLoad ? 80 : 90)) break;
        if (i % 15 === 14) console.log('Waiting for stable load', idle.join(','));
        if (i === 179) throw Error('System still busy');
    }
    console.log('Preflight CPU', idle.join(','));
    const child = spawn(process.execPath, [require.resolve('./bench-list'), '--model-cache', ...files], {
        env: { ...process.env, MODEL_STRESS: '1', MODEL_CACHE_CHECK: '', MODEL_FAST_READ_BENCH: '1',
            MODEL_PREPARE_BENCH: prepare ? '1' : '0',
            MODEL_SELECTIVE_BENCH: selective ? '1' : '0', MODEL_STATIC_BENCH: staticFirst ? '1' : '0', MODEL_TRANSFER_BENCH: transfer ? '1' : '0',
            MODEL_BINARY_BENCH: binary ? '1' : '0', MODEL_SCENE_BENCH: scene ? '1' : '0', MODEL_ANIMATION_BENCH: animation ? '1' : '0', MODEL_ROUNDS: '2' },
        stdio: ['ignore', 'pipe', 'inherit'], windowsHide: true
    });
    let output = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', data => { output += data; });
    const load = [];
    const timer = setInterval(() => load.push(sample()), 1000);
    try {
        const [code] = await once(child, 'close');
        if (code !== 0) throw Error('Benchmark failed: ' + output.slice(-1000));
    } finally {
        clearInterval(timer);
    }
    console.log('CPU during run', load.join(','));
    if (!(mean(load) < (lowLoad ? 70 : 80) && Math.max(...load) < (lowLoad ? 90 : 95))) {
        console.log('Discarding busy pair');
        return [];
    }
    const rows = output.split(/\r?\n/).filter(line => line.startsWith('Round '));
    if (animation) console.log(output.split(/\r?\n/).filter(line => /^(Pose check|Static readback)/.test(line)).join('\n'));
    assert.equal(rows.length, 12 * (files.length + 1));
    assert(output.includes('Verified all cached scenes'));
    console.log(rows.join('\n'));
    return rows;
}

async function run() {
    const groups = new Map();
    // Allow resuming a low-load run with only the remaining complete pairs.
    const target = lowLoad ? Number(process.env.MODEL_PAIRS || 3) : 3;
    assert(Number.isInteger(target) && target >= 1 && target <= 3);
    let pairs = 0;
    for (let i = 0; i < 10 && pairs < target; i++) {
        const rows = await pair();
        if (!rows.length) continue;
        for (const row of rows) {
            const split = row.indexOf(' {');
            const key = row.slice(0, split).replace(/^Round \d+ /, '');
            if (!groups.has(key)) groups.set(key, []);
            groups.get(key).push(JSON.parse(row.slice(split + 1)));
        }
        console.log('Accepted pair', ++pairs);
    }
    assert.equal(pairs, target);
    for (const [key, rows] of groups) {
        assert.equal(rows.length, 2 * target);
        const stats = { reads: rows.reduce((n, row) => n + row.reads, 0) };
        const fields = ['first', 'ready', 'gap', 'lag'];
        if (animation && rows[0].hit === false) fields.push('read', 'prepareMs', 'worker', 'rest');
        if (prepare || selective || transfer || staticFirst) fields.push('build', 'waitFrame', 'fence');
        if (scene) fields.push('rest', 'build', 'setup', 'waitFrame', 'submit', 'fence', 'calls', 'triangles');
        for (const field of fields) {
            const sorted = rows.map(row => row[field]).sort((a,b) => a-b);
            stats[field] = +mean(sorted.slice(target - 1, target + 1)).toFixed(1);
        }
        console.log('Median', key, JSON.stringify(stats));
    }
}
run().catch(error => { console.error(error); process.exitCode = 1; });
