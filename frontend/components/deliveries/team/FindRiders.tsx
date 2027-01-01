// components/deliveries/team/FindRiders.tsx
//
// Deliveries -> Delivery team -> Find riders: a business recruits its own delivery people from
// the bodaboda riders and transporters near it (user rule, 2026-12-30). Only verified people are
// listed (ID checked, phone confirmed, WaziPOS wallet open). The business invites; the person
// accepts under My deliveries and joins the team. A rider can work for several businesses.
// Backend: logistics/utils/recruit.py (GetRiderPool, InviteRider, WithdrawRiderInvitation).

import { C } from '@/utils/looks';
import deliveriesApi, { apiError, isOk, MODE_LABELS, type DeliveryMode, type RiderInvitation, type RiderPoolRow } from '@/api/deliveriesApi';
import { useAlert } from '@/components/common/AlertProvider';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { t as tx } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from 'react-native';

const RADII = [5, 15, 30, 60];
const MODES: DeliveryMode[] = ['MOTORBIKE', 'BICYCLE', 'FOOT', 'CAR', 'VAN', 'TRUCK'];

export default function FindRiders({ invitations, onChanged }: { invitations: RiderInvitation[]; onChanged: () => void }) {
    const { theme, border, cardShadow } = useListTokens();
    const alert = useAlert();
    const [radius, setRadius] = useState(15);
    const [mode, setMode] = useState<DeliveryMode | null>(null);
    const [phone, setPhone] = useState('');
    const [byPhone, setByPhone] = useState(false);
    const [riders, setRiders] = useState<RiderPoolRow[] | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    /** How someone found by phone will deliver, when WaziPOS doesn't know it yet. */
    const [chosenMode, setChosenMode] = useState<Record<string, DeliveryMode>>({});
    const latest = useRef(0);

    const search = useCallback(async (filters: { radius_km?: number; mode?: string; phone?: string }) => {
        const mine = ++latest.current;
        setLoading(true);
        setError(null);
        try {
            const res: any = await deliveriesApi.getRiderPool(filters);
            if (mine !== latest.current) return;
            if (isOk(res)) setRiders(res.data.pool?.riders ?? []);
            else {
                setRiders([]);
                setError(apiError(res, tx('Could not look for riders.')));
            }
        } catch (e: any) {
            if (mine === latest.current) setError(e?.message || tx('Could not reach the server.'));
        } finally {
            if (mine === latest.current) setLoading(false);
        }
    }, []);

    const nearby = useCallback(() => {
        setByPhone(false);
        void search({ radius_km: radius, ...(mode ? { mode } : {}) });
    }, [search, radius, mode]);
    useEffect(() => { nearby(); }, [nearby]);

    const findPhone = () => {
        if (!phone.trim()) return nearby();
        setByPhone(true);
        void search({ phone: phone.trim() });
    };

    const invite = async (r: RiderPoolRow) => {
        const how = r.mode ?? chosenMode[r.user];
        if (!how) return alert(tx('How do they deliver?'), tx('Choose on foot, bicycle, motorbike, car, van or truck first.'), undefined, 'warning');
        setBusy(r.user);
        try {
            const res: any = await deliveriesApi.inviteRider(r.user, how);
            if (!isOk(res)) return alert(tx('Not invited'), apiError(res, tx('Could not send the invitation.')), undefined, 'danger');
            setRiders((rows) => (rows ?? []).map((x) => (x.user === r.user ? { ...x, invited: true } : x)));
            alert(tx('Invitation sent'), tx('{name} joins your team once they accept.', { name: r.name }), undefined, 'success');
            onChanged();
        } catch (e: any) {
            alert(tx('Not invited'), e?.message || tx('Could not reach the server.'), undefined, 'danger');
        } finally {
            setBusy(null);
        }
    };
    const withdraw = async (i: RiderInvitation) => {
        setBusy(i.id);
        try {
            const res: any = await deliveriesApi.withdrawRiderInvitation(i.id);
            if (!isOk(res)) alert(tx('Not withdrawn'), apiError(res, tx('Could not withdraw the invitation.')), undefined, 'danger');
            onChanged();
            if (!byPhone) nearby();
        } catch (e: any) {
            alert(tx('Not withdrawn'), e?.message || tx('Could not reach the server.'), undefined, 'danger');
        } finally {
            setBusy(null);
        }
    };

    const muted = { color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 } as const;
    const card = { padding: 14, gap: 6, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, ...cardShadow } as const;
    const chip = (key: string, on: boolean, label: string, onPress: () => void) => (
        <Pressable
            key={key}
            onPress={onPress}
            accessibilityRole="button"
            accessibilityState={{ selected: on }}
            style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: on ? theme.primary : border, backgroundColor: on ? theme.primary + '18' : 'transparent' }}
        >
            <Text style={{ color: on ? theme.primary : theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>{label}</Text>
        </Pressable>
    );

    return (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 12, maxWidth: 1080, width: '100%', alignSelf: 'center' }}>
            <Text style={muted}>
                {tx('Invite boda boda riders and transporters near you. Everyone listed has a checked ID, a confirmed phone and a WaziPOS wallet you can pay them into.')}
            </Text>

            {invitations.length ? (
                <View style={{ ...card, gap: 10 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Your invitations')}</Text>
                    {invitations.map((i) => (
                        <View key={i.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{i.name}</Text>
                                <Text style={muted}>
                                    {tx(i.mode_label)} · {i.status === 'PENDING' ? tx('Waiting for their answer') : tx('Declined')}
                                </Text>
                            </View>
                            {i.status === 'PENDING' ? (
                                <SheetButton label={tx('Withdraw')} variant="ghost" loading={busy === i.id} loadingLabel="…" onPress={() => void withdraw(i)} />
                            ) : null}
                        </View>
                    ))}
                </View>
            ) : null}

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {RADII.map((r) => chip(`r${r}`, !byPhone && radius === r, tx('Within {km} km', { km: r }), () => { setRadius(r); if (byPhone && r === radius) nearby(); }))}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {chip('any', mode === null, tx('Any vehicle'), () => setMode(null))}
                {MODES.map((m) => chip(m, mode === m, tx(MODE_LABELS[m]), () => setMode(m)))}
            </View>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                <TextInput
                    value={phone}
                    onChangeText={setPhone}
                    onSubmitEditing={findPhone}
                    keyboardType="phone-pad"
                    placeholder={tx('Or a rider you know: their phone number')}
                    placeholderTextColor={theme.textDark}
                    style={{ flex: 1, height: 42, borderRadius: 12, borderWidth: 1, borderColor: border, paddingHorizontal: 12, color: theme.text, fontFamily: theme.font.medium, fontSize: 14.5, backgroundColor: theme.panel }}
                />
                <SheetButton label={tx('Find')} icon="search-outline" variant="secondary" onPress={findPhone} />
            </View>

            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text> : null}
            {loading ? <ActivityIndicator color={theme.primary} /> : null}
            {!loading && !error && riders?.length === 0 ? (
                <Text style={{ ...muted, fontSize: 14, paddingVertical: 16, textAlign: 'center' }}>
                    {tx('No verified riders here yet. Search further away, or ask a rider you know to open a WaziPOS account and find them by phone.')}
                </Text>
            ) : null}
            {!loading
                ? (riders ?? []).map((r) => (
                      <View key={r.user} style={card}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                              <Ionicons name={r.mode === 'FOOT' ? 'walk-outline' : ['CAR', 'VAN', 'TRUCK'].includes(r.mode ?? '') ? 'car-outline' : 'bicycle-outline'} size={20} color={theme.primary} />
                              <View style={{ flex: 1 }}>
                                  <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{r.name}</Text>
                                  <Text style={muted}>
                                      {[r.mode_label ? tx(r.mode_label) : null, r.vehicle_registration, r.company, r.km_away ? tx('{km} km away', { km: Number(r.km_away).toLocaleString() }) : null].filter(Boolean).join(' · ')}
                                  </Text>
                                  <Text style={muted}>{r.deliveries_done === 1 ? tx('1 delivery done') : tx('{count} deliveries done', { count: r.deliveries_done })}</Text>
                              </View>
                              <SheetButton
                                  label={r.invited ? tx('Invited') : tx('Invite')}
                                  icon={r.invited ? 'checkmark-outline' : 'person-add-outline'}
                                  disabled={r.invited}
                                  loading={busy === r.user}
                                  loadingLabel={tx('Sending…')}
                                  onPress={() => void invite(r)}
                              />
                          </View>
                          {!r.mode && !r.invited ? (
                              <View style={{ gap: 6 }}>
                                  <Text style={muted}>{tx('How will they deliver?')}</Text>
                                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                                      {MODES.map((m) => chip(`${r.user}${m}`, chosenMode[r.user] === m, tx(MODE_LABELS[m]), () => setChosenMode((c) => ({ ...c, [r.user]: m }))))}
                                  </View>
                              </View>
                          ) : null}
                      </View>
                  ))
                : null}
        </ScrollView>
    );
}
