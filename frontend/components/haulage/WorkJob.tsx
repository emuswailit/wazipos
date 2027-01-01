// components/haulage/WorkJob.tsx: one request on the owner's side.
//
//   before   what to carry and about where; ask a question; send or change a price
//   picked   call the customer, go there, load with their code, deliver, get paid
// Backend: haulage/services/quotes.py and trip.py.

import { C } from '@/utils/looks';
import { isMaterial, work, type OwnerJob } from '@/api/haulageApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { SwitchField } from '@/components/common/SwitchField';
import { BuyJobTokens } from '@/components/jobTokens/JobTokens';
import RideMap from '@/components/rides/RideMap';
import { decodeRoute } from '@/components/rides/rideMapShared';
import { callNumber, Heading, Muted, RideLayout, RoundAction } from '@/components/rides/rideParts';
import { Banner, Card, KV, Loading, money, Pill, Screen, Section, Sheet } from '@/components/ui/mobileKit';
import { t, tr } from '@/utils/i18n';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Linking, Text, View } from 'react-native';

import { jobPins, LoadCard, NOT_THERE, PaidCard, ProblemSheet, RateCard, ReasonSheet, STATUS, Stepper, usePoll } from './hireParts';
import { Quick, tonnes, typeName } from './parts';
import { useSharePlace } from './WorkDesk';

const LEAVE = ['My vehicle has a problem', "I can't reach the place", 'The load is not what they said', 'Something else'];
const OVER = ['COMPLETED', 'CANCELLED', 'EXPIRED'];

