// desktop/server.js
//
// Serves the web export (desktop/app, made by `npm run desktop:export`) on
// http://localhost:<port>, only to this computer. The export is a single-page app
// (web.output "single"), so any address that isn't a file gets index.html and the
// app's router shows the right screen.

const fs = require('fs');
const http = require('http');
const path = require('path');

const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.map': 'application/json; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.ttf': 'font/ttf',
    '.otf': 'font/otf',
    '.woff': 'font/woff',
    '.woff2': 'font/woff2',
    '.mp3': 'audio/mpeg',
    '.wav': 'audio/wav',
    '.mp4': 'video/mp4',
    '.pdf': 'application/pdf',
    '.txt': 'text/plain; charset=utf-8',
    '.wasm': 'application/wasm',
};

function isFile(p) {
    try {
        return fs.statSync(p).isFile();
    } catch {
        return false;
    }
}

function send(res, file, method) {
    const ext = path.extname(file).toLowerCase();
    const headers = { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' };
    // Bundles have content hashes in their names; the page itself must always be fresh
    // so an update is picked up straight away.
    headers['Cache-Control'] = ext === '.html' ? 'no-cache' : 'public, max-age=31536000, immutable';
    res.writeHead(200, headers);
    if (method === 'HEAD') return res.end();
    fs.createReadStream(file)
        .on('error', () => res.destroy())
        .pipe(res);
}

/** Start serving `root`. Resolves with the servers, rejects (e.g. EADDRINUSE) if the port is taken. */
function startServer(root, port) {
    const index = path.join(root, 'index.html');
    if (!isFile(index)) {
        return Promise.reject(new Error(`The web app is missing (${index}). Run "npm run desktop:export" first.`));
    }

    const handler = (req, res) => {
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            res.writeHead(405, { Allow: 'GET, HEAD' });
            return res.end();
        }
        let pathname;
        try {
            pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
        } catch {
            res.writeHead(400);
            return res.end();
        }
        const file = path.normalize(path.join(root, pathname));
        // Never serve anything outside the export.
        if (file !== root && !file.startsWith(root + path.sep)) {
            res.writeHead(403);
            return res.end();
        }
        if (isFile(file)) return send(res, file, req.method);
        // A missing file with an extension (a bundle, an image) is a real 404 ...
        if (path.extname(pathname) && !pathname.endsWith('.html')) {
            res.writeHead(404);
            return res.end();
        }
        // ... anything else is a screen of the app.
        return send(res, index, req.method);
    };

    const listen = (host) =>
        new Promise((resolve, reject) => {
            const server = http.createServer(handler);
            server.once('error', reject);
            server.listen(port, host, () => resolve(server));
        });

    // "localhost" may resolve to IPv4 or IPv6; serve both, but only on this computer.
    return listen('127.0.0.1').then((v4) =>
        listen('::1')
            .then((v6) => [v4, v6])
            .catch(() => [v4]),
    );
}

module.exports = { startServer };
