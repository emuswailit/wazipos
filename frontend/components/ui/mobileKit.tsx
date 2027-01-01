// components/ui/mobileKit.tsx
//
// Mobile-first building blocks for the newer screens (Community → Saccos, Sacco
// console, Hospital): a scrolling screen with a compact header, gradient hero,
// stat tiles, sections, tappable rows, scrollable tab pills, pills, banners,
// progress bars, empty states and a bottom sheet for forms. Single column on
// phones, centred and capped in width on tablets / web. Uses the app theme.

import { tr } from '@/utils/i18n';
import { toneNow } from '@/utils/looks';
import { useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, RefreshControl, ScrollView, Text, View, type ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

const isWeb = Platform.OS === 'web';

export type IconName = React.ComponentProps<typeof Ionicons>['name'];
export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'brand';

/** Read live, so they follow the chosen look and dark mode (utils/looks). */
export const TONE: Record<Tone, string> = {
    get neutral() { return toneNow.quiet; },
    get info() { return toneNow.strong; },
    get success() { return toneNow.strong; },
    get warning() { return toneNow.quiet; },
    get danger() { return toneNow.danger; },
    get brand() { return toneNow.strong; },
};

/** No gradients in the app's look: one flat colour (the first). The other arguments stay for the callers. */
export const gradient = (a: string, _b?: string, _angle = 135): ViewStyle => ({ backgroundColor: a });

export const money = (v: string | number | null | undefined, opts: { compact?: boolean } = {}) => {
    if (v === null || v === undefined || v === '') return '—';
    const n = Number(v);
    if (opts.compact && Math.abs(n) >= 100000) return `KES ${(n / 1000).toLocaleString('en-KE', { maximumFractionDigits: 0 })}k`;
    return `KES ${n.toLocaleString('en-KE', { maximumFractionDigits: 2 })}`;
};

export const day = (iso?: string | null) =>
    iso ? new Date(iso.length <= 10 ? `${iso}T00:00:00` : iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '—';

export const dateTime = (iso?: string | null) =>
    iso ? new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';

export const initials = (name?: string | null) =>
    String(name || '?')
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((w) => w[0]?.toUpperCase())
        .join('') || '?';

/* ------------------------------------------------------------------ screen */

export function Screen({
    title,
    subtitle,
    onBack,
    right,
    children,
    refreshing,
    onRefresh,
    maxWidth = 760,
    footer,
}: {
    title?: string;
    subtitle?: string;
    onBack?: () => void;
    right?: React.ReactNode;
    children: React.ReactNode;
    refreshing?: boolean;
    onRefresh?: () => void;
    maxWidth?: number;
    footer?: React.ReactNode;
}) {
    const { theme } = useListTokens();
    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <ScrollView
                style={{ flex: 1 }}
                contentContainerStyle={{ padding: 16, paddingBottom: footer ? 110 : 48, gap: 16, width: '100%', maxWidth, alignSelf: 'center' }}
                refreshControl={onRefresh ? <RefreshControl refreshing={!!refreshing} onRefresh={onRefresh} /> : undefined}
                keyboardShouldPersistTaps="handled"
            >
                {title || onBack ? (
                    <View className="flex-row items-center" style={{ gap: 10 }}>
                        {onBack ? (
                            <Pressable onPress={onBack} hitSlop={10} className="w-9 h-9 rounded-full items-center justify-center" style={{ backgroundColor: `${theme.primary}14` }}>
                                <Ionicons name="chevron-back" size={20} color={theme.primary} />
                            </Pressable>
                        ) : null}
                        <View style={{ flex: 1, minWidth: 0 }}>
                            {title ? (
                                <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.black, fontSize: 28, letterSpacing: -0.6 }}>
                                    {tr(title)}
                                </Text>
                            ) : null}
                            {subtitle ? (
                                <Text numberOfLines={2} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, marginTop: 2 }}>
                                    {tr(subtitle)}
                                </Text>
                            ) : null}
                        </View>
                        {right}
                    </View>
                ) : null}
                {children}
            </ScrollView>
            {footer ? <StickyFooter>{footer}</StickyFooter> : null}
        </View>
    );
}

function StickyFooter({ children }: { children: React.ReactNode }) {
    const t = useListTokens();
    const insets = useSafeAreaInsets();
    return (
        <View
            style={{
                position: 'absolute',
                left: 0,
                right: 0,
                bottom: 0,
                paddingHorizontal: 16,
                paddingTop: 12,
                paddingBottom: 12 + insets.bottom,
                backgroundColor: t.theme.panel,
                borderTopWidth: 1,
                borderColor: t.cardBorder,
            }}
        >
            <View style={{ width: '100%', maxWidth: 760, alignSelf: 'center' }}>{children}</View>
        </View>
    );
}