export function WorkJob({ id, onBack }: { id: string; onBack: () => void }) {
    const [r, setR] = useState<OwnerJob | null>(null);
    const [gone, setGone] = useState('');
    const [err, setErr] = useState('');
    const [busy, setBusy] = useState('');
    const [sheet, setSheet] = useState<'' | 'leave' | 'report' | 'price' | 'buy'>('');
    const acting = useRef(false);

    const load = async () => {
        if (acting.current) return;
        const x = await work('Get', { request: id });
        if (acting.current) return;
        if (x.ok) setR(x.data);
        else if (x.code === 'GONE' || !r) setGone(tr(x.error));
    };
    usePoll(load, gone || (r && OVER.includes(r.status)) ? null : 10_000);
    useSharePlace(!!r && ['ON_WAY', 'ARRIVED', 'LOADED'].includes(r.status), 15_000);

    /** `home`: the action answers with the work page, so go back to it. */
    const act = async (action: string, data: Record<string, any> = {}, home = false) => {
        if (acting.current) return false;
        acting.current = true;
        setBusy(action);
        setErr('');
        const x = await work<any>(action, { request: id, ...data });
        acting.current = false;
        setBusy('');
        if (!x.ok) {
            setErr(tr(x.error));
            if (x.code === 'TOKENS') setSheet('buy');
            if (x.code === 'GONE') void load();
            return false;
        }
        if (home) onBack();
        else setR(x.data);
        return true;
    };

    if (gone || !r)
        return (
            <Screen title={t('Request')} onBack={onBack}>
                {gone ? <Banner tone="info" text={gone} action={{ label: t('Back to my work'), onPress: onBack }} /> : <Loading />}
            </Screen>
        );
    const buy = <BuyJobTokens visible={sheet === 'buy'} onClose={() => setSheet('')} onBought={() => { setErr(''); void load(); }} />;

    if (r.status === 'OPEN')
        return (
            <Screen title={t('Request')} subtitle={r.code} onBack={onBack} onRefresh={() => void load()} maxWidth={680}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    <Pill label={t('{km} km away', { km: r.km_away ?? '—' })} icon="location-outline" tone="info" />
                    <Pill label={r.others ? t('Other quotes: {n}', { n: r.others }) : t('No other quotes yet')} />
                </View>
                <LoadCard r={r} />
                <Muted>{t('{name} sees your quote with your rating and vehicle. The exact place and phone number show when they pick you.', { name: r.customer.name })}</Muted>
                <QuoteForm r={r} busy={busy} err={err} act={act} onBuy={() => setSheet('buy')} />
                <Ask r={r} busy={busy === 'Ask'} onAsk={(question) => act('Ask', { question })} />
                {buy}
            </Screen>
        );

    const live = ['CONFIRMED', 'ON_WAY', 'ARRIVED', 'LOADED'].includes(r.status);
    const body = (
        <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1 }}>
                    <Heading>{headline(r)}</Heading>
                </View>
                <Pill label={STATUS[r.status].label} tone={STATUS[r.status].tone} />
            </View>
            {err && !sheet ? <Banner tone="danger" text={err} /> : null}
            <Step r={r} busy={busy} act={act} />
            {r.status !== 'CANCELLED' ? (
                <Card>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                        <View style={{ flex: 1, gap: 2 }}>
                            <Muted>{t('Customer')}</Muted>
                            <Heading size={16}>{r.customer.name}</Heading>
                        </View>
                        <View style={{ alignItems: 'flex-end', gap: 2 }}>
                            <Muted>{t('Agreed price')}</Muted>
                            <Heading size={18}>{money(r.price)}</Heading>
                        </View>
                    </View>
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                        {r.customer.phone ? <RoundAction icon="call" label={t('Call')} onPress={() => callNumber(r.customer.phone)} /> : null}
                        {live ? <RoundAction icon="navigate" label={t('Directions')} onPress={() => directions(r)} /> : null}
                        {live ? <RoundAction icon="pricetag" label={t('New price')} onPress={() => { setErr(''); setSheet('price'); }} /> : null}
                        <RoundAction icon="flag" label={t('Problem')} color={C.danger} onPress={() => setSheet('report')} />
                    </View>
                    {r.order?.business ? (
                        <>
                            <KV label={t('Business')} value={r.order.business} />
                            <KV label={t('Deliver to')} value={r.order.recipient || '—'} />
                            {r.order.recipient_phone ? <SheetButton label={t('Call the buyer')} icon="call-outline" variant="secondary" onPress={() => callNumber(r.order!.recipient_phone!)} /> : null}
                        </>
                    ) : null}
                    {r.new_price ? <Banner tone="warning" text={t('Waiting for the customer to accept {price}.', { price: money(r.new_price) })} /> : null}
                </Card>
            ) : null}
            {r.status === 'COMPLETED' ? <PaidCard r={r} /> : null}
            {(r.status === 'COMPLETED' || r.status === 'DELIVERED') && !r.my_rating ? <RateCard job={id} side="work" who={r.customer.name} onDone={setR} /> : null}
            <LoadCard r={r} />
            {['CONFIRMED', 'ON_WAY', 'ARRIVED'].includes(r.status) ? <SheetButton label={t("I can't do this job")} variant="ghost" icon="close" onPress={() => { setErr(''); setSheet('leave'); }} /> : null}
            {OVER.includes(r.status) ? <SheetButton label={t('Back to my work')} icon="arrow-back" variant="secondary" onPress={onBack} /> : null}
            <ReasonSheet
                visible={sheet === 'leave'}
                title={t('Cancel this job?')}
                note={t('The customer has to find someone else. Any tokens for this job are not given back, unless the customer was not there.')}
                reasons={r.status === 'ARRIVED' ? [NOT_THERE, ...LEAVE] : LEAVE}
                label={t('Cancel job')}
                busy={busy === 'CancelJob'}
                error={err}
                onClose={() => setSheet('')}
                onSend={(reason) => void act('CancelJob', { reason }, true)}
            />
            <PriceSheet visible={sheet === 'price'} r={r} busy={busy === 'AskPrice'} error={err} onClose={() => setSheet('')} onSend={(price, reason) => void act('AskPrice', { price, reason }).then((ok) => ok && setSheet(''))} />
            <ProblemSheet visible={sheet === 'report'} job={id} side="work" onClose={() => setSheet('')} />
        </>
    );
    return (
        <Screen title={t('Job')} subtitle={r.code} onBack={onBack} onRefresh={() => void load()} maxWidth={live ? 1180 : 680}>
            {live ? <Way r={r}>{body}</Way> : body}
        </Screen>
    );
}

function Way({ r, children }: { r: OwnerJob; children: React.ReactNode }) {
    const line = useMemo(() => (r.route ? decodeRoute(r.route) : r.origin ? [r.origin, r.destination] : []), [r.route, r.origin, r.destination]);
    return <RideLayout map={<RideMap pins={jobPins(r)} paths={line.length ? [{ points: line, dashed: !r.route }] : []} fitKey={`${r.status}|${!!r.position}`} />}>{children}</RideLayout>;
}

function directions(r: OwnerJob) {
    const to = r.status === 'LOADED' || !r.origin ? r.destination : r.origin;
    void Linking.openURL(`https://www.google.com/maps/dir/?api=1&destination=${to.latitude},${to.longitude}`);
}

function headline(r: OwnerJob) {
    switch (r.status) {
        case 'CONFIRMED':
            return t('You got the job');
        case 'ON_WAY':
            return r.origin ? t('Go to the pickup') : t('Load, then go to the customer');
        case 'ARRIVED':
            return r.origin ? t('Load the goods') : t('Offload for the customer');
        case 'LOADED':
            return t('Take it to the destination');
        case 'DELIVERED':
            return t('Collect your money');
        case 'COMPLETED':
            return t('Done and paid');
        default:
            return r.cancelled_by === 'CUSTOMER' ? t('The customer cancelled') : t('This job was cancelled');
    }
}

