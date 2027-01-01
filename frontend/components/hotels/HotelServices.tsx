// components/hotels/HotelServices.tsx
//
// Hotels: the services guests are charged for on their room bill — laundry (per
// item / per kg / per load), ironing, airport transfers, spa, extra bed… Front
// desk adds them to an in-house guest's bill from the Stays screen; the guest
// pays the whole bill (room, services, food, drinks) once.

import { C } from '@/utils/looks';
import { errorText, isOk } from '@/api/diningApi';
import hotelApi, { type HotelService } from '@/api/hotelApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminBadgePill, AdminSheet, SearchField, SheetButton, useListTokens, useTextFilter } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { kes } from '@/components/restaurants/shared';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, ScrollView, Switch, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

const STARTERS = [
    { title: 'Laundry — shirt / blouse', category: 'Laundry', unit_label: 'per item', price: '150' },
    { title: 'Laundry — trousers', category: 'Laundry', unit_label: 'per item', price: '200' },
    { title: 'Laundry — wash & fold', category: 'Laundry', unit_label: 'per kg', price: '250' },
    { title: 'Ironing', category: 'Laundry', unit_label: 'per item', price: '80' },
    { title: 'Airport transfer', category: 'Transport', unit_label: 'per trip', price: '2500' },
    { title: 'Extra bed', category: 'Room', unit_label: 'per night', price: '1500' },
];

export default function HotelServices() {
    const { theme, border } = useListTokens();
    const [rows, setRows] = useState<HotelService[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [edit, setEdit] = useState<Partial<HotelService> | null>(null);
    const [q, setQ] = useState('');
    const shown = useTextFilter(rows, q, (s) => [s.title, s.category, s.description]);

    const load = useCallback(async () => {
        const res: any = await hotelApi.services().catch(() => null);
        if (isOk(res)) {
            setRows(res.data.services ?? []);
            setError(null);
        } else setError(errorText(res, tx("Could not load services.")));
    }, []);
    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );
    const upsert = (s: HotelService) => setRows((p) => ((p ?? []).some((x) => x.id === s.id) ? (p ?? []).map((x) => (x.id === s.id ? s : x)) : [...(p ?? []), s]));
    const unused = STARTERS.filter((s) => !(rows ?? []).some((r) => r.title.toLowerCase() === s.title.toLowerCase()));

    return (
        <>
            <ScrollView style={{ flex: 1, backgroundColor: theme.background }} contentContainerStyle={{ padding: 14, gap: 12, maxWidth: 860, width: '100%', alignSelf: 'center' }}>
                <View className="flex-row items-center justify-between gap-3">
                    <Text style={{ flexShrink: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{tx('Services')}</Text>
                    <SheetButton label={tx('Add service')} icon="add" onPress={() => setEdit({ unit_label: 'each', is_available: true })} />
                </View>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                    {tx('Charged to a guest\'s room from Stays. The guest pays room, services, food and drinks on one bill.')}
                </Text>
                {rows === null && !error ? <ActivityIndicator color={theme.primary} /> : null}
                {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium }}>{error}</Text> : null}
                {rows && rows.length ? <SearchField variant="mobile" value={q} onChangeText={setQ} placeholder={tx('Search services…')} /> : null}
                {q.trim() && !shown.length ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium }}>{tx('No services match “{q}”.', { q: q.trim() })}</Text> : null}
                {shown.map((s) => (
                    <Pressable key={s.id} onPress={() => setEdit(s)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12, borderRadius: 14, borderWidth: 1, borderColor: border, backgroundColor: theme.panel }}>
                        <Ionicons name="shirt-outline" size={19} color={theme.primary} />
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{s.title}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{[s.category, s.unit_label].filter(Boolean).join(' · ')}</Text>
                        </View>
                        {!s.is_available ? <AdminBadgePill badge={{ label: tx('Off'), tone: 'neutral' }} /> : null}
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{kes(s.price)}</Text>
                    </Pressable>
                ))}
                {rows && unused.length ? (
                    <View style={{ gap: 8, marginTop: 6 }}>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 13, letterSpacing: 0.5 }}>{tx('QUICK ADD')}</Text>
                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            {unused.map((s) => (
                                <Pressable key={s.title} onPress={() => setEdit({ ...s, is_available: true })} style={{ paddingHorizontal: 12, height: 34, borderRadius: 999, justifyContent: 'center', borderWidth: 1, borderColor: border }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>+ {s.title}</Text>
                                </Pressable>
                            ))}
                        </View>
                    </View>
                ) : null}
            </ScrollView>
            {edit ? <ServiceSheet service={edit} onClose={() => setEdit(null)} onSaved={(s) => (upsert(s), setEdit(null))} /> : null}
        </>
    );
}

function ServiceSheet({ service, onClose, onSaved }: { service: Partial<HotelService>; onClose: () => void; onSaved: (s: HotelService) => void }) {
    const { theme } = useListTokens();
    const [v, setV] = useState({
        title: service.title ?? '',
        category: service.category ?? '',
        unit_label: service.unit_label ?? 'each',
        price: service.price ? String(Number(service.price)) : '',
        is_available: service.is_available ?? true,
    });
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const set = (k: keyof typeof v, x: any) => setV((p) => ({ ...p, [k]: x }));
    const save = async () => {
        setBusy(true);
        setError(null);
        try {
            const res: any = await hotelApi.saveService({ ...(service.id ? { id: service.id } : {}), ...v });
            if (isOk(res)) onSaved(res.data.service);
            else setError(errorText(res, 'Not saved.'));
        } catch {
            setError(tx('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <AdminSheet visible onClose={onClose} title={service.id ? tx('Edit service') : tx('Add a service')} icon="shirt-outline" width={500}>
            <View style={{ gap: 12 }}>
                <CustomTextField label={tx('Service')} required value={v.title} onChangeText={(t) => set('title', t)} placeholder={tx('e.g. Laundry — shirt')} />
                <View className="flex-row" style={{ gap: 10 }}>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Category')} value={v.category} onChangeText={(t) => set('category', t)} placeholder={tx('Laundry, Transport…')} />
                    </View>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Charged')} value={v.unit_label} onChangeText={(t) => set('unit_label', t)} placeholder={tx('per item, per kg')} />
                    </View>
                </View>
                <CustomTextField label={tx('Price (KES)')} required value={v.price} onChangeText={(t) => set('price', t)} keyboardType="decimal-pad" />
                <View className="flex-row items-center" style={{ gap: 10 }}>
                    <Text className="flex-1" style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{tx('Offered now')}</Text>
                    <Switch value={v.is_available} onValueChange={(x) => set('is_available', x)} />
                </View>
                {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text> : null}
                <SheetButton label={tx('Save')} icon="checkmark" loading={busy} onPress={() => void save()} />
            </View>
        </AdminSheet>
    );
}
