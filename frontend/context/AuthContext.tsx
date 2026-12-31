// context/AuthContext.tsx

import { setStorageScope } from '@/utils/storageScope';
import { useLocaleRefresh, t } from '@/utils/i18n';
import { muteSessionEnded, onSessionEnded, resetSessionEnded } from '@/utils/sessionEvents';
import { jwtDecode } from 'jwt-decode';
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useState,
} from 'react';
import { ActivityIndicator, Alert, Platform, StyleSheet, Text, View } from 'react-native';

let SecureStore: any = null;
if (Platform.OS !== 'web') {
    SecureStore = require('expo-secure-store');
}

export interface UserRole {
    id: string;
    cluster: string;
    owner: string;
    entity: string;
    entity_title: string;
    entity_type?: string;
    level: string;
    title: string;
    value: string;
}

export interface UserProfile {
    id: string;
    email: string;
    name: string;
    roles: UserRole[];

    /** Top-level entity context fields from JWT */
    entity?: string;
    entity_id?: string;
    entity_type?: string;
    entity_title?: string;
    /** Saccos: what it does (SAVINGS / MATATU / BODABODA); null = nobody has picked (utils/saccoActivities). */
    sacco_activities?: ('SAVINGS' | 'MATATU' | 'BODABODA')[] | null;
    /** The business is a demo one (backend core/demo.py): demo-only tools show only here. */
    entity_is_demo?: boolean;
    monthly_subscription?: string | number;
    entity_registration_fee?: string | number;
    entity_trial_done?: string | boolean;
    documents_uploaded?: string | boolean;
    marital_status?: string;

    // Allow any other fields from the JWT
    [key: string]: any;
}

/* =========================================================
 * Brand palette
 * ======================================================= */

export const PALETTE = {
    // WaziPOS cobalt: buttons, links, highlights
    primary: '#2a6ff3',
    primaryDark: '#1d4fd8',
    primaryLight: '#5b9dff',
    primarySoft: 'rgba(42,111,243,0.12)',

    success: '#10b981',
    successDark: '#047857',
    successLight: '#34d399',
    successSoft: 'rgba(16,185,129,0.12)',

    warning: '#f59e0b',
    warningDark: '#b45309',
    warningLight: '#fbbf24',
    warningSoft: 'rgba(245,158,11,0.14)',

    danger: '#ef4444',
    dangerDark: '#b91c1c',
    dangerLight: '#f87171',
    dangerSoft: 'rgba(239,68,68,0.12)',

    // Sky: the second stop of the brand gradient (cobalt -> sky)
    accent: '#22b8f0',
    accentDark: '#0284c7',
    accentLight: '#67d4fb',
    accentSoft: 'rgba(34,184,240,0.14)',

    info: '#2a6ff3',
    infoDark: '#1d4fd8',
    infoLight: '#5b9dff',
    infoSoft: 'rgba(42,111,243,0.12)',

    neutral: '#5b6785',
    neutralStrong: '#33405f',
    neutralMuted: '#7a86a3',
    neutralSubtle: '#9aa5bf',

    // Deep navy: dark bands, dark mode
    navy: '#0b1733',
    navyLight: '#13244d',
} as const;

/** The brand gradient (cobalt -> sky), for headlines, hero tiles and buttons. */
export const BRAND_GRADIENT = [PALETTE.primary, PALETTE.accent] as const;

/* =========================================================
 * Theme
 * ======================================================= */

export interface ThemeColors {
    primary: string;
    primaryDark: string;
    primaryLight: string;
    primarySoft: string;

    success: string;
    successDark: string;
    successLight: string;
    successSoft: string;

    warning: string;
    warningDark: string;
    warningLight: string;
    warningSoft: string;

    danger: string;
    dangerDark: string;
    dangerLight: string;
    dangerSoft: string;

    accent: string;
    accentDark: string;
    accentLight: string;
    accentSoft: string;

    info: string;
    infoDark: string;
    infoLight: string;
    infoSoft: string;

    neutral: string;
    neutralStrong: string;
    neutralMuted: string;
    neutralSubtle: string;

    navy: string;
    navyLight: string;

    background: string;
    panel: string;
    surface: string;
    surfaceAlt: string;
    border: string;
    borderStrong: string;

    text: string;
    textMuted: string;
    textSubtle: string;
    textInverse: string;
}

/**
 * Every palette colour is available both as `theme.colors.x` and directly as
 * `theme.x` (many screens read `theme.surfaceAlt`, `theme.danger`, ...), plus
 * `theme.isDarkMode` for components that only receive the theme.
 */
export interface ThemeShape extends ThemeColors {
    colors: ThemeColors;
    isDarkMode: boolean;
    /** Alias of textSubtle (used by a few older screens). */
    textLight: string;

