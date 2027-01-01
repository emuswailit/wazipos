// components/haulage/HireRequest.tsx: the customer's own request, from the first quote to the receipt.
// The server decides everything; this page asks again every few seconds while it is open.

import { C } from '@/utils/looks';
import { addLoadPhoto, hire, type CustomerJob, type HaulMethod, type HaulQuote, type HireHome } from '@/api/haulageApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { pickImage } from '@/components/common/imagePicker';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import RideMap from '@/components/rides/RideMap';
import { decodeRoute } from '@/components/rides/rideMapShared';
import { callNumber, Heading, Muted, RideLayout, RoundAction } from '@/components/rides/rideParts';
import { Banner, Card, dateTime, Empty, KV, Loading, money, Pill, Screen, Section, Sheet } from '@/components/ui/mobileKit';
import { t, tr } from '@/utils/i18n';
import { useRouter } from 'expo-router';
import React, { useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { jobPins, LoadCard, PaidCard, PAY_WITH, ProblemSheet, RateCard, ReasonSheet, STATUS, usePoll } from './hireParts';
import { makeModel, Plate, tonnes, typeName, VehiclePicture } from './parts';

const REASONS = ['My plans changed', 'I found another vehicle', 'The price is too high', 'The owner is taking too long', 'Something else'];
const OVER = ['COMPLETED', 'CANCELLED', 'EXPIRED'];

export function HireRequest({ id, home, onBack }: { id: string; home: HireHome; onBack: () => void }) {
    const [r, setR] = useState<CustomerJob | null>(null);
    const [err, setErr] = useState('');
    const [busy, setBusy] = useState('');
    const [sheet, setSheet] = useState<'' | 'cancel' | 'report'>('');
    const [picking, setPicking] = useState<HaulQuote | null>(null);
    const acting = useRef(false);

    const load = async () => {
        if (acting.current) return; // an answer on its way is newer than this one
        const x = await hire('Get', { request: id });
        if (acting.current) return;
        if (x.ok) setR(x.data);
        else if (!r) setErr(tr(x.error));
    };
    usePoll(load, r && OVER.includes(r.status) ? null : 8_000);

    const act = async (action: string, data: Record<string, any> = {}) => {
        if (acting.current) return null;
        acting.current = true;
        setBusy(action);
        setErr('');
        const x = await hire(action, { request: id, ...data });
        acting.current = false;
        setBusy('');
        if (x.ok) setR(x.data);
        else {
            setErr(tr(x.error));
            if (['GONE', 'CHANGED', 'QUOTE_GONE', 'PAID', 'CHECKING'].includes(x.code ?? '')) void load();
        }
        return x;
    };

    if (!r)
        return (
            <Screen title={t('Your request')} onBack={onBack}>
                {err ? <Banner tone="danger" text={err} action={{ label: t('Try again'), onPress: () => void load() }} /> : <Loading />}
            </Screen>
        );
    const problem = err && !sheet && !picking ? <Banner tone="danger" text={err} /> : null;
    const sheets = (
        <>
            <ReasonSheet
                visible={sheet === 'cancel'}
                title={t('Cancel this request?')}
                note={r.status === 'OPEN' ? undefined : t('The owner may already be on the way. Call them first if you can.')}
                reasons={REASONS}
                label={t('Cancel request')}
                busy={busy === 'Cancel'}
                error={err}
                onClose={() => setSheet('')}
                onSend={(reason) => void act('Cancel', { reason }).then((x) => x?.ok && setSheet(''))}
            />
            <ProblemSheet visible={sheet === 'report'} job={id} side="customer" onClose={() => setSheet('')} />
            <PickSheet r={r} quote={picking} busy={busy === 'Pick'} error={err} onClose={() => { setPicking(null); setErr(''); }} onPick={(q) => void act('Pick', { quote: q.id, total: q.total }).then((x) => x?.ok && setPicking(null))} />
        </>
    );
    const cancel = ['OPEN', 'CONFIRMED', 'ON_WAY', 'ARRIVED'].includes(r.status) ? <SheetButton label={t('Cancel request')} variant="ghost" icon="close" onPress={() => { setErr(''); setSheet('cancel'); }} /> : null;

    if (r.status === 'OPEN')
        return (
            <Screen title={t('Your request')} subtitle={r.code} onBack={onBack} onRefresh={() => void load()}>
                {problem}
                {r.order ? <OrderCard r={r} /> : null}
                <Section title={r.quotes?.length ? t('Quotes: {n}', { n: r.quotes.length }) : t('Quotes')} hint={r.guide ? t('Guide price: {price}. Lowest price first.', { price: money(r.guide) }) : undefined}>
                    {r.quotes?.length ? (
                        r.quotes.map((q, i) => <QuoteCard key={q.id} q={q} first={!i} best={!i && r.quotes!.length > 1} onPick={() => { setErr(''); setPicking(q); }} />)
                    ) : (
                        <Empty icon="hourglass-outline" title={t('Owners near you are looking at it')} text={t("We'll notify you when a price comes in. Open until {when}.", { when: dateTime(r.closes_at) })} />
                    )}
                </Section>
                <Questions r={r} busy={busy === 'Answer'} onAnswer={(question, answer) => act('Answer', { question, answer })} />
                <Section title={t('Your load')} action={r.photos.length < 5 ? { label: t('Add photo'), icon: 'camera-outline', onPress: () => void addPhoto(id, setR, setErr) } : undefined}>
                    <LoadCard r={r} />
                </Section>
                {cancel}
                {sheets}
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
            {problem}
            {r.new_price && live ? (
                <Card>
                    <Heading size={16}>{t('The owner asks for a new price')}</Heading>
                    <KV label={t('Agreed price')} value={money(r.price)} />
                    <KV label={t('New price')} value={money(r.new_price)} strong />
                    <Muted>{r.new_price_reason}</Muted>
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                        <SheetButton grow label={t('Refuse')} variant="secondary" disabled={!!busy} onPress={() => void act('AnswerPrice', { price: r.new_price, accept: false })} />
                        <SheetButton grow label={t('Accept')} icon="checkmark" loading={busy === 'AnswerPrice'} loadingLabel={t('Saving…')} onPress={() => void act('AnswerPrice', { price: r.new_price, accept: true })} />
                    </View>
                </Card>
            ) : null}
            {r.status === 'DELIVERED' ? r.order ? <BusinessPays r={r} /> : <PayCard r={r} home={home} busy={busy} act={act} /> : null}
            {r.status === 'COMPLETED' ? <PaidCard r={r} /> : null}
            {(r.status === 'COMPLETED' || r.status === 'DELIVERED') && !r.my_rating && r.owner ? <RateCard job={id} side="customer" who={r.owner.name} onDone={setR} /> : null}
            {r.status === 'CANCELLED' ? <Banner tone="info" text={r.cancelled_by === 'NO_SHOW' ? t('The driver waited and could not find you.') : r.cancelled_by === 'ADMIN' ? t('WaziPOS closed this request. You owe nothing for it.') : t('You cancelled it. You owe nothing for it.')} /> : null}
            {r.owner && r.vehicle && r.status !== 'CANCELLED' ? <OwnerCard r={r} live={live} onReport={() => setSheet('report')} /> : null}
            {live ? <Card><KV label={t('Agreed price')} value={money(r.price)} strong />{r.includes ? <Muted>{r.includes}</Muted> : null}<Muted>{t('You pay when it is delivered.')}</Muted></Card> : null}
            {r.order ? <OrderCard r={r} /> : null}
            <LoadCard r={r} />
            {cancel}
            {OVER.includes(r.status) ? <SheetButton label={t('Back to my requests')} icon="arrow-back" variant="secondary" onPress={onBack} /> : null}
            {sheets}
        </>
    );
    return (
        <Screen title={t('Your request')} subtitle={r.code} onBack={onBack} onRefresh={() => void load()} maxWidth={live ? 1180 : 760}>
            {live ? <Follow r={r}>{body}</Follow> : body}
        </Screen>
    );
}

async function addPhoto(id: string, onSaved: (r: CustomerJob) => void, onError: (e: string) => void) {
    const p = await pickImage({ quality: 0.7 }).catch(() => null);
    if (!p) return;
    const x = await addLoadPhoto(id, p);
    if (x.ok) onSaved(x.data);
    else onError(tr(x.error));
}

function headline(r: CustomerJob) {
    switch (r.status) {
        case 'CONFIRMED':
            return t('{name} got the job', { name: r.owner?.name ?? '' });
        case 'ON_WAY':
            return r.minutes_left ? t('Your vehicle is about {m} min away', { m: r.minutes_left }) : t('Your vehicle is on the way');
        case 'ARRIVED':
            return t('Your vehicle is here');
        case 'LOADED':
            return r.minutes_left ? t('Loaded. About {m} min to go', { m: r.minutes_left }) : t('Loaded and on the road');
        case 'DELIVERED':
            return t('Delivered');
        case 'COMPLETED':
            return t('Paid. Thank you!');
        case 'CANCELLED':
            return t('Request cancelled');
        default:
            return t('This request closed without a pick');
    }
}

function Follow({ r, children }: { r: CustomerJob; children: React.ReactNode }) {
    const line = useMemo(() => (r.route ? decodeRoute(r.route) : r.origin ? [r.origin, r.destination] : []), [r.route, r.origin, r.destination]);
    return <RideLayout map={<RideMap pins={jobPins(r)} paths={line.length ? [{ points: line, dashed: !r.route }] : []} fitKey={`${r.status}|${!!r.position}`} />}>{children}</RideLayout>;
}

function QuoteCard({ q, first, best, onPick }: { q: HaulQuote; first: boolean; best: boolean; onPick: () => void }) {
    const { theme } = useListTokens();
    return (
        <Card>
            <View style={{ flexDirection: 'row', gap: 12 }}>
                <VehiclePicture v={q.vehicle} size={66} />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 21, letterSpacing: -0.4 }}>{money(q.total)}</Text>
                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{[typeName(q.vehicle.vehicle_type), tonnes(q.vehicle.tonnage)].filter(Boolean).join(' · ')}</Text>
                    <Muted>{[q.owner.name, q.owner.rating ? `★ ${q.owner.rating} (${q.owner.ratings})` : t('New on WaziPOS'), q.owner.jobs ? t('Jobs: {n}', { n: q.owner.jobs }) : ''].filter(Boolean).join(' · ')}</Muted>
                </View>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {best ? <Pill label={t('Lowest price')} tone="success" /> : null}
                {q.comes ? <Pill label={t('Comes: {when}', { when: q.comes })} icon="time-outline" /> : null}
                {q.km_away !== null ? <Pill label={t('{km} km away', { km: q.km_away })} icon="location-outline" /> : null}
                <Pill label={q.trips === 1 ? t('1 trip') : t('{n} trips', { n: q.trips })} />
                {q.has_permit ? <Pill label={t('Says they have a NEMA permit')} tone="info" /> : null}
            </View>
            {q.material ? <Muted>{t('Material {a}, transport {b}', { a: money(q.material), b: money(q.transport) })}</Muted> : null}
            {q.includes ? <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 19 }}>{q.includes}</Text> : null}
            <SheetButton label={t('Pick {name}', { name: q.owner.name })} icon="checkmark" variant={first ? 'primary' : 'secondary'} onPress={onPick} />
        </Card>
    );
}

