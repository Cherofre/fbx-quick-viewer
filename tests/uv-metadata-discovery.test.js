const assert = require('assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..');
const indexHtml = fs.readFileSync(path.join(root, 'index.html'), 'utf8').replace(/\r\n/g, '\n');
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

function assertContains(source, text, label) {
    assert(source.includes(text), `${label} should contain ${JSON.stringify(text)}`);
}

assertContains(indexHtml, 'function doesItemMatchSearch(item, query)', 'UV-aware search');
assertContains(indexHtml, '...channels.flatMap(channel => [channel.name || \'\', channel.label || \'\'])', 'UV channel search terms');
assertContains(indexHtml, 'function isUVMetadataSearchQuery(query)', 'UV search detection');
assertContains(indexHtml, 'queueUVMetadataDetectionForItems(allFilesData, isUVSearch);', 'background UV detection');
assertContains(indexHtml, 'if (!isGridView || isUVSearch)', 'thumbnail parsing reuse');
assertContains(indexHtml, 'const UV_METADATA_AUTO_DETECT_LIMIT = 300;', 'bounded automatic UV detection');
assertContains(indexHtml, 'async function processUVMetadataQueue()', 'single UV metadata queue');
assertContains(indexHtml, 'function scheduleUVMetadataQueueProcessing(delay = 0)', 'deduplicated UV queue scheduling');
assertContains(indexHtml, 'updateFileUVMetadata(item, collectModelUVChannels(obj));', 'thumbnail UV metadata reuse');
assertContains(indexHtml, 'thumbnailCache.set(getThumbnailCacheKey(item), res);\n                    queueUVMetadataDetection(item);', 'cached thumbnail UV fallback');
assertContains(indexHtml, "const emptyText = isUVSearch && hasPendingUVMetadataDetection() ? '正在识别 UV 通道…'", 'UV search progress');
assertContains(indexHtml, '.grid-badge-group', 'shared grid badge layout');
assertContains(indexHtml, 'function syncGridBadges(gridItem, item)', 'grid badge synchronization');
assertContains(indexHtml, "temporaryBadge.className = 'grid-temporary-badge';", 'temporary badge');
assertContains(indexHtml, "const gridBadgeHtml = renderUVBadge(item, 'grid');", 'UV badge');

const temporaryBadgeIndex = indexHtml.indexOf("temporaryBadge.className = 'grid-temporary-badge';");
const uvBadgeIndex = indexHtml.indexOf("const gridBadgeHtml = renderUVBadge(item, 'grid');", temporaryBadgeIndex);
assert(temporaryBadgeIndex !== -1 && uvBadgeIndex > temporaryBadgeIndex, 'temporary and UV badges should render in a stable side-by-side order');
assertContains(packageJson.scripts.test, 'tests/uv-metadata-discovery.test.js', 'npm test');

console.log('UV metadata discovery checks passed');
