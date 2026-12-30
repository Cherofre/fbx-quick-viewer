const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createInterface } = require('readline');

const SKIPPED_SCAN_ENTRIES = new Set(['node_modules', 'fbx_cache']);
const SCAN_PROGRESS_INTERVAL_MS = 120;
const SCAN_YIELD_INTERVAL = 100;

function shouldSkipScanEntry(name) {
    return SKIPPED_SCAN_ENTRIES.has(name) || String(name || '').startsWith('.');
}

async function yieldToEventLoop() {
    return new Promise(resolve => setImmediate(resolve));
}

function sendScanProgress(event, scanState, currentDir, force = false) {
    if (!event || !event.sender || event.sender.isDestroyed()) return;

    const now = Date.now();
    if (!force && now - scanState.lastProgressAt < SCAN_PROGRESS_INTERVAL_MS) return;

    scanState.lastProgressAt = now;
    event.sender.send('scan-progress', {
        requestId: scanState.requestId,
        processedCount: scanState.processedCount,
        foundCount: scanState.foundCount,
        currentDir,
        canceled: scanState.canceled
    });
}

async function getAllFbxFilesAsync(dir, rootDir, scanState, event) {
    const results = [];
    const pendingDirs = [dir];

    while (pendingDirs.length > 0 && !scanState.canceled) {
        const currentDir = pendingDirs.pop();
        let entries;

        try {
            entries = await fs.promises.readdir(currentDir, { withFileTypes: true });
        } catch (error) {
            continue;
        }

        for (const entry of entries) {
            if (scanState.canceled) break;
            if (shouldSkipScanEntry(entry.name)) continue;

            const filePath = path.join(currentDir, entry.name);
            scanState.processedCount++;

            if (entry.isDirectory()) {
                pendingDirs.push(filePath);
            } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.fbx')) {
                try {
                    const stat = await fs.promises.stat(filePath);
                    if (stat && stat.isFile()) {
                        const relPath = path.relative(rootDir, filePath).replace(/\\/g, '/');
                        results.push({
                            relativePath: relPath,
                            fullPath: filePath,
                            mtime: stat.mtimeMs,
                            name: entry.name
                        });
                        scanState.foundCount++;
                    }
                } catch (error) {
                    // 忽略单个文件的权限或读取错误，继续扫描其它文件。
                }
            }

            if (scanState.processedCount % SCAN_YIELD_INTERVAL === 0) {
                sendScanProgress(event, scanState, currentDir);
                await yieldToEventLoop();
            }
        }

        sendScanProgress(event, scanState, currentDir);
        await yieldToEventLoop();
    }

    sendScanProgress(event, scanState, rootDir, true);
    return results;
}

const RUST_BINARY = path.join(__dirname, 'native', 'fbx-scan', 'target', 'release', 'fbx-scan.exe');

function cancelScan(state) {
    state.canceled = true;
    state.cancelRust?.();
}

function readBatch(line, { id, root, state, files }) {
    const batch = JSON.parse(line);
    if (batch.id !== id || !Number.isSafeInteger(batch.processed) || batch.processed < state.processedCount ||
        !Array.isArray(batch.files) || batch.found !== files.length + batch.files.length ||
        batch.found > batch.processed || typeof batch.done !== 'boolean' || typeof batch.dir !== 'string') {
        throw new Error('Invalid scan batch');
    }
    for (const [relative, mtime] of batch.files) {
        if (typeof relative !== 'string' || !/\.fbx$/i.test(relative) ||
            path.isAbsolute(relative) || relative.split(/[\\/]/).some(shouldSkipScanEntry) ||
            !Number.isFinite(mtime)) {
            throw new Error('Invalid scan result');
        }
        files.push({
            relativePath: relative.replace(/\\/g, '/'),
            fullPath: path.join(root, relative),
            mtime,
            name: path.basename(relative)
        });
    }
    state.processedCount = batch.processed;
    state.foundCount = batch.found;
    if (batch.done) {
        state.directoriesRead = batch.read;
        state.directoriesReused = batch.reused;
    }
    return batch;
}

// Keep at most one idle process. Overlapping scans get independent workers so
// stopping one window never interrupts another or queues behind a slow disk.
class RustScanner {
    constructor({ binary = RUST_BINARY, reuse = true, index = false, timeoutMs = 30000, warn = console.warn } = {}) {
        this.binary = binary;
        this.warn = warn;
        this.reuse = reuse;
        this.index = index;
        this.timeoutMs = timeoutMs;
        this.workers = new Set();
        this.idle = null;
        this.nextId = 0;
    }

