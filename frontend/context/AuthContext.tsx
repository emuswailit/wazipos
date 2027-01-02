// context/AuthContext.tsx

import { setStorageScope } from '@/utils/storageScope';
import { useLocaleRefresh, t } from '@/utils/i18n';
import { muteSessionEnded, onSessionEnded, resetSessionEnded } from '@/utils/sessionEvents';
import { lookOf, readLook, saveLook, setCurrentLook, type LookKey } from '@/utils/looks';
import { jwtDecode } from 'jwt-decode';
import React, {
    createContext,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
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
    primary: '#1D4DFF',
    primaryDark: '#1638C2',
    primaryLight: '#8FABFF',
    primarySoft: 'rgba(29,77,255,0.10)',

    // Status is told by an icon and a word, not by colour: good news is cobalt, waiting is slate.
    success: '#1D4DFF',
    successDark: '#1638C2',
    successLight: '#8FABFF',
    successSoft: 'rgba(29,77,255,0.10)',

    warning: '#4A5675',
    warningDark: '#33405f',
    warningLight: '#A9B6D6',
    warningSoft: 'rgba(74,86,117,0.12)',

    // The one other colour: something failed, or will be removed.
    danger: '#B3261E',
    dangerDark: '#8C1D18',
    dangerLight: '#F2847C',
    dangerSoft: 'rgba(179,38,30,0.10)',

    // Same as primary: no gradients, so anything painted primary -> accent is one flat cobalt.
    accent: '#1D4DFF',
    accentDark: '#1638C2',
    accentLight: '#8FABFF',
    accentSoft: 'rgba(29,77,255,0.10)',

    // Mango: only for the one main button on a screen, with Ink text.
    cta: '#FFC02E',
    ctaText: '#0A1430',
    pale: '#B9C8F7',
    mist: '#EEF2FB',

    info: '#1D4DFF',
    infoDark: '#1638C2',
    infoLight: '#8FABFF',
    infoSoft: 'rgba(29,77,255,0.10)',

    neutral: '#5b6785',
    neutralStrong: '#33405f',
    neutralMuted: '#7a86a3',
    neutralSubtle: '#9aa5bf',

    // Ink: text, dark bands, dark mode
    navy: '#0A1430',
    navyLight: '#182549',
} as const;

/** Once cobalt -> sky; now both stops are cobalt (flat colour). Kept for the screens that read it. */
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

    /** Main button of a screen (one per screen) and its text. */
    cta: string;
    ctaText: string;
    /** Cobalt block behind a screen's title or balance (white text on it). */
    hero: string;
    pale: string;
    mist: string;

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
        /** Big money figures, shop signs and headlines. */
        black: string;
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
    /** The colour the person picked under Profile > Look and feel (utils/looks). */
    look: LookKey;
    setLook: (key: LookKey) => void;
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

const webFont = (name: string) => (Platform.OS === 'web' ? `${name}, system-ui, sans-serif` : name);

/** Rubik for everything: Latin, Cyrillic, Arabic and Hebrew in one family. */
const FONTS = {
    light: webFont('Rubik-Regular'),
    regular: webFont('Rubik-Regular'),
    medium: webFont('Rubik-Medium'),
    semibold: webFont('Rubik-SemiBold'),
    bold: webFont('Rubik-Bold'),
    black: webFont('Rubik-ExtraBold'),
    italic: webFont('Rubik-Regular'),
    mono: Platform.OS === 'web' ? 'JetBrains Mono, ui-monospace, monospace' : 'JetBrainsMono',
};

