// components/community/MemberSacco.tsx
//
// The tabs of a sacco's page that every person in it may have (SaccoCommunity.tsx puts them together;
// backend saccos/member_home.py, always the signed-in person's own records):
//   Overview    savings, shares and the rest by fund, dues, their bike or vehicles, wallet, latest payments
//   Statement   what they paid and got back, with a running total, for any period; PDF and Excel
//   Vehicles    the bike they ride, or the vehicles they own or work on: takings, wallet, payouts, dues
//   Notices     the sacco's messages, welfare collections, bills and refunds
// Loans have their own tab: SaccoLoans.tsx.

import { C } from '@/utils/looks';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import saccoApi, {
    errorOf,
    isOk,
    KIND_META,
    SACCO_ROLE_LABEL,
    type MemberSacco,
    type MyDue,
    type MyStatement,
    type MyTakings,
    type MyVehicle,
    type SaccoNotice,
    type SaccoSection,
} from '@/api/saccoCommunityApi';
import transportApi, { SLOT_LABEL } from '@/api/transportApi';
import { useAlert } from '@/components/common/AlertProvider';
import { ExportButtons } from '@/components/common/Exportable';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { DueSheet, PayoutSheet } from '@/components/transport/CrewDesk';
import { FareList, PayPanel, tripTitle } from '@/components/transport/matatu';
import { DateRange, daysAgo, today } from '@/components/transport/ui';
import { Banner, Card, dateTime, day, Empty, KV, Loading, money, Pill, Row, Section, Sheet, Stat, StatGrid, type IconName, type Tone } from '@/components/ui/mobileKit';
import { useAuth } from '@/context/AuthContext';
import { t as tx } from '@/utils/i18n';

const DUES_LOOK = { icon: 'calendar-outline', get color() { return C.quiet; } };
const lookOf = (fund: string) => (fund === 'DUES' ? DUES_LOOK : fund === 'SEVERAL' ? { icon: 'layers-outline', color: C.strong } : KIND_META[fund as keyof typeof KIND_META] ?? KIND_META.OTHER);
const every = (schedule: string | null) => tx(({ DAILY: 'every day', WEEKLY: 'every week', MONTHLY: 'every month', BIANNUALLY: 'every 6 months', ANNUALLY: 'every year', ONCE: 'once' } as Record<string, string>)[String(schedule || '').toUpperCase()] ?? '');