function PickSheet({ r, quote, busy, error, onClose, onPick }: { r: CustomerJob; quote: HaulQuote | null; busy: boolean; error: string; onClose: () => void; onPick: (q: HaulQuote) => void }) {
    // The price may have changed since the card was opened: always the live one.
    const q = quote ? (r.quotes?.find((x) => x.id === quote.id) ?? null) : null;
    return (
        <Sheet
            visible={!!quote}
            onClose={onClose}
            title={q ? t('Hire {name} for {price}?', { name: q.owner.name, price: money(q.total) }) : t('This quote was taken back')}
            footer={q ? <SheetButton grow label={t('Yes, hire {name}', { name: q.owner.name })} icon="checkmark" loading={busy} loadingLabel={t('Sending…')} onPress={() => onPick(q)} /> : <SheetButton grow label={t('Close')} onPress={onClose} />}
        >
            {q ? (
                <>
                    <KV label={t('Vehicle')} value={[makeModel(q.vehicle), tonnes(q.vehicle.tonnage)].filter(Boolean).join(' · ')} />
                    <KV label={t('Trips')} value={String(q.trips)} />
                    {q.comes ? <KV label={t('Comes')} value={q.comes} /> : null}
                    <KV label={t('You pay on delivery')} value={money(q.total)} strong />
                    <Muted>{t("They get your number and the exact place. You get theirs and the number plate. Other owners are told it's taken.")}</Muted>
                </>
            ) : null}
            {error ? <Banner tone="danger" text={error} /> : null}
        </Sheet>
    );
}

