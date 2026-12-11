// desktop/preload.js
//
// The only bridge between the app's pages and the desktop: window.waziposDesktop.
// The app checks for it in utils/desktop.ts. Nothing else of Node or Electron is exposed.

const { contextBridge, ipcRenderer } = require('electron');

// main.js passes the app version as --wazipos-version=<x.y.z>.
const versionArg = process.argv.find((a) => a.startsWith('--wazipos-version='));

contextBridge.exposeInMainWorld('waziposDesktop', {
    isDesktop: true,
    platform: process.platform, // 'win32' | 'darwin' | 'linux'
    version: versionArg ? versionArg.split('=')[1] : '',
    /** Print an HTML document. With silent + deviceName it goes straight to that printer.
     *  receipt: thermal roll (no margins; paperWidthMm, heightMm to fit the page to it). */
    printHtml: (html, options) => ipcRenderer.invoke('wazipos:print', { html, ...(options || {}) }),
    /** The printers this computer has (name, displayName, isDefault). */
    listPrinters: () => ipcRenderer.invoke('wazipos:printers'),
    /** ESC/POS to a receipt printer: 'drawer' opens the cash drawer, 'cut' cuts the paper. */
    rawPrint: (printer, action, base64) => ipcRenderer.invoke('wazipos:raw', { printer, action, base64 }),
    /** Display size (0.8–1.6); returns the size applied. */
    setZoom: (factor) => ipcRenderer.invoke('wazipos:zoom', factor),
    /** Full screen on / off (omit to just ask); returns whether it is full screen. */
    setFullScreen: (on) => ipcRenderer.invoke('wazipos:fullscreen', on),
    /** Open a website, email or phone link outside the app. */
    openExternal: (url) => ipcRenderer.invoke('wazipos:open-external', url),
});
