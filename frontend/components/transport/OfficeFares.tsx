// components/transport/OfficeFares.tsx
//
// Transport console -> Offices & fares (long-distance bus companies and saccos).
// List ALL your offices nationwide (where passengers board and alight: each needs its
// location; the head office doesn't unless passengers use it), then set the fare between
// EVERY pair of them. A pair without a fare can't be sold. In DEMO businesses only, "Fill
// approximate fares" prices every missing pair from distance (marked "approx.").
// Backend: transport/utils/office_fares.py.

import { C } from '@/utils/looks';
import transportApi, { ksh, type FareGaps, type FareOffice, type OfficeFareRow } from '@/api/transportApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminFormSheet, ChoiceChips, EmptyState, FormRow, FormSection, SheetButton, useListTokens } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { useEntitiesSync } from '@/context/EntitiesSyncContext';
import React, { useMemo, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { Card, Muted, PickList, Pill, Row, Status, useFields, useLoad, useSubmit } from './ui';
import { t } from '@/utils/i18n';

const KENYA_COUNTRY_ID = 'b4d0e91b-1600-4e1d-b147-f3f1c7e2f35f';

export default function OfficeFares() {
    const alert = useAlert();
    const { data, error, loading, reload } = useLoad(async () => {
        const [offices, gaps] = await Promise.all([transportApi.fareOffices(), transportApi.fareGaps()]);
        return { offices, gaps };
    });
    const [office, setOffice] = useState<FareOffice | 'new' | null>(null);
    const [origin, setOrigin] = useState<FareOffice | null>(null);
    const [filling, setFilling] = useState(false);
    // Approximate fares are for demo businesses only (backend core/demo.py).
    const isDemo = useAuth().user?.entity_is_demo === true;

    const fill = async () => {
        setFilling(true);
        try {
            const out = await transportApi.fillApproximateFares(false);
            alert(
                t('Approximate fares filled'),
                t('{added} office pairs priced from distance{value}. {note}', { added: out.added.toLocaleString(), value: out.skipped_pairs ? ` (${out.skipped_pairs} skipped: office not placed)` : '', note: out.note }),
                undefined,
                'success'
            );
            void reload();
        } catch (e: any) {
            alert(t('Not filled'), e?.message, undefined, 'danger');
        }
        setFilling(false);
    };

    const offices = data?.offices ?? [];
    const active = offices.filter((o) => o.is_active);
    return (
        <View style={{ gap: 12 }}>
            {data ? <GapsCard gaps={data.gaps} /> : null}
            <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                <View style={{ flex: 1, minWidth: 240 }}>
                    <Muted>{t('Every office where passengers board or alight, nationwide. Then a fare between each pair.')}</Muted>
                </View>
                {isDemo && active.length >= 2 ? (
                    <SheetButton label={t('Fill approximate fares')} icon="flash-outline" variant="secondary" loading={filling} loadingLabel={t('Filling…')} onPress={() => void fill()} />
                ) : null}
                <SheetButton label={t('New office')} icon="add" onPress={() => setOffice('new')} />
            </View>
            <Status error={error} loading={loading && !data} />
            {data && !offices.length ? (
                <EmptyState icon="business-outline" title={t('No offices yet')} actionLabel={t('Add an office')} onAction={() => setOffice('new')} />
            ) : null}
            {offices.length ? (
                <Card>
                    <Row head cells={['Office', 'County', 'Location', t("Fares from it"), '']} flex={[2, 1.2, 1, 1, 1.2]} />
                    {offices.map((o) => (
                        <Row
                            key={o.id}
                            flex={[2, 1.2, 1, 1, 1.2]}
                            onPress={() => setOffice(o)}
                            cells={[
                                `${o.title}${o.code ? ` (${o.code})` : ''}${o.is_active ? '' : ' · off'}`,
                                o.county_title || '—',
                                o.latitude != null ? 'Set' : 'Missing',
                                t("{value} of {value2}", { value: o.fares_from ?? 0, value2: Math.max(active.length - (o.is_active ? 1 : 0), 0) }),
                                o.is_active ? <SheetButton key="f" label={t('Fares')} variant="ghost" onPress={() => setOrigin(o)} /> : '—',
                            ]}
                        />
                    ))}
                </Card>
            ) : null}
            {office ? <OfficeSheet office={office === 'new' ? null : office} onClose={() => setOffice(null)} onSaved={() => { setOffice(null); void reload(); }} /> : null}
            {origin ? <FaresSheet origin={origin} onClose={() => setOrigin(null)} onSaved={() => { setOrigin(null); void reload(); }} /> : null}
        </View>
    );
}

function GapsCard({ gaps }: { gaps: FareGaps }) {
    const tone = gaps.complete ? C.strong : C.quiet;
    return (
        <Card title={gaps.complete ? t('Every pair has a fare') : t('Fares incomplete')} sub={gaps.summary} tint={tone}>
            <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                <Pill label={t("{offices} offices", { offices: gaps.offices })} color={C.strong} />
                <Pill label={t('{priced} of {pairs} pairs priced', { priced: gaps.priced.toLocaleString(), pairs: gaps.pairs.toLocaleString() })} color={tone} />
                {gaps.approximate ? <Pill label={t("{value} approximate", { value: gaps.approximate.toLocaleString() })} color={C.strong} /> : null}
            </View>
            {gaps.missing.length ? (
                <Muted>
                    {t('Missing: {map}', { map: gaps.missing.slice(0, 8).map((m) => `${m.from} → ${m.to}`).join(', ') })}
                    {gaps.missing_count > 8 ? t(' and {value} more', { value: (gaps.missing_count - 8).toLocaleString() }) : ''}
                </Muted>
            ) : null}
        </Card>
    );
}

function OfficeSheet({ office, onClose, onSaved }: { office: FareOffice | null; onClose: () => void; onSaved: () => void }) {
    const { getCountiesByCountry } = useEntitiesSync();
    const counties = useMemo(() => getCountiesByCountry(KENYA_COUNTRY_ID).map((c: any) => ({ id: c.value, title: c.label })), [getCountiesByCountry]);
    const { v, set, bind } = useFields({
        title: office?.title ?? '',
        code: office?.code ?? '',
        county: office?.county ?? '',
        latitude: office?.latitude != null ? String(office.latitude) : '',
        longitude: office?.longitude != null ? String(office.longitude) : '',
        physical_address: office?.physical_address ?? '',
        phone_number: office?.phone_number ?? '',
        is_active: office ? office.is_active : true,
    });
    const s = useSubmit();
    const save = () => {
        if (!v.title.trim()) return s.setError(t("Name the office."));
        if (!v.county) return s.setError(t("Pick the county."));
        void s.run(() => transportApi.saveFareOffice({ ...(office ? { id: office.id } : {}), ...v, title: v.title.trim() }), onSaved);
    };
    return (
        <AdminFormSheet visible onClose={onClose} title={office ? t('Edit office') : t('New office')} icon="business-outline" submitting={s.saving} onSubmit={save} error={s.error} width={560}>
            <FormSection title={t('Office')}>
                <FormRow>
                    <CustomTextField label={t('Name')} required placeholder={t('e.g. Mombasa — Mwembe Tayari')} {...bind('title')} />
                    <CustomTextField label={t('Code')} placeholder={t('e.g. MSA')} {...bind('code')} />
                </FormRow>
                <PickList label={t('County')} options={counties} value={v.county || null} onChange={(x) => set('county', x ?? '')} />
            </FormSection>
            <FormSection title={t('Location')} hint={t('Where passengers board and alight. Needed for every office passengers use.')}>
                <FormRow>
                    <CustomTextField label={t('Latitude')} keyboardType="decimal-pad" placeholder="-4.0435" {...bind('latitude')} />
                    <CustomTextField label={t('Longitude')} keyboardType="decimal-pad" placeholder="39.6682" {...bind('longitude')} />
                </FormRow>
                <CustomTextField label={t('Address / landmark')} {...bind('physical_address')} />
                <CustomTextField label={t('Phone')} keyboardType="phone-pad" {...bind('phone_number')} />
                <ChoiceChips label={t('Status')} options={[{ value: 'yes', label: t('Active') }, { value: 'no', label: t('Off') }]} value={v.is_active ? 'yes' : 'no'} onChange={(x) => set('is_active', x === 'yes')} />
            </FormSection>
        </AdminFormSheet>
    );
}

function FaresSheet({ origin, onClose, onSaved }: { origin: FareOffice; onClose: () => void; onSaved: () => void }) {
    const { theme, cardBorder } = useListTokens();
    const { data, error, loading } = useLoad(() => transportApi.officeFares(origin.id), [origin.id]);
    const [edits, setEdits] = useState<Record<string, { fare?: string; fare_peak?: string }>>({});
    const [bothWays, setBothWays] = useState(true);
    const [q, setQ] = useState('');
    const s = useSubmit();
    const rows: OfficeFareRow[] = (data?.fares ?? []).filter((r) => !q.trim() || r.destination_title.toLowerCase().includes(q.trim().toLowerCase()));
    const edit = (dest: string, k: 'fare' | 'fare_peak', x: string) => setEdits((p) => ({ ...p, [dest]: { ...p[dest], [k]: x } }));
    const save = () => {
        const fares = Object.entries(edits)
            .map(([destination, e]) => {
                const row = data?.fares.find((r) => r.destination === destination);
                return { destination, fare: e.fare ?? row?.fare ?? '', fare_peak: e.fare_peak ?? row?.fare_peak ?? '' };
            })
            .filter((f) => f.fare !== '');
        if (!fares.length) return s.setError(t("Enter at least one fare."));
        void s.run(() => transportApi.saveOfficeFares(origin.id, fares, bothWays), onSaved);
    };
    const input = { width: 90, height: 34, borderWidth: 1, borderColor: cardBorder, borderRadius: 8, paddingHorizontal: 8, color: theme.text, fontFamily: theme.font.medium } as const;
    return (
        <AdminFormSheet visible onClose={onClose} title={t('Fares from {title}', { title: origin.title })} subtitle={data ? t('{missing} without a fare', { missing: data.missing }) : undefined} icon="cash-outline" submitLabel={t('Save fares')} submitting={s.saving} onSubmit={save} error={s.error ?? error} width={720}>
            <FormSection title={t('Fares')} hint={t('Leave a box empty to keep it as it is. Saved fares are your own (no longer approximate).')}>
                <ChoiceChips label={t('Same fare back')} options={[{ value: 'yes', label: t('Both ways') }, { value: 'no', label: t('This direction only') }]} value={bothWays ? 'yes' : 'no'} onChange={(x) => setBothWays(x === 'yes')} />
                <CustomTextField label={t('Find an office')} value={q} onChangeText={setQ} placeholder={t('Type a name')} />
                <Status error={null} loading={loading && !data} />
                {rows.map((r) => (
                    <View key={r.destination} className="flex-row items-center" style={{ gap: 8, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: cardBorder }}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{r.destination_title}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                                {r.county_title || ''}
                                {r.fare ? t(' · now {fare}{value}', { fare: ksh(r.fare), value: r.fare_peak ? ` (peak ${ksh(r.fare_peak)})` : '' }) : t(' · no fare yet')}
                            </Text>
                        </View>
                        {r.is_approximate ? <Pill label="approx." color={C.strong} /> : null}
                        <TextInput
                            style={input}
                            keyboardType="decimal-pad"
                            placeholder={t('Fare')}
                            placeholderTextColor={theme.textMuted}
                            value={edits[r.destination]?.fare ?? ''}
                            onChangeText={(x) => edit(r.destination, 'fare', x)}
                        />
                        <TextInput
                            style={input}
                            keyboardType="decimal-pad"
                            placeholder={t('Peak')}
                            placeholderTextColor={theme.textMuted}
                            value={edits[r.destination]?.fare_peak ?? ''}
                            onChangeText={(x) => edit(r.destination, 'fare_peak', x)}
                        />
                    </View>
                ))}
                {data && !data.fares.length ? <Muted>{t('Add more offices: fares are set between pairs of them.')}</Muted> : null}
            </FormSection>
        </AdminFormSheet>
    );
}
