// components/common/controlSizes.ts
//
// One sizing scale for search bars, buttons and screen titles, picked from the
// space the screen actually has (window minus the open sidebar). Phones get
// thumb-sized controls, wide web gets tighter desktop controls, very narrow
// phones get a compact step so a search bar and a button still fit side by side.

import { useContentWidth } from '@/context/ContentWidthContext';
import { Platform } from 'react-native';

export type ControlScale = 'compact' | 'phone' | 'wide';

export interface ControlSizes {
    scale: ControlScale;
    /** Height of search bars, inputs and default buttons. */
    height: number;
    /** Height of small (secondary toolbar) buttons. */
    smallHeight: number;
    /** Height of large (primary call to action) buttons. */
    largeHeight: number;
    radius: number;
    padX: number;
    icon: number;
    /** Button label size. */
    label: number;
    /** Typed text size. >= 16 on phones so iOS doesn't zoom on focus. */
    input: number;
    title: number;
    subtitle: number;
    /** Hide button labels next to an icon when space is this tight. */
    iconOnly: boolean;
}

const COMPACT_MAX = 360;
const WIDE_MIN = 760;

export function controlSizesFor(width: number): ControlSizes {
    if (width >= WIDE_MIN) {
        return {
            scale: 'wide', height: 40, smallHeight: 34, largeHeight: 46, radius: 12, padX: 14,
            icon: 16, label: 14, input: Platform.OS === 'web' ? 14 : 16, title: 22, subtitle: 13, iconOnly: false,
        };
    }
    if (width < COMPACT_MAX) {
        return {
            scale: 'compact', height: 42, smallHeight: 36, largeHeight: 48, radius: 12, padX: 12,
            icon: 17, label: 14, input: 16, title: 18, subtitle: 12, iconOnly: true,
        };
    }
    return {
        scale: 'phone', height: 46, smallHeight: 38, largeHeight: 52, radius: 14, padX: 14,
        icon: 18, label: 15, input: 16, title: 20, subtitle: 13, iconOnly: false,
    };
}

export function useControlSizes(): ControlSizes {
    return controlSizesFor(useContentWidth());
}

/**
 * Styles every single-line TextInput needs so Android doesn't clip the text
 * (its default vertical padding and font padding push text out of a fixed-
 * height box) and web doesn't draw the focus outline.
 */
export const singleLineInputFix = {
    paddingVertical: 0,
    paddingTop: 0,
    paddingBottom: 0,
    includeFontPadding: false,
    textAlignVertical: 'center' as const,
    ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}),
};
