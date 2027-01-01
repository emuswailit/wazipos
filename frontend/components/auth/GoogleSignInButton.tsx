import { C } from '@/utils/looks';
import { useAuth } from "@/context/AuthContext";
import SocialPlaceholderButton from "./SocialPlaceholderButton";
import { FontAwesome } from "@expo/vector-icons";
import { useState } from "react";
import { ActivityIndicator, Text, TouchableOpacity } from "react-native";
import { GOOGLE_IOS_CLIENT_ID, GOOGLE_SIGN_IN_CONFIGURED, GOOGLE_WEB_CLIENT_ID, GoogleSignInButtonProps, noteGoogleSignInNotConfigured } from "./googleSignInTypes";
import { t } from '@/utils/i18n';

/*
 * The Google Sign-In library needs its native module, which only exists in a build made
 * after the library was installed (npx expo prebuild / expo run:android). Importing it
 * statically crashes the whole login route on older builds and in Expo Go, so it is
 * loaded lazily: if the native module is missing, the button simply doesn't render.
 */
type GoogleSigninModule = typeof import("@react-native-google-signin/google-signin");
let googleModule: GoogleSigninModule | null | undefined;

function loadGoogleSignin(): GoogleSigninModule | null {
    if (googleModule !== undefined) return googleModule;
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        googleModule = require("@react-native-google-signin/google-signin") as GoogleSigninModule;
    } catch (e) {
        if (__DEV__) {
            console.warn(
                "Google Sign-In hidden: its native module isn't in this build. Rebuild the app (npx expo run:android / run:ios) to enable it.",
                e
            );
        }
        googleModule = null;
    }
    return googleModule;
}

let configured = false;

function ensureConfigured() {
    if (configured) return;
    const { GoogleSignin } = loadGoogleSignin()!;
    GoogleSignin.configure({
        // The Web client ID makes Google issue an ID token our backend can verify.
        webClientId: GOOGLE_WEB_CLIENT_ID,
        iosClientId: GOOGLE_IOS_CLIENT_ID || undefined,
        offlineAccess: false,
    });
    configured = true;
}

/** Android / iOS: native Google account picker via @react-native-google-signin. */
export default function GoogleSignInButton({ onIdToken, onError, loading, disabled }: GoogleSignInButtonProps) {
    const { theme } = useAuth();
    const [pickerOpen, setPickerOpen] = useState(false);
    const busy = loading || pickerOpen;

    if (!GOOGLE_SIGN_IN_CONFIGURED) {
        noteGoogleSignInNotConfigured();
        return <SocialPlaceholderButton provider="google" onPress={onError} />;
    }

    const google = loadGoogleSignin();
    // Native module not in this build (Expo Go / an older dev build): show the
    // "coming soon" button instead of crashing or vanishing.
    if (!google) return <SocialPlaceholderButton provider="google" onPress={onError} />;
    const { GoogleSignin, isErrorWithCode, isSuccessResponse, statusCodes } = google;

    const handlePress = async () => {
        setPickerOpen(true);
        try {
            ensureConfigured();
            await GoogleSignin.hasPlayServices({ showPlayServicesUpdateDialog: true });
            const response = await GoogleSignin.signIn();

            if (!isSuccessResponse(response)) return; // user closed the account picker

            const idToken = response.data.idToken;
            // Forget the Google session so the account picker shows again next time (shared POS devices).
            GoogleSignin.signOut().catch(() => {});

            if (!idToken) {
                onError(t("Google did not return a sign-in token. Please try again."));
                return;
            }
            setPickerOpen(false);
            await onIdToken(idToken);
        } catch (error) {
            if (isErrorWithCode(error)) {
                switch (error.code) {
                    case statusCodes.SIGN_IN_CANCELLED:
                    case statusCodes.IN_PROGRESS:
                        return;
                    case statusCodes.PLAY_SERVICES_NOT_AVAILABLE:
                        onError("Google Play Services is unavailable or out of date on this device.");
                        return;
                }
                // 10 / DEVELOPER_ERROR: Google Cloud has no Android OAuth client for this
                // package name + the SHA-1 of the key this build was signed with.
                if (String(error.code) === "10" || String(error.code) === "DEVELOPER_ERROR") {
                    console.error("Google Sign-In DEVELOPER_ERROR: add an Android OAuth client for this package and signing-key SHA-1.", error);
                    onError(t("Google sign-in isn't set up for this app build yet (code 10). Please sign in with your email or phone for now."));
                    return;
                }
            }
            console.error("Google Sign-In failed:", error);
            onError(t("Google sign-in failed. Please try again."));
        } finally {
            setPickerOpen(false);
        }
    };

    return (
        <TouchableOpacity
            onPress={handlePress}
            disabled={busy || disabled}
            accessibilityRole="button"
            accessibilityLabel={t('Continue with Google')}
            style={{ backgroundColor: theme.surface, borderColor: theme.border }}
            className="w-full flex-row items-center justify-center gap-x-3 rounded-xl h-[52px] md:h-[44px] border active:opacity-90"
        >
            {busy ? (
                <ActivityIndicator color={theme.text} size="small" />
            ) : (
                <>
                    <FontAwesome name="google" size={18} color={C.strong} />
                    <Text style={{ color: theme.text }} className="font-semibold text-base md:text-sm">
                        {t('Continue with Google')}
                    </Text>
                </>
            )}
        </TouchableOpacity>
    );
}