/** The one thing to do next. */
function Step({ r, busy, act }: { r: OwnerJob; busy: string; act: (action: string, data?: Record<string, any>) => Promise<boolean> }) {
    const [code, setCode] = useState('');
    useEffect(() => setCode(''), [r.status]);
    const early = !!r.date && r.date > today();
    const codeBox = (action: string, label: string) => (
        <Card>
            <Muted>{r.origin ? t('Ask the customer for the 4-digit code on their screen before you load.') : t('Ask the customer for the 4-digit code on their screen once it is offloaded.')}</Muted>
            <CustomTextField label={t("Customer's code")} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={4} />
            <SheetButton label={label} icon="checkmark" loading={busy === action} loadingLabel={t('Saving…')} disabled={code.trim().length !== 4} onPress={() => void act(action, { code: code.trim() })} />
        </Card>
    );
    if (r.status === 'CONFIRMED')
        return early ? (
            <Banner tone="info" icon="calendar-outline" text={t('Call the customer now to agree the time. You can set off on the day.')} />
        ) : (
            <SheetButton label={t("I'm setting off")} icon="navigate" loading={busy === 'SetOff'} loadingLabel={t('Saving…')} onPress={() => void act('SetOff')} />
        );
    if (r.status === 'ON_WAY') return <SheetButton label={t("I've arrived")} icon="location" loading={busy === 'Arrived'} loadingLabel={t('Saving…')} onPress={() => void act('Arrived')} />;
    if (r.status === 'ARRIVED') return r.origin ? codeBox('Loaded', t('Loaded, start the trip')) : codeBox('Delivered', t('Delivered'));
    if (r.status === 'LOADED' && r.order)
        return (
            <Card>
                <Muted>{t("Ask the buyer for the delivery code WaziPOS sent them. Enter it once they have the goods.")}</Muted>
                <CustomTextField label={t("Buyer's delivery code")} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={8} />
                <SheetButton label={t('Delivered')} icon="flag" loading={busy === 'Delivered'} loadingLabel={t('Saving…')} disabled={code.trim().length < 4} onPress={() => void act('Delivered', { code: code.trim() })} />
            </Card>
        );
    if (r.status === 'LOADED') return <SheetButton label={t('Delivered')} icon="flag" loading={busy === 'Delivered'} loadingLabel={t('Saving…')} onPress={() => void act('Delivered')} />;
    if (r.status === 'DELIVERED')
        return (
            <Card>
                <KV label={t('The customer owes you')} value={money(r.price)} strong />
                <Muted>{r.payment?.status === 'PENDING' ? t('They are paying on their phone now.') : r.method === 'CASH' ? t('Collect the cash, then tap below.') : r.order ? t('The business pays into your wallet or gives you cash.') : t('They can pay into your wallet or give you cash.')}</Muted>
                <SheetButton label={t('I have received the cash')} icon="cash-outline" loading={busy === 'CashReceived'} loadingLabel={t('Saving…')} disabled={r.payment?.status === 'PENDING' || !!r.order?.paying} onPress={() => void act('CashReceived')} />
            </Card>
        );
    return null;
}
const today = () => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/* ---------------------------------------------------------------- the price */

const whole = (s: string) => Number(s.replace(/[^\d]/g, '')) || 0;

