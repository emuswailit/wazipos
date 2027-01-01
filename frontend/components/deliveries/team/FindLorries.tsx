// components/deliveries/team/FindLorries.tsx
//
// Deliveries -> Delivery team -> Find people -> Pickups and lorries: approved owners near the
// business, by distance, type, tonnes or the market centre where they park. Inviting is free, also
// for the owner; they answer under My deliveries and join the team with their own vehicle. For one
// order only, ask for prices from the order instead (DeliveryTeam, Jobs).
// Backend: haulage/services/vendors.py.

import { C } from '@/utils/looks';
import { GOODS_TYPES, haulVendor, type GoodsType, type VendorVehicle } from '@/api/haulageApi';
import { useAlert } from '@/components/common/AlertProvider';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { makeModel, tonnes, typeName, VehiclePicture } from '@/components/haulage/parts';
import { Pill } from '@/components/ui/mobileKit';
import { t as tx, tr } from '@/utils/i18n';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, Text, TextInput, useWindowDimensions, View } from 'react-native';

const RADII = [10, 30, 60, 150];
const LEAST = [1, 3, 7, 10];

export default function FindLorries({ onChanged }: { onChanged: () => void }) {
    const { theme, border, cardShadow } = useListTokens();
    const { width } = useWindowDimensions();
    const alert = useAlert();
    const [radius, setRadius] = useState(30);
    const [type, setType] = useState<GoodsType | null>(null);
    const [least, setLeast] = useState<number | null>(null);
    const [market, setMarket] = useState('');
    const [asked, setAsked] = useState('');
    const [found, setFound] = useState<{ has_place: boolean; vehicles: VendorVehicle[] } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const latest = useRef(0);

    const search = useCallback(async () => {
        const mine = ++latest.current;
        setFound(null);
        setError(null);
        const r = await haulVendor<{ has_place: boolean; vehicles: VendorVehicle[] }>('Owners', { radius_km: radius, vehicle_type: type, tonnes: least, market: asked });
        if (mine !== latest.current) return;
        if (r.ok) setFound(r.data);
        else setError(tr(r.error));
    }, [radius, type, least, asked]);
    useEffect(() => void search(), [search]);

    const invite = async (v: VendorVehicle) => {
        setBusy(v.id);
        const r = await haulVendor('Invite', { vehicle: v.id });
        setBusy(null);
        if (!r.ok) return alert(tx('Not invited'), tr(r.error), undefined, 'danger');
        setFound((f) => (f ? { ...f, vehicles: f.vehicles.map((x) => (x.id === v.id ? { ...x, invited: true } : x)) } : f));
        alert(tx('Invitation sent'), tx('{name} joins your team once they accept.', { name: v.name }), undefined, 'success');
        onChanged();
    };

    const muted = { color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 } as const;
    const chip = (key: string, on: boolean, label: string, onPress: () => void) => (
        <Pressable
            key={key}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            style={{ paddingHorizontal: 12, paddingVertical: 8, borderRadius: 999, borderWidth: 1, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}18` : 'transparent' }}
        >
            <Text style={{ color: on ? theme.primary : theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>{label}</Text>
        </Pressable>
    );
    const line = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const;

    return (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 12, maxWidth: 1080, width: '100%', alignSelf: 'center' }}>
            <Text style={muted}>{tx('Pickup and lorry owners WaziPOS has approved: ID, vehicle and logbook checked. Invite one to deliver for you regularly. You pay each delivery into their wallet.')}</Text>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                <TextInput
                    value={market}
                    onChangeText={setMarket}
                    onSubmitEditing={() => setAsked(market.trim())}
                    returnKeyType="search"
                    placeholder={tx('Market centre, e.g. Gikomba')}
                    placeholderTextColor={theme.textDark}
                    accessibilityLabel={tx('Market centre')}
                    style={{ flex: 1, height: 44, borderRadius: 12, borderWidth: 1, borderColor: border, paddingHorizontal: 12, color: theme.text, fontFamily: theme.font.medium, fontSize: 14, backgroundColor: theme.panel }}
                />
                {asked ? <SheetButton label={tx('Clear')} variant="ghost" onPress={() => { setMarket(''); setAsked(''); }} /> : null}
                <SheetButton label={tx('Find')} icon="search-outline" variant="secondary" onPress={() => setAsked(market.trim())} />
            </View>
            {asked ? null : <View style={line}>{RADII.map((r) => chip(`r${r}`, radius === r, tx('Within {km} km', { km: r }), () => setRadius(r)))}</View>}
            <View style={line}>
                {chip('any', type === null, tx('Any vehicle'), () => setType(null))}
                {GOODS_TYPES.map((g) => chip(g, type === g, typeName(g), () => setType(g)))}
            </View>
            <View style={line}>
                {chip('t0', least === null, tx('Any load'), () => setLeast(null))}
                {LEAST.map((n) => chip(`t${n}`, least === n, n === 1 ? tx('1 tonne or more') : tx('{n} tonnes or more', { n }), () => setLeast(n)))}
            </View>

            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 14 }}>{error}</Text> : null}
            {!found && !error ? <ActivityIndicator color={theme.primary} style={{ marginTop: 12 }} /> : null}
            {found && !found.vehicles.length ? (
                <Text style={{ ...muted, fontSize: 14, paddingVertical: 16, textAlign: 'center' }}>
                    {!found.has_place && !asked
                        ? tx('Set your business location first to see who is near you, or search by market centre.')
                        : tx('No approved owners here yet. Search further away or in another market centre.')}
                </Text>
            ) : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                {found?.vehicles.map((v) => (
                    <View key={v.id} style={{ width: width >= 900 ? '49%' : '100%', padding: 14, gap: 10, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, ...cardShadow }}>
                        <View style={{ flexDirection: 'row', gap: 12 }}>
                            <VehiclePicture v={v} size={66} />
                            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15.5 }}>{[typeName(v.vehicle_type), tonnes(v.tonnage)].filter(Boolean).join(' · ')}</Text>
                                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{[makeModel(v), v.name].filter(Boolean).join(' · ')}</Text>
                                <Text style={muted} numberOfLines={2}>{[v.parks_at, v.km_away !== null ? tx('{km} km away', { km: v.km_away }) : null].filter(Boolean).join(' · ')}</Text>
                            </View>
                        </View>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <View style={{ flex: 1, flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                <Pill label={v.rating ? `★ ${v.rating} (${v.ratings})` : tx('New on WaziPOS')} />
                                {v.jobs ? <Pill label={tx('Jobs: {n}', { n: v.jobs })} /> : null}
                                {v.on_duty ? <Pill label={tx('At work now')} tone="success" /> : null}
                            </View>
                            <SheetButton
                                label={v.on_team ? tx('On your team') : v.invited ? tx('Invited') : tx('Invite')}
                                icon={v.on_team || v.invited ? 'checkmark-outline' : 'person-add-outline'}
                                disabled={v.on_team || v.invited}
                                loading={busy === v.id}
                                loadingLabel={tx('Sending…')}
                                onPress={() => void invite(v)}
                            />
                        </View>
                    </View>
                ))}
            </View>
        </ScrollView>
    );
}
