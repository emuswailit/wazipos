// components/deliveries/rates/CourierRateCharts.tsx
//
// Couriers -> Rate charts: publish what your long-haul legs cost, e.g.
//   "Nairobi GPO -> any office in Kisumu county, 0-2 kg: KES 300"
//   "anywhere -> anywhere, 20 kg and above: KES 1,200 + KES 40 per extra kg"
// The most specific matching line prices the leg from your dispatch office to the
// buyer's collection office (office beats county beats anywhere). Each office also
// has its charges: dispatch (taking parcels in from sellers) and pickup (handing
// them to buyers). Quote = dispatch + route + pickup + the card's % of the goods'
// value (insurance). The price list must be complete for a route, or buyers aren't
// offered it; there is no fallback rate. Backend: logistics/utils/rate_charts.py.
//
// Long-haul couriers list all their offices nationwide and price EVERY pair of them.
// In DEMO businesses only, "Fill approximate prices" adds a card with a price for each
// pair still missing (from distance). A national courier's card has a line
// per office pair, so lines come a page at a time.

import { C } from '@/utils/looks';
import deliveriesApi, { apiError, isOk, type Office, type OfficeCharge, type PriceListGaps, type RateCard, type RateCardLine, type RateCardLinesPage } from '@/api/deliveriesApi';
import { AdminFormSheet, ChoiceChips, FormRow, FormSection, SheetButton, useListTokens } from '@/components/admin/kit';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import { useAlert } from '@/components/common/AlertProvider';
import CustomAutocompletePicker from '@/components/common/CustomAutocompletePicker';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { SwitchField } from '@/components/common/SwitchField';
import { useAuth } from '@/context/AuthContext';
import { useEntitiesSync } from '@/context/EntitiesSyncContext';
import { useFocusEffect } from 'expo-router';
import { Formik } from 'formik';
import React, { useCallback, useMemo, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, Text, View } from 'react-native';
import * as Yup from 'yup';
import { t } from '@/utils/i18n';

const KENYA_COUNTRY_ID = 'b4d0e91b-1600-4e1d-b147-f3f1c7e2f35f';
type Where = 'ANY' | 'OFFICE' | 'COUNTY';

const place = (office: string | null, county: string | null) => office || (county ? t("{county} county", { county }) : 'Anywhere');
const band = (l: RateCardLine) => t("{value}{value2} kg", { value: Number(l.min_kg).toLocaleString(), value2: l.max_kg ? `–${Number(l.max_kg).toLocaleString()}` : '+' });

