const assert = require('assert');
const { EventEmitter } = require('events');
const {
    API_LATEST_RELEASE_URL,
    WEB_LATEST_RELEASE_URL,
    compareVersions,
    fetchLatestRelease,
    normalizeVersion,
    releaseFromRedirect
} = require('../release-check');

function createFakeGet(responses, requestedUrls) {
    return (url, options, callback) => {
        requestedUrls.push(url);
        const request = new EventEmitter();
        request.destroy = error => process.nextTick(() => request.emit('error', error));
        const responseConfig = responses.shift();

        process.nextTick(() => {
            if (responseConfig.error) {
                request.emit('error', responseConfig.error);
                return;
            }

            const response = new EventEmitter();
            response.statusCode = responseConfig.statusCode;
            response.headers = responseConfig.headers || {};
            response.setEncoding = () => {};
            callback(response);
            if (responseConfig.body) response.emit('data', responseConfig.body);
            response.emit('end');
        });

        return request;
    };
}

async function run() {
    assert.strictEqual(compareVersions('v1.0.9', '1.0.8'), 1);
    assert.strictEqual(compareVersions('v1.0.9', '1.0.9'), 0);
    assert.strictEqual(normalizeVersion('v1.0.8'), '1.0.8');
    assert.strictEqual(compareVersions('1.0.8', '1.0.7'), 1);
    assert.strictEqual(compareVersions('v1.0.7', '1.0.7'), 0);

    const redirected = releaseFromRedirect('/Cherofre/fbx-quick-viewer/releases/tag/1.0.8');
    assert.strictEqual(redirected.tag_name, '1.0.8');
    assert.strictEqual(redirected.html_url, 'https://github.com/Cherofre/fbx-quick-viewer/releases/tag/1.0.8');
    assert.throws(
        () => releaseFromRedirect('https://example.com/releases/tag/9.9.9'),
        /unexpected host/
    );

    const apiUrls = [];
    const apiRelease = await fetchLatestRelease({
        get: createFakeGet([{
            statusCode: 200,
            body: JSON.stringify({ tag_name: '1.0.8', body: '完整更新说明' })
        }], apiUrls)
    });
    assert.strictEqual(apiRelease.tag_name, '1.0.8');
    assert.strictEqual(apiRelease.body, '完整更新说明');
    assert.deepStrictEqual(apiUrls, [API_LATEST_RELEASE_URL]);

    const fallbackUrls = [];
    const fallbackRelease = await fetchLatestRelease({
        get: createFakeGet([
            { statusCode: 403, body: 'rate limit exceeded' },
            {
                statusCode: 302,
                headers: { location: '/Cherofre/fbx-quick-viewer/releases/tag/1.0.8' }
            }
        ], fallbackUrls)
    });
    assert.strictEqual(fallbackRelease.tag_name, '1.0.8');
    assert.strictEqual(fallbackRelease.source, 'github-web-fallback');
    assert.deepStrictEqual(fallbackUrls, [API_LATEST_RELEASE_URL, WEB_LATEST_RELEASE_URL]);

    await assert.rejects(
        fetchLatestRelease({
            get: createFakeGet([
                { statusCode: 403 },
                { statusCode: 503 }
            ], [])
        }),
        error => error.userMessage === '暂时无法连接更新服务，请稍后重试'
    );

    console.log('release check fallback tests passed');
}

run().catch(error => {
    console.error(error && error.stack ? error.stack : error);
    process.exit(1);
});