/* ------------------------------------------------------------------ blocks */

export function Hero({ eyebrow, title, subtitle, children, colors }: { eyebrow?: string; title: string; subtitle?: string; children?: React.ReactNode; colors?: [string, string] }) {
    const { theme } = useListTokens();
    void colors; // once a colour pair per screen; every hero is the same cobalt now
    return (
        <View className="rounded-3xl p-5 overflow-hidden" style={[{ gap: 6 }, { backgroundColor: theme.hero }]}>
            {eyebrow ? <Text style={{ color: 'rgba(255,255,255,0.8)', fontFamily: theme.font.medium, fontSize: 14 }}>{eyebrow}</Text> : null}
            <Text style={{ color: '#fff', fontFamily: theme.font.black, fontSize: 34, letterSpacing: -0.8 }}>{tr(title)}</Text>
            {subtitle ? <Text style={{ color: 'rgba(255,255,255,0.88)', fontFamily: theme.font.medium, fontSize: 14 }}>{tr(subtitle)}</Text> : null}
            {children ? <View style={{ marginTop: 8, gap: 8 }}>{children}</View> : null}
        </View>
    );
}

export function HeroAction({ label, icon, onPress }: { label: string; icon?: IconName; onPress: () => void }) {
    const { theme } = useListTokens();
    return (
        <Pressable onPress={onPress} className="flex-row items-center self-start rounded-full px-4 py-2" style={{ backgroundColor: 'rgba(255,255,255,0.2)', gap: 6 }}>
            {icon ? <Ionicons name={icon} size={15} color="#fff" /> : null}
            <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>{tr(label)}</Text>
        </Pressable>
    );
}

export function StatGrid({ children }: { children: React.ReactNode }) {
    return <View className="flex-row flex-wrap" style={{ gap: 10 }}>{children}</View>;
}

export function Stat({ label, value, icon, tone = 'neutral', hint }: { label: string; value: string; icon?: IconName; tone?: Tone; hint?: string }) {
    const t = useListTokens();
    const color = TONE[tone];
    return (
        <View className="rounded-2xl p-3.5" style={[{ flexGrow: 1, flexBasis: '45%', minWidth: 140, backgroundColor: t.theme.panel, borderWidth: 1, borderColor: t.cardBorder, gap: 6 }, t.cardShadow]}>
            <View className="flex-row items-center" style={{ gap: 6 }}>
                {icon ? (
                    <View className="w-7 h-7 rounded-lg items-center justify-center" style={{ backgroundColor: `${color}18` }}>
                        <Ionicons name={icon} size={15} color={color} />
                    </View>
                ) : null}
                <Text numberOfLines={1} style={{ flex: 1, color: t.theme.textDark, fontFamily: t.theme.font.medium, fontSize: 14.5 }}>{tr(label)}</Text>
            </View>
            <Text numberOfLines={1} style={{ color: t.theme.text, fontFamily: t.theme.font.bold, fontSize: 19, letterSpacing: -0.3 }}>{value}</Text>
            {hint ? <Text numberOfLines={1} style={{ color: t.theme.textDark, fontFamily: t.theme.font.regular, fontSize: 12.5 }}>{tr(hint)}</Text> : null}
        </View>
    );
}

export function Section({ title, action, children, hint }: { title: string; action?: { label: string; onPress: () => void; icon?: IconName }; children: React.ReactNode; hint?: string }) {
    const { theme } = useListTokens();
    return (
        <View style={{ gap: 10 }}>
            <View className="flex-row items-center" style={{ gap: 8, paddingHorizontal: 2 }}>
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>{tr(title)}</Text>
                {action ? (
                    <Pressable onPress={action.onPress} hitSlop={8} className="flex-row items-center" style={{ gap: 4 }}>
                        {action.icon ? <Ionicons name={action.icon} size={15} color={theme.primary} /> : null}
                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>{tr(action.label)}</Text>
                    </Pressable>
                ) : null}
            </View>
            {hint ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, marginTop: -4, paddingHorizontal: 2 }}>{tr(hint)}</Text> : null}
            {children}
        </View>
    );
}