export default function CourierRateCharts() {
    const { theme, border, cardShadow } = useListTokens();
    const alert = useAlert();
    const [cards, setCards] = useState<RateCard[] | null>(null);
    const [offices, setOffices] = useState<Office[]>([]);
    const [refreshing, setRefreshing] = useState(false);
    const [editingCard, setEditingCard] = useState<RateCard | 'new' | null>(null);
    const [editingLine, setEditingLine] = useState<{ card: RateCard; line: RateCardLine | null } | null>(null);
    const [editingCharge, setEditingCharge] = useState<{ card: RateCard; charge: OfficeCharge | null } | null>(null);
    const [gaps, setGaps] = useState<PriceListGaps | null>(null);
    const [pages, setPages] = useState<Record<string, RateCardLinesPage>>({});
    const [filling, setFilling] = useState(false);
    // Approximate prices are for demo businesses only (backend core/demo.py, rate_charts.fill_approximate).
    const isDemo = useAuth().user?.entity_is_demo === true;

    const load = useCallback(async () => {
        setRefreshing(true);
        try {
            const [c, o, g]: any[] = await Promise.all([deliveriesApi.getRateCards(), deliveriesApi.getMyOffices(), deliveriesApi.getPriceListGaps()]);
            setCards(isOk(c) ? c.data.cards ?? [] : []);
            setPages({});
            if (isOk(o)) setOffices(o.data.offices ?? []);
            if (isOk(g)) setGaps(g.data.gaps ?? null);
        } finally {
            setRefreshing(false);
        }
    }, []);
    useFocusEffect(useCallback(() => { void load(); }, [load]));

    const openPage = async (card: RateCard, page: number) => {
        const res: any = await deliveriesApi.getRateCardLines(card.id, page);
        if (isOk(res)) setPages((p) => ({ ...p, [card.id]: res.data.result }));
        else alert(t('Not loaded'), apiError(res, t("Could not load the lines.")), undefined, 'danger');
    };

    const fillApproximate = async () => {
        setFilling(true);
        try {
            const res: any = await deliveriesApi.fillApproximatePrices(false);
            if (isOk(res)) {
                const r = res.data.result ?? {};
                alert(
                    t('Approximate prices filled'),
                    t('{number} office pairs priced from distance{value}. {value2}', { number: Number(r.lines_added ?? 0).toLocaleString(), value: r.skipped_pairs ? ` (${r.skipped_pairs} skipped: office or county not placed)` : '', value2: r.note ?? '' }),
                    undefined,
                    'success'
                );
                void load();
            } else alert(t('Not filled'), apiError(res, t("Could not fill approximate prices.")), undefined, 'danger');
        } finally {
            setFilling(false);
        }
    };

    const remove = async (line: RateCardLine) => {
        const res: any = await deliveriesApi.deleteRateCardLine(line.id);
        if (isOk(res)) void load();
        else alert(t('Not deleted'), apiError(res, t("Could not delete the line.")), undefined, 'danger');
    };

    const removeCharge = async (charge: OfficeCharge) => {
        const res: any = await deliveriesApi.deleteOfficeCharge(charge.id);
        if (isOk(res)) void load();
        else alert(t('Not deleted'), apiError(res, t("Could not delete the office charge.")), undefined, 'danger');
    };

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <ScrollView
                contentContainerStyle={{ padding: 16, gap: 12, maxWidth: 980, width: '100%', alignSelf: 'center' }}
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} tintColor={theme.primary} />}
            >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 24 }}>{t('Rate charts')}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                            {t('Every charge from dispatch office to pickup office, by route and weight. Buyers are offered only routes your price list fully covers.')}
                        </Text>
                    </View>
                    {isDemo ? (
                        <SheetButton label={t('Fill approximate prices')} icon="flash-outline" variant="secondary" loading={filling} loadingLabel={t('Filling…')} onPress={() => void fillApproximate()} />
                    ) : null}
                    <SheetButton label={t('New rate card')} icon="add" onPress={() => setEditingCard('new')} />
                </View>
                {gaps?.pairs ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{t('{offices} offices with a location · {pairs} office pairs to price: every pair needs a price.', { offices: gaps.offices, pairs: gaps.pairs.toLocaleString() })}
                        {isDemo ? t(' This demo business can fill missing pairs with approximate prices from distance.') : ''}
                    </Text>
                ) : null}
                {gaps ? <GapsPanel gaps={gaps} /> : null}
                {cards === null ? <ActivityIndicator color={theme.primary} /> : null}
                {cards && cards.length === 0 ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium }}>{t('No rate charts yet: buyers can\'t be offered your service until you publish one.')}</Text>
                ) : null}
                {(cards ?? []).map((c) => (
                    <View key={c.id} style={{ padding: 14, gap: 8, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, ...cardShadow }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{c.title}{c.is_active ? '' : t(' (off)')}</Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                    {Number(c.value_percent) ? t('+{value_percent}% of goods\' value · ', { value_percent: Number(c.value_percent) }) : ''}{c.effective_from ? t('from {effective_from} · ', { effective_from: c.effective_from }) : ''}{t('{value} line(s)', { value: (c.lines_count ?? c.lines.length).toLocaleString() })}
                                </Text>
                            </View>
                            <SheetButton label={t('Edit')} variant="ghost" onPress={() => setEditingCard(c)} />
                            <SheetButton label={t('Add line')} icon="add" variant="secondary" onPress={() => setEditingLine({ card: c, line: null })} />
                        </View>
                        {(pages[c.id]?.lines ?? c.lines).map((l) => (
                            <View key={l.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: border }}>
                                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                                    {place(l.origin_office_title, l.origin_county_title)} → {place(l.destination_office_title, l.destination_county_title)} · {band(l)}
                                    {l.lead_time_days != null ? t(' · {lead_time_days} day(s)', { lead_time_days: l.lead_time_days }) : ''}
                                </Text>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>
                                    {formatKES(l.price)}{!l.max_kg && Number(l.extra_per_kg) ? t(' + {extra_per_kg}/kg', { extra_per_kg: formatKES(l.extra_per_kg) }) : ''}
                                </Text>
                                <SheetButton label="" icon="create-outline" variant="ghost" onPress={() => setEditingLine({ card: c, line: l })} />
                                <SheetButton label="" icon="trash-outline" variant="ghost" onPress={() => void remove(l)} />
                            </View>
                        ))}
                        {(c.lines_count ?? 0) > c.lines.length ? (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 6 }}>
                                <Text style={{ flex: 1, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                    {pages[c.id]
                                        ? t('Page {page} of {pages} · {count} lines', { page: pages[c.id].page, pages: pages[c.id].pages, count: pages[c.id].count.toLocaleString() })
                                        : t('Showing the first {count} of {value} lines', { count: c.lines.length, value: (c.lines_count ?? 0).toLocaleString() })}
                                </Text>
                                {pages[c.id] && pages[c.id].page > 1 ? <SheetButton label={t('Previous')} variant="ghost" onPress={() => void openPage(c, pages[c.id].page - 1)} /> : null}
                                {!pages[c.id] || pages[c.id].page < pages[c.id].pages ? (
                                    <SheetButton label={pages[c.id] ? t('Next') : t('Browse all')} variant="secondary" onPress={() => void openPage(c, pages[c.id] ? pages[c.id].page + 1 : 1)} />
                                ) : null}
                            </View>
                        ) : null}
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 8, borderTopWidth: 1, borderTopColor: border }}>
                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Office charges')}</Text>
                            <SheetButton label={t('Set office charges')} icon="add" variant="secondary" onPress={() => setEditingCharge({ card: c, charge: null })} />
                        </View>
                        {(c.office_charges ?? []).map((x) => (
                            <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, borderTopWidth: 1, borderTopColor: border }}>
                                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>{x.office_title}</Text>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>
                                    {t('dispatch {dispatch_fee} · pickup {pickup_fee}', { dispatch_fee: formatKES(x.dispatch_fee), pickup_fee: formatKES(x.pickup_fee) })}
                                </Text>
                                <SheetButton label="" icon="create-outline" variant="ghost" onPress={() => setEditingCharge({ card: c, charge: x })} />
                                <SheetButton label="" icon="trash-outline" variant="ghost" onPress={() => void removeCharge(x)} />
                            </View>
                        ))}
                    </View>
                ))}
            </ScrollView>
            <CardSheet card={editingCard} onClose={() => setEditingCard(null)} onSaved={() => { setEditingCard(null); void load(); }} />
            <LineSheet target={editingLine} offices={offices} onClose={() => setEditingLine(null)} onSaved={() => { setEditingLine(null); void load(); }} />
            <ChargeSheet target={editingCharge} offices={offices} onClose={() => setEditingCharge(null)} onSaved={() => { setEditingCharge(null); void load(); }} />
        </View>
    );
}