const FONT_SIZES = {
    xs: 12,
    sm: 14,
    base: 16,
    lg: 18,
    xl: 22,
    xxl: 28,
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

    const [look, setLookKey] = useState<LookKey>('blue');

    const theme = useMemo<ThemeShape>(() => {
        const l = lookOf(look);
        setCurrentLook(l, isDarkMode);
        const soft = isDarkMode ? `${l.light}29` : `${l.primary}1A`;
        const colors: ThemeColors = {
            // A lighter shade on the dark background, so links and icons stay readable at night.
            primary: isDarkMode ? l.primaryNight : l.primary,
            primaryDark: l.primaryDark,
            primaryLight: l.light,
            primarySoft: soft,

            success: isDarkMode ? l.light : l.primary,
            successDark: l.primaryDark,
            successLight: l.light,
            successSoft: soft,

            warning: isDarkMode ? '#A9B6D6' : PALETTE.warning,
            warningDark: PALETTE.warningDark,
            warningLight: PALETTE.warningLight,
            warningSoft: isDarkMode ? 'rgba(169,182,214,0.14)' : PALETTE.warningSoft,

            danger: isDarkMode ? '#F2847C' : PALETTE.danger,
            dangerDark: PALETTE.dangerDark,
            dangerLight: PALETTE.dangerLight,
            dangerSoft: isDarkMode ? 'rgba(242,132,124,0.16)' : PALETTE.dangerSoft,

            accent: isDarkMode ? l.primaryNight : l.primary,
            accentDark: l.primaryDark,
            accentLight: l.light,
            accentSoft: soft,

            info: isDarkMode ? l.light : l.primary,
            infoDark: l.primaryDark,
            infoLight: l.light,
            infoSoft: soft,

            neutral: PALETTE.neutral,
            neutralStrong: PALETTE.neutralStrong,
            neutralMuted: PALETTE.neutralMuted,
            neutralSubtle: PALETTE.neutralSubtle,

            navy: l.ink,
            navyLight: l.nightField,

            cta: l.cta,
            ctaText: l.ctaText,
            hero: isDarkMode ? l.primaryDark : l.primary,
            pale: l.pale,
            mist: isDarkMode ? l.nightField : l.mist,

            background: isDarkMode ? l.ink : '#FFFFFF',
            panel: isDarkMode ? l.nightPanel : '#FFFFFF',
            surface: isDarkMode ? l.nightPanel : '#FFFFFF',
            surfaceAlt: isDarkMode ? l.nightField : l.mist,
            border: isDarkMode ? l.nightLine : l.line,
            borderStrong: isDarkMode ? l.nightLine : l.pale,

            text: isDarkMode ? '#FFFFFF' : l.ink,
            textMuted: isDarkMode ? '#A9B6D6' : '#4A5675',
            textSubtle: isDarkMode ? '#8C9AC0' : '#5D6987',
            textInverse: isDarkMode ? l.ink : '#FFFFFF',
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
    }, [isDarkMode, look]);

    /* -------- Bootstrap from stored token -------- */
    useEffect(() => {
        async function bootstrapAsync() {
            try {
                // The look first, so the first screen is drawn in it.
                const saved = await readLook();
                setLookKey(saved.look);
                setIsDarkMode(saved.dark);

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
    const signedIn = useRef(false);
    signedIn.current = !!user;
    useEffect(
        () =>
            onSessionEnded((reason) => {
                if (!signedIn.current) return resetSessionEnded(); // just browsing: nothing to sign out of
                if (Platform.OS === 'web' && typeof window !== 'undefined') window.alert(reason);
                else Alert.alert(t('Signed out'), reason);
                void logoutLocal();
            }),
        [logoutLocal]
    );

    const toggleTheme = useCallback(() => {
        setIsDarkMode(!isDarkMode);
        void saveLook({ look, dark: !isDarkMode });
    }, [look, isDarkMode]);

    const setLook = useCallback(
        (key: LookKey) => {
            setLookKey(key);
            void saveLook({ look: key, dark: isDarkMode });
        },
        [isDarkMode]
    );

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
            look,
            setLook,
            sessionKey,
        }),
        [user, token, isDarkMode, isLoading, theme, login, logout, logoutLocal, toggleTheme, look, setLook, sessionKey]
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