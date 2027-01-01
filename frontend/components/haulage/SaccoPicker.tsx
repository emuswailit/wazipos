// components/haulage/SaccoPicker.tsx
//
// Run the matatu alone, or ask a sacco on WaziPOS to take it in: at sign-up (VehicleForm) or later
// (MatatuParts). Only saccos that do matatus are found. Backend: haulage/services/saccos.py.

import { C } from '@/utils/looks';
import haulageApi from '@/api/haulageApi';
import { SearchField, useListTokens } from '@/components/common/listScreen';
import { webPointer } from '@/components/common/listScreen/tokens';
import { Pressable } from '@/components/common/StablePressable';
import { t as tx, tr } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

export type Sacco = { id: string; title: string };

export function SaccoSearch({ value, onChange }: { value: Sacco | null; onChange: (s: Sacco | null) => void }) {
    const { theme, border } = useListTokens();
    const [q, setQ] = useState('');
    const [found, setFound] = useState<Sacco[] | null>(null);
    const [error, setError] = useState('');
    useEffect(() => {
        const words = q.trim();
        if (words.length < 2) return setFound(null);
        let live = true;
        const timer = setTimeout(async () => {
            const res = await haulageApi.findSaccos(words);
            if (!live) return;
            setFound(res.ok ? res.data : null);
            setError(res.ok ? '' : tr(res.error));
        }, 300);
        return () => {
            live = false;
            clearTimeout(timer);
        };
    }, [q]);

    const row = (s: Sacco, on: boolean) => (
        <Pressable
            key={s.id}
            onPress={() => onChange(on ? null : s)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, paddingHorizontal: 14, borderRadius: 14, borderWidth: 1.5, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}12` : 'transparent', ...webPointer }}
        >
            <Ionicons name={on ? 'checkmark-circle' : 'people-outline'} size={20} color={on ? theme.primary : theme.textDark} />
            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{s.title}</Text>
        </Pressable>
    );
    const note = (text: string, color = theme.textDark) => <Text style={{ color, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>{text}</Text>;
    return (
        <View style={{ gap: 8 }}>
            {value ? row(value, true) : <SearchField value={q} onChangeText={setQ} placeholder={tx('Search the sacco by name')} variant="mobile" />}
            {!value && found ? found.map((s) => row(s, false)) : null}
            {!value && found && !found.length ? note(tx('No matatu sacco with that name is on WaziPOS. You can run it on your own and join later.')) : null}
            {error ? note(error, C.danger) : null}
        </View>
    );
}

export function SaccoPicker({ value, onChange }: { value: Sacco | null; onChange: (s: Sacco | null) => void }) {
    const { theme, border } = useListTokens();
    const [join, setJoin] = useState(false);
    const option = (on: boolean, icon: keyof typeof Ionicons.glyphMap, title: string, text: string, press: () => void) => (
        <Pressable
            onPress={press}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            style={{ flexGrow: 1, flexBasis: 200, padding: 14, gap: 4, borderRadius: 18, borderWidth: 1.5, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}12` : 'transparent', ...webPointer }}
        >
            <Ionicons name={icon} size={24} color={on ? theme.primary : theme.textDark} />
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{title}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>{text}</Text>
        </Pressable>
    );
    return (
        <View style={{ gap: 10 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('How will you run it on WaziPOS?')}</Text>
            <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                {option(!join, 'person-outline', tx('On my own'), tx('Your own crew and wallet. You can join a sacco later.'), () => { setJoin(false); onChange(null); })}
                {option(join, 'people-outline', tx('Under a sacco'), tx("The sacco's admin must accept. Until then you run it on your own."), () => setJoin(true))}
            </View>
            {join ? <SaccoSearch value={value} onChange={onChange} /> : null}
        </View>
    );
}
