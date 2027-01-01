// components/transport/JoinRequests.tsx
//
// Transport -> Vehicles, for the sacco's admins: matatu owners who ask to join. Nothing is the sacco's
// until it accepts. Backend: haulage/services/saccos.py.

import transportApi, { type JoinRequest } from '@/api/transportApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { makeModel, Plate, VehiclePicture } from '@/components/haulage/parts';
import { Banner, Card, Pill, Section, Sheet } from '@/components/ui/mobileKit';
import { t, tr } from '@/utils/i18n';
import React, { useState } from 'react';
import { Text, View } from 'react-native';

import { openLogbook } from './LogbookFields';
import { useLoad } from './ui';

export function JoinRequests({ onAccepted }: { onAccepted: () => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const { data, error, reload } = useLoad(() => transportApi.joinRequests());
    const [busy, setBusy] = useState<string | null>(null);
    const [refusing, setRefusing] = useState<JoinRequest | null>(null);
    const [reason, setReason] = useState('');

    const decide = async (r: JoinRequest, accept: boolean) => {
        setBusy(r.id);
        try {
            const out = await transportApi.decideJoinRequest(r.id, accept, reason.trim());
            setRefusing(null);
            if (accept) {
                const left = out.without_a_place;
                alert(
                    t('{registration} joined', { registration: out.registration }),
                    left.length ? t('It is under Vehicles now. Place these crew members yourself: {names}.', { names: left.join(', ') }) : t('It is under Vehicles now, with its crew. Set its routes and dues there.'),
                    undefined,
                    'success',
                );
                onAccepted();
            }
        } catch (e: any) {
            alert(t('Not saved'), e?.message, undefined, 'danger');
        }
        setBusy(null);
        void reload();
    };
    if (error) return <Banner tone="danger" text={error} action={{ label: 'Try again', onPress: () => void reload() }} />;
    if (!data?.requests.length) return null;
    const small = (text: string) => <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>{text}</Text>;
    return (
        <Section title={t('Matatus asking to join')}>
            {data.requests.map((r) => (
                <Card key={r.id}>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14 }}>
                        <VehiclePicture v={r.vehicle} />
                        <View style={{ flexGrow: 1, flexBasis: 180, gap: 4 }}>
                            <Plate text={r.vehicle.registration} />
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{r.owner}</Text>
                            {small([r.owner_phone, tr(r.vehicle.vehicle_type), makeModel(r.vehicle), t('{n} seats', { n: r.vehicle.seats })].filter(Boolean).join(' · '))}
                            {small(t('Licensed under: {name}', { name: r.vehicle.licensed_operator || '—' }))}
                            {small(t('Logbook name: {name}', { name: r.vehicle.logbook_name || '—' }))}
                            {r.crew.length ? small(t('Crew: {names}', { names: r.crew.map((c) => c.name).join(', ') })) : null}
                            <View style={{ flexDirection: 'row' }}><Pill label="Checked by WaziPOS" tone="success" /></View>
                        </View>
                    </View>
                    {small(t('The matatu keeps its own wallet, held by its owner. You see its trips and fares from the day you accept.'))}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        <SheetButton label={t('Accept')} icon="checkmark" loading={busy === r.id && !refusing} loadingLabel={t('Saving…')} disabled={!!busy} onPress={() => void decide(r, true)} />
                        <SheetButton label={t('Decline')} variant="secondary" disabled={!!busy} onPress={() => { setReason(''); setRefusing(r); }} />
                        {r.vehicle.logbook ? <SheetButton label={t('Logbook')} icon="document-text-outline" variant="ghost" onPress={() => openLogbook(r.vehicle.logbook!)} /> : null}
                    </View>
                </Card>
            ))}
            <Sheet visible={!!refusing} onClose={() => setRefusing(null)} title={t('Decline {registration}', { registration: refusing?.vehicle.registration ?? '' })} subtitle={t('The owner gets your words by SMS.')}>
                <CustomTextField label={t('Why?')} required multiline value={reason} onChangeText={setReason} maxLength={300} placeholder={t('e.g. Our route is full this month')} />
                <SheetButton label={t('Decline')} loading={!!busy} loadingLabel={t('Sending…')} disabled={reason.trim().length < 5} onPress={() => refusing && void decide(refusing, false)} />
            </Sheet>
        </Section>
    );
}
