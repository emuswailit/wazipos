// components/admin/bodaRides/SettingsTab.tsx: the on/off switch, fares, how riders are found, and where it runs.

import { ridesAdmin, type LatLng } from '@/api/ridesApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SheetButton } from '@/components/common/listScreen';
import { SwitchField } from '@/components/common/SwitchField';
import RideMap from '@/components/rides/RideMap';
import { Muted } from '@/components/rides/rideParts';
import { Banner, Card, dateTime, Empty, Loading, money, Pill, Row, Section, Sheet } from '@/components/ui/mobileKit';
import { t } from '@/utils/i18n';
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Problem, useAsk } from './shared';

interface Area extends LatLng {
    id: string;
    name: string;
    radius_km: string;
    is_active: boolean;
}
type Numbers = Record<'base_fare' | 'per_km' | 'minimum_fare' | 'max_trip_km' | 'search_km' | 'max_search_km' | 'answer_seconds' | 'search_seconds' | 'keep_route_days' | 'emergency_number' | 'tokens_per_ride' | 'free_tokens', string>;
interface Settings extends Numbers {
    enabled: boolean;
    tokens_on: boolean;
    maps_ready: boolean;
    updated_by: string | null;
    updated: string;
    areas: Area[];
}
const FARES: [keyof Numbers, string][] = [['base_fare', 'Starting fare (KES)'], ['per_km', 'Per km (KES)'], ['minimum_fare', 'Lowest fare (KES)'], ['max_trip_km', 'Longest trip (km)']];
const FINDING: [keyof Numbers, string][] = [['search_km', 'First search (km)'], ['max_search_km', 'Widest search (km)'], ['answer_seconds', 'Seconds a rider has to answer'], ['search_seconds', 'Stop searching after (seconds)']];
const TOKENS: [keyof Numbers, string][] = [['tokens_per_ride', 'Tokens for each ride'], ['free_tokens', 'Free tokens for a new rider']];
const OTHER: [keyof Numbers, string][] = [['emergency_number', 'Emergency number'], ['keep_route_days', 'Delete route points after (days)']];

export default function SettingsTab({ onSaved }: { onSaved: () => void }) {
    const ask = useAlert();
    const { value: s, setValue, error, reload } = useAsk<Settings>('Settings');
    const [f, setF] = useState<Numbers | null>(null);
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
    const [area, setArea] = useState<Partial<Area> | null>(null);
    useEffect(() => {
        if (s) setF(Object.fromEntries([...FARES, ...FINDING, ...TOKENS, ...OTHER].map(([k]) => [k, k === 'emergency_number' ? s[k] : String(Number(s[k]))])) as Numbers);
    }, [s]);

    const save = async (data: Record<string, any>) => {
        setBusy(true);
        setNote(null);
        const r = await ridesAdmin<Settings>('SaveSettings', data);
        setBusy(false);
        setNote({ ok: r.ok, text: r.ok ? t('Saved') : t(r.error) });
        if (!r.ok) return;
        setValue(r.data);
        onSaved();
    };
    const flip = () =>
        s &&
        ask(
            s.enabled ? t('Switch boda rides off?') : t('Switch boda rides on for everyone?'),
            s.enabled ? t('Nobody can hail a new boda. Rides already running finish normally.') : t('Every signed-in WaziPOS user will be able to hail a boda.'),
            [{ text: t('Not now'), style: 'cancel' }, { text: s.enabled ? t('Switch off') : t('Switch on'), onPress: () => void save({ enabled: !s.enabled }) }],
        );
    const flipTokens = () =>
        s &&
        f &&
        ask(
            s.tokens_on ? t('Stop charging tokens?') : t('Start charging tokens?'),
            s.tokens_on ? t('Riders can take rides without tokens. They keep the ones they have.') : t('Riders will need {n} tokens for each ride they accept. Rides already accepted are not charged.', { n: f.tokens_per_ride }),
            [{ text: t('Not now'), style: 'cancel' }, { text: s.tokens_on ? t('Switch off') : t('Switch on'), onPress: () => void save({ tokens_on: !s.tokens_on, tokens_per_ride: f.tokens_per_ride, free_tokens: f.free_tokens }) }],
        );
    if (!s || !f) return error ? <Problem text={error} retry={() => void reload()} /> : <Loading />;

    const example = (km: number) => Math.ceil(Math.max(Number(f.minimum_fare) || 0, (Number(f.base_fare) || 0) + km * (Number(f.per_km) || 0)));
    const fields = (list: [keyof Numbers, string][]) => (
        <View className="flex-row flex-wrap" style={{ gap: 12 }}>
            {list.map(([k, label]) => (
                <View key={k} style={{ flexGrow: 1, flexBasis: 200 }}>
                    <CustomTextField label={t(label)} value={f[k]} onChangeText={(v: string) => setF({ ...f, [k]: v })} keyboardType={k === 'emergency_number' ? 'phone-pad' : 'decimal-pad'} />
                </View>
            ))}
        </View>
    );
    return (
        <View style={{ gap: 16 }}>
            {note ? <Banner tone={note.ok ? 'success' : 'danger'} text={note.text} /> : null}
            <Card>
                <View className="flex-row items-center justify-between" style={{ gap: 12 }}>
                    <Pill label={s.enabled ? t('Boda rides are on') : t('Boda rides are off')} tone={s.enabled ? 'success' : 'warning'} />
                    <SheetButton label={s.enabled ? t('Switch off') : t('Switch on')} variant={s.enabled ? 'danger' : 'primary'} icon="power" loading={busy} onPress={flip} />
                </View>
                <Muted>{s.updated_by ? t('Last changed by {who}, {when}', { who: s.updated_by, when: dateTime(s.updated) }) : t('Not changed yet.')}</Muted>
            </Card>
            {!s.maps_ready ? <Banner tone="warning" text={t('The server has no Google Maps key (GOOGLE_MAPS_SERVER_KEY in its .env). Place search is off and distances are estimates.')} /> : null}
            <Section title={t('Fares')} hint={t('Riders keep the whole fare. A change applies to new rides only.')}>
                <Card>
                    {fields(FARES)}
                    <Muted>{t('With these fares: 2 km is {a}, 5 km is {b}, 10 km is {c}.', { a: money(example(2)), b: money(example(5)), c: money(example(10)) })}</Muted>
                </Card>
            </Section>
            <Section title={t('Tokens')} hint={t('How WaziPOS earns: riders pay a few tokens for each ride they accept (1 token is KES 1). Nothing is taken from the fare.')}>
                <Card>
                    <View className="flex-row items-center justify-between" style={{ gap: 12 }}>
                        <Pill label={s.tokens_on ? t('Riders are charged tokens') : t('Riders are not charged')} tone={s.tokens_on ? 'success' : 'neutral'} />
                        <SheetButton label={s.tokens_on ? t('Switch off') : t('Switch on')} variant={s.tokens_on ? 'danger' : 'secondary'} icon="flash-outline" loading={busy} onPress={flipTokens} />
                    </View>
                    {fields(TOKENS)}
                    <Muted>{t('A rider gets them back when the passenger cancels or does not show up.')}</Muted>
                </Card>
            </Section>
            <Section title={t('Finding a rider')}>
                <Card>{fields(FINDING)}</Card>
            </Section>
            <Section title={t('Safety and privacy')}>
                <Card>{fields(OTHER)}</Card>
            </Section>
            <SheetButton label={t('Save settings')} icon="save-outline" loading={busy} loadingLabel={t('Saving…')} onPress={() => void save(f)} />
            <Section title={t('Where it runs')} hint={t('Pickups must be inside one of these areas. With no area switched on, it runs everywhere.')} action={{ label: t('Add area'), icon: 'add', onPress: () => setArea({ is_active: true, radius_km: '10' }) }}>
                {s.areas.length ? (
                    <Card padded={false}>
                        {s.areas.map((a, i) => (
                            <Row key={a.id} first={!i} icon="location-outline" title={a.name} subtitle={t('{km} km around the centre', { km: Number(a.radius_km) })} right={<Pill label={a.is_active ? t('On') : t('Off')} tone={a.is_active ? 'success' : 'neutral'} />} onPress={() => setArea(a)} />
                        ))}
                    </Card>
                ) : (
                    <Empty icon="earth-outline" title={t('No areas yet')} text={t('Add your pilot town here before you switch boda rides on.')} />
                )}
            </Section>
            <AreaSheet area={area} onClose={() => setArea(null)} onSaved={(x) => { setValue(x); setArea(null); }} />
        </View>
    );
}

