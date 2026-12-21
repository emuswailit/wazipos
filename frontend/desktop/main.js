// desktop/main.js
//
// WaziPOS desktop: the same web app (npx expo export -p web, single-page) in a window.
// It calls the same API (api.wazipos.co.ke) as the website and the phone apps.
//
//   npm run desktop:dev     window on the dev server (run `npm run web` first)
//   npm run desktop:start   window on a fresh export, like the installed app
//   npm run desktop:build   Windows installer in desktop/release (…:mac, …:linux)
//
// NEVER change PORT or productName: the browser storage (sign-in, unsent offline sales,
// per-person spaces) belongs to http://localhost:PORT inside the WaziPOS profile folder.
// A different port or name would look like an empty, new app.

const { app, BrowserWindow, Menu, dialog, ipcMain, session, shell } = require('electron');
const fs = require('fs');
const os = require('os');
const path = require('path');

const { startServer } = require('./server');
const { sendRaw, ESC_POS, printerStates } = require('./rawPrinter');

const PORT = 47821;
const ORIGIN = `http://localhost:${PORT}`;
const DEV = !app.isPackaged && process.argv.includes('--dev');
const APP_URL = DEV ? process.env.WAZIPOS_DEV_URL || 'http://localhost:8081' : ORIGIN;
const SCHEME = 'wazipos';
const IS_MAC = process.platform === 'darwin';

// Sign-in pop-ups must stay inside the app (they report back to the page that opened them).
// Sites allowed to open as a small window inside the app. Empty since Google / Facebook sign-in
// were removed (2026-12-16): facebook.com links (our page) now open in the computer's browser.
const POPUP_HOSTS = [];
// Links that leave the app go to the computer's browser / mail / phone app.
const EXTERNAL_PROTOCOLS = ['http:', 'https:', 'mailto:', 'tel:', 'sms:', 'whatsapp:'];
// What the app's pages may ask the computer for.
const ALLOWED_PERMISSIONS = ['media', 'geolocation', 'notifications', 'clipboard-read', 'clipboard-sanitized-write', 'fullscreen'];

let win = null;
let pendingLink = null;

// ---------- one app at a time, wazipos:// links ----------

if (!app.requestSingleInstanceLock()) {
    app.quit();
} else {
    if (process.defaultApp && process.argv.length >= 2) {
        // Running from source (npm run desktop:dev/start): register electron + this folder.
        app.setAsDefaultProtocolClient(SCHEME, process.execPath, [path.resolve(process.argv[1])]);
    } else {
        app.setAsDefaultProtocolClient(SCHEME);
    }
    pendingLink = linkFromArgs(process.argv);

    // Windows / Linux: a link clicked while the app runs starts a second copy with the link.
    app.on('second-instance', (_event, argv) => {
        const link = linkFromArgs(argv);
        if (link) openLink(link);
        else showWindow();
    });
    // macOS hands links over with this event (it may come before the window exists).
    app.on('open-url', (event, url) => {
        event.preventDefault();
        openLink(url);
    });

    app.whenReady().then(start);
}

function linkFromArgs(argv) {
    return (argv || []).find((a) => typeof a === 'string' && a.toLowerCase().startsWith(`${SCHEME}:`)) || null;
}

/** wazipos://jobs/12?x=1 (or wazipos:///jobs/12) -> /jobs/12?x=1 */
function routeFromLink(link) {
    try {
        const u = new URL(link);
        if (u.protocol !== `${SCHEME}:`) return null;
        const route = `${u.host ? `/${u.host}` : ''}${u.pathname === '/' ? '' : u.pathname}` || '/';
        return `${route.startsWith('/') ? route : `/${route}`}${u.search}${u.hash}`;
    } catch {
        return null;
    }
}

function openLink(link) {
    const route = routeFromLink(link);
    if (!route) return;
    if (!win) {
        pendingLink = link;
        return;
    }
    showWindow();
    win.loadURL(APP_URL + route);
}

function showWindow() {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.show();
    win.focus();
}