/** Loads once per sacco and again on `refreshed`; keeps the old rows while reloading. */
function useOwn<T>(fetch: () => Promise<any>, key: string, fallback: string, deps: any[]) {
    const [data, setData] = useState<T | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const load = useCallback(async () => {
        setLoading(true);
        const res: any = await fetch().catch(() => null);
        if (isOk(res)) {
            setData(res.data[key]);
            setError(null);
        } else setError(errorOf(res, fallback));
        setLoading(false);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, deps);
    useEffect(() => {
        void load();
    }, [load]);
    return { data, error, loading, load };
}

/* ------------------------------------------------------------------ overview */

export function RolePills({ sacco }: { sacco: Pick<MemberSacco, 'my_roles' | 'is_admin'> }) {
    return (
        <View className="flex-row flex-wrap" style={{ gap: 6 }}>
            {sacco.my_roles.map((r) => (
                <Pill key={r} label={tx(SACCO_ROLE_LABEL[r])} tone="brand" />
            ))}
            {sacco.is_admin ? <Pill label={tx('Official')} tone="info" /> : null}
        </View>
    );
}

export function Overview({ sacco, onGo, onDue }: { sacco: MemberSacco; onGo: (s: SaccoSection) => void; onDue: (d: MyDue) => void }) {
    const router = useRouter();
    const { user } = useAuth() as any;
    const active = sacco.wallet.status === 'ACTIVE';
    return (
        <>
            {sacco.funds.length ? (
                <Section title={tx('What I have paid in')} action={{ label: tx('Statement'), onPress: () => onGo('STATEMENT') }}>
                    <StatGrid>
                        {sacco.funds.map((f) => (
                            <Stat key={f.fund} label={tx(f.label)} value={money(f.total)} icon={KIND_META[f.fund]?.icon as IconName} tone={f.fund === 'SAVINGS' ? 'success' : f.fund === 'WELFARE' ? 'danger' : f.fund === 'SHARES' ? 'brand' : 'info'} />
                        ))}
                    </StatGrid>
                </Section>
            ) : null}

            {sacco.dues.length ? (
                <Section title={tx('Dues to pay')} hint={tx('What your sacco charges each vehicle.')}>
                    <Card padded={false}>
                        {sacco.dues.map((d, i) => (
                            <DueRow key={`${d.vehicle}-${d.subscription}`} due={d} first={i === 0} onPay={onDue} />
                        ))}
                    </Card>
                </Section>
            ) : null}

            <Section title={tx('Shortcuts')}>
                <Card padded={false}>
                    {sacco.vehicles_count ? (
                        <Row
                            first
                            icon={sacco.bikes_only ? 'bicycle-outline' : 'bus-outline'}
                            color={C.strong}
                            title={sacco.bikes_only ? tx('My bike') : tx('My vehicles')}
                            subtitle={tx('Takings, wallet and dues')}
                            onPress={() => onGo('VEHICLES')}
                        />
                    ) : null}
                    {sacco.rides ? (
                        <Row
                            first={!sacco.vehicles_count}
                            icon="navigate-outline"
                            color={C.strong}
                            title={tx('My rides')}
                            subtitle={
                                sacco.rides.status === 'APPROVED'
                                    ? tx('{total} from {trips} rides this week', { total: money(sacco.rides.week_total), trips: sacco.rides.week_trips })
                                    : tx('Send your papers to take rides')
                            }
                            right={sacco.rides.online ? <Pill label={tx('Online')} tone="success" /> : undefined}
                            onPress={() => router.push('/rideDesk' as any)}
                        />
                    ) : null}
                    <Row
                        first={!sacco.vehicles_count && !sacco.rides}
                        icon="wallet-outline"
                        color={C.strong}
                        title={tx('My WaziPOS wallet')}
                        subtitle={active ? tx('Account {number}', { number: sacco.wallet.account_number ?? '' }) : tx('Open it to receive and pay from your own account')}
                        right={active ? undefined : <Pill label={tx('Not open')} tone="warning" />}
                        onPress={() => router.push('/myWallet' as any)}
                    />
                    {sacco.is_admin ? <Row icon="briefcase-outline" color={C.quiet} title={tx('Sacco console')} subtitle={tx('For officials: members, bills and the sacco’s wallet')} onPress={() => router.push('/saccoConsole' as any)} /> : null}
                    {sacco.my_roles.includes('CREW') && String(user?.entity_id ?? '') === sacco.id ? (
                        <Row icon="receipt-outline" color={C.strong} title={tx('Crew desk')} subtitle={tx('Start a trip and take fares')} onPress={() => router.push('/crewDesk' as any)} />
                    ) : null}
                </Card>
            </Section>

            <Section title={tx('My details')}>
                <Card>
                    <RolePills sacco={sacco} />
                    {sacco.member?.membership_number ? <KV label={tx('Member number')} value={sacco.member.membership_number} strong /> : null}
                    {sacco.member ? <KV label={tx('Member since')} value={day(sacco.member.joined)} /> : null}
                    {sacco.registration_number ? <KV label={tx('Sacco registration')} value={sacco.registration_number} /> : null}
                    {sacco.town ? <KV label={tx('Town')} value={sacco.town} /> : null}
                </Card>
            </Section>
        </>
    );
}

function DueRow({ due: d, first, onPay }: { due: MyDue; first?: boolean; onPay: (d: MyDue) => void }) {
    return (
        <Row
            first={first}
            icon="calendar-outline"
            color={d.due ? C.quiet : C.strong}
            title={`${d.title} · ${d.registration}`}
            subtitle={`${money(d.amount)} ${every(d.schedule)} · ${d.paid_to ? tx('paid to {day}', { day: day(d.paid_to) }) : tx('never paid')}`}
            right={d.mine && d.due ? <SheetButton label={tx('Pay')} onPress={() => onPay(d)} /> : d.due ? <Pill label={tx('Due')} tone="warning" /> : <Pill label={tx('Paid up')} tone="success" />}
        />
    );
}

/** Pays one period of a vehicle's dues (from the wallet with an OTP, or by an M-Pesa / Airtel prompt). */
export function DuePayer({ due, onClose, onPaid }: { due: MyDue | null; onClose: () => void; onPaid: () => void }) {
    const alert = useAlert();
    if (!due) return null;
    return (
        <DueSheet
            due={due}
            onClose={onClose}
            onDone={(msg) => {
                onClose();
                alert(tx('Dues'), msg, undefined, 'success');
                onPaid();
            }}
        />
    );
}

/* ------------------------------------------------------------------ statement */

type Period = 'ALL' | 'MONTH' | 'QUARTER' | 'YEAR' | 'DATES';
const PERIODS: { value: Period; label: string }[] = [
    { value: 'ALL', label: 'All' },
    { value: 'MONTH', label: 'This month' },
    { value: 'QUARTER', label: 'Last 3 months' },
    { value: 'YEAR', label: 'This year' },
    { value: 'DATES', label: 'Pick dates' },
];
const METHOD: Record<MyStatement['lines'][number]['method'], string> = { WALLET: 'WaziPOS wallet', MOBILE: 'M-Pesa / Airtel', RECORDED: 'Recorded by an official', REFUND: 'Refund', DUES: 'Vehicle dues' };

export function StatementTab({ sacco, refreshed }: { sacco: MemberSacco; refreshed?: unknown }) {
    const { theme } = useListTokens();
    const [period, setPeriod] = useState<Period>('ALL');
    const [dates, setDates] = useState({ from: daysAgo(30), to: today() });
    const range =
        period === 'ALL' ? {} : period === 'DATES' ? dates : { from: period === 'QUARTER' ? daysAgo(90) : period === 'YEAR' ? `${today().slice(0, 4)}-01-01` : `${today().slice(0, 7)}-01`, to: today() };
    const { data: s, error, loading, load } = useOwn<MyStatement>(() => saccoApi.myStatement(sacco.id, range), 'statement', tx('Could not load your statement.'), [sacco.id, period, dates.from, dates.to, refreshed]);

    const span = s?.from ? tx('{from} to {to}', { from: day(s.from), to: day(s.to) }) : tx('All payments to {day}', { day: day(today()) });
    return (
        <Section title={tx('Statement')} hint={tx('Money you paid to {title}, and any it paid back.', { title: sacco.title })}>
            <ChoiceChips<Period> options={PERIODS.map((p) => ({ ...p, label: tx(p.label) }))} value={period} onChange={setPeriod} />
            {period === 'DATES' ? <DateRange from={dates.from} to={dates.to} onChange={(from, to) => setDates({ from, to })} /> : null}
            {error ? <Banner text={error} tone="danger" action={{ label: tx('Try again'), onPress: load }} /> : null}
            {!s ? error ? null : <Loading /> : (
                <View style={{ gap: 14, opacity: loading ? 0.6 : 1 }}>
                    <Card>
                        <View className="flex-row flex-wrap items-center justify-between" style={{ gap: 10 }}>
                            <View style={{ flexShrink: 1 }}>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{span}</Text>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 24, letterSpacing: -0.4 }}>{money(s.closing)}</Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('paid to the sacco, less anything paid back')}</Text>
                            </View>
                            <ExportButtons enabled={s.lines.length > 0} getExcel={() => excelOf(s, span)} getPdf={() => ({ filename: fileOf(s), html: htmlOf(s, span) })} />
                        </View>
                        {s.from ? <KV label={tx('Brought forward')} value={money(s.opening)} /> : null}
                        <KV label={tx('Paid in')} value={money(s.paid_in)} />
                        {Number(s.paid_back) > 0 ? <KV label={tx('Paid back to you')} value={money(s.paid_back)} /> : null}
                        {Number(s.fees) > 0 ? <KV label={tx('Transaction fees you paid (not part of the total)')} value={money(s.fees)} /> : null}
                        {s.by_fund.length > 1 ? s.by_fund.map((f) => <KV key={f.fund} label={tx(f.label)} value={money(f.total)} />) : null}
                    </Card>
                    {s.lines.length ? (
                        <Card padded={false}>
                            {[...s.lines].reverse().map((l, i) => {
                                const look = lookOf(l.fund);
                                const back = Number(l.amount) < 0;
                                return (
                                    <Row
                                        key={l.id}
                                        first={i === 0}
                                        icon={(back ? 'return-up-back-outline' : look.icon) as IconName}
                                        color={back ? C.danger : look.color}
                                        title={tx(l.title)}
                                        subtitle={[day(l.at), l.detail !== l.title ? tx(l.detail) : null, tx(METHOD[l.method] ?? l.method), l.reference].filter(Boolean).join(' · ')}
                                        right={
                                            <View style={{ alignItems: 'flex-end', gap: 2 }}>
                                                <Text style={{ color: back ? C.danger : theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{money(l.amount)}</Text>
                                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{money(l.balance)}</Text>
                                            </View>
                                        }
                                    />
                                );
                            })}
                        </Card>
                    ) : (
                        <Empty icon="receipt-outline" title={tx('No payments in this period')} text={tx('Payments show here once they reach the sacco.')} />
                    )}
                </View>
            )}
        </Section>
    );
}