    background: string;
    panel: string;
    surface: string;
    border: string;
    primary: string;
    text: string;
    textDark: string;

    font: {
        light: string;
        regular: string;
        medium: string;
        semibold: string;
        bold: string;
        italic: string;
        mono: string;
    };
    fontSize: {
        xs: number;
        sm: number;
        base: number;
        lg: number;
        xl: number;
        xxl: number;
    };
}

interface AuthContextType {
    user: UserProfile | null;
    token: string;
    isDarkMode: boolean;
    isLoading: boolean;
    theme: ThemeShape;
    login: (token: string) => Promise<void>;
    logout: () => Promise<void>;
    /** Signs this device out without telling the API (its session has already ended there). */
    logoutLocal: () => Promise<void>;
    toggleTheme: () => void;
    /** Changes on every sign-in / business switch; the app tree is keyed on it so it remounts fresh. */
    sessionKey: number;
}

const AuthContext = createContext<
    AuthContextType | undefined
>(undefined);

const TOKEN_KEY = 'wazipos_auth_token';

/** Yes / no (web: browser confirm). */
function confirmAsync(title: string, message: string, okLabel: string): Promise<boolean> {
    if (Platform.OS === 'web' && typeof window !== 'undefined') return Promise.resolve(window.confirm(`${title}\n\n${message}`));
    return new Promise((resolve) =>
        Alert.alert(
            title,
            message,
            [
                { text: t('Cancel'), style: 'cancel', onPress: () => resolve(false) },
                { text: okLabel, style: 'destructive', onPress: () => resolve(true) },
            ],
            { cancelable: true, onDismiss: () => resolve(false) }
        )
    );
}

/* =========================================================
 * Fonts
 * ======================================================= */

const FONTS = {
    light: Platform.OS === 'web' ? 'Inter-Light, system-ui, sans-serif' : 'Inter-Light',
    regular: Platform.OS === 'web' ? 'Inter, system-ui, sans-serif' : 'Inter-Regular',
    medium: Platform.OS === 'web' ? 'Inter-Medium, system-ui, sans-serif' : 'Inter-Medium',
    semibold: Platform.OS === 'web' ? 'Inter-SemiBold, system-ui, sans-serif' : 'Inter-SemiBold',
    bold: Platform.OS === 'web' ? 'Inter-Bold, system-ui, sans-serif' : 'Inter-Bold',
    italic: Platform.OS === 'web' ? 'Inter-Italic, system-ui, sans-serif' : 'Inter-Italic',
    mono: Platform.OS === 'web' ? 'JetBrains Mono, ui-monospace, monospace' : 'JetBrainsMono',
};

const FONT_SIZES = {
    xs: 11,
    sm: 13,
    base: 15,
    lg: 17,
    xl: 21,
    xxl: 26,
};

