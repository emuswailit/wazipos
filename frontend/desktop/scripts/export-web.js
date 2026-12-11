// desktop/scripts/export-web.js
//
// Builds the web app for the desktop into desktop/app:
//   WAZIPOS_DESKTOP=1      app.config.js switches web.output to "single" (one index.html,
//                          every screen served from it by desktop/server.js)
//   EXPO_PUBLIC_DESKTOP=1  the app knows it is the desktop app (utils/desktop.ts)
// Keys from frontend/.env (EXPO_PUBLIC_*) are built in here, as for the website.

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const frontend = path.resolve(__dirname, '..', '..');
const out = path.join(frontend, 'desktop', 'app');

fs.rmSync(out, { recursive: true, force: true });

const result = spawnSync('npx', ['expo', 'export', '-p', 'web', '--output-dir', 'desktop/app', '--clear'], {
    cwd: frontend,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, WAZIPOS_DESKTOP: '1', EXPO_PUBLIC_DESKTOP: '1' },
});

if (result.status !== 0) process.exit(result.status || 1);
if (!fs.existsSync(path.join(out, 'index.html'))) {
    console.error('The export finished but desktop/app/index.html is missing.');
    process.exit(1);
}
console.log('Desktop web app ready in desktop/app');
