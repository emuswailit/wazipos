// components/console/Launcher.tsx — desktop console only
//
// The console's home: every screen this person may open, as big tiles grouped by section
// (the sidebar's menu, same roles), with a search box and the till up front.

import { useRouter } from 'expo-router';
import { ArrowRight, Search, X } from 'lucide-react-native';
import React, { useMemo, useState } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';

import { useAuth } from '@/context/AuthContext';

import { useConsoleMenu, type ConsoleSection, type ConsoleTile } from './menu';
import { Tap } from './ui';
import { t as tx } from '@/utils/i18n';

function greeting(d: Date) {
    const h = d.getHours();
    return h < 12 ? tx('Good morning') : h < 17 ? tx('Good afternoon') : tx('Good evening');
}

export default function Launcher({ onOpen, focus }: { onOpen?: () => void; focus?: string | null }) {
    const { theme, user } = useAuth() as any;
    const router = useRouter();
    const { sections, sell } = useConsoleMenu();
    const [query, setQuery] = useState('');
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

    const open = (tile: ConsoleTile) => {
        setQuery('');
        onOpen?.();
        router.push(tile.route as any);
    };

    const shown: ConsoleSection[] = useMemo(() => {
        let list = focus ? sections.filter((s) => s.key === focus) : sections;
        if (terms.length) {
            list = list
                .map((s) => {
                    const hay = (t: ConsoleTile) => `${t.title} ${s.title} ${t.route}`.toLowerCase();
                    const own = terms.every((w) => s.title.toLowerCase().includes(w));
                    const tiles = own ? s.tiles : s.tiles.filter((t) => terms.every((w) => hay(t).includes(w)));
                    return { ...s, tiles };
                })
                .filter((s) => s.tiles.length || terms.every((w) => s.title.toLowerCase().includes(w)));
        }
        return list;
    }, [sections, focus, terms.join(' ')]); // eslint-disable-line react-hooks/exhaustive-deps

    const firstName = String(user?.name || '').split(' ')[0] || 'there';
    const focused = focus ? sections.find((s) => s.key === focus) : null;

    return (
        <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 28, gap: 26, paddingBottom: 60 }} keyboardShouldPersistTaps="handled">
            <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 20, flexWrap: 'wrap' }}>
                <View style={{ flex: 1, minWidth: 260 }}>
                    <Text style={{ fontFamily: theme.font.medium, fontSize: 15, color: theme.textMuted }}>
                        {focused ? tx('Section') : `${greeting(new Date())}, ${firstName}`}
                    </Text>
                    <Text style={{ fontFamily: theme.font.bold, fontSize: 32, color: theme.text, letterSpacing: -0.8, marginTop: 2 }}>
                        {focused ? focused.title : user?.entity_title || tx('WaziPOS')}
                    </Text>
                </View>
                <View
                    style={{
                        width: 380, maxWidth: '100%', height: 58, borderRadius: 18, backgroundColor: theme.panel, borderWidth: 1.5,
                        borderColor: query ? theme.primary : theme.border, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, gap: 12,
                    }}
                >
                    <Search size={22} color={query ? theme.primary : theme.textMuted} />
                    <TextInput
                        value={query}
                        onChangeText={setQuery}
                        placeholder={tx('Find a screen…')}
                        placeholderTextColor={theme.textMuted}
                        style={{ flex: 1, height: '100%', fontFamily: theme.font.medium, fontSize: 17, color: theme.text, outlineStyle: 'none' } as any}
                    />
                    {query ? (
                        <Tap onPress={() => setQuery('')} accessibilityLabel={tx('Clear')} style={{ width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: theme.surfaceAlt }}>
                            <X size={18} color={theme.text} />
                        </Tap>
                    ) : null}
                </View>
            </View>

            {sell && !focus && !terms.length ? (
                <Tap
                    onPress={() => open(sell)}
                    style={{
                        borderRadius: 28, padding: 28, flexDirection: 'row', alignItems: 'center', gap: 24, overflow: 'hidden',
                        backgroundImage: 'linear-gradient(120deg, #1d4fd8 0%, #2a6ff3 45%, #22b8f0 100%)', backgroundColor: theme.primary,
                        shadowColor: theme.primary, shadowOpacity: 0.35, shadowRadius: 26, shadowOffset: { width: 0, height: 12 },
                    } as any}
                >
                    <View style={{ width: 88, height: 88, borderRadius: 26, backgroundColor: 'rgba(255,255,255,0.18)', alignItems: 'center', justifyContent: 'center' }}>
                        <sell.icon size={44} color="#fff" strokeWidth={2} />
                    </View>
                    <View style={{ flex: 1 }}>
                        <Text style={{ fontFamily: theme.font.bold, fontSize: 30, color: '#fff', letterSpacing: -0.6 }}>{tx('Start selling')}</Text>
                        <Text style={{ fontFamily: theme.font.medium, fontSize: 16, color: 'rgba(255,255,255,0.85)', marginTop: 4 }}>{tx('{title} · tap products or scan barcodes', { title: sell.title })}
                        </Text>
                    </View>
                    <View style={{ width: 64, height: 64, borderRadius: 32, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
                        <ArrowRight size={30} color={theme.primary} strokeWidth={2.6} />
                    </View>
                </Tap>
            ) : null}

            {shown.length === 0 ? (
                <Text style={{ fontFamily: theme.font.medium, fontSize: 16, color: theme.textMuted, textAlign: 'center', paddingVertical: 40 }}>
                    {tx('Nothing matches “{query}”.', { query: query.trim() })}
                </Text>
            ) : null}

            {shown.map((s) => {
                const tiles = s.tiles.length ? s.tiles : [s];
                return (
                    <View key={s.key} style={{ gap: 14 }}>
                        {!focus ? (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                                <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: s.tint }} />
                                <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: theme.textMuted, letterSpacing: 1.2, textTransform: 'uppercase' }}>{s.title}</Text>
                            </View>
                        ) : null}
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                            {tiles.map((t) => (
                                <Tap
                                    key={t.key}
                                    onPress={() => open(t)}
                                    style={{
                                        width: 196, height: 132, borderRadius: 22, padding: 18, justifyContent: 'space-between',
                                        backgroundColor: theme.panel, borderWidth: 1, borderColor: theme.border,
                                        shadowColor: '#0b1733', shadowOpacity: 0.05, shadowRadius: 12, shadowOffset: { width: 0, height: 4 },
                                    }}
                                    pressedStyle={{ backgroundColor: theme.primarySoft }}
                                >
                                    <View style={{ width: 50, height: 50, borderRadius: 16, backgroundColor: `${t.tint}1f`, alignItems: 'center', justifyContent: 'center' }}>
                                        <t.icon size={26} color={t.tint} strokeWidth={2.1} />
                                    </View>
                                    <Text numberOfLines={2} style={{ fontFamily: theme.font.bold, fontSize: 16, color: theme.text, letterSpacing: -0.2 }}>{t.title}</Text>
                                </Tap>
                            ))}
                        </View>
                    </View>
                );
            })}
        </ScrollView>
    );
}
