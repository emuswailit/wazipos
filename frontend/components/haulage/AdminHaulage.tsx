// components/haulage/AdminHaulage.tsx
//
// Admin -> Sign-ups & approvals -> Pickups & lorries. Owners: a person's ID, vehicles and logbooks,
// approved together. Vehicles: what approved owners add or change later.
// Backend: haulage/services/review.py.

import haulageApi, { type AdminHaulOwner, type AdminHaulVehicle, type CheckStatus } from '@/api/haulageApi';
import { useAlert } from '@/components/common/AlertProvider';
import { SearchField, SheetButton, useListTokens } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, dateTime, Empty, Loading, Pill, Sheet, Tabs } from '@/components/ui/mobileKit';
import { t as tx, tr } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { Linking, ScrollView, Text, View } from 'react-native';

// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// import { CHECK, makeModel, Plate, Quick, tonnes, typeName, VehiclePicture } from './parts';
import { carries, CHECK, makeModel, Plate, Quick, VehiclePicture, typeName } from './parts';
import MatatuTokens from '@/components/admin/matatuTokens/MatatuTokens';

const open = (url?: string | null) => url && void Linking.openURL(url).catch(() => undefined);

function Doc({ label, url, icon = 'document-text-outline' }: { label: string; url?: string | null; icon?: React.ComponentProps<typeof Ionicons>['name'] }) {
    const { theme, border } = useListTokens();
    return (
        <Pressable disabled={!url} onPress={() => open(url)} accessibilityRole="link" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, paddingHorizontal: 12, borderRadius: 12, borderWidth: 1, borderColor: border, opacity: url ? 1 : 0.5 }}>
            <Ionicons name={url ? icon : 'close-circle-outline'} size={16} color={url ? theme.primary : theme.textDark} />
            <Text style={{ color: url ? theme.primary : theme.textDark, fontFamily: theme.font.bold, fontSize: 13.5 }}>{label}</Text>
        </Pressable>
    );
}