// ---------- links inside the window ----------

function isApp(url) {
    return url === APP_URL || url.startsWith(`${APP_URL}/`) || url.startsWith(`${APP_URL}?`) || url.startsWith(`${APP_URL}#`);
}

function isSignInPopup(url) {
    try {
        const host = new URL(url).hostname.toLowerCase();
        return POPUP_HOSTS.includes(host);
    } catch {
        return false;
    }
}

function openOutside(url) {
    try {
        if (EXTERNAL_PROTOCOLS.includes(new URL(url).protocol)) shell.openExternal(url);
    } catch {
        // Not a link we can open.
    }
}

function guardLinks(contents) {
    contents.setWindowOpenHandler(({ url }) => {
        if (isSignInPopup(url)) {
            return {
                action: 'allow',
                overrideBrowserWindowOptions: { width: 520, height: 700, autoHideMenuBar: true, parent: win || undefined },
            };
        }
        if (isApp(url) || url === 'about:blank') return { action: 'allow' };
        openOutside(url);
        return { action: 'deny' };
    });
}

/** The main window never leaves the app; other sites open in the browser. (Sign-in
 *  pop-ups are not guarded: Google and Facebook move between their own pages.) */
function keepInApp(contents) {
    contents.on('will-navigate', (event, url) => {
        if (isApp(url)) return;
        event.preventDefault();
        openOutside(url);
    });
}

// ---------- the window ----------

function createWindow() {
    win = new BrowserWindow({
        width: 1366,
        height: 860,
        minWidth: 900,
        minHeight: 600,
        show: false,
        title: 'WaziPOS',
        backgroundColor: '#ffffff',
        autoHideMenuBar: true, // Windows / Linux: Alt shows the menu
        icon: process.platform === 'linux' ? path.join(__dirname, 'build', 'icon.png') : undefined,
        webPreferences: {
            preload: path.join(__dirname, 'preload.js'),
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
            spellcheck: true,
            additionalArguments: [`--wazipos-version=${app.getVersion()}`],
        },
    });
    win.once('ready-to-show', () => win.show());
    // Touch screens: a two-finger pinch must not zoom the till (Display size does that).
    win.webContents.on('did-finish-load', () => {
        win && win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {});
    });
    keepInApp(win.webContents);
    win.on('closed', () => {
        win = null;
    });

    const history = win.webContents.navigationHistory;
    const back = () => history.canGoBack() && history.goBack();
    const forward = () => history.canGoForward() && history.goForward();

    // Mouse back / forward buttons (Windows).
    win.on('app-command', (_event, command) => {
        if (command === 'browser-backward') back();
        if (command === 'browser-forward') forward();
    });
    // There is no browser toolbar: Alt+Left / Alt+Right (⌘[ / ⌘] on Mac), F5 to reload.
    win.webContents.on('before-input-event', (event, input) => {
        if (input.type !== 'keyDown') return;
        const key = input.key;
        if ((input.alt && key === 'ArrowLeft') || (input.meta && key === '[')) {
            back();
            event.preventDefault();
        } else if ((input.alt && key === 'ArrowRight') || (input.meta && key === ']')) {
            forward();
            event.preventDefault();
        } else if (key === 'F11') {
            win.setFullScreen(!win.isFullScreen());
            event.preventDefault();
        } else if (key === 'F5') {
            win.webContents.reload();
            event.preventDefault();
        } else if (key === 'F12' && !app.isPackaged) {
            win.webContents.toggleDevTools();
            event.preventDefault();
        }
    });

    win.webContents.on('did-fail-load', (_event, code, description, url, isMainFrame) => {
        if (!isMainFrame || code === -3) return; // -3: a navigation replaced by another
        dialog.showErrorBox('WaziPOS could not open', `${description} (${code})\n${url}${DEV ? '\n\nIs the dev server running? Start it with "npm run web".' : ''}`);
    });

    const route = pendingLink ? routeFromLink(pendingLink) : null;
    pendingLink = null;
    win.loadURL(APP_URL + (route || '/'));
}