function AreaSheet({ area, onClose, onSaved }: { area: Partial<Area> | null; onClose: () => void; onSaved: (s: Settings) => void }) {
    const [a, setA] = useState<Partial<Area>>({});
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    useEffect(() => {
        if (!area) return;
        setA({ ...area, radius_km: area.radius_km ? String(Number(area.radius_km)) : '' });
        setErr('');
    }, [area]);
    const centre = a.latitude !== undefined && a.longitude !== undefined ? { latitude: a.latitude, longitude: a.longitude } : null;
    const save = async () => {
        setBusy(true);
        const r = await ridesAdmin<Settings>('SaveArea', a);
        setBusy(false);
        if (r.ok) onSaved(r.data);
        else setErr(t(r.error));
    };
    return (
        <Sheet visible={!!area} onClose={onClose} title={area?.id ? t('Service area') : t('Add area')} footer={<SheetButton grow label={t('Save')} icon="checkmark" loading={busy} disabled={!centre || !a.name?.trim()} onPress={() => void save()} />}>
            <CustomTextField label={t('Name')} placeholder={t('e.g. Kitale town')} value={a.name ?? ''} onChangeText={(name: string) => setA({ ...a, name })} maxLength={120} />
            <CustomTextField label={t('Radius (km)')} value={a.radius_km ?? ''} onChangeText={(radius_km: string) => setA({ ...a, radius_km })} keyboardType="decimal-pad" />
            <View style={{ height: 280, borderRadius: 16, overflow: 'hidden' }}>
                <RideMap pins={centre ? [{ id: 'c', kind: 'pickup', ...centre }] : []} circles={centre && Number(a.radius_km) ? [{ id: 'c', km: Number(a.radius_km), ...centre }] : []} onPick={(p) => setA({ ...a, ...p })} fitKey={area?.id ?? 'new'} />
            </View>
            <Muted>{t('Tap the map to set the centre.')}</Muted>
            <SwitchField row label={t('Switched on')} value={a.is_active ?? true} onChange={(is_active) => setA({ ...a, is_active })} />
            {err ? <Banner tone="danger" text={err} /> : null}
        </Sheet>
    );
}