const fileOf = (s: MyStatement) => `${s.sacco.title} statement ${s.to ?? today()}`.replace(/[^\w -]+/g, '').replace(/\s+/g, '-');

function excelOf(s: MyStatement, span: string) {
    return {
        filename: fileOf(s),
        sheets: [
            {
                name: 'Statement',
                columnWidths: [20, 32, 26, 24, 14, 14, 14],
                rows: [
                    [s.sacco.title],
                    [[s.name, s.membership_number].filter(Boolean).join(' · ')],
                    [span],
                    [],
                    [tx('Date'), tx('Payment'), tx('How'), tx('Reference'), tx('Paid in'), tx('Paid back'), tx('Total')],
                    ...(s.from ? [['', tx('Brought forward'), '', '', '', '', Number(s.opening)]] : []),
                    ...s.lines.map((l) => [day(l.at), tx(l.title), tx(METHOD[l.method] ?? l.method), l.reference ?? '', Number(l.paid_in) || '', Number(l.paid_back) || '', Number(l.balance)]),
                ],
            },
        ],
    };
}

/** Values come from the sacco's own records (names, titles): escaped before they go into the page. */
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

function htmlOf(s: MyStatement, span: string) {
    const cells = (list: unknown[], tag = 'td') => `<tr>${list.map((c, i) => `<${tag}${i > 3 ? ' class="n"' : ''}>${esc(c)}</${tag}>`).join('')}</tr>`;
    const rows = s.lines.map((l) => cells([day(l.at), tx(l.title), tx(METHOD[l.method] ?? l.method), l.reference, Number(l.paid_in) ? money(l.paid_in) : '', Number(l.paid_back) ? money(l.paid_back) : '', money(l.balance)])).join('');
    return `<html><head><meta charset="utf-8"><style>
body{font-family:Arial,Helvetica,sans-serif;color:#0f172a;padding:24px;font-size:12px}h1{font-size:20px;margin:0 0 4px}p{margin:2px 0;color:#475569}
table{width:100%;border-collapse:collapse;margin-top:16px}th{text-align:left;background:#f1f5f9}th,td{padding:7px 6px;border-bottom:1px solid #e2e8f0}.n{text-align:right;white-space:nowrap}
</style></head><body><h1>${esc(s.sacco.title)}</h1><p>${esc(tx('Member statement'))} · ${esc(span)}</p>
<p>${esc([s.name, s.membership_number].filter(Boolean).join(' · '))}</p>
<table>${cells([tx('Date'), tx('Payment'), tx('How'), tx('Reference'), tx('Paid in'), tx('Paid back'), tx('Total')], 'th')}
${s.from ? cells(['', tx('Brought forward'), '', '', '', '', money(s.opening)]) : ''}${rows}</table>
<p style="margin-top:14px"><b>${esc(tx('Paid to the sacco, less anything paid back'))}: ${esc(money(s.closing))}</b></p></body></html>`;
}