// ---------- menu (on Mac, ⌘C / ⌘V / ⌘A in text fields need the Edit menu) ----------

function buildMenu() {
    const template = [
        ...(IS_MAC ? [{ role: 'appMenu' }] : [{ label: 'File', submenu: [{ role: 'quit', label: 'Exit' }] }]),
        { role: 'editMenu' },
        {
            label: 'View',
            submenu: [
                { role: 'reload' },
                { role: 'forceReload' },
                ...(app.isPackaged ? [] : [{ role: 'toggleDevTools' }]),
                { type: 'separator' },
                { role: 'resetZoom' },
                { role: 'zoomIn' },
                { role: 'zoomOut' },
                { type: 'separator' },
                { role: 'togglefullscreen' },
            ],
        },
        { role: 'windowMenu' },
        {
            role: 'help',
            submenu: [
                { label: 'WaziPOS website', click: () => shell.openExternal('https://wazipos.co.ke') },
                { label: `Version ${app.getVersion()}`, enabled: false },
            ],
        },
    ];
    Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------- printing ----------

function registerIpc() {
    ipcMain.handle('wazipos:print', async (_event, payload) => {
        const { html, title, silent, deviceName, receipt, paperWidthMm } = payload || {};
        if (typeof html !== 'string' || !html) return { ok: false, error: 'Nothing to print.' };
        // From a file, not a data: URL, so long documents and pictures load fine.
        const file = path.join(os.tmpdir(), `wazipos-print-${Date.now()}-${Math.random().toString(36).slice(2)}.html`);
        fs.writeFileSync(file, html, 'utf8');
        const printer = new BrowserWindow({ show: false, title: title || 'WaziPOS', webPreferences: { sandbox: true, javascript: false } });
        try {
            await printer.loadFile(file);
            return await new Promise((resolve) => {
                // Receipts (58 / 80 mm thermal rolls): no page margins, the roll's width; the
                // driver feeds as much paper as the receipt needs.
                const options = { silent: !!silent, deviceName: deviceName || undefined, printBackground: true };
                if (receipt) {
                    options.margins = { marginType: 'none' };
                    // Default: the driver's own roll paper size (XPrinter: 80 x 3276 mm, trimmed
                    // to the content). "Fit to receipt" sends the receipt's own size instead.
                    if (Number(payload.heightMm) > 0) {
                        const mm = Number(paperWidthMm) || 80;
                        options.pageSize = { width: mm * 1000, height: Math.ceil(Number(payload.heightMm)) * 1000 };
                    }
                }
                printer.webContents.print(options, (ok, reason) => {
                    resolve(ok ? { ok: true } : { ok: false, cancelled: reason === 'cancelled', error: reason });
                });
            });
        } catch (e) {
            return { ok: false, error: String((e && e.message) || e) };
        } finally {
            if (!printer.isDestroyed()) printer.destroy();
            fs.rm(file, { force: true }, () => {});
        }
    });

    // Installed printers, with whether each can print now (a USB printer that is unplugged is
    // still installed but offline). PRINTER_STATUS_OFFLINE = 0x80.
    ipcMain.handle('wazipos:printers', async (event) => {
        const [list, states] = await Promise.all([event.sender.getPrintersAsync(), printerStates()]);
        return list.map((p) => {
            const st = states[p.name] || {};
            return {
                name: p.name,
                displayName: p.displayName || p.name,
                isDefault: !!p.isDefault,
                online: !st.offline && !((Number(p.status) || 0) & 0x80),
                port: st.port || '',
                driver: st.driver || '',
            };
        });
    });

    // ESC/POS control codes straight to a receipt printer: open the cash drawer, cut.
    ipcMain.handle('wazipos:raw', async (_event, payload) => {
        const { printer, action, base64 } = payload || {};
        const bytes =
            action === 'drawer' ? ESC_POS.openDrawer
            : action === 'cut' ? ESC_POS.cut
            : action === 'bytes' && typeof base64 === 'string' ? Buffer.from(base64, 'base64')
            : null;
        if (!bytes || !bytes.length) return { ok: false, error: 'Nothing to send.' };
        return sendRaw(printer, bytes);
    });

    // Display size for touch screens (the whole app scales; saved by the app, re-applied on start).
    ipcMain.handle('wazipos:zoom', (event, factor) => {
        const f = Math.min(1.6, Math.max(0.8, Number(factor) || 1));
        event.sender.setZoomFactor(f);
        return f;
    });

    ipcMain.handle('wazipos:fullscreen', (_event, on) => {
        if (!win) return false;
        if (typeof on === 'boolean') win.setFullScreen(on);
        return win.isFullScreen();
    });

    ipcMain.handle('wazipos:open-external', (_event, url) => {
        openOutside(String(url || ''));
    });
}

// ---------- our API ----------

// The page runs at http://localhost:PORT, so every API call is cross-origin. The API
// allows this origin (backend settings CORS_ALLOWED_ORIGINS), but a server that has not
// got that setting yet would make every call fail as a "network error" (sign-in
// included). So the app itself lets its own page read answers from OUR API only:
// nothing else on the internet is opened up, and other sites keep their own rules.
const API_URLS = ['https://api.wazipos.co.ke/*'];

function allowOurApi() {
    session.defaultSession.webRequest.onHeadersReceived({ urls: API_URLS }, (details, callback) => {
        const headers = {};
        for (const [name, value] of Object.entries(details.responseHeaders || {})) {
            if (!name.toLowerCase().startsWith('access-control-')) headers[name] = value;
        }
        headers['Access-Control-Allow-Origin'] = [ORIGIN];
        headers['Access-Control-Allow-Credentials'] = ['true'];
        headers['Access-Control-Allow-Methods'] = ['GET, POST, PUT, PATCH, DELETE, OPTIONS'];
        headers['Access-Control-Allow-Headers'] = ['authorization, content-type, accept, x-client-source, x-client-route, x-requested-with'];
        headers['Access-Control-Expose-Headers'] = ['content-disposition, content-length'];
        headers['Access-Control-Max-Age'] = ['600'];
        // A preflight must answer 2xx even if the server said otherwise.
        const preflight = details.method === 'OPTIONS';
        callback({ responseHeaders: headers, ...(preflight ? { statusLine: 'HTTP/1.1 200 OK' } : {}) });
    });
}

// ---------- start ----------

async function start() {
    session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
        const from = (details && details.requestingUrl) || contents.getURL();
        callback(ALLOWED_PERMISSIONS.includes(permission) && isApp(from));
    });
    session.defaultSession.setPermissionCheckHandler((_contents, permission, origin) => ALLOWED_PERMISSIONS.includes(permission) && isApp(origin || ''));
    allowOurApi();

    app.on('web-contents-created', (_event, contents) => guardLinks(contents));
    registerIpc();
    buildMenu();

    if (!DEV) {
        try {
            await startServer(path.join(__dirname, 'app'), PORT);
        } catch (e) {
            const busy = e && e.code === 'EADDRINUSE';
            dialog.showErrorBox(
                'WaziPOS could not start',
                busy
                    ? `Another program on this computer is using port ${PORT}, which WaziPOS needs. Close that program (or restart the computer) and open WaziPOS again.`
                    : String((e && e.message) || e),
            );
            app.quit();
            return;
        }
    }

    createWindow();
    checkForUpdates();

    app.on('activate', () => {
        // macOS: clicking the Dock icon with no window open.
        if (!win) createWindow();
    });
}

function checkForUpdates() {
    if (!app.isPackaged) return;
    try {
        const { autoUpdater } = require('electron-updater');
        // Downloads in the background; installs when the app next closes.
        autoUpdater.checkForUpdatesAndNotify().catch(() => {});
    } catch {
        // No updater: the app still works, it just won't update itself.
    }
}

// A till: closing the window quits the app on every computer, Mac included.
app.on('window-all-closed', () => app.quit());
