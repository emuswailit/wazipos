// app.config.js
//
// app.json holds the static config; this adds the parts that come from .env so
// builds never carry placeholder keys:
//   - Facebook sign-in (react-native-fbsdk-next) is added only when
//     EXPO_PUBLIC_FACEBOOK_APP_ID and EXPO_PUBLIC_FACEBOOK_CLIENT_TOKEN are set.
//   - Google sign-in's iOS URL scheme is the reversed EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID.
//   - Google Maps keys: EXPO_PUBLIC_GOOGLE_MAPS_API_KEY (Android) / EXPO_PUBLIC_GOOGLE_MAPS_IOS_API_KEY (iOS).
// Native changes here need a new build (npx expo prebuild / expo run:android / EAS).

const GOOGLE_PLUGIN = '@react-native-google-signin/google-signin';
const FACEBOOK_PLUGIN = 'react-native-fbsdk-next';

const env = (name) => (process.env[name] || '').trim();

/** Say which sign-in/maps keys a native build will be missing (shown by prebuild, run and EAS). */
function warnMissing() {
    const missing = [
        ['EXPO_PUBLIC_GOOGLE_WEB_CLIENT_ID', 'Google sign-in (all platforms)'],
        ['EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID', 'Google sign-in on iOS'],
        ['EXPO_PUBLIC_FACEBOOK_APP_ID', 'Facebook sign-in'],
        ['EXPO_PUBLIC_FACEBOOK_CLIENT_TOKEN', 'Facebook sign-in on Android/iOS'],
        ['EXPO_PUBLIC_GOOGLE_MAPS_API_KEY', 'Google Maps on Android and web'],
        ['EXPO_PUBLIC_GOOGLE_MAPS_IOS_API_KEY', 'Google Maps on iOS'],
    ].filter(([k]) => !env(k));
    if (missing.length) {
        console.warn('[app.config] Not set (in .env locally, EAS environment variables for EAS builds):\n' + missing.map(([k, w]) => `  ${k} - ${w}`).join('\n'));
    }
    const ios = env('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID');
    if (ios && !ios.endsWith('.apps.googleusercontent.com')) {
        console.warn('[app.config] EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID must be an OAuth client ID ending in .apps.googleusercontent.com (an AIzaSy... value is an API key).');
    }
}

module.exports = ({ config }) => {
    warnMissing();
    const plugins = (config.plugins || []).filter((p) => (Array.isArray(p) ? p[0] : p) !== FACEBOOK_PLUGIN);

    // Google: com.googleusercontent.apps.<id> from "<id>.apps.googleusercontent.com".
    const iosClientId = env('EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID');
    if (iosClientId) {
        const scheme = `com.googleusercontent.apps.${iosClientId.replace(/\.apps\.googleusercontent\.com$/, '')}`;
        for (let i = 0; i < plugins.length; i++) {
            const name = Array.isArray(plugins[i]) ? plugins[i][0] : plugins[i];
            if (name === GOOGLE_PLUGIN) plugins[i] = [GOOGLE_PLUGIN, { iosUrlScheme: scheme }];
        }
    }

    // Facebook: only with both keys (the SDK refuses to start without a client token).
    const fbAppId = env('EXPO_PUBLIC_FACEBOOK_APP_ID');
    const fbClientToken = env('EXPO_PUBLIC_FACEBOOK_CLIENT_TOKEN');
    if (fbAppId && fbClientToken) {
        plugins.push([
            FACEBOOK_PLUGIN,
            {
                appID: fbAppId,
                clientToken: fbClientToken,
                // What Facebook's login screen calls the app (app.json's name is the project slug).
                displayName: 'WaziPOS',
                scheme: `fb${fbAppId}`,
                advertiserIDCollectionEnabled: false,
                autoLogAppEventsEnabled: false,
                isAutoInitEnabled: true,
                iosUserTrackingPermission: false,
            },
        ]);
    }

    // Google Maps keys from .env (no key is kept in app.json).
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