export function AuthProvider({
    children,
}: {
    children: React.ReactNode;
}) {
    const [user, setUser] = useState<UserProfile | null>(null);
    const [token, setToken] = useState('');
    const [isDarkMode, setIsDarkMode] = useState<boolean>(false);
    const [isLoading, setIsLoading] = useState<boolean>(true);
    const [sessionKey, setSessionKey] = useState(0);
    /** While switching business: its title, for the overlay that covers the sign-out / sign-in. */
    const [switchingTo, setSwitchingTo] = useState<string | null>(null);

    const theme = useMemo<ThemeShape>(() => {
        const colors: ThemeColors = {
            primary: PALETTE.primary,
            primaryDark: PALETTE.primaryDark,
            primaryLight: PALETTE.primaryLight,
            primarySoft: PALETTE.primarySoft,

            success: PALETTE.success,
            successDark: PALETTE.successDark,
            successLight: PALETTE.successLight,
            successSoft: PALETTE.successSoft,

            warning: PALETTE.warning,
            warningDark: PALETTE.warningDark,
            warningLight: PALETTE.warningLight,
            warningSoft: PALETTE.warningSoft,

            danger: PALETTE.danger,
            dangerDark: PALETTE.dangerDark,
            dangerLight: PALETTE.dangerLight,
            dangerSoft: PALETTE.dangerSoft,

            accent: PALETTE.accent,
            accentDark: PALETTE.accentDark,
            accentLight: PALETTE.accentLight,
            accentSoft: PALETTE.accentSoft,

            info: PALETTE.info,
            infoDark: PALETTE.infoDark,
            infoLight: PALETTE.infoLight,
            infoSoft: PALETTE.infoSoft,

            neutral: PALETTE.neutral,
            neutralStrong: PALETTE.neutralStrong,
            neutralMuted: PALETTE.neutralMuted,
            neutralSubtle: PALETTE.neutralSubtle,

            navy: PALETTE.navy,
            navyLight: PALETTE.navyLight,

            background: isDarkMode ? '#08122b' : '#f5f8ff',
            panel: isDarkMode ? '#0f1d40' : '#ffffff',
            surface: isDarkMode ? '#0f1d40' : '#ffffff',
            surfaceAlt: isDarkMode ? '#060e22' : '#eef3fd',
            border: isDarkMode ? '#1e2e57' : '#e1e8f5',
            borderStrong: isDarkMode ? '#2c3f70' : '#c9d5ec',

            text: isDarkMode ? '#f3f6ff' : '#0b1733',
            textMuted: isDarkMode ? '#a8b5d6' : '#3c4a6b',
            textSubtle: isDarkMode ? '#7584a8' : '#6b7a99',
            textInverse: isDarkMode ? '#0b1733' : '#ffffff',
        };

        return {
            // Top-level copies of the palette (theme.surfaceAlt, theme.danger, ...)
            ...colors,
            colors,
            isDarkMode,
            textLight: colors.textSubtle,
            background: colors.background,
            panel: colors.panel,
            surface: colors.surface,
            border: colors.border,
            primary: colors.primary,
            text: colors.text,
            textDark: colors.textMuted,
            font: FONTS,
            fontSize: FONT_SIZES,
        };
    }, [isDarkMode]);

    /* -------- Bootstrap from stored token -------- */
    useEffect(() => {
        async function bootstrapAsync() {
            try {
                let stored: string | null = null;

                if (Platform.OS === 'web') {
                    stored = localStorage.getItem(TOKEN_KEY);
                } else if (SecureStore) {
                    stored = await SecureStore.getItemAsync(TOKEN_KEY);
                }

                if (stored) {
                    const decoded: any = jwtDecode(stored);
                    // This person + business's own space on the device (utils/storageScope).
                    await setStorageScope(decoded);
                    setUser(decoded);
                    setToken(stored);
                } else {
                    await setStorageScope(null);
                }
            } catch (e) {
                console.error('Failed to restore token from persistent storage:', e);
                setUser(null);
            } finally {
                setIsLoading(false);
            }
        }

        bootstrapAsync();
    }, []);

    /* ---------------------------------------------------------
     * Login
     * ------------------------------------------------------- */
    const login = useCallback(async (rawToken: string) => {
        try {
            if (!rawToken) {
                throw new Error(t('Invalid string token incoming payload parameter.'));
            }

            const decodedUser = jwtDecode<UserProfile>(rawToken);

            // A session already exists: switching business (My businesses, a new business
            // from Start selling / the set-up wizard) or a stale session:
            //   1. drop the token: every sync provider goes idle and closes its socket,
            //   2. switch to the new person + business's own storage space (nothing is
            //      wiped — the previous space stays on the device for when they return),
            //   3. then the new token is stored and the whole app remounts, so every
            //      provider loads that space and syncs for the new entity type (utils/syncPlan).
            let previous: string | null = null;
            if (Platform.OS === 'web') previous = localStorage.getItem(TOKEN_KEY);
            else if (SecureStore) previous = await SecureStore.getItemAsync(TOKEN_KEY);
            if (previous) {
                setSwitchingTo(String(decodedUser.entity_title || 'your account'));
                setToken('');
                if (Platform.OS === 'web') localStorage.removeItem(TOKEN_KEY);
                else if (SecureStore) await SecureStore.deleteItemAsync(TOKEN_KEY).catch(() => undefined);
            }
            // Nothing is wiped: this person + business gets their own space on the device and
            // finds it as they left it, unsent work included (utils/storageScope).
            await setStorageScope(decodedUser);

            if (Platform.OS === 'web') {
                localStorage.setItem(TOKEN_KEY, rawToken);
            } else if (SecureStore) {
                await SecureStore.setItemAsync(TOKEN_KEY, rawToken);
            }
            resetSessionEnded(); // a fresh session: listen for it ending again

            console.log('Authentication profile session initialized successfully for:', decodedUser.name);

            if (Platform.OS === 'web' && typeof window !== 'undefined') {
                // Full page load on the dashboard: every screen and store starts afresh
                // from the new token (a plain reload would stay on /login or the switch screen).
                window.location.replace('/');
                return;
            }

            // Native: remount the whole app tree (see SessionScope in app/_layout.tsx) so
            // providers and screens refetch for the new entity; callers then go to /(tabs).
            setUser(decodedUser);
            setToken(rawToken);
            setSessionKey((k) => k + 1);
            setSwitchingTo(null);
        } catch (error) {
            setSwitchingTo(null);
            console.error('Login Engine Decode Processing Failure:', error);
            throw error;
        }
    }, []);

    /* ---------------------------------------------------------
     * Logout
     * ------------------------------------------------------- */
    const signOut = useCallback(async (byUser: boolean) => {
        if (byUser) {
            const guard = require('@/utils/offlineGuard');
            // 1. Send what was made offline while this sign-in still works.
            try {
                const { uploadPendingCustomerOrders } = require('@/services/customerOrderUploader');
                const { uploadPendingWholesaleOrders } = require('@/services/wholesaleOrderUploader');
                const { flushDiningOutbox } = require('@/services/diningOutbox');
                await Promise.race([
                    Promise.allSettled([uploadPendingCustomerOrders(), uploadPendingWholesaleOrders(), flushDiningOutbox()]),
                    new Promise((r) => setTimeout(r, 10000)),
                ]);
            } catch {
                // offline: said below
            }
            // 2. Nothing is deleted on sign-out (utils/storageScope), but say what is still waiting.
            const pending = await guard.unsyncedSummary();
            // The server keeps what this device holds, so the admins hear if a staff member
            // signs out with work unsent (utils/unsentReporter).
            await require('@/utils/unsentReporter').reportUnsentWork(true);
            if (pending.total > 0) {
                const ok = await confirmAsync(
                    t("Some work has not been sent yet"),
                    t("{value} on this device haven't reached the server yet.\n\nThey stay safely on this device and are sent the next time you sign in here. Sign out anyway?", { value: guard.describeUnsynced(pending.items) }),
                    'Sign out'
                );
                if (!ok) return;
            }

            // Native: stop this device getting the account's order / payout notices
            // (best effort, while the session is still valid; hooks/usePushRegistration.ts).
            if (Platform.OS !== 'web') {
                try {
                    const usersApi = require('@/api/usersApi').default;
                    await Promise.race([usersApi.updateNotificationToken(''), new Promise((r) => setTimeout(r, 3000))]);
                } catch {
                    // never block sign-out
                }
            }
            // Signing out on purpose: requests still in flight may now get "session ended"; don't alert.
            muteSessionEnded();
            // End this device's sign-in session on the server (one device at a time;
            // backend authentication/sessions_api.py). Best effort.
            try {
                const sessionsApi = require('@/api/sessionsApi').default;
                await Promise.race([sessionsApi.logout(), new Promise((r) => setTimeout(r, 3000))]);
            } catch {
                // offline: the session simply ends when the account next signs in
            }
        }

        // Only the sign-in goes. This person's data stays in their own space on the device
        // (utils/storageScope); only uninstalling the app removes it.
        try {
            if (Platform.OS === 'web') {
                localStorage.removeItem(TOKEN_KEY);
            } else if (SecureStore) {
                await SecureStore.deleteItemAsync(TOKEN_KEY);
            }
            await setStorageScope(null);
        } catch (e) {
            console.error('Sign-out storage error:', e);
        } finally {
            setUser(null);
            setToken('');

            if (Platform.OS === 'web' && typeof window !== 'undefined') {
                window.location.reload();
            }
        }
    }, []);

    const logout = useCallback(() => signOut(true), [signOut]);
    const logoutLocal = useCallback(() => signOut(false), [signOut]);

    /* -------- Signed out elsewhere: one device at a time (utils/sessionEvents.ts) -------- */
    useEffect(
        () =>
            onSessionEnded((reason) => {
                if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(reason);
                else Alert.alert(t('Signed out'), reason);
                void logoutLocal();
            }),
        [logoutLocal]
    );

    const toggleTheme = useCallback(() => {
        setIsDarkMode((prev) => !prev);
    }, []);

    const value = useMemo<AuthContextType>(
        () => ({
            user,
            token,
            isDarkMode,
            isLoading,
            theme,
            login,
            logout,
            logoutLocal,
            toggleTheme,
            sessionKey,
        }),
        [user, token, isDarkMode, isLoading, theme, login, logout, logoutLocal, toggleTheme, sessionKey]
    );

    return (
        <AuthContext.Provider value={value}>
            {children}
            {switchingTo ? (
                <View style={[StyleSheet.absoluteFill, { zIndex: 9999, elevation: 9999, alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24, backgroundColor: theme.background }]}>
                    <ActivityIndicator size="large" color={theme.primary} />
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 17, textAlign: 'center' }}>{t('Switching to {switchingTo}…', { switchingTo })}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, textAlign: 'center', maxWidth: 320 }}>
                        {t('Signing out, clearing this device and loading fresh data.')}
                    </Text>
                </View>
            ) : null}
        </AuthContext.Provider>
    );
}

export function useAuth() {
    const context = useContext(AuthContext);
    // Almost every component reads useAuth(): subscribing here re-renders them all when the
    // language changes, so a plain t('…') (utils/i18n) anywhere in them updates at once.
    useLocaleRefresh();
    if (context === undefined) {
        throw new Error('useAuth must be wrapped explicitly inside an <AuthProvider />.');
    }
    return context;
}