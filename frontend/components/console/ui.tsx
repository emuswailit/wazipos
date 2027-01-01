// components/console/ui.tsx — desktop console only
//
// Touch building blocks for the console: big press targets (48 px and up), a numeric keypad,
// sheets that slide over the till, toggles and chips. Colours come from the app theme.

import { C } from '@/utils/looks';
import { Delete, X } from 'lucide-react-native';
import React from 'react';
import { ActivityIndicator, Modal, ScrollView, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Pressable } from '@/components/common/StablePressable';

import { useAuth } from '@/context/AuthContext';
import { t } from '@/utils/i18n';

export const RADIUS = 18;

/** A big press target with a visible press state (touch has no hover). */
export function Tap({
    onPress, disabled, style, children, accessibilityLabel, pressedStyle,
}: {
    onPress?: () => void;
    disabled?: boolean;
    style?: StyleProp<ViewStyle>;
    pressedStyle?: ViewStyle;
    children: React.ReactNode;
    accessibilityLabel?: string;
}) {
    return (
        <Pressable
            onPress={onPress}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityLabel={accessibilityLabel}
            style={({ pressed }) => [
                style,
                { opacity: disabled ? 0.45 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] },
                pressed ? pressedStyle ?? { opacity: 0.85 } : null,
                { cursor: disabled ? 'default' : 'pointer', userSelect: 'none' } as any,
            ]}
        >
            {children}
        </Pressable>
    );
}

type Tone = 'primary' | 'success' | 'danger' | 'neutral' | 'navy' | 'warning';

export function BigButton({
    label, sublabel, onPress, tone = 'primary', icon: Icon, disabled, loading, height = 64, style, flex,
}: {
    label: string;
    sublabel?: string;
    onPress: () => void;
    tone?: Tone;
    icon?: any;
    disabled?: boolean;
    loading?: boolean;
    height?: number;
    style?: StyleProp<ViewStyle>;
    flex?: number;
}) {
    const { theme } = useAuth();
    const bg: Record<Tone, string> = {
        primary: theme.primary,
        success: theme.success,
        danger: theme.danger,
        warning: theme.warning,
        navy: theme.navy,
        neutral: theme.surfaceAlt,
    };
    const fg = tone === 'neutral' ? theme.text : '#fff';
    return (
        <Tap
            onPress={onPress}
            disabled={disabled || loading}
            accessibilityLabel={label}
            style={[
                {
                    height, borderRadius: RADIUS, backgroundColor: bg[tone], flexDirection: 'row', alignItems: 'center',
                    justifyContent: 'center', gap: 10, paddingHorizontal: 18, flex,
                    ...(tone !== 'neutral' ? { shadowColor: bg[tone], shadowOpacity: 0.28, shadowRadius: 14, shadowOffset: { width: 0, height: 6 } } : null),
                },
                style,
            ]}
        >
            {loading ? (
                <ActivityIndicator color={fg} />
            ) : (
                <>
                    {Icon ? <Icon size={22} color={fg} strokeWidth={2.3} /> : null}
                    <View style={{ alignItems: Icon ? 'flex-start' : 'center' }}>
                        <Text numberOfLines={1} style={{ fontFamily: theme.font.bold, fontSize: 17, color: fg, letterSpacing: -0.2 }}>{label}</Text>
                        {sublabel ? <Text numberOfLines={1} style={{ fontFamily: theme.font.medium, fontSize: 13, color: fg, opacity: 0.85 }}>{sublabel}</Text> : null}
                    </View>
                </>
            )}
        </Tap>
    );
}

export function Chip({ label, active, onPress, count }: { label: string; active?: boolean; onPress: () => void; count?: number }) {
    const { theme } = useAuth();
    return (
        <Tap
            onPress={onPress}
            style={{
                height: 46, paddingHorizontal: 18, borderRadius: 23, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 8,
                backgroundColor: active ? theme.navy : theme.panel, borderWidth: 1, borderColor: active ? theme.navy : theme.border,
            }}
        >
            <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: active ? '#fff' : theme.text }}>{label}</Text>
            {count != null ? (
                <Text style={{ fontFamily: theme.font.bold, fontSize: 13, color: active ? 'rgba(255,255,255,0.7)' : theme.textMuted }}>{count}</Text>
            ) : null}
        </Tap>
    );
}

export function Toggle({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
    const { theme } = useAuth();
    return (
        <Tap onPress={() => onChange(!value)} style={{ flexDirection: 'row', alignItems: 'center', gap: 14, paddingVertical: 12 }}>
            <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: theme.font.semibold, fontSize: 15, color: theme.text }}>{label}</Text>
                {hint ? <Text style={{ fontFamily: theme.font.regular, fontSize: 13.5, color: theme.textMuted, marginTop: 2 }}>{hint}</Text> : null}
            </View>
            <View style={{ width: 58, height: 34, borderRadius: 17, padding: 3, backgroundColor: value ? theme.success : theme.border, alignItems: value ? 'flex-end' : 'flex-start' }}>
                <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: '#fff', shadowColor: '#000', shadowOpacity: 0.2, shadowRadius: 3, shadowOffset: { width: 0, height: 1 } }} />
            </View>
        </Tap>
    );
}