function QuoteForm({ r, busy, err, act, onBuy }: { r: OwnerJob; busy: string; err: string; act: (action: string, data?: Record<string, any>, home?: boolean) => Promise<boolean>; onBuy: () => void }) {
    const { theme } = useListTokens();
    const q = r.my_quote;
    const cars = r.vehicles ?? [];
    const sent = q?.status === 'SENT';
    const [vehicle, setVehicle] = useState(q?.vehicle.id ?? cars[0]?.id ?? '');
    const [transport, setTransport] = useState(q ? String(q.transport) : '');
    const [material, setMaterial] = useState(q?.material ? String(q.material) : '');
    const [trips, setTrips] = useState(q?.trips ?? r.trips);
    const [includes, setIncludes] = useState(q?.includes ?? '');
    const [comes, setComes] = useState(q?.comes ?? '');
    const [permit, setPermit] = useState(!!q?.has_permit);
    const [saved, setSaved] = useState(false);
    const car = cars.find((v) => v.id === vehicle) ?? cars[0];
    const total = whole(transport) + (isMaterial(r.kind) ? whole(material) : 0);
    if (!cars.length) return <Banner tone="warning" text={t('None of your vehicles can carry this.')} />;
    const send = async () => {
        setSaved(false);
        setSaved(await act('SendQuote', { vehicle: car?.id, transport: whole(transport), material: whole(material), trips, includes: includes.trim(), comes: comes.trim(), permit }));
    };
    return (
        <Section title={sent ? t('Your price is sent') : t('Your price')}>
            <Card>
                {saved ? <Banner tone="success" text={t('Sent. We tell you if they pick you.')} /> : null}
                {cars.length > 1 ? <Quick options={cars.map((v) => v.registration ?? '')} value={car?.registration ?? ''} onPick={(p) => setVehicle(cars.find((v) => v.registration === p)?.id ?? '')} /> : null}
                {car ? <Muted>{[car.registration, typeName(car.vehicle_type), tonnes(car.tonnage)].filter(Boolean).join(' · ')}</Muted> : null}
                {isMaterial(r.kind) ? <CustomTextField label={t('Price of the material (KES)')} value={material} onChangeText={setMaterial} keyboardType="number-pad" placeholder="0" /> : null}
                <CustomTextField label={t('Transport, all trips (KES)')} required value={transport} onChangeText={setTransport} keyboardType="number-pad" />
                {r.guide ? <Muted>{t('The customer was shown a guide of {price}. Charge what is right for you.', { price: money(r.guide) })}</Muted> : null}
                <Stepper label={t('Trips')} value={trips} least={1} most={50} onChange={setTrips} />
                <CustomTextField label={t('When can you come?')} value={comes} onChangeText={setComes} maxLength={60} placeholder={r.date ? t('e.g. 8 am') : t('e.g. In 30 minutes')} />
                <CustomTextField label={t('What is included?')} value={includes} onChangeText={setIncludes} multiline maxLength={300} placeholder={t('e.g. Two people to load, fuel')} />
                {r.kind === 'SAND' ? <SwitchField row label={t('I have a NEMA permit for this sand in the vehicle')} value={permit} onChange={setPermit} /> : null}
                <KV label={t('Total for the customer')} value={money(total)} strong />
                {car?.tokens ? <Muted>{t('Sending is free. If they pick you, {n} tokens are taken once.', { n: car.tokens })}</Muted> : null}
                {err ? <Banner tone="danger" text={err} action={/token/i.test(err) ? { label: t('Buy tokens'), onPress: onBuy } : undefined} /> : null}
                <SheetButton label={sent ? t('Change my price') : t('Send my price')} icon="paper-plane-outline" loading={busy === 'SendQuote'} loadingLabel={t('Sending…')} disabled={whole(transport) < 100 || (r.kind === 'SAND' && !permit)} onPress={() => void send()} />
                {sent ? <SheetButton label={t('Take my price back')} variant="ghost" loading={busy === 'WithdrawQuote'} loadingLabel={t('Saving…')} onPress={() => void act('WithdrawQuote', {}, true)} /> : null}
                {isMaterial(r.kind) && r.kind === 'SAND' ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t('Sand moves between 6 am and 6 pm only.')}</Text> : null}
            </Card>
        </Section>
    );
}

function Ask({ r, busy, onAsk }: { r: OwnerJob; busy: boolean; onAsk: (q: string) => Promise<boolean> }) {
    const { theme } = useListTokens();
    const [text, setText] = useState('');
    return (
        <Section title={t('Questions')} hint={t('Ask before you price. Every owner sees the answers.')}>
            <Card>
                {r.questions.map((q) => (
                    <View key={q.id} style={{ gap: 2 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{q.question}</Text>
                        <Muted>{q.answer || t('Not answered yet')}</Muted>
                    </View>
                ))}
                <CustomTextField value={text} onChangeText={setText} maxLength={300} placeholder={t('e.g. Can a lorry reach the gate?')} />
                <SheetButton label={t('Ask')} icon="chatbubble-outline" variant="secondary" loading={busy} loadingLabel={t('Sending…')} disabled={text.trim().length < 3} onPress={() => void onAsk(text.trim()).then((ok) => ok && setText(''))} />
            </Card>
        </Section>
    );
}

function PriceSheet({ visible, r, busy, error, onClose, onSend }: { visible: boolean; r: OwnerJob; busy: boolean; error: string; onClose: () => void; onSend: (price: number, reason: string) => void }) {
    const [price, setPrice] = useState('');
    const [reason, setReason] = useState('');
    useEffect(() => {
        setPrice('');
        setReason('');
    }, [visible]);
    return (
        <Sheet visible={visible} onClose={onClose} title={t('Ask for a new price')} footer={<SheetButton grow label={t('Ask the customer')} loading={busy} loadingLabel={t('Sending…')} disabled={whole(price) < 100 || reason.trim().length < 5} onPress={() => onSend(whole(price), reason.trim())} />}>
            <Muted>{t('Only when the job is bigger than they said. The old price of {price} stays until they accept.', { price: money(r.price) })}</Muted>
            <CustomTextField label={t('New price (KES)')} value={price} onChangeText={setPrice} keyboardType="number-pad" />
            <CustomTextField label={t('Why?')} value={reason} onChangeText={setReason} multiline maxLength={300} placeholder={t('e.g. There is one more trip')} />
            {error ? <Banner tone="danger" text={error} /> : null}
        </Sheet>
    );
}