/* ------------------------------------------------------------------ vehicles */

export function VehiclesTab({ sacco, onDue, refreshed }: { sacco: MemberSacco; onDue: (d: MyDue) => void; refreshed?: unknown }) {
    const alert = useAlert();
    const { data: list, error, load } = useOwn<MyVehicle[]>(() => saccoApi.myVehicles(sacco.id), 'result', tx('Could not load your vehicles.'), [sacco.id, refreshed]);
    const [payout, setPayout] = useState<MyVehicle | null>(null);
    const [takings, setTakings] = useState<MyVehicle | null>(null);

    return (
        <>
            {error ? <Banner text={error} tone="danger" action={{ label: tx('Try again'), onPress: load }} /> : null}
            {!list && !error ? <Loading /> : null}
            {list && !list.length ? (
                <Empty icon="bus-outline" title={tx('No vehicle yet')} text={tx('Your sacco’s admin puts you on a bike or vehicle. It shows here when they do.')} />
            ) : null}
            {list?.map((v) => <VehicleCard key={v.id} v={v} sacco={sacco} onDue={onDue} onPayout={() => setPayout(v)} onTakings={() => setTakings(v)} onChanged={load} />)}
            {payout ? (
                <PayoutSheet
                    vehicle={payout}
                    onClose={() => setPayout(null)}
                    onDone={(msg) => {
                        setPayout(null);
                        alert(tx('Payout'), msg, undefined, 'success');
                    }}
                />
            ) : null}
            <TakingsSheet sacco={sacco.id} vehicle={takings} onClose={() => setTakings(null)} />
        </>
    );
}

