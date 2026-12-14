// components/common/SearchBar.tsx
//
// The one search bar for the whole app (web + native). Soft filled pill that
// lights up on focus, sized from the screen (see controlSizes), clear button,
// optional trailing slot (scanner, filter count...). Text never clips on
// Android: the input has no vertical/font padding and is centred. Hints stay on
// one line: keep them brief, two or three key terms without "Search"
// (e.g. "Name, town or phone"); the magnifier already says what the box is for.

import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import React, { forwardRef, useState } from 'react';
import { Platform, Pressable, StyleProp, TextInput, TextInputProps, View, ViewStyle } from 'react-native';

import { singleLineInputFix, useControlSizes } from './controlSizes';
import { t } from '@/utils/i18n';

export interface SearchBarProps {
    value: string;
    onChangeText: (q: string) => void;
    placeholder?: string;
    onSubmit?: (q: string) => void;
    autoFocus?: boolean;
    /** 'auto' follows the screen size; 'sm' is the tighter toolbar size. */
    size?: 'auto' | 'sm';
    maxWidth?: number;
    /** Grow to fill a row (default true). */
    grow?: boolean;
    /** Extra control shown inside the bar, after the clear button. */
    trailing?: React.ReactNode;
    style?: StyleProp<ViewStyle>;
    className?: string;
    inputProps?: Omit<TextInputProps, 'value' | 'onChangeText' | 'placeholder' | 'style'>;
}

export const SearchBar = forwardRef<TextInput, SearchBarProps>(function SearchBar(
    { value, onChangeText, placeholder = 'Search…', onSubmit, autoFocus, size = 'auto', maxWidth, grow = true, trailing, style, className, inputProps },
    ref,
) {
    const { theme, isDarkMode } = useAuth();
    const s = useControlSizes();
    const [focused, setFocused] = useState(false);

    const height = size === 'sm' ? s.smallHeight : s.height;
    const fill = isDarkMode ? '#0f172a' : '#f1f5f9';
    const focusFill = isDarkMode ? '#0b1530' : '#ffffff';

    return (
        <View
            className={className}
            style={[
                {
                    height,
                    // grow uses flexBasis 0: in a column (a screen's list) that would squash the
                    // height to nothing, leaving only the icon. Never shorter than its own height.
                    minHeight: height,
                    minWidth: 0,
                    flexDirection: 'row',
                    alignItems: 'center',
                    paddingHorizontal: s.padX,
                    borderRadius: height / 2,
                    borderWidth: 1.5,
                    borderColor: focused ? theme.primary : isDarkMode ? '#1e293b' : 'transparent',
                    backgroundColor: focused ? focusFill : fill,
                    ...(grow ? { flexGrow: 1, flexShrink: 1, flexBasis: 0 } : {}),
                    ...(maxWidth ? { maxWidth } : {}),
                    ...(Platform.OS === 'web'
                        ? ({ transitionProperty: 'background-color, border-color, box-shadow', transitionDuration: '150ms', boxShadow: focused ? `0 0 0 3px ${theme.primary}22` : 'none' } as any)
                        : {}),
                },
                style,
            ]}
        >
            <Ionicons name="search" size={s.icon} color={focused ? theme.primary : theme.textDark} />
            <TextInput
                ref={ref}
                value={value}
                onChangeText={onChangeText}
                placeholder={placeholder}
                placeholderTextColor={isDarkMode ? '#64748b' : '#94a3b8'}
                autoFocus={autoFocus}
                autoCorrect={false}
                autoCapitalize="none"
                returnKeyType="search"
                // Strictly one line: on Android numberOfLines lets a long hint wrap onto a
                // second line inside the pill; single-line inputs cut it off with "…" instead.
                multiline={false}
                maxFontSizeMultiplier={1.3}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                onSubmitEditing={onSubmit ? (e) => onSubmit(e.nativeEvent.text) : undefined}
                {...inputProps}
                style={{
                    flex: 1,
                    minWidth: 0,
                    height: '100%',
                    marginLeft: 8,
                    color: theme.text,
                    fontFamily: theme.font.medium,
                    fontSize: size === 'sm' && s.scale === 'wide' ? 13 : s.input,
                    ...singleLineInputFix,
                }}
            />
            {value ? (
                <Pressable
                    onPress={() => onChangeText('')}
                    hitSlop={10}
                    accessibilityRole="button"
                    accessibilityLabel={t('Clear search')}
                    style={Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : undefined}
                >
                    <Ionicons name="close-circle" size={s.icon} color={theme.textDark} />
                </Pressable>
            ) : null}
            {trailing ? <View style={{ marginLeft: 8 }}>{trailing}</View> : null}
        </View>
    );
});

export default SearchBar;
