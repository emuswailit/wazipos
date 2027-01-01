// components/admin/bodaRides/TripsTab.tsx: every boda trip, and one trip in full.

import { C } from '@/utils/looks';
import { ridesAdmin } from '@/api/ridesApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { ChoiceChips, SheetButton } from '@/components/common/listScreen';
import RideMap from '@/components/rides/RideMap';
import { decodeRoute } from '@/components/rides/rideMapShared';
import { callNumber, Heading, METHOD, Muted, STATUS } from '@/components/rides/rideParts';
import { Banner, Card, dateTime, Empty, KV, Loading, money, Pill, Row, Section, Sheet } from '@/components/ui/mobileKit';
import { t } from '@/utils/i18n';
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Problem, useAsk, usePages, type AdminTrip, type AdminTripRow, type TripRoute } from './shared';

const FILTERS = [
    { value: 'ALL', label: 'All' },
    { value: 'LIVE', label: 'Now' },
    { value: 'ENDED', label: 'Payment due' },
    { value: 'COMPLETED', label: 'Completed' },
    { value: 'CANCELLED', label: 'Cancelled' },
    { value: 'NO_RIDER', label: 'No rider found' },
];
const EVENT: Record<string, string> = {
    REQUESTED: 'Hailed',
    ASKED: 'Rider asked',
    DECLINED: 'Rider declined',
    ACCEPTED: 'Rider accepted',
    RIDER_LEFT: 'Rider cancelled, looking for another',
    ARRIVED: 'Rider at pickup',
    STARTED: 'Trip started',
    NEW_DESTINATION: 'Destination changed',
    SHARED: 'Trip shared',
    ENDED: 'Trip ended',
    WALLET_OTP: 'Wallet payment: OTP sent',
    PROMPT_SENT: 'M-Pesa / Airtel prompt sent',
    WILL_PAY_CASH: 'Passenger is paying in cash',
    PAYMENT_FAILED: 'Payment failed',
    PAID: 'Paid',
    PAID_TWICE: 'Paid twice',
    FARE_CLEARED: 'Payment cleared by an admin',
    CANCELLED: 'Cancelled',
    NO_RIDER: 'No rider found',
    REPORTED: 'Problem reported',
    EMERGENCY: 'Emergency button used',
    ROUTE_OPENED: 'Admin opened the route',
};
const eventName = (k: string) => t(EVENT[k] ?? k.charAt(0) + k.slice(1).toLowerCase().replace(/_/g, ' '));

export default function TripsTab() {
    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('ALL');
    const [from, setFrom] = useState('');
    const [to, setTo] = useState('');
    const [open, setOpen] = useState<string | null>(null);
    const list = usePages<AdminTripRow>('Trips', 'trips', { search, status: status === 'ALL' ? '' : status, from, to });
    return (
        <View style={{ gap: 12 }}>
            <Card>
                <CustomTextField placeholder={t('Phone number, number plate or ride code')} value={search} onChangeText={setSearch} />
                <ChoiceChips options={FILTERS.map((f) => ({ ...f, label: t(f.label) }))} value={status} onChange={setStatus} />
                <View className="flex-row flex-wrap" style={{ gap: 10 }}>
                    <View style={{ flex: 1, minWidth: 140 }}>
                        <DateField label={t('From')} value={from} onChangeText={setFrom} />
                    </View>
                    <View style={{ flex: 1, minWidth: 140 }}>
                        <DateField label={t('To')} value={to} onChangeText={setTo} />
                    </View>
                </View>
            </Card>
            <Problem text={list.error} retry={() => void list.reload()} />
            {!list.rows ? (
                <Loading />
            ) : list.rows.length ? (
                <Card padded={false}>
                    {list.rows.map((r, i) => (
                        <Row
                            key={r.id}
                            first={!i}
                            icon="bicycle"
                            title={`${r.pickup} → ${r.destination}`}
                            subtitle={[dateTime(r.created), r.passenger, r.rider, r.plate, r.is_demo ? t('Demo') : ''].filter(Boolean).join(' · ')}
                            onPress={() => setOpen(r.id)}
                            right={
                                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                                    <Heading size={13.5}>{money(r.fare)}</Heading>
                                    <Pill label={t(STATUS[r.status].label)} tone={STATUS[r.status].tone} />
                                </View>
                            }
                        />
                    ))}
                </Card>
            ) : (
                <Empty icon="bicycle-outline" title={t('No trips found')} text={t('Change the search or the dates.')} />
            )}
            {list.more}
            <TripSheet id={open} onClose={() => setOpen(null)} onChanged={() => void list.reload()} />
        </View>
    );
}