function VehicleCard({ v, sacco, onDue, onPayout, onTakings, onChanged }: { v: MyVehicle; sacco: MemberSacco; onDue: (d: MyDue) => void; onPayout: () => void; onTakings: () => void; onChanged: () => void }) {
    const { theme } = useListTokens();
    const router = useRouter();
    const alert = useAlert();
    const [balance, setBalance] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const boda = v.vehicle_type === 'Bodaboda';
    const rider = boda && v.my_roles.some((r) => r === 'driver' || r === 'standby_driver');

    const run = async (what: () => Promise<void>, title: string) => {
        setBusy(true);
        try {
            await what();
        } catch (e: any) {
            alert(title, e?.message ?? tx('Try again.'), undefined, 'danger');
        } finally {
            setBusy(false);
        }
    };
    const readBalance = () => run(async () => setBalance((await transportApi.walletBalance(v.registration)).balance), tx('Balance'));
    const openWallet = () =>
        run(async () => {
            await transportApi.openVehicleWallet(v.id);
            onChanged();
        }, tx('Wallet not opened'));

    return (
        <Card>
            <View className="flex-row items-center" style={{ gap: 12 }}>
                <View className="w-11 h-11 rounded-2xl items-center justify-center" style={{ backgroundColor: `${theme.primary}16` }}>
                    <Ionicons name={boda ? 'bicycle-outline' : 'bus-outline'} size={21} color={theme.primary} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{v.registration}</Text>
                    <Text numberOfLines={2} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {[v.vehicle_type, [v.make, v.model].filter(Boolean).join(' '), v.my_roles.map((r) => (r === 'administrator' ? tx('you own it') : rider ? tx('you ride it') : tx(SLOT_LABEL[r]))).join(', ')].filter(Boolean).join(' · ')}
                    </Text>
                    {v.driver_name ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{boda ? tx('Ridden by {name}', { name: v.driver_name }) : tx('Driven by {name}', { name: v.driver_name })}</Text> : null}
                </View>
                {v.is_active ? null : <Pill label={tx('Not active')} tone="warning" />}
            </View>

            {v.current_trip ? <Banner icon="navigate" tone="success" text={tx('On a trip: {trip}', { trip: tripTitle(v.current_trip) })} /> : null}

            {v.takings ? (
                <>
                    <StatGrid>
                        <Stat label={tx('Today')} value={money(v.takings.today.total)} icon="today-outline" tone="success" hint={fares(v.takings.today.count)} />
                        <Stat label={tx('This week')} value={money(v.takings.week.total)} icon="stats-chart-outline" tone="info" hint={tx('{cash} of it in cash', { cash: money(v.takings.week.cash) })} />
                    </StatGrid>
                    <SheetButton label={tx('See every fare')} icon="list-outline" variant="secondary" onPress={onTakings} />
                </>
            ) : boda ? (
                <Banner text={tx('Fares go to the rider’s own wallet, so only the rider sees them.')} />
            ) : null}

            {rider ? (
                <View style={{ gap: 8 }}>
                    <KV label={tx('Fares go to')} value={sacco.wallet.account_number ? tx('Your wallet {number}', { number: sacco.wallet.account_number }) : tx('Your wallet, once you open it')} />
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <SheetButton label={sacco.wallet.account_number ? tx('Balance and withdraw') : tx('Open my wallet')} icon="wallet-outline" onPress={() => router.push('/myWallet' as any)} grow />
                        {sacco.rides ? <SheetButton label={tx('My rides')} icon="navigate-outline" variant="secondary" onPress={() => router.push('/rideDesk' as any)} grow /> : null}
                    </View>
                </View>
            ) : v.wallet.is_holder && v.wallet.status === 'ACTIVE' ? (
                <View style={{ gap: 8 }}>
                    <KV label={tx('Vehicle wallet {number}', { number: v.wallet.account_number ?? '' })} value={balance === null ? '••••' : money(balance)} strong />
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <SheetButton label={tx('Show balance')} icon="eye-outline" variant="secondary" loading={busy} onPress={readBalance} grow />
                        <SheetButton label={tx('Pay out')} icon="arrow-up-outline" onPress={onPayout} grow />
                    </View>
                </View>
            ) : v.wallet.is_holder && v.service_scope !== 'INTERCITY' && v.wallet.status !== 'RIDER' ? (
                <View style={{ gap: 8 }}>
                    <Banner tone="warning" text={tx('This vehicle has no wallet yet, so it can only take cash.')} />
                    <SheetButton label={tx('Open its wallet')} icon="add-outline" loading={busy} onPress={openWallet} />
                </View>
            ) : null}

            {v.takings && v.pay.account ? <PayPanel pay={v.pay} registration={v.registration} sacco={sacco.title} /> : null}

            {v.dues.length ? (
                <View className="rounded-xl overflow-hidden" style={{ borderWidth: 1, borderColor: `${theme.textDark}22` }}>
                    {v.dues.map((d, i) => (
                        <DueRow key={d.subscription} due={d} first={i === 0} onPay={onDue} />
                    ))}
                </View>
            ) : null}
        </Card>
    );
}