function CheckedVehicle({ v }: { v: AdminHaulVehicle }) {
    const { theme } = useListTokens();
    return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
            <Pressable disabled={!v.photo} onPress={() => open(v.photo)} accessibilityLabel={tx('Open the photo')}>
                <VehiclePicture v={v} size={96} />
            </Pressable>
            <View style={{ flexGrow: 1, flexBasis: 190, gap: 5 }}>
                <Plate text={v.registration} />
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{makeModel(v)}</Text>
                {
                // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
                // <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{[typeName(v.vehicle_type), tonnes(v.tonnage)].filter(Boolean).join(' · ')}</Text>
                }
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{[typeName(v.vehicle_type), carries(v)].filter(Boolean).join(' · ')}</Text>
                {v.passenger ? <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Licensed under: {name}', { name: v.licensed_operator || '—' })}</Text> : null}
                {v.sacco_request?.status === 'PENDING' ? <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Asks to join: {name}', { name: v.sacco_request.sacco })}</Text> : null}
                <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Logbook name: {name}', { name: v.logbook_name || '—' })}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                    <Doc label={tx('Logbook')} url={v.logbook} />
                    {v.logbook_is_owner ? null : <Pill label="Another name on the logbook" tone="info" />}
                </View>
            </View>
        </View>
    );
}

type What = 'owners' | 'vehicles';
type Page = What | 'tokens';
type Case = { id: string; title: string; status: CheckStatus; reason: string | null; owner?: AdminHaulOwner; vehicle?: AdminHaulVehicle };
const WHY: Record<What, string[]> = {
    owners: ['The ID photo is unclear. Take it again.', 'The logbook photo is unclear. Take it again.', 'The number plate is not the one in the logbook.'],
    vehicles: ['The logbook photo is unclear. Take it again.', 'The vehicle photo does not show the number plate.', 'The number plate is not the one in the logbook.'],
};

export default function AdminHaulage() {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [page, setPage] = useState<Page>('owners');
    const [what, setWhat] = useState<What>('owners');
    const [status, setStatus] = useState<CheckStatus>('PENDING');
    const [q, setQ] = useState('');
    const [rows, setRows] = useState<Case[] | null>(null);
    const [waiting, setWaiting] = useState<Record<What, number>>({ owners: 0, vehicles: 0 });
    const [error, setError] = useState<string | null>(null);
    const [sending, setSending] = useState<Case | null>(null);
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState<string | null>(null);

    const load = useCallback(async () => {
        if (what === 'owners') {
            const res = await haulageApi.adminOwners(status, q.trim());
            if (!res.ok) return setError(res.error);
            setRows(res.data.results.map((o) => ({ id: o.id, title: o.name, status: o.status, reason: o.reason, owner: o })));
            setWaiting({ owners: res.data.counts.PENDING, vehicles: res.data.vehicles_waiting });
        } else {
            const res = await haulageApi.adminVehicles(status, q.trim());
            if (!res.ok) return setError(res.error);
            setRows(res.data.results.map((v) => ({ id: v.id, title: v.registration, status: v.status, reason: v.reason, vehicle: v })));
            setWaiting((w) => ({ ...w, vehicles: res.data.counts.PENDING }));
        }
        setError(null);
    }, [what, status, q]);
    useEffect(() => {
        const timer = setTimeout(() => void load(), 250);
        return () => clearTimeout(timer);
    }, [load]);

    const decide = async (c: Case, approve: boolean) => {
        setBusy(c.id);
        const res = await (c.owner ? haulageApi.decideOwner : haulageApi.decideVehicle)(c.id, approve, approve ? '' : reason.trim());
        setBusy(null);
        if (!res.ok) return alert(tx('Not saved'), tr(res.error), undefined, 'danger');
        setSending(null);
        void load();
    };
    const show = (w: What, s: CheckStatus) => {
        setRows(null);
        setWhat(w);
        setStatus(s);
    };

    return (
        <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, paddingBottom: 48, gap: 12, width: '100%', maxWidth: 1100, alignSelf: 'center' }}>
            {
            // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
            // <Tabs
            //     value={what}
            //     onChange={(w) => show(w, 'PENDING')}
            }
            <Tabs<Page>
                value={page}
                onChange={(w) => { setPage(w); if (w !== 'tokens') show(w, 'PENDING'); }}
                options={[
                    { value: 'owners', label: 'New owners', icon: 'person-outline', badge: waiting.owners },
                    { value: 'vehicles', label: 'Added or changed vehicles', icon: 'car-outline', badge: waiting.vehicles },
            // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
            //     ]}
            // />
                    { value: 'tokens', label: 'Matatu tokens', icon: 'flash-outline' },
                ]}
            />
            {page === 'tokens' ? <MatatuTokens /> : (
            <>
            <Tabs value={status} onChange={(s) => show(what, s)} options={[{ value: 'PENDING', label: 'Waiting' }, { value: 'REJECTED', label: 'Sent back' }, { value: 'APPROVED', label: 'Approved' }]} />
            <SearchField value={q} onChangeText={setQ} placeholder={what === 'owners' ? tx('Search name, phone or number plate') : tx('Search a number plate')} variant="mobile" />
            {error ? <Banner tone="danger" text={error} action={{ label: 'Try again', onPress: () => void load() }} /> : null}
            {!rows && !error ? <Loading /> : null}
            {rows && !rows.length ? <Empty icon="checkmark-done-outline" title="Nothing here right now." /> : null}
            {rows?.map((c) => (
                <Card key={c.id}>
                    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                        <View style={{ flex: 1, gap: 2 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{c.owner ? c.owner.name : c.vehicle!.owner}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                                {c.owner
                                    ? [c.owner.phone, c.owner.id_number ? tx('ID {number}', { number: c.owner.id_number }) : null, c.owner.business, dateTime(c.owner.submitted_at)].filter(Boolean).join(' · ')
                                    : [c.vehicle!.owner_phone, dateTime(c.vehicle!.submitted_at)].filter(Boolean).join(' · ')}
                            </Text>
                        </View>
                        <Pill label={c.status === 'PENDING' ? 'Waiting' : CHECK[c.status].label} tone={CHECK[c.status].tone} />
                    </View>
                    {c.owner ? (
                        <>
                            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                                <Doc label={tx('Front of ID')} url={c.owner.id_front} />
                                <Doc label={tx('Back of ID')} url={c.owner.id_back} />
                                {c.owner.location ? <Doc icon="location-outline" label={tx('Location')} url={`https://www.google.com/maps/search/?api=1&query=${c.owner.location.latitude},${c.owner.location.longitude}`} /> : null}
                            </View>
                            {
                            // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
                            // <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 12.5 }}>{tx('Parks at: {place}', { place: c.owner.parks_at || '—' })}</Text>
                            }
                            {c.owner.parks_at ? <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('Parks at: {place}', { place: c.owner.parks_at })}</Text> : null}
                            {c.owner.vehicles.map((v) => <CheckedVehicle key={v.id} v={v} />)}
                            {c.owner.missing.length && c.status === 'PENDING' ? <Banner tone="warning" text={tx('Not done yet: {missing}', { missing: c.owner.missing.map((m) => tr(m)).join(', ') })} /> : null}
                        </>
                    ) : (
                        <CheckedVehicle v={c.vehicle!} />
                    )}
                    {c.reason ? <Banner tone="warning" text={c.reason} /> : null}
                    {c.status === 'PENDING' ? (
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: 8 }}>
                            <SheetButton label={tx('Send back')} variant="secondary" disabled={!!busy} onPress={() => { setReason(''); setSending(c); }} />
                            <SheetButton label={tx('Approve')} icon="checkmark" loading={busy === c.id && !sending} loadingLabel={tx('Saving…')} disabled={!!busy} onPress={() => void decide(c, true)} />
                        </View>
                    ) : null}
                </Card>
            ))}
            <Sheet visible={!!sending} onClose={() => setSending(null)} title={tx('Send {name} back', { name: sending?.title ?? '' })} subtitle="The owner gets your words by SMS.">
                <Quick options={WHY[what].map((w) => tr(w))} value={reason} onPick={setReason} />
                <CustomTextField label={tx('What must they fix?')} required multiline value={reason} onChangeText={setReason} maxLength={300} />
                <SheetButton label={tx('Send back')} loading={!!busy} loadingLabel={tx('Sending…')} disabled={reason.trim().length < 5} onPress={() => sending && void decide(sending, false)} />
            </Sheet>
            </>
            )}
        </ScrollView>
    );
}