function Questions({ r, busy, onAnswer }: { r: CustomerJob; busy: boolean; onAnswer: (id: string, answer: string) => Promise<any> }) {
    const { theme } = useListTokens();
    const [on, setOn] = useState<string | null>(null);
    const [text, setText] = useState('');
    if (!r.questions.length) return null;
    return (
        <Section title={t('Questions from owners')} hint={t('Every owner looking at your request sees your answers.')}>
            {r.questions.map((q) => (
                <Card key={q.id}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{q.question}</Text>
                    {q.answer ? (
                        <Muted>{q.answer}</Muted>
                    ) : on === q.id ? (
                        <>
                            <CustomTextField value={text} onChangeText={setText} multiline maxLength={300} placeholder={t('Your answer')} />
                            <SheetButton label={t('Send answer')} icon="send" loading={busy} loadingLabel={t('Sending…')} disabled={!text.trim()} onPress={() => void onAnswer(q.id, text.trim()).then((x) => x?.ok && (setOn(null), setText('')))} />
                        </>
                    ) : (
                        <SheetButton label={t('Answer')} icon="chatbubble-outline" variant="secondary" onPress={() => { setOn(q.id); setText(''); }} />
                    )}
                </Card>
            ))}
        </Section>
    );
}

function OwnerCard({ r, live, onReport }: { r: CustomerJob; live: boolean; onReport: () => void }) {
    const { theme } = useListTokens();
    const o = r.owner!;
    const v = r.vehicle!;
    return (
        <Card>
            <View style={{ flexDirection: 'row', gap: 12 }}>
                <VehiclePicture v={v} size={66} />
                <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                    <Heading size={16}>{o.name}</Heading>
                    <Plate text={r.plate ?? ''} />
                    <Muted>{[makeModel(v), tonnes(v.tonnage), o.rating ? `★ ${o.rating}` : ''].filter(Boolean).join(' · ')}</Muted>
                </View>
            </View>
            {r.start_code ? (
                <View style={{ alignItems: 'center', gap: 2, paddingVertical: 12, borderRadius: 16, backgroundColor: `${theme.primary}12` }}>
                    <Muted>{t('Your code')}</Muted>
                    <Text accessibilityLabel={r.start_code.split('').join(' ')} style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 34, letterSpacing: 8 }}>{r.start_code}</Text>
                    <Muted center>{r.origin ? t('Check the number plate, then read it to the driver when they load.') : t('Check the load, then read it to the driver when they deliver.')}</Muted>
                </View>
            ) : null}
            {live && (r.seen_seconds ?? 0) > 120 ? <Muted>{t("The vehicle's position is {m} min old.", { m: Math.round((r.seen_seconds ?? 0) / 60) })}</Muted> : null}
            <View style={{ flexDirection: 'row', gap: 6 }}>
                {o.phone ? <RoundAction icon="call" label={t('Call')} onPress={() => callNumber(o.phone)} /> : null}
                <RoundAction icon="flag" label={t('Report a problem')} color={C.danger} onPress={onReport} />
            </View>
        </Card>
    );
}