const fares = (n: number) => (n === 1 ? tx('1 fare') : tx('{n} fares', { n }));

function TakingsSheet({ sacco, vehicle, onClose }: { sacco: string; vehicle: MyVehicle | null; onClose: () => void }) {
    return (
        <Sheet visible={!!vehicle} onClose={onClose} title={tx('Fares · {registration}', { registration: vehicle?.registration ?? '' })}>
            {vehicle ? <Takings sacco={sacco} vehicle={vehicle.id} /> : null}
        </Sheet>
    );
}

function Takings({ sacco, vehicle }: { sacco: string; vehicle: string }) {
    const [dates, setDates] = useState({ from: today(), to: today() });
    const { data, error } = useOwn<MyTakings>(() => saccoApi.myVehicleTakings(sacco, vehicle, { from_date: dates.from, to_date: dates.to }), 'takings', tx('Could not load the fares.'), [sacco, vehicle, dates.from, dates.to]);
    return (
        <>
            <DateRange from={dates.from} to={dates.to} onChange={(from, to) => setDates({ from, to })} />
            {error ? <Banner text={error} tone="danger" /> : null}
            {!data && !error ? <Loading /> : null}
            {data ? (
                <>
                    <StatGrid>
                        <Stat label={tx('Total')} value={money(data.totals.total)} icon="cash-outline" tone="success" hint={fares(data.totals.count)} />
                        <Stat label={tx('Cash')} value={money(data.totals.cash)} icon="wallet-outline" tone="warning" hint={tx('{amount} by phone', { amount: money(data.totals.cashless) })} />
                    </StatGrid>
                    {data.payments.length ? <FareList rows={data.payments} /> : <Empty icon="cash-outline" title={tx('No fares on these days')} />}
                </>
            ) : null}
        </>
    );
}

