const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const mainJs = fs.readFileSync(path.join(root, 'main.js'), 'utf8');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

function assertContains(source, text, label) {
    assert(source.includes(text), `${label} should contain ${JSON.stringify(text)}`);
}

assertContains(mainJs, 'function configureDevelopmentSessionPaths()', 'development path setup');
assertContains(mainJs, 'if (app.isPackaged) return;', 'packaged app path preservation');
assertContains(mainJs, '/^--user-data-dir(?:=|$)/i', 'explicit test path preservation');
assertContains(mainJs, "path.join(app.getPath('appData'), 'fbx-quick-viewer-dev')", 'isolated development user data');
assertContains(mainJs, "app.setPath('sessionData', path.join(devUserDataPath, 'Session Data'));", 'isolated development cache');

const configureIndex = mainJs.indexOf('configureDevelopmentSessionPaths();');
const lockIndex = mainJs.indexOf('app.requestSingleInstanceLock()');
assert(configureIndex !== -1 && configureIndex < lockIndex, 'development paths must be configured before the single-instance lock');
assertContains(packageJson.scripts.test, 'tests/development-runtime.test.js', 'npm test');

console.log('development runtime checks passed');