/** The business's order this is for. */
function OrderCard({ r }: { r: CustomerJob }) {
    const o = r.order!;
    return (
        <Card>
            <KV label={t('Order')} value={o.reference} strong />
            {o.recipient ? <KV label={t('For')} value={o.recipient} /> : null}
            {o.weight_kg ? <KV label={t('Weight')} value={`${o.weight_kg.toLocaleString()} kg`} /> : null}
            {o.delivery_fee ? <KV label={t('The buyer paid for delivery')} value={money(o.delivery_fee)} /> : null}
        </Card>
    );
}

/* ---------------------------------------------------------------- paying */

/** An order's delivery is owed by the business, never by the staff member who asked. */
function BusinessPays({ r }: { r: CustomerJob }) {
    const router = useRouter();
    return (
        <Card>
            <KV label={t('To pay')} value={money(r.price)} strong />
            {r.order?.paying ? (
                <Banner tone="info" icon="time-outline" text={t('The payment from the business wallet is on its way. Finish it under Pay riders if it still needs an OTP.')} />
            ) : (
                <Muted>{t('Pay from the business wallet, or give the owner cash. The job closes when they confirm the cash.')}</Muted>
            )}
            <SheetButton label={t('Pay from the business wallet')} icon="wallet-outline" onPress={() => router.push('/deliveryTeam?tab=pay' as any)} />
        </Card>
    );
}