export function Card({ children, padded = true, style, onPress }: { children: React.ReactNode; padded?: boolean; style?: ViewStyle; onPress?: () => void }) {
    const t = useListTokens();
    const body = (
        <View className="rounded-2xl overflow-hidden" style={[{ backgroundColor: t.theme.panel, borderWidth: 1, borderColor: t.cardBorder, padding: padded ? 16 : 0, gap: padded ? 12 : 0 }, t.cardShadow, style]}>
            {children}
        </View>
    );
    return onPress ? <Pressable onPress={onPress}>{body}</Pressable> : body;
}

export function Row({
    title,
    subtitle,
    icon,
    color,
    avatar,
    right,
    onPress,
    first,
}: {
    title: string;
    subtitle?: string | null;
    icon?: IconName;
    color?: string;
    avatar?: string;
    right?: React.ReactNode;
    onPress?: () => void;
    first?: boolean;
}) {
    const t = useListTokens();
    const c = color ?? t.theme.primary;
    const content = (
        <View className="flex-row items-center" style={{ gap: 12, paddingHorizontal: 14, paddingVertical: 12, borderTopWidth: first ? 0 : 1, borderColor: t.divider }}>
            {avatar !== undefined ? (
                <View className="w-10 h-10 rounded-full items-center justify-center" style={{ backgroundColor: `${c}18` }}>
                    <Text style={{ color: c, fontFamily: t.theme.font.bold, fontSize: 14 }}>{initials(avatar)}</Text>
                </View>
            ) : icon ? (
                <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: `${c}18` }}>
                    <Ionicons name={icon} size={19} color={c} />
                </View>
            ) : null}
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ color: t.theme.text, fontFamily: t.theme.font.semibold, fontSize: 14 }}>{title}</Text>
                {subtitle ? <Text numberOfLines={2} style={{ color: t.theme.textDark, fontFamily: t.theme.font.regular, fontSize: 13, marginTop: 1 }}>{subtitle}</Text> : null}
            </View>
            {right}
            {onPress && !right ? <Ionicons name="chevron-forward" size={16} color={t.theme.textDark} /> : null}
        </View>
    );
    return onPress ? <Pressable onPress={onPress}>{content}</Pressable> : content;
}

export function Tabs<V extends string>({ value, onChange, options }: { value: V; onChange: (v: V) => void; options: { value: V; label: string; icon?: IconName; badge?: number }[] }) {
    const t = useListTokens();
    return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8, paddingRight: 8 }}>
            {options.map((o) => {
                const on = o.value === value;
                return (
                    <Pressable
                        key={o.value}
                        onPress={() => onChange(o.value)}
                        className="flex-row items-center rounded-full px-4 h-11"
                        style={{ gap: 6, backgroundColor: on ? t.theme.primary : t.theme.panel, borderWidth: 1, borderColor: on ? t.theme.primary : t.cardBorder }}
                    >
                        {o.icon ? <Ionicons name={o.icon} size={15} color={on ? '#fff' : t.theme.textDark} /> : null}
                        <Text style={{ color: on ? '#fff' : t.theme.text, fontFamily: t.theme.font.semibold, fontSize: 15 }}>{tr(o.label)}</Text>
                        {o.badge ? (
                            <View className="rounded-full px-1.5" style={{ backgroundColor: on ? 'rgba(255,255,255,0.25)' : t.theme.primary, minWidth: 18, alignItems: 'center' }}>
                                <Text style={{ color: '#fff', fontFamily: t.theme.font.bold, fontSize: 14 }}>{o.badge}</Text>
                            </View>
                        ) : null}
                    </Pressable>
                );
            })}
        </ScrollView>
    );
}

export function Pill({ label, tone = 'neutral', color, icon }: { label: string; tone?: Tone; color?: string; icon?: IconName }) {
    const { theme } = useListTokens();
    const c = color ?? TONE[tone];
    return (
        <View className="flex-row items-center rounded-full px-2 py-0.5" style={{ backgroundColor: `${c}1a`, gap: 4 }}>
            {icon ? <Ionicons name={icon} size={11} color={c} /> : null}
            <Text style={{ color: c, fontFamily: theme.font.bold, fontSize: 14 }}>{tr(label)}</Text>
        </View>
    );
}

