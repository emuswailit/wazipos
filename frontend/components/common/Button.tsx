// components/common/Button.tsx
//
// The standard button (web + native). Sizes follow the screen (see
// controlSizes) unless a size is given; icon-only on very narrow phones when
// `collapse` is set, so a toolbar button never squeezes the search bar.

import { t, tr } from '@/utils/i18n';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import React, { ReactNode } from 'react';
import { ActivityIndicator, Platform, StyleProp, Text, View, ViewStyle } from 'react-native';
import { Pressable } from './StablePressable';

import { useControlSizes } from './controlSizes';

export type ButtonVariant = 'primary' | 'secondary' | 'outline' | 'soft' | 'ghost' | 'danger';
export type ButtonSize = 'auto' | 'sm' | 'md' | 'lg';

interface Props {
    children?: ReactNode;
    onPress?: () => void;
    variant?: ButtonVariant;
    size?: ButtonSize;
    disabled?: boolean;
    loading?: boolean;
    /** Stretch to the row width (default true, as before). */
    fullWidth?: boolean;
    /** An Ionicons name or any element. */
    icon?: ReactNode | keyof typeof Ionicons.glyphMap;
    iconRight?: keyof typeof Ionicons.glyphMap;
    /** Show only the icon on very narrow phones. */
    collapse?: boolean;
    /** Small count bubble (e.g. active filters). */
    badge?: number;
    accessibilityLabel?: string;
    className?: string;
    style?: StyleProp<ViewStyle>;
}

const DANGER = { light: '#ef4444', dark: '#dc2626' };

export function Button({
    children,
    onPress,
    variant = 'primary',
    size = 'auto',
    disabled,
    loading,
    fullWidth = true,
    icon,
    iconRight,
    collapse,
    badge,
    accessibilityLabel,
    className = '',
    style,
}: Props) {
    const { theme, isDarkMode } = useAuth();
    const s = useControlSizes();
    const isDisabled = disabled || loading;

    const height = size === 'sm' ? s.smallHeight : size === 'lg' ? s.largeHeight : size === 'md' ? Math.max(s.height, 44) : s.height;
    const label = size === 'sm' ? s.label - 1 : size === 'lg' ? s.label + 1 : s.label;
    const iconSize = size === 'sm' ? s.icon - 2 : s.icon;
    const iconOnly = !!icon && ((!!collapse && s.iconOnly) || children === undefined || children === null);

    const danger = isDarkMode ? DANGER.dark : DANGER.light;
    const softBg = isDarkMode ? 'rgba(42,111,243,0.16)' : 'rgba(42,111,243,0.10)';
    const { bg, fg, border } = (() => {
        switch (variant) {
            case 'primary': return { bg: theme.primary, fg: '#ffffff', border: 'transparent' };
            case 'danger': return { bg: danger, fg: '#ffffff', border: 'transparent' };
            case 'secondary': return { bg: theme.surface, fg: theme.text, border: theme.border };
            case 'outline': return { bg: 'transparent', fg: theme.text, border: isDarkMode ? '#334155' : '#dbe3ee' };
            case 'soft': return { bg: softBg, fg: theme.primary, border: 'transparent' };
            case 'ghost': return { bg: 'transparent', fg: theme.primary, border: 'transparent' };
        }
    })();

    const iconEl = typeof icon === 'string'
        ? <Ionicons name={icon as keyof typeof Ionicons.glyphMap} size={iconSize} color={fg} />
        : icon;

    return (
        <Pressable
            onPress={isDisabled ? undefined : onPress}
            disabled={isDisabled}
            accessibilityRole="button"
            accessibilityLabel={tr(accessibilityLabel ?? (typeof children === 'string' ? children : undefined))}
            accessibilityState={{ disabled: !!isDisabled, busy: !!loading }}
            className={className}
            style={({ pressed, hovered }: any) => [
                {
                    height,
                    minWidth: height,
                    paddingHorizontal: iconOnly ? 0 : size === 'sm' ? s.padX - 2 : s.padX + 2,
                    backgroundColor: bg,
                    borderColor: border,
                    borderWidth: border === 'transparent' ? 0 : 1,
                    borderRadius: s.radius,
                    opacity: disabled ? 0.45 : pressed ? 0.85 : 1,
                    transform: pressed ? [{ scale: 0.98 }] : undefined,
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: 8,
                    flexShrink: 0,
                    width: fullWidth ? '100%' : undefined,
                    alignSelf: fullWidth ? undefined : 'flex-start',
                    ...(Platform.OS === 'web'
                        ? ({
                            cursor: isDisabled ? 'not-allowed' : 'pointer',
                            transitionProperty: 'background-color, box-shadow, transform',
                            transitionDuration: '120ms',
                            boxShadow: hovered && !isDisabled && (variant === 'primary' || variant === 'danger') ? '0 4px 14px rgba(42,111,243,0.25)' : 'none',
                            filter: hovered && !isDisabled ? 'brightness(1.04)' : 'none',
                        } as any)
                        : {}),
                },
                style,
            ]}
        >
            {loading ? (
                <ActivityIndicator size="small" color={variant === 'primary' || variant === 'danger' ? '#ffffff' : theme.primary} />
            ) : iconEl ?? null}

            {!iconOnly && children !== undefined && children !== null ? (
                <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.3}
                    style={{ color: fg, fontSize: label, fontFamily: theme.font.semibold, opacity: loading ? 0.7 : 1 }}
                >
                    {tr(children)}
                </Text>
            ) : null}

            {iconRight && !iconOnly ? <Ionicons name={iconRight} size={iconSize} color={fg} /> : null}

            {badge ? (
                <View style={{ minWidth: 18, height: 18, paddingHorizontal: 5, borderRadius: 9, backgroundColor: variant === 'primary' ? '#ffffff' : theme.primary, alignItems: 'center', justifyContent: 'center', ...(iconOnly ? { position: 'absolute', top: -4, right: -4 } : {}) }}>
                    <Text style={{ color: variant === 'primary' ? theme.primary : '#ffffff', fontSize: 11, fontFamily: theme.font.bold }}>{badge}</Text>
                </View>
            ) : null}
        </Pressable>
    );
}

/** Square icon button with the same sizes/variants (back, close, more...). */
export function IconButton({
    icon, onPress, variant = 'soft', size = 'auto', accessibilityLabel, disabled, badge,
}: {
    icon: keyof typeof Ionicons.glyphMap;
    onPress?: () => void;
    variant?: ButtonVariant;
    size?: ButtonSize;
    accessibilityLabel: string;
    disabled?: boolean;
    badge?: number;
}) {
    return (
        <Button icon={icon} onPress={onPress} variant={variant} size={size} fullWidth={false} collapse={false}
            accessibilityLabel={accessibilityLabel} disabled={disabled} badge={badge} />
    );
}

export default Button;
