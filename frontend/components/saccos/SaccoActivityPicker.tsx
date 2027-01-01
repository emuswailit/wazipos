// components/saccos/SaccoActivityPicker.tsx
//
// "What does this sacco do?": Savings, Matatu, Bodaboda. Tap one or more.
// Used wherever a sacco is created (Start selling, WaziPOS admin) and in Sacco console → Settings.

import { C } from '@/utils/looks';
import { useListTokens, webPointer } from '@/components/common/listScreen/tokens';
import { Pressable } from '@/components/common/StablePressable';
import { t as tx, tr } from '@/utils/i18n';
import { SACCO_ACTIVITIES, type SaccoActivity } from '@/utils/saccoActivities';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Text, View } from 'react-native';

export function SaccoActivityPicker({ value, onChange, error, label, hint, disabled }: {
    value: SaccoActivity[];
    onChange: (v: SaccoActivity[]) => void;
    error?: string;
    label?: string;
    hint?: string;
    disabled?: boolean;
}) {
    const { theme, border } = useListTokens();
    const toggle = (a: SaccoActivity) => {
        const next = value.includes(a) ? value.filter((x) => x !== a) : [...value, a];
        onChange(SACCO_ACTIVITIES.map((x) => x.value).filter((x) => next.includes(x)));
    };
    return (
        <View style={{ gap: 8 }}>
            <View style={{ gap: 2 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>
                    {label ?? tx('What does this sacco do?')}
                    <Text style={{ color: C.danger }}> *</Text>
                </Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{hint ?? tx('Pick one or more. You can change this later.')}</Text>
            </View>
            {SACCO_ACTIVITIES.map((a) => {
                const on = value.includes(a.value);
                return (
                    <Pressable
                        key={a.value}
                        onPress={() => toggle(a.value)}
                        disabled={disabled}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: on, disabled }}
                        accessibilityLabel={tr(a.title)}
                        style={({ pressed }) => ({
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 12,
                            minHeight: 64,
                            paddingHorizontal: 14,
                            paddingVertical: 10,
                            borderRadius: 16,
                            borderWidth: 1.5,
                            borderColor: on ? a.color : error ? C.danger : border,
                            backgroundColor: on ? `${a.color}12` : theme.panel,
                            opacity: disabled ? 0.5 : pressed ? 0.85 : 1,
                            ...webPointer,
                        })}
                    >
                        <View style={{ width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${a.color}1f` }}>
                            <Ionicons name={a.icon as any} size={21} color={a.color} />
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{tr(a.title)}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tr(a.hint)}</Text>
                        </View>
                        <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={24} color={on ? a.color : theme.textDark} />
                    </Pressable>
                );
            })}
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{tr(error)}</Text> : null}
        </View>
    );
}