    warmup() {
        if (!this.reuse || this.idle) return;
        try {
            this.idle = this.start();
        } catch (error) {
            this.warn('[fbx-scan] Rust 预启动失败:', error.message);
        }
    }

    start(root) {
        const args = this.reuse ? ['--worker'] : [root];
        if (this.reuse && this.index) args.push('--index');
        const child = spawn(this.binary, args, {
            windowsHide: true, stdio: [this.reuse ? 'pipe' : 'ignore', 'pipe', 'ignore']
        });
        const worker = { child, job: null };
        this.workers.add(worker);
        const fail = error => this.retire(worker, error);
        child.on('error', fail);
        child.stdin?.on('error', fail);
        const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
        lines.on('error', fail);
        lines.on('line', line => {
            if (!this.workers.has(worker)) return;
            try {
                const job = worker.job;
                if (!job || job.done) throw new Error('Unexpected scan output');
                if (job.versionProbe) {
                    const { id, version } = JSON.parse(line);
                    if (id !== job.id || !(version === null ||
                        (typeof version === 'string' && version.length <= 192 && /^\d+(:\d+){7}$/.test(version)))) {
                        throw new Error('Invalid file version');
                    }
                    job.version = version;
                    return this.finish(worker);
                }
                const batch = readBatch(line, job);
                job.timer.refresh();
                job.done = batch.done;
                if (!batch.done) {
                    sendScanProgress(job.event, job.state, path.join(job.root, batch.dir));
                } else if (this.reuse) {
                    this.finish(worker);
                }
            } catch (error) {
                fail(error);
            }
        });
        child.once('close', code => {
            // The one-shot baseline waits for process exit, as in the first prototype.
            if (!this.reuse && code === 0 && worker.job?.done) this.finish(worker);
            else fail(new Error('Incomplete scan (exit ' + code + ')'));
        });
        return worker;
    }

    // Opportunistic only. Never queue behind a scan or spawn just for metadata.
    async version(filePath) {
        const worker = this.idle;
        if (!worker || !this.reuse) return null;
        this.idle = null;
        const id = ++this.nextId;
        return new Promise(resolve => {
            const timer = setTimeout(() => this.retire(worker), 1000);
            worker.job = { versionProbe: true, id, timer, resolve };
            try {
                worker.child.stdin.write(JSON.stringify([id, filePath, 'version']) + '\n');
            } catch {
                this.retire(worker);
            }
        });
    }

    scan(root, state, event) {
        const worker = this.idle || this.start(root);
        this.idle = null;
        const id = this.reuse ? ++this.nextId : 0;
        state.workerPid = worker.child.pid;
        state.cancelRust = () => this.retire(worker);
        return new Promise((resolve, reject) => {
            const timer = setTimeout(() => this.retire(worker, new Error('Scan stalled')), this.timeoutMs);
            worker.job = { id, root, state, event, files: [], timer, resolve, reject };
            if (this.reuse) {
                try {
                    worker.child.stdin.write(JSON.stringify([id, root]) + '\n');
                } catch (error) {
                    this.retire(worker, error);
                }
            }
        });
    }

    finish(worker, error) {
        const { state, timer, resolve, reject, files, versionProbe, version } = worker.job;
        worker.job = null;
        clearTimeout(timer);
        if (state) delete state.cancelRust;
        if (this.workers.has(worker)) {
            if (this.reuse && !this.idle) this.idle = worker;
            else this.retire(worker);
        }
        if (versionProbe) resolve(version ?? null);
        else if (error && !state.canceled) reject(error);
        else resolve(files);
    }

    retire(worker, error) {
        if (!this.workers.delete(worker)) return;
        if (this.idle === worker) this.idle = null;
        if (worker.child.exitCode === null && !worker.child.signalCode) worker.child.kill();
        if (worker.job) this.finish(worker, error);
    }

    close() {
        for (const worker of this.workers) {
            if (worker.job?.state) worker.job.state.canceled = true;
            this.retire(worker);
        }
    }
}

async function scanFolder(root, state, event, scanner) {
    if (scanner && path.isAbsolute(root) && !state.canceled) {
        try {
            const files = await scanner.scan(root, state, event);
            state.backend = 'rust';
            sendScanProgress(event, state, root, true);
            return files;
        } catch (error) {
            scanner.warn('[fbx-scan] Rust 扫描失败，改用 JS:', error.message);
            state.processedCount = state.foundCount = state.lastProgressAt = 0;
        }
    }
    state.backend = 'js';
    return getAllFbxFilesAsync(root, root, state, event);
}

module.exports = { scanFolder, cancelScan, RustScanner };
