const https = require('https');

const API_LATEST_RELEASE_URL = 'https://api.github.com/repos/Cherofre/fbx-quick-viewer/releases/latest';
const WEB_LATEST_RELEASE_URL = 'https://github.com/Cherofre/fbx-quick-viewer/releases/latest';
const DEFAULT_TIMEOUT_MS = 10000;

function normalizeVersion(version) {
    return String(version || '').trim().replace(/^v/i, '');
}

function compareVersions(a, b) {
    const partsA = normalizeVersion(a).split('.').map(n => parseInt(n, 10) || 0);
    const partsB = normalizeVersion(b).split('.').map(n => parseInt(n, 10) || 0);
    const maxLength = Math.max(partsA.length, partsB.length);

    for (let i = 0; i < maxLength; i++) {
        const diff = (partsA[i] || 0) - (partsB[i] || 0);
        if (diff !== 0) return diff > 0 ? 1 : -1;
    }
    return 0;
}

function requestText(url, options = {}) {
    const get = options.get || https.get;
    const timeout = options.timeout || DEFAULT_TIMEOUT_MS;

    return new Promise((resolve, reject) => {
        const req = get(url, {
            headers: options.headers || {},
            timeout
        }, res => {
            let body = '';
            if (typeof res.setEncoding === 'function') res.setEncoding('utf8');
            res.on('data', chunk => { body += chunk; });
            res.on('end', () => {
                resolve({
                    statusCode: Number(res.statusCode) || 0,
                    headers: res.headers || {},
                    body
                });
            });
        });

        req.on('timeout', () => {
            req.destroy(new Error('release check timed out'));
        });
        req.on('error', reject);
    });
}

async function fetchLatestReleaseFromApi(options = {}) {
    const response = await requestText(API_LATEST_RELEASE_URL, {
        ...options,
        headers: {
            'Accept': 'application/vnd.github+json',
            'User-Agent': 'fbx-quick-viewer'
        }
    });

    if (response.statusCode < 200 || response.statusCode >= 300) {
        const error = new Error(`GitHub release API failed: ${response.statusCode}`);
        error.statusCode = response.statusCode;
        throw error;
    }

    return JSON.parse(response.body);
}

function releaseFromRedirect(location) {
    const releaseUrl = new URL(location, WEB_LATEST_RELEASE_URL);
    if (releaseUrl.origin !== 'https://github.com') {
        throw new Error('GitHub latest release redirect used an unexpected host');
    }

    const match = releaseUrl.pathname.match(/^\/Cherofre\/fbx-quick-viewer\/releases\/tag\/([^/]+)\/?$/i);
    if (!match) throw new Error('GitHub latest release redirect did not contain a tag');

    const tagName = decodeURIComponent(match[1]);
    return {
        tag_name: tagName,
        name: tagName,
        html_url: releaseUrl.href,
        published_at: '',
        body: '',
        source: 'github-web-fallback'
    };
}

async function fetchLatestReleaseFromWeb(options = {}) {
    const response = await requestText(WEB_LATEST_RELEASE_URL, {
        ...options,
        headers: {
            'Accept': 'text/html',
            'User-Agent': 'fbx-quick-viewer'
        }
    });

    if (response.statusCode >= 300 && response.statusCode < 400 && response.headers.location) {
        return releaseFromRedirect(response.headers.location);
    }

    throw new Error(`GitHub release page check failed: ${response.statusCode}`);
}

async function fetchLatestRelease(options = {}) {
    try {
        return await fetchLatestReleaseFromApi(options);
    } catch (apiError) {
        try {
            return await fetchLatestReleaseFromWeb(options);
        } catch (webError) {
            const error = new Error('Unable to check for updates');
            error.userMessage = '暂时无法连接更新服务，请稍后重试';
            error.apiError = apiError;
            error.webError = webError;
            throw error;
        }
    }
}

module.exports = {
    API_LATEST_RELEASE_URL,
    WEB_LATEST_RELEASE_URL,
    compareVersions,
    fetchLatestRelease,
    fetchLatestReleaseFromApi,
    fetchLatestReleaseFromWeb,
    normalizeVersion,
    releaseFromRedirect
};
