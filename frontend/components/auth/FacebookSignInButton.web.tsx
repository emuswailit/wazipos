// components/auth/FacebookSignInButton.web.tsx
//
// Web: Facebook login through Facebook's JavaScript SDK (popup). Needs only
// EXPO_PUBLIC_FACEBOOK_APP_ID, and the site's domain added to the app's
// "App domains" and Facebook Login "Allowed domains for the JavaScript SDK".

import { useAuth } from '@/context/AuthContext';
import { FontAwesome } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Text, TouchableOpacity } from 'react-native';

import { FACEBOOK_APP_ID, FACEBOOK_PERMISSIONS, type FacebookSignInButtonProps } from './facebookSignInTypes';
import SocialPlaceholderButton from './SocialPlaceholderButton';
import { t } from '@/utils/i18n';

export { FACEBOOK_APP_ID } from './facebookSignInTypes';
export const FACEBOOK_SIGN_IN_CONFIGURED = FACEBOOK_APP_ID.length > 0;

const SDK_SRC = 'https://connect.facebook.net/en_US/sdk.js';
/** Facebook refuses FB.login on http pages (e.g. the Expo dev server), so check first. */
const IS_HTTPS = typeof window !== 'undefined' && window.location?.protocol === 'https:';
const HTTPS_ONLY_MESSAGE =
    'Facebook sign-in works only on the secure (https) site. Use email, phone or Google here, or open the https address.';
const GRAPH_VERSION = 'v21.0';
let sdkPromise: Promise<any> | null = null;

/** Loads and initialises the Facebook JS SDK once per page. */
function loadFacebookSdk(): Promise<any> {
    const w = window as any;
    if (w.FB) return Promise.resolve(w.FB);
    if (!sdkPromise) {
        sdkPromise = new Promise((resolve, reject) => {
            w.fbAsyncInit = () => {
                w.FB.init({ appId: FACEBOOK_APP_ID, cookie: false, xfbml: false, version: GRAPH_VERSION });
                resolve(w.FB);
            };
            const script = document.createElement('script');
            script.src = SDK_SRC;
            script.async = true;
            script.defer = true;
            script.crossOrigin = 'anonymous';
            script.onerror = () => {
                sdkPromise = null;
                reject(new Error(t('Failed to load the Facebook SDK')));
            };
            document.head.appendChild(script);
        });
    }
    return sdkPromise;
}

export default function FacebookSignInButton({ onToken, onError, loading, disabled }: FacebookSignInButtonProps) {
    const { theme } = useAuth();
    const [ready, setReady] = useState(false);
    const [open, setOpen] = useState(false);

    useEffect(() => {
        if (!FACEBOOK_SIGN_IN_CONFIGURED || !IS_HTTPS) return;
        let cancelled = false;
        loadFacebookSdk()
            .then(() => !cancelled && setReady(true))
            .catch((e) => {
                console.error(e);
                if (!cancelled) onError(t("Facebook sign-in is unavailable right now. Check your connection."));
            });
        return () => {
            cancelled = true;
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    if (!FACEBOOK_SIGN_IN_CONFIGURED) return <SocialPlaceholderButton provider="facebook" onPress={onError} />;

    // FB.login must run straight from the click (popup blockers), so the SDK is loaded beforehand.
    const handlePress = () => {
        if (!IS_HTTPS) {
            onError(HTTPS_ONLY_MESSAGE);
            return;
        }
        const FB = (window as any).FB;
        if (!FB) return;
        setOpen(true);
        FB.login(
            (response: any) => {
                setOpen(false);
                const accessToken = response?.authResponse?.accessToken;
                if (response?.status !== 'connected' || !accessToken) return; // closed or declined
                void onToken({ access_token: accessToken });
            },
            { scope: FACEBOOK_PERMISSIONS.join(','), auth_type: 'rerequest' }
        );
    };

    const busy = loading || open || (IS_HTTPS && !ready);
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