/** What the price list still misses: those routes aren't offered to buyers. */
function GapsPanel({ gaps }: { gaps: PriceListGaps }) {
    const { theme } = useListTokens();
    const tone = gaps.complete ? C.strong : C.quiet;
    const list = (title: string, items: string[], more = 0) =>
        items.length ? (
            <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13 }}>
                <Text style={{ fontFamily: theme.font.bold }}>{title}: </Text>
                {items.slice(0, 12).join(', ')}
                {items.length > 12 || more > items.length ? t(' and {value} more', { value: Math.max(items.length, more) - Math.min(items.length, 12) }) : ''}
            </Text>
        ) : null;
    return (
        <View style={{ padding: 12, gap: 6, borderRadius: 14, borderWidth: 1, borderColor: tone, backgroundColor: `${tone}14` }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{gaps.complete ? t('Price list complete') : t('Price list incomplete')}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{gaps.summary}</Text>
            {list(t("Offices without charges"), gaps.offices_without_charges)}
            {list(t("Routes without a price"), gaps.missing_routes.map((r) => `${r.from} → ${r.to}`), gaps.missing_routes_count)}
            {list(t("No \"and above\" weight band"), gaps.no_open_band)}
        </View>
    );
}

function ChargeSheet({ target, offices, onClose, onSaved }: { target: { card: RateCard; charge: OfficeCharge | null } | null; offices: Office[]; onClose: () => void; onSaved: () => void }) {
    const { theme, isDarkMode } = useAuth();
    const x = target?.charge ?? null;
    const officeOptions = useMemo(() => offices.filter((o) => o.is_active).map((o) => ({ id: o.id, title: `${o.title}${o.county_title ? ` · ${o.county_title}` : ''}` })), [offices]);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    return (
        <Formik
            key={`${target?.card.id ?? 'closed'}-${x?.id ?? 'new'}`}
            initialValues={{ office: x?.office ?? '', dispatch_fee: x ? String(Number(x.dispatch_fee)) : '', pickup_fee: x ? String(Number(x.pickup_fee)) : '' }}
            validationSchema={Yup.object({
                office: Yup.string().required('Office'),
                dispatch_fee: Yup.number().typeError(t("An amount")).min(0).required(t("Dispatch charge (0 if none)")),
                pickup_fee: Yup.number().typeError(t("An amount")).min(0).required(t("Pickup charge (0 if none)")),
            })}
            onSubmit={async (v) => {
                if (!target) return;
                setSaving(true);
                setError(null);
                try {
                    const res: any = await deliveriesApi.saveOfficeCharge({ card: target.card.id, ...v });
                    if (isOk(res)) onSaved();
                    else setError(apiError(res, t("Could not save the office charges.")));
                } finally {
                    setSaving(false);
                }
            }}
        >
            {(f) => (
                <AdminFormSheet visible={!!target} onClose={onClose} title={x ? t('Edit office charges') : t('Office charges')} subtitle={target?.card.title} icon="business-outline" submitLabel={t('Save')} submitting={saving} onSubmit={() => f.handleSubmit()} error={error} width={520}>
                    <FormSection title={t('Office')} zIndex={30}>
                        <CustomAutocompletePicker name="office" label={t('Office')} options={officeOptions} theme={theme} isDarkMode={isDarkMode} placeholder={t('Pick an office…')} />
                    </FormSection>
                    <FormSection title={t('Charges')} hint={t('Enter 0 where you don\'t charge: every office needs both, or routes through it aren\'t offered.')}>
                        <FormRow>
                            <CustomTextField name="dispatch_fee" label={t('Dispatch (KES)')} required keyboardType="decimal-pad" />
                            <CustomTextField name="pickup_fee" label={t('Pickup (KES)')} required keyboardType="decimal-pad" />
                        </FormRow>
                    </FormSection>
                </AdminFormSheet>
            )}
        </Formik>
    );
}