/* ------------------------------------------------------------------ notices */

const NOTICE: Record<SaccoNotice['kind'], { icon: IconName; color: string }> = {
    MESSAGE: { icon: 'megaphone-outline', get color() { return C.strong; } },
    WELFARE: { icon: 'heart-outline', get color() { return C.strong; } },
    BILL: { icon: 'receipt-outline', get color() { return C.quiet; } },
    PLAN: { icon: 'layers-outline', get color() { return C.strong; } },
    REFUND: { icon: 'return-up-back-outline', get color() { return C.strong; } },
};

export function NoticesTab({ sacco, sections, onGo, refreshed }: { sacco: string; sections: SaccoSection[]; onGo: (s: SaccoSection) => void; refreshed?: unknown }) {
    const router = useRouter();
    const { data: list, error, load } = useOwn<SaccoNotice[]>(() => saccoApi.myNotices(sacco), 'result', tx('Could not load the notices.'), [sacco, refreshed]);
    if (error) return <Banner text={error} tone="danger" action={{ label: tx('Try again'), onPress: load }} />;
    if (!list) return <Loading />;
    if (!list.length) return <Empty icon="notifications-outline" title={tx('No notices yet')} text={tx('Messages from the sacco, new bills, welfare collections and refunds show here.')} />;
    return (
        <Card padded={false}>
            {list.map((n, i) => {
                const to = n.section && sections.includes(n.section) ? n.section : null;
                return (
                    <Row
                        key={n.id}
                        first={i === 0}
                        icon={NOTICE[n.kind]?.icon ?? 'notifications-outline'}
                        color={NOTICE[n.kind]?.color}
                        title={n.title}
                        subtitle={`${n.body}\n${dateTime(n.at)}`}
                        right={n.unread ? <Pill label={tx('New')} tone={'danger' as Tone} /> : undefined}
                        onPress={n.message ? () => router.push(`/inbox?message=${n.message}` as any) : to ? () => onGo(to) : undefined}
                    />
                );
            })}
        </Card>
    );
}
