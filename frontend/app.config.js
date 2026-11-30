// app.config.js
//
// app.json holds the static config; this adds the parts that come from .env so
// builds never carry placeholder keys:
//   - Facebook sign-in (react-native-fbsdk-next) is added only when
//     EXPO_PUBLIC_FACEBOOK_APP_ID and EXPO_PUBLIC_FACEBOOK_CLIENT_TOKEN are set.
//   - Google sign-in's iOS URL scheme is the reversed EXPO_PUBLIC_GOOGLE_IOS_CLIENT_ID.
// Native changes here need a new build (npx expo prebuild / expo run:android / EAS).

const GOOGLE_PLUGIN = '@react-native-google-signin/google-signin';
const FACEBOOK_PLUGIN = 'react-native-fbsdk-next';

const env = (name) => (process.env[name] || '').trim();

module.exports = ({ config }) => {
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

    return { ...config, plugins };
};
