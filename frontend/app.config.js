// app.config.js
//
// app.json holds the static config; this adds the parts that come from .env so
// builds never carry placeholder keys:
//   - Google Maps keys: EXPO_PUBLIC_GOOGLE_MAPS_API_KEY (Android) / EXPO_PUBLIC_GOOGLE_MAPS_IOS_API_KEY (iOS).
// (Google / Facebook sign-in and their native SDKs were removed on 2026-12-16.)
// Native changes here need a new build (npx expo prebuild / expo run:android / EAS).

const env = (name) => (process.env[name] || '').trim();

/** Say which maps keys a native build will be missing (shown by prebuild, run and EAS). */
function warnMissing() {
    const missing = [
        ['EXPO_PUBLIC_GOOGLE_MAPS_IOS_API_KEY', 'Google Maps on iOS'],
    ].filter(([k]) => !env(k));
    if (missing.length) {
        console.warn('[app.config] Not set (in .env locally, EAS environment variables for EAS builds):\n' + missing.map(([k, w]) => `  ${k} - ${w}`).join('\n'));
    }
}

module.exports = ({ config }) => {
    warnMissing();
    const plugins = [...(config.plugins || [])];

    // Google Maps keys from .env (app.json keeps the Android key as the fallback).
    const mapsKey = env('EXPO_PUBLIC_GOOGLE_MAPS_API_KEY');
    const iosMapsKey = env('EXPO_PUBLIC_GOOGLE_MAPS_IOS_API_KEY');
    const android = { ...(config.android || {}) };
    if (mapsKey) android.config = { ...(android.config || {}), googleMaps: { ...((android.config || {}).googleMaps || {}), apiKey: mapsKey } };
    const ios = { ...(config.ios || {}) };
    if (iosMapsKey) ios.config = { ...(ios.config || {}), googleMapsApiKey: iosMapsKey };

    // Desktop app build (desktop/scripts/export-web.js): one index.html serves every
    // screen, so the desktop's small local server needs no route table.
    const web = env('WAZIPOS_DESKTOP') === '1' ? { ...(config.web || {}), output: 'single' } : config.web;

    return { ...config, android, ios, web, plugins };
};