export function Banner({ text, tone = 'info', icon, action }: { text: string; tone?: Tone; icon?: IconName; action?: { label: string; onPress: () => void } }) {
    const { theme } = useListTokens();
    const c = TONE[tone];
    return (
        <View className="flex-row items-start rounded-2xl px-3.5 py-3" style={{ backgroundColor: `${c}14`, gap: 10 }}>
            <Ionicons name={icon ?? (tone === 'danger' ? 'alert-circle' : tone === 'success' ? 'checkmark-circle' : tone === 'warning' ? 'warning' : 'information-circle')} size={18} color={c} />
            <View style={{ flex: 1, gap: 6 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 18 }}>{tr(text)}</Text>
                {action ? (
                    <Pressable onPress={action.onPress} hitSlop={6}>
                        <Text style={{ color: c, fontFamily: theme.font.bold, fontSize: 14 }}>{tr(action.label)}</Text>
                    </Pressable>
                ) : null}
            </View>
        </View>
    );
}

export function Progress({ value, tone = 'brand' }: { value: number; tone?: Tone }) {
    const t = useListTokens();
    const pct = Math.max(0, Math.min(1, value || 0));
    return (
        <View className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: t.chipBg }}>
            <View className="h-2 rounded-full" style={{ width: `${pct * 100}%`, backgroundColor: TONE[tone] }} />
        </View>
    );
}

export function KV({ label, value, strong }: { label: string; value: React.ReactNode; strong?: boolean }) {
    const { theme } = useListTokens();
    return (
        <View className="flex-row items-center justify-between gap-3" style={{ gap: 12 }}>
            <Text style={{ flexShrink: 1, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>{tr(label)}</Text>
            {typeof value === 'string' || typeof value === 'number' ? (
                <Text style={{ flexShrink: 1, textAlign: 'right', color: theme.text, fontFamily: strong ? theme.font.bold : theme.font.semibold, fontSize: strong ? 15 : 13 }}>{value}</Text>
            ) : (
                value
            )}
        </View>
    );
}

export function Empty({ icon = 'sparkles-outline', title, text, action }: { icon?: IconName; title: string; text?: string; action?: React.ReactNode }) {
    const { theme } = useListTokens();
    return (
        <Card>
            <View className="items-center" style={{ gap: 8, paddingVertical: 12 }}>
                <View className="w-14 h-14 rounded-2xl items-center justify-center" style={{ backgroundColor: `${theme.primary}14` }}>
                    <Ionicons name={icon} size={26} color={theme.primary} />
                </View>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, textAlign: 'center' }}>{tr(title)}</Text>
                {text ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, textAlign: 'center', lineHeight: 18, maxWidth: 420 }}>{tr(text)}</Text> : null}
                {action}
            </View>
        </Card>
    );
}

export function Loading() {
    const { theme } = useListTokens();
    return <ActivityIndicator color={theme.primary} style={{ marginVertical: 28 }} />;
}

/* ------------------------------------------------------------------ bottom sheet */

export function Sheet({ visible, onClose, title, subtitle, children, footer }: { visible: boolean; onClose: () => void; title: string; subtitle?: string; children: React.ReactNode; footer?: React.ReactNode }) {
    const t = useListTokens();
    const insets = useSafeAreaInsets();
    return (
        <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
            <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
                <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(2,6,23,0.45)' }} />
                <View
                    style={{
                        maxHeight: '88%',
                        backgroundColor: t.theme.panel,
                        borderTopLeftRadius: 24,
                        borderTopRightRadius: 24,
                        paddingBottom: insets.bottom + 12,
                        width: '100%',
                        maxWidth: 640,
                        alignSelf: 'center',
                    }}
                >
                    <View className="items-center pt-2.5 pb-1">
                        <View className="w-10 h-1.5 rounded-full" style={{ backgroundColor: t.cardBorder }} />
                    </View>
                    <View className="flex-row items-start px-5 pt-2 pb-3" style={{ gap: 10 }}>
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: t.theme.text, fontFamily: t.theme.font.bold, fontSize: 18 }}>{tr(title)}</Text>
                            {subtitle ? <Text style={{ color: t.theme.textDark, fontFamily: t.theme.font.medium, fontSize: 14, marginTop: 2 }}>{tr(subtitle)}</Text> : null}
                        </View>
                        <Pressable onPress={onClose} hitSlop={10} className="w-8 h-8 rounded-full items-center justify-center" style={{ backgroundColor: t.chipBg }}>
                            <Ionicons name="close" size={17} color={t.theme.textDark} />
                        </Pressable>
                    </View>
                    <ScrollView contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 12, gap: 14 }} keyboardShouldPersistTaps="handled">
                        {children}
                    </ScrollView>
                    {footer ? <View style={{ paddingHorizontal: 20, paddingTop: 8 }}>{footer}</View> : null}
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}