/** Choose one of a few values with big segments. */
export function Segments<V extends string | number>({ options, value, onChange }: { options: { value: V; label: string }[]; value: V; onChange: (v: V) => void }) {
    const { theme } = useAuth();
    return (
        <View style={{ flexDirection: 'row', backgroundColor: theme.surfaceAlt, borderRadius: 16, padding: 4, gap: 4 }}>
            {options.map((o) => {
                const on = o.value === value;
                return (
                    <Tap
                        key={String(o.value)}
                        onPress={() => onChange(o.value)}
                        style={{ flex: 1, height: 48, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? theme.panel : 'transparent', ...(on ? { shadowColor: C.ink, shadowOpacity: 0.08, shadowRadius: 6, shadowOffset: { width: 0, height: 2 } } : null) }}
                    >
                        <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: on ? theme.primary : theme.textMuted }}>{o.label}</Text>
                    </Tap>
                );
            })}
        </View>
    );
}

/**
 * Numeric keypad. Works on a string value (so "12." while typing is kept).
 * `decimals` allows a dot; `phone` swaps the dot for a 0-prefix-friendly "+".
 */
export function Keypad({ value, onChange, decimals = true, phone = false, maxLength = 12 }: { value: string; onChange: (v: string) => void; decimals?: boolean; phone?: boolean; maxLength?: number }) {
    const { theme } = useAuth();
    const press = (k: string) => {
        if (k === 'del') return onChange(value.slice(0, -1));
        if (k === 'clear') return onChange('');
        if (value.length >= maxLength) return;
        if (k === '.' && (!decimals || value.includes('.'))) return;
        if (k === '+' && value.length > 0) return;
        if (k === '.' && value === '') return onChange('0.');
        if (!phone && value === '0' && k !== '.') return onChange(k);
        onChange(value + k);
    };
    const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', phone ? '+' : decimals ? '.' : 'clear', '0', 'del'];
    return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {keys.map((k) => (
                <Tap
                    key={k}
                    onPress={() => press(k)}
                    accessibilityLabel={k === 'del' ? t('Delete') : k === 'clear' ? t('Clear') : k}
                    style={{
                        flexBasis: '30%', flexGrow: 1, height: 62, borderRadius: 16, alignItems: 'center', justifyContent: 'center',
                        backgroundColor: k === 'del' || k === 'clear' ? theme.surfaceAlt : theme.panel, borderWidth: 1, borderColor: theme.border,
                    }}
                    pressedStyle={{ backgroundColor: theme.primarySoft }}
                >
                    {k === 'del' ? (
                        <Delete size={24} color={theme.text} />
                    ) : (
                        <Text style={{ fontFamily: theme.font.bold, fontSize: k === 'clear' ? 15 : 24, color: theme.text }}>{k === 'clear' ? 'C' : k}</Text>
                    )}
                </Tap>
            ))}
        </View>
    );
}

/** A panel over the till: centred, or docked to the right (side). Tap outside to close. */
export function Sheet({
    visible, onClose, title, subtitle, children, footer, width = 560, side = false,
}: {
    visible: boolean;
    onClose: () => void;
    title: string;
    subtitle?: string;
    children: React.ReactNode;
    footer?: React.ReactNode;
    width?: number;
    side?: boolean;
}) {
    const { theme } = useAuth();
    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
            <View style={{ flex: 1, flexDirection: 'row', justifyContent: side ? 'flex-end' : 'center', alignItems: side ? 'stretch' : 'center', padding: side ? 0 : 24 }}>
                <Pressable onPress={onClose} accessibilityLabel={t('Close')} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: 'rgba(11,23,51,0.55)' }} />
                <View
                    style={{
                        width, maxWidth: '100%', maxHeight: side ? '100%' : '94%', backgroundColor: theme.background,
                        borderRadius: side ? 0 : 26, overflow: 'hidden',
                        shadowColor: '#000', shadowOpacity: 0.3, shadowRadius: 40, shadowOffset: { width: 0, height: 20 },
                    }}
                >
                    <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 24, paddingVertical: 18, backgroundColor: theme.panel, borderBottomWidth: 1, borderBottomColor: theme.border }}>
                        <View style={{ flex: 1 }}>
                            <Text style={{ fontFamily: theme.font.bold, fontSize: 21, color: theme.text, letterSpacing: -0.3 }}>{title}</Text>
                            {subtitle ? <Text style={{ fontFamily: theme.font.medium, fontSize: 14, color: theme.textMuted, marginTop: 2 }}>{subtitle}</Text> : null}
                        </View>
                        <Tap onPress={onClose} accessibilityLabel={t('Close')} style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: theme.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                            <X size={24} color={theme.text} />
                        </Tap>
                    </View>
                    <ScrollView style={{ flexShrink: 1 }} contentContainerStyle={{ padding: 24, gap: 16 }} keyboardShouldPersistTaps="handled">
                        {children}
                    </ScrollView>
                    {footer ? <View style={{ padding: 20, paddingTop: 14, borderTopWidth: 1, borderTopColor: theme.border, backgroundColor: theme.panel }}>{footer}</View> : null}
                </View>
            </View>
        </Modal>
    );
}

export function Label({ children }: { children: React.ReactNode }) {
    const { theme } = useAuth();
    return <Text style={{ fontFamily: theme.font.bold, fontSize: 13, color: theme.textMuted, letterSpacing: 1, textTransform: 'uppercase' }}>{children}</Text>;
}

/** A stable soft colour for a product tile, from its name. */
export function tileColor(name: string): string {
    const palette = [C.strong, C.strong, C.quiet, C.strong, C.strong, C.strong, C.quiet, C.strong, C.strong, C.danger];
    let h = 0;
    for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) >>> 0;
    return palette[h % palette.length];
}

export const kes = (n: number | string | null | undefined) =>
    Number(n || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