export function TripSheet({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged?: () => void }) {
    const { value: r, setValue, error, reload } = useAsk<AdminTrip>(id ? 'Trip' : null, { ride: id });
    const [route, setRoute] = useState<TripRoute | null>(null);
    const [doing, setDoing] = useState<'' | 'CloseRide' | 'ClearPayment'>('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    useEffect(() => {
        setRoute(null);
        setDoing('');
        setReason('');
        setErr('');
        if (!id) setValue(null);
    }, [id, setValue]);

    const act = async () => {
        setBusy(true);
        setErr('');
        const x = await ridesAdmin(doing, { ride: id, reason });
        setBusy(false);
        if (!x.ok) return setErr(t(x.error));
        setDoing('');
        setReason('');
        void reload();
        onChanged?.();
    };
    const openRoute = async () => {
        setErr('');
        const x = await ridesAdmin<TripRoute>('TripRoute', { ride: id });
        if (x.ok) setRoute(x.data);
        else setErr(t(x.error));
    };
    const live = r && ['SEARCHING', 'ACCEPTED', 'ARRIVED', 'ONGOING'].includes(r.status);
    const mins = (n: number | null) => (n === null ? '–' : t('{n} min', { n }));

    return (
        <Sheet visible={!!id} onClose={onClose} title={r ? `${t('Ride')} ${r.code}` : t('Ride')}>
            <Problem text={error} retry={() => void reload()} />
            {!r && !error ? <Loading /> : null}
            {r ? (
                <>
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <Pill label={t(STATUS[r.status].label)} tone={STATUS[r.status].tone} />
                        {r.is_demo ? <Pill label={t('Demo')} /> : null}
                    </View>
                    <Card>
                        <KV label={t('Date')} value={dateTime(r.created)} />
                        <KV label={t('From')} value={r.pickup} />
                        <KV label={t('To')} value={r.destination} />
                        <KV label={t('Distance')} value={`${r.km} km${r.is_estimate ? ` (${t('estimate')})` : ''}${r.travelled_km ? ` · ${t('{km} km ridden', { km: r.travelled_km })}` : ''}`} />
                        <KV label={t('Fare')} value={money(r.fare)} strong />
                        <KV label={t('Rider found in')} value={mins(r.took.to_accept)} />
                        <KV label={t('Reached the pickup in')} value={mins(r.took.to_arrive)} />
                        <KV label={t('Trip took')} value={mins(r.took.trip)} />
                        {r.cancel_reason ? <KV label={t('Cancelled')} value={r.cancel_reason} /> : null}
                        {r.cleared_reason ? <KV label={t('Payment cleared')} value={r.cleared_reason} /> : null}
                    </Card>
                    <Card padded={false}>
                        <Row first avatar={r.passenger} title={r.passenger} subtitle={`${t('Passenger')} · ${r.passenger_phone}`} onPress={() => callNumber(r.passenger_phone)} />
                        {r.rider ? <Row avatar={r.rider} title={r.rider} subtitle={[t('Rider'), r.plate, r.sacco, r.rider_phone].filter(Boolean).join(' · ')} onPress={() => callNumber(r.rider_phone)} /> : null}
                    </Card>
                    <Section title={t('Route')}>
                        {route ? (
                            <>
                                <View style={{ height: 280, borderRadius: 16, overflow: 'hidden' }}>
                                    <RideMap
                                        pins={[{ id: 'a', kind: 'pickup', ...route.pickup, title: route.pickup.name }, { id: 'z', kind: 'destination', ...route.destination, title: route.destination.name }]}
                                        paths={[{ points: decodeRoute(route.planned), color: C.subtle, dashed: true }, { points: route.to_pickup, color: C.quiet }, { points: route.on_trip, color: C.strong }]}
                                        fitKey={r.id}
                                    />
                                </View>
                                <Muted>{route.deleted ? t('The points of this trip have been deleted, as the privacy page promises.') : t('Grey: the planned road. Orange: the rider going to the pickup. Blue: the trip.')}</Muted>
                            </>
                        ) : (
                            <Card>
                                <Muted>{t("This shows someone's movements. Opening it is recorded with your name.")}</Muted>
                                <SheetButton label={t('Open the route')} variant="secondary" icon="map-outline" onPress={() => void openRoute()} />
                            </Card>
                        )}
                        {r.route_views.length ? <Muted>{t('Opened by: {who}', { who: r.route_views.map((v) => `${v.by}, ${dateTime(v.at)}`).join('; ') })}</Muted> : null}
                    </Section>
                    {r.payments.length ? (
                        <Section title={t('Payments')}>
                            <Card>
                                {r.payments.map((p) => (
                                    <KV key={p.id} label={`${t(METHOD[p.method])}${p.reference ? ` · ${p.reference}` : ''}${p.is_extra ? ` · ${t('paid twice')}` : ''}`} value={`${money(p.amount)} · ${t(PAID[p.status] ?? p.status)}`} />
                                ))}
                            </Card>
                        </Section>
                    ) : null}
                    {r.ratings.length ? (
                        <Section title={t('Ratings')}>
                            <Card>
                                {r.ratings.map((x) => (
                                    <KV key={x.by} label={x.by === 'PASSENGER' ? t('By the passenger') : t('By the rider')} value={`★ ${x.stars}${x.comment ? ` · ${x.comment}` : ''}`} />
                                ))}
                            </Card>
                        </Section>
                    ) : null}
                    <Section title={t('What happened')}>
                        <Card padded={false}>
                            {r.events.map((e, i) => (
                                <Row key={`${e.at}${i}`} first={!i} icon="ellipse-outline" title={eventName(e.kind)} subtitle={[dateTime(e.at), e.by, e.note].filter(Boolean).join(' · ')} />
                            ))}
                        </Card>
                    </Section>
                    {r.offers.length ? (
                        <Section title={t('Riders asked')}>
                            <Card>
                                {r.offers.map((o) => (
                                    <KV key={`${o.rider}${o.at}`} label={`${o.rider} · ${o.km_away} km`} value={t(o.label)} />
                                ))}
                            </Card>
                        </Section>
                    ) : null}
                    {r.reports.length ? (
                        <Section title={t('Problems')}>
                            {r.reports.map((x) => (
                                <Banner key={x.id} tone={x.status === 'RESOLVED' ? 'success' : 'warning'} text={`${t(x.kind_label)}: ${x.details}${x.outcome ? ` (${x.outcome})` : ''}`} />
                            ))}
                        </Section>
                    ) : null}
                    {doing ? (
                        <Card>
                            <Heading size={15}>{doing === 'CloseRide' ? t('Close this ride') : t('Clear this payment')}</Heading>
                            <Muted>{doing === 'CloseRide' ? t('The ride is cancelled and nothing is charged. Both people are told.') : t('The passenger can hail again without paying this fare. The rider does not receive it from WaziPOS.')}</Muted>
                            <CustomTextField label={t('Reason')} value={reason} onChangeText={setReason} maxLength={300} />
                            <View className="flex-row" style={{ gap: 10 }}>
                                <SheetButton grow label={t('Back')} variant="secondary" onPress={() => setDoing('')} />
                                <SheetButton grow label={t('Confirm')} variant="danger" loading={busy} disabled={!reason.trim()} onPress={() => void act()} />
                            </View>
                        </Card>
                    ) : live ? (
                        <SheetButton label={t('Close this ride')} variant="danger" icon="close" onPress={() => setDoing('CloseRide')} />
                    ) : r.status === 'ENDED' ? (
                        <SheetButton label={t('Clear this payment')} variant="secondary" icon="checkmark-done" onPress={() => setDoing('ClearPayment')} />
                    ) : null}
                    {err ? <Banner tone="danger" text={err} /> : null}
                </>
            ) : null}
        </Sheet>
    );
}
const PAID: Record<string, string> = { AWAITING_OTP: 'Waiting for the OTP', PENDING: 'Being confirmed', SUCCESS: 'Paid', FAILED: 'Failed' };