function CardSheet({ card, onClose, onSaved }: { card: RateCard | 'new' | null; onClose: () => void; onSaved: () => void }) {
    const c = card && card !== 'new' ? card : null;
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    return (
        <Formik
            key={c?.id ?? (card ? 'new' : 'closed')}
            initialValues={{ title: c?.title ?? '', value_percent: c ? String(Number(c.value_percent)) : '0', effective_from: c?.effective_from ?? '', is_active: c ? c.is_active : true, notes: c?.notes ?? '' }}
            validationSchema={Yup.object({ title: Yup.string().trim().required('Title'), value_percent: Yup.number().typeError(t("A number")).min(0).max(100) })}
            onSubmit={async (v) => {
                setSaving(true);
                setError(null);
                try {
                    const res: any = await deliveriesApi.saveRateCard({ ...(c ? { card: c.id } : {}), ...v, effective_from: v.effective_from ? v.effective_from.slice(0, 10) : '' });
                    if (isOk(res)) onSaved();
                    else setError(apiError(res, t("Could not save the rate card.")));
                } finally {
                    setSaving(false);
                }
            }}
        >
            {(f) => (
                <AdminFormSheet visible={!!card} onClose={onClose} title={c ? t('Edit rate card') : t('New rate card')} icon="pricetags-outline" submitLabel={t('Save')} submitting={saving} onSubmit={() => f.handleSubmit()} error={error} width={520}>
                    <FormSection title={t('Rate card')}>
                        <CustomTextField name="title" label={t('Title')} required placeholder={t('e.g. Parcels 2026')} />
                        <FormRow>
                            <CustomTextField name="value_percent" label={t('% of goods\' value (insurance)')} keyboardType="decimal-pad" />
                            <DateField name="effective_from" label={t('Applies from')} />
                        </FormRow>
                        <SwitchField name="is_active" label={t('In use')} />
                        <CustomTextField name="notes" label={t('Notes')} multiline />
                    </FormSection>
                </AdminFormSheet>
            )}
        </Formik>
    );
}

