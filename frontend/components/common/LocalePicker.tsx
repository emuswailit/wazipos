// components/common/LocalePicker.tsx
//
// Language and country drop-downs (utils/i18n). Compact pills that open a small list:
//
//   <LanguagePicker />               🌐 Kiswahili ▾   (the chosen country's languages)
//   <CountryPicker />                🇰🇪 Kenya ▾       (Kenya now; other African countries "coming soon")
//   <LocalePickers />                both side by side (sign-in page, home page, Profile)
//
// The choice is the device's (utils/i18n) and takes effect at once, no reload.

import { C } from '@/utils/looks';
import { useAuth } from '@/context/AuthContext';
import { COUNTRIES, useT, t as tx } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Modal, ScrollView, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Pressable } from './StablePressable';

interface Option {
    key: string;
    label: string;
    hint?: string;
    lead?: string;
    disabled?: boolean;
}

function PickerPill({
    icon,
    lead,
    label,
    title,
    options,
    value,
    onPick,
    compact,
    accessibilityLabel,
}: {
    icon?: React.ComponentProps<typeof Ionicons>['name'];
    lead?: string;
    label: string;
    title: string;
    options: Option[];
    value: string;
    onPick: (key: string) => void;
    compact?: boolean;
    accessibilityLabel: string;
}) {
    const { theme, isDarkMode } = useAuth() as any;
    const [open, setOpen] = useState(false);
    const border = isDarkMode ? C.nightLine : C.line;
    const panel = isDarkMode ? C.nightPanel : '#ffffff';
    return (
        <>
            <Pressable
                onPress={() => setOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={accessibilityLabel}
                hitSlop={4}
                // Plain style object, not a function: NativeWind can drop a function style on
                // Pressable, which stacked the flag, name and chevron vertically. The row lives on
                // an inner View so the pill always lays out horizontally.
                style={{ alignSelf: 'flex-start' }}
            >
                <View
                    style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 6,
                        paddingHorizontal: compact ? 12 : 14,
                        height: compact ? 34 : 38,
                        borderRadius: 999,
                        borderWidth: 1,
                        borderColor: border,
                        backgroundColor: theme.panel ?? panel,
                    }}
                >
                    {lead ? <Text style={{ fontSize: 14 }}>{lead}</Text> : icon ? <Ionicons name={icon} size={15} color={theme.primary} /> : null}
                    <Text style={{ color: theme.text, fontFamily: theme.font?.bold, fontSize: 13.5 }} numberOfLines={1}>
                        {label}
                    </Text>
                    <Ionicons name="chevron-down" size={13} color={theme.textDark} />
                </View>
            </Pressable>
            <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
                <Pressable
                    onPress={() => setOpen(false)}
                    accessibilityLabel={tx('Close')}
                    style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', alignItems: 'center', justifyContent: 'center', padding: 24 }}
                >
                    <Pressable
                        onPress={() => undefined}
                        style={{ width: '100%', maxWidth: 360, maxHeight: '80%', borderRadius: 18, backgroundColor: panel, borderWidth: 1, borderColor: border, overflow: 'hidden' }}
                    >
                        <Text style={{ color: theme.text, fontFamily: theme.font?.bold, fontSize: 15, paddingHorizontal: 16, paddingTop: 16, paddingBottom: 8 }}>{title}</Text>
                        <ScrollView contentContainerStyle={{ paddingBottom: 8 }}>
                            {options.map((o) => {
                                const chosen = o.key === value;
                                return (
                                    <Pressable
                                        key={o.key}
                                        disabled={o.disabled}
                                        onPress={() => {
                                            onPick(o.key);
                                            setOpen(false);
                                        }}
                                        accessibilityRole="button"
                                        accessibilityState={{ selected: chosen, disabled: !!o.disabled }}
                                        style={({ pressed }) => ({
                                            flexDirection: 'row',
                                            alignItems: 'center',
                                            gap: 10,
                                            paddingHorizontal: 16,
                                            paddingVertical: 12,
                                            opacity: o.disabled ? 0.45 : 1,
                                            backgroundColor: chosen ? `${theme.primary}14` : pressed ? (isDarkMode ? C.nightField : C.mist) : 'transparent',
                                        })}
                                    >
                                        {o.lead ? <Text style={{ fontSize: 18 }}>{o.lead}</Text> : null}
                                        <View style={{ flex: 1 }}>
                                            <Text style={{ color: theme.text, fontFamily: chosen ? theme.font?.bold : theme.font?.medium, fontSize: 14 }}>{o.label}</Text>
                                            {o.hint ? <Text style={{ color: theme.textDark, fontFamily: theme.font?.medium, fontSize: 13 }}>{o.hint}</Text> : null}
                                        </View>
                                        {chosen ? <Ionicons name="checkmark" size={18} color={theme.primary} /> : null}
                                    </Pressable>
                                );
                            })}
                        </ScrollView>
                    </Pressable>
                </Pressable>
            </Modal>
        </>
    );
}

export function LanguagePicker({ compact }: { compact?: boolean }) {
    const { t, lang, language, languages, setLanguage } = useT();
    return (
        <PickerPill
            icon="language-outline"
            label={language.native}
            title={t('Choose language')}
            accessibilityLabel={t('Language')}
            compact={compact}
            value={lang}
            onPick={(k) => setLanguage(k as any)}
            options={languages.map((l) => ({ key: l.code, label: l.native, hint: l.native !== l.name ? l.name : undefined }))}
        />
    );
}

export function CountryPicker({ compact }: { compact?: boolean }) {
    const { t, country, setCountry } = useT();
    return (
        <PickerPill
            lead={country.flag}
            label={t(country.name)}
            title={t('Choose country')}
            accessibilityLabel={t('Country')}
            compact={compact}
            value={country.code}
            onPick={setCountry}
            options={COUNTRIES.map((c) => ({
                key: c.code,
                lead: c.flag,
                label: t(c.name),
                hint: c.active ? undefined : t('Coming soon'),
                disabled: !c.active,
            }))}
        />
    );
}

export default function LocalePickers({ compact, style }: { compact?: boolean; style?: StyleProp<ViewStyle> }) {
    return (
        <View style={[{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: 12, rowGap: 8 }, style]}>
            <CountryPicker compact={compact} />
            <LanguagePicker compact={compact} />
        </View>
    );
}
