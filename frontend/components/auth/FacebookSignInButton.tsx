// components/auth/FacebookSignInButton.tsx
//
// Android / iOS: Facebook login through react-native-fbsdk-next (native SDK).
// The SDK's native module only exists in a build made with the plugin, which
// app.config.js adds once EXPO_PUBLIC_FACEBOOK_APP_ID and
// EXPO_PUBLIC_FACEBOOK_CLIENT_TOKEN are set. Without it (Expo Go, older builds,
// no keys) the "coming soon" button shows instead of crashing.
//
// iOS without App Tracking permission uses Limited Login: no Graph token, but an
// OpenID authentication token, which the server verifies with Facebook's keys.

import { useAuth } from '@/context/AuthContext';
import { FontAwesome } from '@expo/vector-icons';
import React, { useState } from 'react';
import { ActivityIndicator, NativeModules, Platform, Text, TouchableOpacity } from 'react-native';

import { FACEBOOK_APP_ID, FACEBOOK_CLIENT_TOKEN, FACEBOOK_PERMISSIONS, type FacebookSignInButtonProps } from './facebookSignInTypes';
import SocialPlaceholderButton from './SocialPlaceholderButton';
import { t } from '@/utils/i18n';

export { FACEBOOK_APP_ID } from './facebookSignInTypes';
export const FACEBOOK_SIGN_IN_CONFIGURED = FACEBOOK_APP_ID.length > 0 && FACEBOOK_CLIENT_TOKEN.length > 0;

type FbsdkModule = typeof import('react-native-fbsdk-next');
let fbsdk: FbsdkModule | null | undefined;

function loadFbsdk(): FbsdkModule | null {
    if (fbsdk !== undefined) return fbsdk;
    // The JS package reads NativeModules at import: check the native side first.
    if (!NativeModules.FBLoginManager) {
        if (__DEV__) console.info('Facebook sign-in hidden: its native module is not in this build. Set the Facebook keys in .env and rebuild.');
        fbsdk = null;
        return fbsdk;
    }
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        fbsdk = require('react-native-fbsdk-next') as FbsdkModule;
    } catch (e) {
        if (__DEV__) console.warn('Facebook sign-in hidden: the SDK failed to load.', e);
        fbsdk = null;
    }
    return fbsdk;
}

/** A nonce for iOS Limited Login (letters and digits only). */
const nonce = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`;

export default function FacebookSignInButton({ onToken, onError, loading, disabled }: FacebookSignInButtonProps) {
    const { theme } = useAuth();
    const [open, setOpen] = useState(false);
    const busy = loading || open;

    const sdk = FACEBOOK_SIGN_IN_CONFIGURED ? loadFbsdk() : null;
    if (!sdk) return <SocialPlaceholderButton provider="facebook" onPress={onError} />;
    const { LoginManager, AccessToken, AuthenticationToken } = sdk;

    const handlePress = async () => {
        setOpen(true);
        try {
            // A fresh login each time: shared devices must not reuse the last person's session.
            LoginManager.logOut();
            const result = await LoginManager.logInWithPermissions(FACEBOOK_PERMISSIONS, 'enabled', nonce());
            if (result.isCancelled) return;

            const access = await AccessToken.getCurrentAccessToken();
            let token: { access_token: string } | { authentication_token: string } | null = access?.accessToken ? { access_token: access.accessToken } : null;
            if (!token && Platform.OS === 'ios') {
                const auth = await AuthenticationToken.getAuthenticationTokenIOS();
                if (auth?.authenticationToken) token = { authentication_token: auth.authenticationToken };
            }
            LoginManager.logOut();
            if (!token) {
                onError(t("Facebook did not return a sign-in token. Please try again."));
                return;
            }
            setOpen(false);
            await onToken(token);
        } catch (error) {
            console.error('Facebook sign-in failed:', error);
            onError(t("Facebook sign-in failed. Please try again."));
        } finally {
            setOpen(false);
        }
    };

    return (
        <TouchableOpacity
            onPress={handlePress}
            disabled={busy || disabled}
            accessibilityRole="button"
            accessibilityLabel={t('Continue with Facebook')}
            style={{ backgroundColor: theme.surface, borderColor: theme.border }}
            className="w-full flex-row items-center justify-center gap-x-3 rounded-xl h-[52px] md:h-[44px] border active:opacity-90"
        >
            {busy ? (
                <ActivityIndicator color={theme.text} size="small" />
            ) : (
                <>
                    <FontAwesome name="facebook" size={18} color="#1877f2" />
                    <Text style={{ color: theme.text }} className="font-semibold text-base md:text-sm">
                        {t('Continue with Facebook')}
                    </Text>
                </>
            )}
        </TouchableOpacity>
    );
}
