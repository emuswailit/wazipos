// components/admin/haulage/SettingsTab.tsx: the on/off switch, tokens and guide prices by vehicle size, and how far a request travels.

import { haulAdmin, type HaulSize } from '@/api/haulageApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SheetButton } from '@/components/common/listScreen';
import { Heading, Muted } from '@/components/rides/rideParts';
import { Banner, Card, dateTime, Loading, money, Pill, Section } from '@/components/ui/mobileKit';
import { t, tr } from '@/utils/i18n';
import React, { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

import { SIZE } from '../../haulage/hireParts';
import { tonnes } from '../../haulage/parts';

type Per = 'tokens' | 'base' | 'per_km' | 'to_pickup' | 'minimum';
type Whole = 'search_km' | 'later_km' | 'open_hours' | 'helper' | 'floor' | 'free_tokens' | 'returns_a_month' | 'no_show_minutes';
type Settings = Record<Whole, number> & {
    enabled: boolean;
    tokens_on: boolean;
    sizes: ({ key: HaulSize; up_to: number } & Record<Per, number>)[];
    maps_ready: boolean;
    updated_by: string | null;
    updated: string;
};
type Form = Record<Whole, string> & { sizes: Record<string, Record<Per, string>> };
const PRICES: [Per, string][] = [['base', 'Loading and starting (KES)'], ['per_km', 'Per km (KES)'], ['to_pickup', 'Per km to the pickup, coming empty (KES)'], ['minimum', 'Lowest (KES)']];
const TOKENS: [Whole, string][] = [['free_tokens', 'Free tokens, once per owner and vehicle'], ['returns_a_month', 'Automatic returns a month']];
const FINDING: [Whole, string][] = [['search_km', 'Jobs now: owners within (km)'], ['later_km', 'Later days: owners within (km)'], ['open_hours', 'A job for now stays open (hours)'], ['no_show_minutes', 'Wait before "not there" (minutes)']];
const EXTRAS: [Whole, string][] = [['helper', 'Each helper (KES)'], ['floor', 'Each floor without a lift (KES)']];
const ALL = [...TOKENS, ...FINDING, ...EXTRAS].map(([k]) => k);
const PER: Per[] = ['tokens', 'base', 'per_km', 'to_pickup', 'minimum'];

export function SettingsTab({ onSaved }: { onSaved: () => void }) {
    const ask = useAlert();
    const [s, setS] = useState<Settings | null>(null);
    const [f, setF] = useState<Form | null>(null);
    const [busy, setBusy] = useState(false);
    const [note, setNote] = useState<{ ok: boolean; text: string } | null>(null);
    const show = useCallback((x: Settings) => {
        setS(x);
        setF({
            ...(Object.fromEntries(ALL.map((k) => [k, String(x[k])])) as Record<Whole, string>),
            sizes: Object.fromEntries(x.sizes.map((z) => [z.key, Object.fromEntries(PER.map((p) => [p, String(z[p])])) as Record<Per, string>])),
        });
    }, []);
    const load = useCallback(async () => {
        const r = await haulAdmin<Settings>('Settings');
        if (r.ok) show(r.data);
        else setNote({ ok: false, text: tr(r.error) });
    }, [show]);
    useEffect(() => void load(), [load]);

    const save = async (data: Record<string, any>) => {
        setBusy(true);
        setNote(null);
        const r = await haulAdmin<Settings>('SaveSettings', data);
        setBusy(false);
        setNote({ ok: r.ok, text: r.ok ? t('Saved') : tr(r.error) });
        if (!r.ok) return;
        show(r.data);
        onSaved();
    };
    if (!s || !f) return note ? <Banner tone="danger" text={note.text} action={{ label: t('Try again'), onPress: () => void load() }} /> : <Loading />;

    const everything = () => ({ ...Object.fromEntries(ALL.map((k) => [k, f[k]])), sizes: s.sizes.map((z) => ({ key: z.key, ...f.sizes[z.key] })) });
    const flip = (field: 'enabled' | 'tokens_on', title: string, text: string) =>
        ask(title, text, [
            { text: t('Not now'), style: 'cancel' },
            { text: s[field] ? t('Switch off') : t('Switch on'), onPress: () => void save({ ...(field === 'tokens_on' && !s.tokens_on ? everything() : {}), [field]: !s[field] }) },
        ]);
    const one = (label: string, value: string, set: (v: string) => void) => (
        <View key={label} style={{ flexGrow: 1, flexBasis: 200 }}>
            <CustomTextField label={tr(label)} value={value} onChangeText={set} keyboardType="number-pad" />
        </View>
    );
    const fields = (list: [Whole, string][]) => <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>{list.map(([k, label]) => one(label, f[k], (v) => setF({ ...f, [k]: v })))}</View>;
    const setSize = (key: string, p: Per, v: string) => setF({ ...f, sizes: { ...f.sizes, [key]: { ...f.sizes[key], [p]: v } } });
    const example = (key: string, km: number) => Math.max(Number(f.sizes[key].minimum) || 0, (Number(f.sizes[key].base) || 0) + km * (Number(f.sizes[key].per_km) || 0));
    return (
        <View style={{ gap: 16 }}>
            {note ? <Banner tone={note.ok ? 'success' : 'danger'} text={note.text} /> : null}
            <Card>
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                    <Pill label={s.enabled ? t('Hiring is on') : t('Hiring is off')} tone={s.enabled ? 'success' : 'warning'} />
                    <SheetButton
                        label={s.enabled ? t('Switch off') : t('Switch on')}
                        variant={s.enabled ? 'danger' : 'primary'}
                        icon="power"
                        loading={busy}
                        onPress={() => flip('enabled', s.enabled ? t('Switch pickup and lorry hire off?') : t('Switch pickup and lorry hire on for everyone?'), s.enabled ? t('Nobody can post a new request. Jobs already picked finish normally.') : t('Every signed-in WaziPOS user will be able to ask for prices.'))}
                    />
                </View>
                <Muted>{s.updated_by ? t('Last changed by {who}, {when}', { who: s.updated_by, when: dateTime(s.updated) }) : t('Not changed yet.')}</Muted>
            </Card>
            {!s.maps_ready ? <Banner tone="warning" text={t('The server has no Google Maps key (GOOGLE_MAPS_SERVER_KEY in its .env). Place search is off and distances are estimates.')} /> : null}
            <Section title={t('Tokens')} hint={t('How WaziPOS earns: the owner pays once, when a customer picks them (1 token is KES 1). Quoting is free and nothing is taken from the price.')}>
                <Card>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
                        <Pill label={s.tokens_on ? t('Owners are charged tokens') : t('Owners are not charged')} tone={s.tokens_on ? 'success' : 'neutral'} />
                        <SheetButton
                            label={s.tokens_on ? t('Switch off') : t('Switch on')}
                            variant={s.tokens_on ? 'danger' : 'secondary'}
                            icon="flash-outline"
                            loading={busy}
                            onPress={() => flip('tokens_on', s.tokens_on ? t('Stop charging tokens?') : t('Start charging tokens?'), s.tokens_on ? t('Owners can take jobs without tokens. They keep the ones they have.') : t('Owners will need tokens for each job they get, by vehicle size. Jobs already picked are not charged.'))}
                        />
                    </View>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>{s.sizes.map((z) => one(`${tr(SIZE[z.key])}, ${tonnes(z.up_to)}`, f.sizes[z.key].tokens, (v) => setSize(z.key, 'tokens', v)))}</View>
                    {fields(TOKENS)}
                    <Muted>{t('Tokens come back when the customer cancels or is not there. After the automatic returns, you decide each one.')}</Muted>
                </Card>
            </Section>
            <Section title={t('Guide prices')} hint={t('Only a hint for the customer. Owners set their own price.')}>
                {s.sizes.map((z) => (
                    <Card key={z.key}>
                        <Heading size={15}>{`${tr(SIZE[z.key])} · ${t('up to {load}', { load: tonnes(z.up_to) })}`}</Heading>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>{PRICES.map(([p, label]) => one(label, f.sizes[z.key][p], (v) => setSize(z.key, p, v)))}</View>
                        <Muted>{t('One trip: 10 km is about {a}, 50 km about {b}.', { a: money(example(z.key, 10)), b: money(example(z.key, 50)) })}</Muted>
                    </Card>
                ))}
                <Card>{fields(EXTRAS)}</Card>
            </Section>
            <Section title={t('Finding owners')}>
                <Card>{fields(FINDING)}</Card>
            </Section>
            <SheetButton label={t('Save settings')} icon="save-outline" loading={busy} loadingLabel={t('Saving…')} onPress={() => void save(everything())} />
        </View>
    );
}
