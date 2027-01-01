// components/common/listScreen/tokens.ts
//
// Shared layout rules and colours for list screens (web + native).

import { useAuth } from '@/context/AuthContext';
import { useContentWidth } from '@/context/ContentWidthContext';
import { Platform } from 'react-native';

/** Wide web screens get the paginated table; native apps and narrow web get cards. */
export const LIST_MAX_WIDTH = 1600;

export const isWeb = Platform.OS === 'web';
export const webPointer = isWeb ? ({ cursor: 'pointer' } as any) : {};
export const webNoOutline = isWeb ? ({ outlineStyle: 'none' } as any) : {};

/**
 * Mobile first: below this much screen width (window minus the open sidebar)
 * lists are cards; at or above it they are tables. One value for the whole app.
 */
export const TABLE_MIN_WIDTH = 760;

/** True when the screen has room for a table. */
export function useIsWide(): boolean {
    return useContentWidth() >= TABLE_MIN_WIDTH;
}

/** 'web' (table) on wide screens, 'mobile' (cards) on phones and narrow windows. */
export function useListVariant(): 'web' | 'mobile' {
    return useIsWide() ? 'web' : 'mobile';
}

/** Theme-aware surface colours used across the list kit. */
export function useListTokens() {
    const { theme, isDarkMode } = useAuth();
    return {
        theme,
        isDarkMode,
        border: theme.border,
        rowBorder: theme.border,
        headerBg: theme.surfaceAlt,
        inputBg: theme.surfaceAlt,
        chipBg: theme.surfaceAlt,
        hoverBg: isDarkMode ? 'rgba(148,163,184,0.06)' : 'rgba(15,23,42,0.025)',
        divider: isDarkMode ? 'rgba(148,163,184,0.12)' : 'rgba(15,23,42,0.06)',
        cardBorder: theme.border,
        tableShadow: isWeb ? ({ boxShadow: 'none' } as any) : {},
        cardShadow: isWeb
            ? ({ boxShadow: 'none' } as any)
            : { shadowOpacity: 0, elevation: 0 },
    };
}