function PayCard({ r, home, busy, act }: { r: CustomerJob; home: HireHome; busy: string; act: (action: string, data?: Record<string, any>) => Promise<any> }) {
    const p = r.payment;
    const online = !!r.can_pay_wallet && !r.is_demo;
    const methods: HaulMethod[] = online ? ['MOBILE', ...(home.has_wallet ? (['WALLET'] as const) : []), 'CASH'] : ['CASH'];
    const [method, setMethod] = useState<HaulMethod>(p?.status === 'AWAITING_OTP' ? 'WALLET' : methods[0]);
    const [phone, setPhone] = useState(home.phone ?? '');
    const [otp, setOtp] = useState('');
    const [told, setTold] = useState(false);
    const chosen = methods.includes(method) ? method : 'CASH';
    const price = money(r.price);
    const run = (action: string, data?: Record<string, any>) => act(action, data).then((x) => {
        if (x && !x.ok && x.code === 'CASH_ONLY') setMethod('CASH');
        return x;
    });
    return (
        <Card>
            <KV label={t('To pay')} value={price} strong />
            {p?.status === 'PENDING' ? (
                <Banner tone="info" icon="time-outline" text={p.method === 'MOBILE' ? t('Check your phone and enter your M-Pesa / Airtel PIN. This page updates by itself.') : t('Confirming your payment. This page updates by itself.')} />
            ) : (
                <>
                    {p?.status === 'FAILED' && p.message && !busy ? <Banner tone="warning" text={t('The last payment did not go through: {why}', { why: p.message })} /> : null}
                    {methods.length > 1 ? <ChoiceChips label={t('Pay with')} options={methods.map((m) => ({ value: m, label: tr(PAY_WITH[m]) }))} value={chosen} onChange={(m) => setMethod(m as HaulMethod)} /> : null}
                    {chosen === 'WALLET' && p?.method === 'WALLET' && p.status === 'AWAITING_OTP' ? (
                        <>
                            <CustomTextField label={t('OTP sent to your phone')} value={otp} onChangeText={setOtp} keyboardType="number-pad" maxLength={8} autoComplete="sms-otp" />
                            <SheetButton label={t('Pay {fare}', { fare: price })} icon="lock-closed" loading={busy === 'ConfirmWallet'} loadingLabel={t('Paying…')} disabled={otp.trim().length < 4} onPress={() => void run('ConfirmWallet', { payment: p.id, otp: otp.trim() })} />
                            <SheetButton label={t('Send the OTP again')} variant="ghost" disabled={!!busy} onPress={() => void run('ResendOtp', { payment: p.id })} />
                        </>
                    ) : chosen === 'WALLET' ? (
                        <SheetButton label={t('Get OTP to pay {fare}', { fare: price })} icon="wallet-outline" loading={busy === 'PayWallet'} loadingLabel={t('Sending…')} onPress={() => void run('PayWallet')} />
                    ) : chosen === 'MOBILE' ? (
                        <>
                            <CustomTextField label={t('M-Pesa / Airtel number')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
                            <SheetButton label={t('Pay {fare}', { fare: price })} icon="phone-portrait-outline" loading={busy === 'PayMobile'} loadingLabel={t('Sending…')} disabled={phone.trim().length < 9} onPress={() => void run('PayMobile', { phone: phone.replace(/\s+/g, '') })} />
                        </>
                    ) : told ? (
                        <Banner tone="info" text={t('Give the owner {price}. The job closes when they confirm they have it.', { price })} />
                    ) : (
                        <SheetButton label={t("I'm paying in cash")} icon="cash-outline" loading={busy === 'PayCash'} loadingLabel={t('Sending…')} onPress={() => void run('PayCash').then((x) => x?.ok && setTold(true))} />
                    )}
                </>
            )}
            {chosen === 'CASH' ? null : <Muted>{t("The money goes to the owner's own wallet.")}</Muted>}
        </Card>
    );
}
