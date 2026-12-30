// Exercise the actual NSIS payload without running the installer over an existing
// installation. Launch the portable wrapper itself from its own writable directory.
const assert = require('node:assert/strict');
const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { name, version } = require('../package.json');

const output = path.resolve(process.argv[2] || 'dist');
const sevenZip = process.env.SEVEN_ZIP || '7z.exe';
const expected = fs.readFileSync(path.resolve(__dirname, '../native/fbx-scan/target/release/fbx-scan.exe'));
const tmp = fs.mkdtempSync(path.join(output, 'verify-'));
const scan = path.join(tmp, '中文 模型');
const file = path.join(scan, '测试.FBX');
const fixture = path.join(tmp, '后台 测试.fbx');
const resource = path.join('resources', 'fbx-scan.exe');

function extract(exe, dest, files = []) {
    const archive = path.join(dest, 'app-64.7z');
    const run = args => execFileSync(sevenZip, args, { windowsHide: true, timeout: 90000 });
    run(['e', '-tNsis', exe, '-o' + dest, '$PLUGINSDIR\\app-64.7z']);
    run(['x', archive, '-o' + dest, ...files]);
    assert(fs.readFileSync(path.join(dest, resource)).equals(expected), 'bundled scanner differs from release build');
}

function verify(label, exe, portable, backend, disabled = false, index = true) {
    const profile = path.join(tmp, label);
    const env = { ...process.env, TEMP: tmp, TMP: tmp, FBX_QUICK_VIEWER_SMOKE: '1',
        FBX_QUICK_VIEWER_SMOKE_SCAN: scan, FBX_QUICK_VIEWER_SMOKE_FILE: file };
    delete env.PORTABLE_EXECUTABLE_DIR;
    delete env.FBX_QUICK_VIEWER_RUST_SCAN;
    delete env.FBX_QUICK_VIEWER_SCAN_INDEX;
    env.FBX_QUICK_VIEWER_SMOKE_MODEL = fixture;
    env.FBX_QUICK_VIEWER_MODEL_WORKER = disabled ? '0' : '1';
    env.FBX_QUICK_VIEWER_MODEL_CACHE = index ? '1' : '0';
    env.FBX_QUICK_VIEWER_FAST_READ = label === 'read-disabled' ? '0' : '1';
    env.FBX_QUICK_VIEWER_SMOKE_FAST_READ = backend === 'rust' && label !== 'read-disabled' ? '1' : '0';
    if (!index) env.FBX_QUICK_VIEWER_SCAN_INDEX = '0';
    if (disabled) env.FBX_QUICK_VIEWER_RUST_SCAN = '0';
    const child = spawnSync(exe, ['--user-data-dir=' + profile], {
        cwd: tmp, windowsHide: true, env, encoding: 'utf8', timeout: 60000
    });
    if (child.error) throw child.error;
    assert.equal(child.status, 0, label + '\n' + child.stdout + child.stderr);
    const report = JSON.parse(fs.readFileSync(path.join(profile, 'scan-smoke.json'), 'utf8'));
    assert.equal(report.portable, portable);
    assert.equal(report.scans.length, 2);
    for (const result of report.scans) {
        assert.equal(result.count, 1);
        assert.equal(result.backend, backend);
    }
    if (backend === 'rust') {
        assert(report.scans[0].pid > 0);
        assert.equal(report.scans[0].pid, report.scans[1].pid);
        assert.equal(report.scans[0].read, 1);
        assert.equal(report.scans[1].read, index ? 0 : 1);
        assert.equal(report.scans[1].reused, index ? 1 : 0);
    }
    console.log(label, report.scans);
}

try {
    fs.mkdirSync(scan);
    fs.writeFileSync(fixture, require('./model-fixture')(2, 3));
    fs.writeFileSync(file, 'SMOKE_LOCAL_FILE\n');
    const installed = path.join(tmp, '安装 目录');
    const portable = path.join(tmp, '便携 目录');
    const setup = path.join(output, name + '.Setup.' + version + '.exe');
    const wrapper = path.join(output, name + '.' + version + '.exe');
    extract(setup, installed);
    extract(wrapper, path.join(tmp, 'inspect'), [resource]);
    fs.mkdirSync(portable);
    const app = path.join(installed, name + '.exe');
    const launcher = path.join(portable, path.basename(wrapper));
    fs.copyFileSync(wrapper, launcher);
    verify('installed', app, false, 'rust');
    verify('portable', launcher, true, 'rust');
    verify('read-disabled', app, false, 'rust');
    verify('index-disabled', app, false, 'rust', false, false);
    verify('disabled', app, false, 'js', true);
    verify('portable-disabled', launcher, true, 'js', true);
    // Only remove the copy in our temporary installer extraction.
    fs.unlinkSync(path.join(installed, resource));
    verify('missing', app, false, 'js');
} finally {
    fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 15, retryDelay: 300 });
}