function LineSheet({ target, offices, onClose, onSaved }: { target: { card: RateCard; line: RateCardLine | null } | null; offices: Office[]; onClose: () => void; onSaved: () => void }) {
    const { theme, isDarkMode } = useAuth();
    const { getCountiesByCountry } = useEntitiesSync();
    const counties = useMemo(() => getCountiesByCountry(KENYA_COUNTRY_ID).map((c) => ({ id: c.value, title: c.label })), [getCountiesByCountry]);
    const officeOptions = useMemo(() => offices.filter((o) => o.is_active).map((o) => ({ id: o.id, title: `${o.title}${o.county_title ? ` · ${o.county_title}` : ''}` })), [offices]);
    const l = target?.line ?? null;
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const whereOf = (office: string | null, county: string | null): Where => (office ? 'OFFICE' : county ? 'COUNTY' : 'ANY');

    return (
        <Formik
            key={`${target?.card.id ?? 'closed'}-${l?.id ?? 'new'}`}
            initialValues={{
                from: whereOf(l?.origin_office ?? null, l?.origin_county ?? null),
                origin_office: l?.origin_office ?? '',
                origin_county: l?.origin_county ?? '',
                to: whereOf(l?.destination_office ?? null, l?.destination_county ?? null),
                destination_office: l?.destination_office ?? '',
                destination_county: l?.destination_county ?? '',
                min_kg: l ? String(Number(l.min_kg)) : '0',
                max_kg: l?.max_kg ? String(Number(l.max_kg)) : '',
                price: l ? String(Number(l.price)) : '',
                extra_per_kg: l ? String(Number(l.extra_per_kg)) : '0',
                lead_time_days: l?.lead_time_days != null ? String(l.lead_time_days) : '',
            }}
            validationSchema={Yup.object({
                price: Yup.number().typeError(t("An amount")).min(0).required('Price'),
                min_kg: Yup.number().typeError('kg').min(0),
            })}
            onSubmit={async (v) => {
                if (!target) return;
                setSaving(true);
                setError(null);
                try {
                    const res: any = await deliveriesApi.saveRateCardLine({
                        card: target.card.id,
                        ...(l ? { line: l.id } : {}),
                        origin_office: v.from === 'OFFICE' ? v.origin_office : '',
                        origin_county: v.from === 'COUNTY' ? v.origin_county : '',
                        destination_office: v.to === 'OFFICE' ? v.destination_office : '',
                        destination_county: v.to === 'COUNTY' ? v.destination_county : '',
                        min_kg: v.min_kg || 0,
                        max_kg: v.max_kg,
                        price: v.price,
                        extra_per_kg: v.extra_per_kg || 0,
                        lead_time_days: v.lead_time_days,
                    });
                    if (isOk(res)) onSaved();
                    else setError(apiError(res, t("Could not save the line.")));
                } finally {
                    setSaving(false);
                }
            }}
        >
            {(f) => {
                const v = f.values;
                const whereChips = (name: 'from' | 'to') => (
                    <ChoiceChips<Where>
                        options={[{ value: 'ANY', label: t('Anywhere') }, { value: 'OFFICE', label: t('An office') }, { value: 'COUNTY', label: t('A county') }]}
                        value={v[name]}
                        onChange={(x) => f.setFieldValue(name, x)}
                    />
                );
                return (
                    <AdminFormSheet visible={!!target} onClose={onClose} title={l ? t('Edit line') : t('New line')} subtitle={target?.card.title} icon="pricetag-outline" submitLabel={t('Save')} submitting={saving} onSubmit={() => f.handleSubmit()} error={error} width={600}>
                        <FormSection title={t('From')} hint={t('Your dispatch office where sellers drop the goods.')} zIndex={30}>
                            {whereChips('from')}
                            {v.from === 'OFFICE' ? <CustomAutocompletePicker name="origin_office" label={t('Office')} options={officeOptions} theme={theme} isDarkMode={isDarkMode} placeholder={t('Pick an office…')} /> : null}
                            {v.from === 'COUNTY' ? <CustomAutocompletePicker name="origin_county" label={t('County')} options={counties} theme={theme} isDarkMode={isDarkMode} placeholder={t('Pick a county…')} /> : null}
                        </FormSection>
                        <FormSection title={t('To')} hint={t('Where the buyer collects.')} zIndex={20}>
                            {whereChips('to')}
                            {v.to === 'OFFICE' ? <CustomAutocompletePicker name="destination_office" label={t('Office')} options={officeOptions} theme={theme} isDarkMode={isDarkMode} placeholder={t('Pick an office…')} /> : null}
                            {v.to === 'COUNTY' ? <CustomAutocompletePicker name="destination_county" label={t('County')} options={counties} theme={theme} isDarkMode={isDarkMode} placeholder={t('Pick a county…')} /> : null}
                        </FormSection>
                        <FormSection title={t('Weight and price')} hint={t('Chargeable weight: the greater of actual and packaging-volume weight. Leave the maximum blank for \'and above\'.')}>
                            <FormRow>
                                <CustomTextField name="min_kg" label={t('From (kg)')} keyboardType="decimal-pad" />
                                <CustomTextField name="max_kg" label={t('Up to (kg)')} keyboardType="decimal-pad" placeholder={t('and above')} />
                            </FormRow>
                            <FormRow>
                                <CustomTextField name="price" label={t('Price (KES)')} required keyboardType="decimal-pad" />
                                <CustomTextField name="extra_per_kg" label={t('Per extra kg (open band)')} keyboardType="decimal-pad" />
                                <CustomTextField name="lead_time_days" label={t('Days')} keyboardType="number-pad" />
                            </FormRow>
                        </FormSection>
                    </AdminFormSheet>
                );
            }}
        </Formik>
    );
}
