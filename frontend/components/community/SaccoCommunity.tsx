// components/community/SaccoCommunity.tsx
//
// Saccos (every signed-in user, api/saccoCommunityApi.ts):
//   My saccos     (/mySacco) every sacco you belong to (you can be in many) and what is due; in just one,
//                 straight to its page
//   Find a sacco  search listed saccos and ask to join
//   Requests      your requests to join
//                 For members, bodaboda riders, vehicle owners and crew, whichever business they are signed in to. Its tabs follow what the sacco does and
//                 what the person is there (backend saccos/member_home.py; MemberSacco.tsx).
//   A sacco       its plans (shares, savings, welfare, subscription, loan repayment…)
//                 with this cycle's due, arrears, the rotation ahead and reminders; your bills, any
//                 part of them or months ahead (SaccoBills.tsx), paid by phone prompt into the sacco's
//                 own wallet, or from your WaziPOS wallet while the sacco has none (approved with an OTP).

import { C } from '@/utils/looks';
import { SearchBar } from '@/components/common/SearchBar';
import saccoApi, {
    errorOf,
    FREQUENCY_LABEL,
    isOk,
    KIND_META,
    type FoundSacco,
    type HomeSacco,
    type MemberSacco,
    type MyBills,
    type MyDue,
    type MyPlan,
    // REPLACED 2026-12-31 (My sacco): earlier code, kept for reference
    // type MySacco,
    // END REPLACED
    type Reminder,
    type SaccoPage,
    type SaccoPayment,
    type SaccoSection,
} from '@/api/saccoCommunityApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, day, Empty, Hero, HeroAction, KV, Loading, money, Pill, Progress, Row, Screen, Section, Sheet, Tabs, type IconName } from '@/components/ui/mobileKit';
import { MemberBills, PaySheet, PhoneCard, Reminders, usePhonePay, type PayIntent } from '@/components/community/SaccoBills';
import { DuePayer, NoticesTab, Overview, RolePills, StatementTab, VehiclesTab } from '@/components/community/MemberSacco';
import { LoansTab } from '@/components/community/SaccoLoans';
import { useAuth } from '@/context/AuthContext';
import { rememberMySaccos, useMySaccos } from '@/utils/mySaccos';
import { CharitiesHome, CharityScreen, MyGiving } from '@/components/community/Charities';
import { CHARITY_MODULE_ENABLED } from '@/utils/navigationData';
import { Ionicons } from '@expo/vector-icons';
import { Redirect, useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';
import { MemberWelfare } from '@/components/saccoConsole/SaccoWelfare';

type Tab = 'MINE' | 'FIND' | 'REQUESTS' | 'CHARITIES' | 'GIVING';

export const PAY_STATUS: Record<SaccoPayment['status'], { label: string; tone: 'warning' | 'info' | 'success' | 'danger' }> = {
    AWAITING_PIN: { label: 'Needs OTP', tone: 'warning' },
    PENDING: { label: 'Pending', tone: 'info' },
    SUCCESS: { label: 'Paid', tone: 'success' },
    FAILED: { label: 'Failed', tone: 'danger' },
};

// REPLACED 2026-12-31 (My sacco): earlier code, kept for reference
// export default function SaccoCommunity() {
//     const params = useLocalSearchParams<{ sacco?: string; tab?: string; charity?: string }>();
//     const [open, setOpen] = useState<string | null>(params.sacco ? String(params.sacco) : null);
// END REPLACED
/** `mine`: the /mySacco route. */
export default function SaccoCommunity({ mine = false }: { mine?: boolean }) {
    const params = useLocalSearchParams<{ sacco?: string; tab?: string; charity?: string }>();
    const router = useRouter();
    const [open, setOpen] = useState<string | null>(params.sacco ? String(params.sacco) : null);
    // A link to another sacco while this screen is already open.
    useEffect(() => {
        if (params.sacco) setOpen(String(params.sacco));
    }, [params.sacco]);
    const mySaccos = useMySaccos();
    const only = mine && mySaccos.length === 1 ? mySaccos[0].id : null;
    // Charities are kept silent for now (utils/navigationData CHARITY_MODULE_ENABLED): no tabs, no deep links.
    const [charity, setCharity] = useState<string | null>(CHARITY_MODULE_ENABLED && params.charity ? String(params.charity) : null);
    const tabOf: Record<string, Tab> = CHARITY_MODULE_ENABLED
        ? { find: 'FIND', requests: 'REQUESTS', charities: 'CHARITIES', giving: 'GIVING' }
        : { find: 'FIND', requests: 'REQUESTS' };
    const [tab, setTab] = useState<Tab>(tabOf[String(params.tab || '')] ?? 'MINE');
    useEffect(() => {
        const t = tabOf[String(params.tab || '')];
        if (t) setTab(t);
    }, [params.tab]); // eslint-disable-line react-hooks/exhaustive-deps

    // REPLACED 2026-12-31 (My sacco): earlier code, kept for reference
    // if (open) return <SaccoDetail id={open} onBack={() => setOpen(null)} />;
    // END REPLACED
    if (open) return <SaccoDetail key={open} id={open} onBack={only === open ? undefined : () => setOpen(null)} />;
    if (only) return <SaccoDetail key={only} id={only} />;
    if (charity) return <CharityScreen id={charity} onBack={() => setCharity(null)} />;
    if (mine)
        return (
            <Screen title={tx('My saccos')} subtitle={tx('Pick a sacco to see your bills, payments and vehicles there.')}>
                <MySaccos onOpen={setOpen} onFind={() => router.push('/community?tab=find' as any)} />
            </Screen>
        );
    // Your own saccos have one home, /mySacco; older links to /community land there.
    if (tab === 'MINE' && !tabOf[String(params.tab || '')]) return <Redirect href={'/mySacco' as any} />;
    return (
        <Screen title={CHARITY_MODULE_ENABLED ? tx('Saccos and charities') : tx('Find a sacco')} subtitle={tx('Search for a sacco, ask to join and follow your requests.')}>
            <Tabs<Tab>
                value={tab}
                onChange={setTab}
                options={[
                    { value: 'FIND', label: tx('Find a sacco'), icon: 'search-outline' },
                    { value: 'REQUESTS', label: tx('Requests'), icon: 'mail-outline' },
                    ...(CHARITY_MODULE_ENABLED
                        ? [
                              { value: 'CHARITIES' as Tab, label: tx('Charities'), icon: 'heart-outline' as const },
                              { value: 'GIVING' as Tab, label: tx('My giving'), icon: 'gift-outline' as const },
                          ]
                        : []),
                ]}
            />
            {tab === 'FIND' ? <FindSaccos onOpen={setOpen} /> : null}
            {tab === 'REQUESTS' ? <MyRequests /> : null}
            {CHARITY_MODULE_ENABLED && tab === 'CHARITIES' ? <CharitiesHome onOpen={setCharity} /> : null}
            {CHARITY_MODULE_ENABLED && tab === 'GIVING' ? <MyGiving /> : null}
        </Screen>
    );
}

/* ------------------------------------------------------------------ my saccos */

function MySaccos({ onOpen, onFind }: { onOpen: (id: string) => void; onFind: () => void }) {
    const { theme } = useListTokens();
    const { user } = useAuth() as any;
    // REPLACED 2026-12-31 (My sacco): earlier code, kept for reference
    // const [list, setList] = useState<MySacco[] | null>(null);
    // END REPLACED
    const [list, setList] = useState<HomeSacco[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        // REPLACED 2026-12-31 (My sacco): earlier code, kept for reference
        // const res: any = await saccoApi.mySaccos().catch(() => null);
        // END REPLACED
        const res: any = await saccoApi.memberHome().catch(() => null);
        if (isOk(res)) {
            setList(res.data.result ?? []);
            rememberMySaccos(user, res.data.result ?? []);
            setError(null);
        } else setError(errorOf(res, tx("Could not load your saccos.")));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    if (error) return <Banner text={error} tone="danger" action={{ label: tx('Try again'), onPress: load }} />;
    if (!list) return <Loading />;
    if (!list.length)
        return (
            <Empty
                icon="people-circle-outline"
                title={tx('You\'re not in a sacco yet')}
                text={tx('Find your sacco and ask to join, or ask its officials to add you with your phone number.')}
                action={<SheetButton label={tx('Find a sacco')} icon="search-outline" onPress={onFind} />}
            />
        );

    // REPLACED 2026-12-31 (My sacco): earlier code, kept for reference
    // const due = list.reduce((s, x) => s + Number(x.due_now), 0);
    // END REPLACED
    const owed = (x: HomeSacco) => Number(x.due_now) + Number(x.dues_due);
    const due = list.reduce((s, x) => s + owed(x), 0);
    const paid = list.reduce((s, x) => s + Number(x.total_paid), 0);
    return (
        <>
            <Hero eyebrow={tx('Due across your saccos')} title={money(due)} subtitle={due > 0 ? tx('Open a sacco to pay before the due dates.') : tx('You\'re up to date. 🎉')}>
                <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 13 }}>{tx('{count} sacco{value} · {paid} paid in total', { count: list.length, value: list.length === 1 ? '' : 's', paid: money(paid) })}
                </Text>
            </Hero>
            {list.map((s) => (
                <Card key={s.id} onPress={() => onOpen(s.id)}>
                    <View className="flex-row items-center" style={{ gap: 12 }}>
                        <View className="w-11 h-11 rounded-2xl items-center justify-center" style={{ backgroundColor: `${theme.primary}16` }}>
                            <Ionicons name="business-outline" size={21} color={theme.primary} />
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{s.title}</Text>
                            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                {/* REPLACED 2026-12-31 (My sacco): earlier code, kept for reference
                                {tx('Member since {day} · {plans_count} plan{value}', { day: day(s.member_since), plans_count: s.plans_count, value: s.plans_count === 1 ? '' : 's' })}
                                END REPLACED */}
                                {s.is_member
                                    ? tx('Member since {day} · {plans_count} plan{value}', { day: day(s.member_since), plans_count: s.plans_count, value: s.plans_count === 1 ? '' : 's' })
                                    : s.vehicles_count === 1
                                      ? tx('1 vehicle')
                                      : tx('{n} vehicles', { n: s.vehicles_count })}
                            </Text>
                        </View>
                        {/* REPLACED 2026-12-31 (My sacco): earlier code, kept for reference
                        {s.is_admin ? <Pill label={tx('Official')} tone="brand" /> : null}
                        END REPLACED */}
                        <Ionicons name="chevron-forward" size={16} color={theme.textDark} />
                    </View>
                    <RolePills sacco={s} />
                    <View className="flex-row" style={{ gap: 10 }}>
                        {/* REPLACED 2026-12-31 (My sacco): earlier code, kept for reference
                        <MiniStat label={tx('Due now')} value={Number(s.due_now) > 0 ? money(s.due_now) : 'Nothing'} tone={Number(s.due_now) > 0 ? '#f59e0b' : '#10b981'} />
                        END REPLACED */}
                        <MiniStat label={tx('Due now')} value={owed(s) > 0 ? money(owed(s)) : tx('Nothing')} tone={owed(s) > 0 ? C.quiet : C.strong} />
                        <MiniStat label={tx('Next due')} value={s.next_due_on ? day(s.next_due_on) : '—'} />
                        <MiniStat label={tx('Paid')} value={money(s.total_paid, { compact: true })} />
                    </View>
                </Card>
            ))}
        </>
    );
}

function MiniStat({ label, value, tone }: { label: string; value: string; tone?: string }) {
    const t = useListTokens();
    return (
        <View className="rounded-xl px-3 py-2" style={{ flex: 1, backgroundColor: t.chipBg }}>
            <Text style={{ color: t.theme.textDark, fontFamily: t.theme.font.medium, fontSize: 12.5 }}>{label}</Text>
            <Text numberOfLines={1} style={{ color: tone ?? t.theme.text, fontFamily: t.theme.font.bold, fontSize: 14 }}>{value}</Text>
        </View>
    );
}

/* ------------------------------------------------------------------ find */

function FindSaccos({ onOpen }: { onOpen: (id: string) => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [q, setQ] = useState('');
    const [list, setList] = useState<FoundSacco[] | null>(null);
    const [asking, setAsking] = useState<FoundSacco | null>(null);
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);

    const search = useCallback(async (text: string) => {
        const res: any = await saccoApi.find(text.trim() || undefined).catch(() => null);
        setList(isOk(res) ? res.data.result ?? [] : []);
    }, []);
    useEffect(() => {
        const h = setTimeout(() => void search(q), 300);
        return () => clearTimeout(h);
    }, [q, search]);

    const send = async () => {
        if (!asking) return;
        setBusy(true);
        try {
            const res: any = await saccoApi.requestToJoin(asking.id, note.trim() || undefined);
            if (isOk(res)) {
                alert(tx('Request sent'), tx('{title} will review your request. We\'ll let you know.', { title: asking.title }), undefined, 'success');
                setAsking(null);
                setNote('');
                void search(q);
            } else alert(tx('Not sent'), errorOf(res, tx("Could not send your request.")));
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <SearchBar value={q} onChangeText={setQ} placeholder={tx('Sacco or town')} grow={false} />
            {!list ? <Loading /> : null}
            {list && !list.length ? <Empty icon="search-outline" title={tx('No saccos found')} text={tx('Try another name, or ask your sacco to join WaziPOS.')} /> : null}
            {list && list.length ? (
                <Card padded={false}>
                    {list.map((s, i) => (
                        <Row
                            key={s.id}
                            first={i === 0}
                            icon="business-outline"
                            title={s.title}
                            subtitle={[s.town, s.about].filter(Boolean).join(' · ') || tx('Sacco')}
                            onPress={s.is_member ? () => onOpen(s.id) : undefined}
                            right={
                                s.is_member ? (
                                    <Pill label={tx('Member')} tone="success" />
                                ) : s.request_pending ? (
                                    <Pill label={tx('Requested')} tone="warning" />
                                ) : s.accepts_join_requests ? (
                                    <Pressable onPress={() => setAsking(s)} className="rounded-full px-3 py-1.5" style={{ backgroundColor: theme.primary }}>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{tx('Join')}</Text>
                                    </Pressable>
                                ) : (
                                    <Pill label={tx('By invite')} />
                                )
                            }
                        />
                    ))}
                </Card>
            ) : null}
            <Sheet
                visible={!!asking}
                onClose={() => setAsking(null)}
                title={tx('Join {value}', { value: asking?.title ?? '' })}
                subtitle={tx('The sacco\'s officials approve new members.')}
                footer={<SheetButton label={tx('Send request')} icon="send-outline" loading={busy} loadingLabel={tx('Sending…')} onPress={send} />}
            >
                <CustomTextField label={tx('Message (optional)')} value={note} onChangeText={setNote} multiline placeholder={tx('e.g. Your member number, who referred you')} />
            </Sheet>
        </>
    );
}

/* ------------------------------------------------------------------ requests */

function MyRequests() {
    const alert = useAlert();
    const [list, setList] = useState<any[] | null>(null);
    const load = useCallback(async () => {
        const res: any = await saccoApi.myRequests().catch(() => null);
        setList(isOk(res) ? res.data.result ?? [] : []);
    }, []);
    useEffect(() => {
        void load();
    }, [load]);
    if (!list) return <Loading />;
    if (!list.length) return <Empty icon="mail-outline" title={tx('No requests')} text={tx('Requests you send to join a sacco appear here.')} />;
    const tone = (s: string) => (s === 'APPROVED' ? 'success' : s === 'REJECTED' ? 'danger' : s === 'PENDING' ? 'warning' : 'neutral');
    return (
        <Card padded={false}>
            {list.map((r, i) => (
                <Row
                    key={r.id}
                    first={i === 0}
                    icon="business-outline"
                    title={r.sacco.title}
                    subtitle={`${day(r.created)}${r.decision_note ? ` · ${r.decision_note}` : ''}`}
                    right={
                        r.status === 'PENDING' ? (
                            <Pressable
                                onPress={async () => {
                                    const res: any = await saccoApi.withdrawRequest(r.id);
                                    if (isOk(res)) void load();
                                    else alert(tx('Not withdrawn'), errorOf(res, 'Try again.'));
                                }}
                                hitSlop={6}
                            >
                                <Pill label={tx('Withdraw')} tone="warning" icon="close" />
                            </Pressable>
                        ) : (
                            <Pill label={r.status.charAt(0) + r.status.slice(1).toLowerCase()} tone={tone(r.status) as any} />
                        )
                    }
                />
            ))}
        </Card>
    );
}

/* ------------------------------------------------------------------ one sacco */

// REPLACED 2026-12-31 (My sacco): earlier code, kept for reference
// function SaccoDetail({ id, onBack }: { id: string; onBack: () => void }) {
//     const { theme } = useListTokens();
//     const alert = useAlert();
//     const router = useRouter();
//     const [page, setPage] = useState<SaccoPage | null>(null);
//     const [bills, setBills] = useState<MyBills | null>(null);
//     const [billsError, setBillsError] = useState<string | null>(null);
//     const [error, setError] = useState<string | null>(null);
//     const [loading, setLoading] = useState(false);
//     const [intent, setIntent] = useState<PayIntent | null>(null);
//     const [awaiting, setAwaiting] = useState<SaccoPayment | null>(null);
//     const [openPlan, setOpenPlan] = useState<string | null>(null);
//
//     const load = useCallback(async () => {
//         setLoading(true);
//         try {
//             const [res, owed]: any[] = await Promise.all([saccoApi.page(id), saccoApi.bills(id)]);
//             if (isOk(res)) {
//                 setPage(res.data.page);
//                 setError(null);
//             } else setError(errorOf(res, tx("Could not load the sacco.")));
//             if (isOk(owed)) {
//                 setBills(owed.data.result);
//                 setBillsError(null);
//             } else setBillsError(errorOf(owed, tx('Could not load your bills.')));
//         } finally {
//             setLoading(false);
//         }
//     }, [id]);
//     useEffect(() => {
//         void load();
//     }, [load]);
//     const pay = usePhonePay(id, () => void load());
//     // A payment prepared by "scheduled payments" waiting for the member's OTP.
//     useEffect(() => {
//         const p = page?.payments.find((x) => x.status === 'AWAITING_PIN');
//         if (p && !awaiting && !intent) setAwaiting(p);
//     }, [page, awaiting, intent]);
//
//     const act = async (fn: () => Promise<any>, fallback: string) => {
//         const res: any = await fn();
//         if (isOk(res)) void load();
//         else alert(tx('Not done'), errorOf(res, fallback));
//     };
//     // The card to finish the payment is at the top of the page; the member may have scrolled down.
//     const prepared = (p: SaccoPayment) => {
//         setIntent(null);
//         setAwaiting(p);
//         alert(tx('OTP sent'), tx('Enter it at the top of this page to finish the payment.'), undefined, 'success');
//     };
//     const owe = bills ? bills.amount_due : page?.due_now;
//
//     return (
//         <Screen onBack={onBack} title={page?.title ?? tx('Sacco')} subtitle={page?.pays_by_phone ? tx('Payments go straight into the sacco\'s own wallet') : page?.pays_to ? tx('Payments go to {pays_to}', { pays_to: page.pays_to }) : undefined} refreshing={loading && !!page} onRefresh={load}>
//             {error ? <Banner text={error} tone="danger" /> : null}
//             {!page ? <Loading /> : null}
//             {page ? (
//                 <>
//                     <Hero eyebrow={tx('Due now')} title={money(owe)} subtitle={tx('{total_paid} paid to {title} so far', { total_paid: money(page.total_paid), title: page.title })}>
//                         <View className="flex-row flex-wrap" style={{ gap: 8 }}>
//                             <HeroAction label={tx('Other payment')} icon="add-circle-outline" onPress={() => setIntent({ title: tx('Other payment') })} />
//                             <HeroAction label={tx('My wallet')} icon="wallet-outline" onPress={() => router.push('/myWallet' as any)} />
//                         </View>
//                         {Number(bills?.paid_ahead) > 0 ? <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 12 }}>{tx('{amount} paid ahead', { amount: money(bills?.paid_ahead) })}</Text> : null}
//                     </Hero>
//
//                     {pay.payment && !pay.inBills ? <PhoneCard pay={pay} payment={pay.payment} /> : null}
//                     {awaiting ? <PinCard payment={awaiting} onDone={() => { setAwaiting(null); void load(); }} /> : null}
//
//                     {billsError ? <Banner text={billsError} tone="danger" /> : null}
//                     {bills ? <MemberBills sacco={page} data={bills} pay={pay} onPay={setIntent} onPrepared={prepared} /> : null}
//
//                     <Section title={tx('Plans')} hint={tx('Tap a plan for its schedule, rotation and settings.')}>
//                         {page.plans.length === 0 ? <Empty icon="layers-outline" title={tx('No plans yet')} text={tx('The sacco hasn\'t set up contribution plans on WaziPOS.')} /> : null}
//                         {page.plans.map((p) => (
//                             <PlanCard
//                                 key={p.id}
//                                 plan={p}
//                                 expanded={openPlan === p.id}
//                                 onToggle={() => setOpenPlan(openPlan === p.id ? null : p.id)}
//                                 byPhone={!!page.pays_by_phone}
//                                 onPay={setIntent}
//                                 onJoin={() => act(() => saccoApi.joinPlan(id, p.id), tx("Could not join the plan."))}
//                                 onLeave={() => act(() => saccoApi.leavePlan(id, p.id), tx("Could not leave the plan."))}
//                                 onRemind={(every, amount) => act(() => saccoApi.setReminder(id, p.id, every, amount), tx("Could not save the reminder."))}
//                             />
//                         ))}
//                     </Section>
//
//                     {/* Welfare collections raised by the officials. What is owed is also under Bills to pay. */}
//                     <MemberWelfare sacco={id} refreshed={page} onPay={(c) => setIntent({ title: c.title, item: { welfare_case: c.id }, owed: Number(c.my_owed ?? 0) })} />
//
//                     <Section title={tx('My payments')}>
//                         {page.payments.length === 0 ? (
//                             <Empty icon="receipt-outline" title={tx('No payments yet')} />
//                         ) : (
//                             <Card padded={false}>
//                                 {page.payments.map((c, i) => (
//                                     <PaymentRow key={c.id} payment={c} first={i === 0} />
//                                 ))}
//                             </Card>
//                         )}
//                     </Section>
//                 </>
//             ) : null}
//
//             <PaySheet
//                 sacco={page}
//                 intent={intent}
//                 pay={pay}
//                 onClose={() => setIntent(null)}
//                 onSent={() => {
//                     setIntent(null);
//                     alert(tx('Check your phone'), tx('Enter your mobile-money PIN on your phone. This page updates when the payment arrives.'), undefined, 'success');
//                 }}
//                 onPrepared={prepared}
//             />
//         </Screen>
//     );
// }
// END REPLACED

const SECTION: Record<SaccoSection, { label: string; icon: IconName }> = {
    OVERVIEW: { label: 'Overview', icon: 'home-outline' },
    BILLS: { label: 'Bills', icon: 'receipt-outline' },
    SAVINGS: { label: 'Savings', icon: 'wallet-outline' },
    LOANS: { label: 'Loans', icon: 'cash-outline' },
    VEHICLES: { label: 'My vehicles', icon: 'bus-outline' },
    STATEMENT: { label: 'Statement', icon: 'document-text-outline' },
    NOTICES: { label: 'Notices', icon: 'notifications-outline' },
};

/** One sacco, for anyone in it. `home` says who they are there and which tabs to show; bills and plans are the members'. */
function SaccoDetail({ id, onBack }: { id: string; onBack?: () => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const router = useRouter();
    const [home, setHome] = useState<MemberSacco | null>(null);
    const [page, setPage] = useState<SaccoPage | null>(null);
    const [bills, setBills] = useState<MyBills | null>(null);
    const [billsError, setBillsError] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [intent, setIntent] = useState<PayIntent | null>(null);
    const [due, setDue] = useState<MyDue | null>(null);
    const [awaiting, setAwaiting] = useState<SaccoPayment | null>(null);
    const [openPlan, setOpenPlan] = useState<string | null>(null);
    const [section, setSection] = useState<SaccoSection>('OVERVIEW');

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const mine: any = await saccoApi.memberSacco(id).catch(() => null);
            if (!isOk(mine)) return setError(errorOf(mine, tx('Could not load the sacco.')));
            setHome(mine.data.page);
            setError(null);
            if (!mine.data.page.is_member) return;
            const [res, owed]: any[] = await Promise.all([saccoApi.page(id).catch(() => null), saccoApi.bills(id).catch(() => null)]);
            if (isOk(res)) setPage(res.data.page);
            else setError(errorOf(res, tx('Could not load the sacco.')));
            if (isOk(owed)) {
                setBills(owed.data.result);
                setBillsError(null);
            } else setBillsError(errorOf(owed, tx('Could not load your bills.')));
        } finally {
            setLoading(false);
        }
    }, [id]);
    useEffect(() => {
        void load();
    }, [load]);
    const pay = usePhonePay(id, () => void load());
    // A payment prepared by "scheduled payments" waiting for the member's OTP.
    useEffect(() => {
        const p = page?.payments.find((x) => x.status === 'AWAITING_PIN');
        if (p && !awaiting && !intent) setAwaiting(p);
    }, [page, awaiting, intent]);

    const act = async (fn: () => Promise<any>, fallback: string) => {
        const res: any = await fn();
        if (isOk(res)) void load();
        else alert(tx('Not done'), errorOf(res, fallback));
    };
    // The card to finish the payment is at the top of the page; the member may have scrolled down.
    const prepared = (p: SaccoPayment) => {
        setIntent(null);
        setAwaiting(p);
        alert(tx('OTP sent'), tx('Enter it at the top of this page to finish the payment.'), undefined, 'success');
    };
    const owe = Number((bills ? bills.amount_due : page?.due_now) ?? 0);
    const dues = Number(home?.dues_due ?? 0);
    const notPaid = (page?.payments ?? []).filter((p) => p.status !== 'SUCCESS');
    // Members wait for their bills before a total shows, so it never flashes a smaller one.
    const ready = !!home && (!home.is_member || !!page);
    const paysTo = page?.pays_by_phone ? tx('Payments go straight into the sacco\'s own wallet') : page?.pays_to ? tx('Payments go to {pays_to}', { pays_to: page.pays_to }) : undefined;

    return (
        <Screen onBack={onBack} title={home?.title ?? tx('Sacco')} subtitle={paysTo} refreshing={loading && ready} onRefresh={load} maxWidth={960}>
            {error ? <Banner text={error} tone="danger" action={{ label: tx('Try again'), onPress: load }} /> : null}
            {!ready && !error ? <Loading /> : null}
            {home && ready ? (
                <>
                    <Tabs<SaccoSection>
                        value={section}
                        onChange={setSection}
                        options={home.sections.map((s) => ({
                            value: s,
                            icon: s === 'VEHICLES' && home.bikes_only ? 'bicycle-outline' : SECTION[s].icon,
                            label: s === 'VEHICLES' && home.bikes_only ? tx('My bike') : tx(SECTION[s].label),
                            badge: s === 'BILLS' ? bills?.count || undefined : s === 'VEHICLES' ? home.dues.length || undefined : s === 'LOANS' ? (home.loans_waiting?.votes ?? 0) + (home.loans_waiting?.guarantees ?? 0) || undefined : undefined,
                        }))}
                    />

                    {/* A payment under way stays at the top, whichever tab is open. */}
                    {pay.payment && !pay.inBills ? <PhoneCard pay={pay} payment={pay.payment} /> : null}
                    {awaiting ? <PinCard payment={awaiting} onDone={() => { setAwaiting(null); void load(); }} /> : null}

                    {section === 'OVERVIEW' ? (
                        <>
                            <Hero
                                eyebrow={tx('Due now')}
                                title={money(owe + dues)}
                                subtitle={owe && dues ? tx('{bills} in bills and {dues} in vehicle dues', { bills: money(owe), dues: money(dues) }) : owe + dues > 0 ? undefined : tx('You\'re up to date. 🎉')}
                            >
                                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                                    {owe > 0 ? <HeroAction label={tx('See bills')} icon="receipt-outline" onPress={() => setSection('BILLS')} /> : null}
                                    {page ? <HeroAction label={tx('Other payment')} icon="add-circle-outline" onPress={() => setIntent({ title: tx('Other payment') })} /> : null}
                                    <HeroAction label={tx('My wallet')} icon="wallet-outline" onPress={() => router.push('/myWallet' as any)} />
                                </View>
                                {Number(bills?.paid_ahead) > 0 ? <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 13 }}>{tx('{amount} paid ahead', { amount: money(bills?.paid_ahead) })}</Text> : null}
                            </Hero>
                            <Overview sacco={home} onGo={setSection} onDue={setDue} />
                        </>
                    ) : null}

                    {section === 'BILLS' && page ? (
                        <>
                            {billsError ? <Banner text={billsError} tone="danger" /> : null}
                            {bills ? <MemberBills sacco={page} data={bills} pay={pay} onPay={setIntent} onPrepared={prepared} /> : null}
                            <SheetButton label={tx('Other payment')} icon="add-circle-outline" variant="secondary" onPress={() => setIntent({ title: tx('Other payment') })} />
                            {/* Welfare collections raised by the officials. What is owed is also under Bills to pay. */}
                            <MemberWelfare sacco={id} refreshed={page} onPay={(c) => setIntent({ title: c.title, item: { welfare_case: c.id }, owed: Number(c.my_owed ?? 0) })} />
                            {notPaid.length ? (
                                <Section title={tx('Waiting or not paid')} hint={tx('Payments that arrived are in your statement.')}>
                                    <Card padded={false}>
                                        {notPaid.slice(0, 10).map((c, i) => (
                                            <PaymentRow key={c.id} payment={c} first={i === 0} />
                                        ))}
                                    </Card>
                                </Section>
                            ) : null}
                        </>
                    ) : null}

                    {section === 'SAVINGS' && page ? (
                        <Section title={tx('Savings and plans')} hint={tx('Tap a plan for its schedule, rotation and settings.')}>
                            {page.plans.length === 0 ? <Empty icon="layers-outline" title={tx('No plans yet')} text={tx('The sacco hasn\'t set up contribution plans on WaziPOS.')} /> : null}
                            {page.plans.map((p) => (
                                <PlanCard
                                    key={p.id}
                                    plan={p}
                                    expanded={openPlan === p.id}
                                    onToggle={() => setOpenPlan(openPlan === p.id ? null : p.id)}
                                    byPhone={!!page.pays_by_phone}
                                    onPay={setIntent}
                                    onJoin={() => act(() => saccoApi.joinPlan(id, p.id), tx("Could not join the plan."))}
                                    onLeave={() => act(() => saccoApi.leavePlan(id, p.id), tx("Could not leave the plan."))}
                                    onRemind={(every, amount) => act(() => saccoApi.setReminder(id, p.id, every, amount), tx("Could not save the reminder."))}
                                />
                            ))}
                        </Section>
                    ) : null}

                    {section === 'LOANS' ? (
                        <LoansTab
                            sacco={home}
                            refreshed={home}
                            onChanged={() => void load()}
                            onRepay={(l) => setIntent({ title: tx('Loan instalment'), item: { loan: l.id }, owed: Number(l.balance), amount: Math.ceil(Number(l.pay_now)), hint: tx('Pay the instalment, any part from KES {min}, or up to {left}.', { min: 10, left: money(l.balance) }) })}
                        />
                    ) : null}
                    {section === 'VEHICLES' ? <VehiclesTab sacco={home} onDue={setDue} refreshed={home} /> : null}
                    {section === 'STATEMENT' ? <StatementTab sacco={home} refreshed={home} /> : null}
                    {section === 'NOTICES' ? <NoticesTab sacco={id} sections={home.sections} onGo={setSection} refreshed={home} /> : null}
                </>
            ) : null}

            <DuePayer due={due} onClose={() => setDue(null)} onPaid={() => void load()} />
            <PaySheet
                sacco={page}
                intent={intent}
                pay={pay}
                onClose={() => setIntent(null)}
                onSent={() => {
                    setIntent(null);
                    alert(tx('Check your phone'), tx('Enter your mobile-money PIN on your phone. This page updates when the payment arrives.'), undefined, 'success');
                }}
                onPrepared={prepared}
            />
        </Screen>
    );
}

function PlanCard({
    plan,
    expanded,
    onToggle,
    byPhone,
    onPay,
    onJoin,
    onLeave,
    onRemind,
}: {
    plan: MyPlan;
    byPhone: boolean;
    expanded: boolean;
    onToggle: () => void;
    onPay: (i: PayIntent) => void;
    onJoin: () => void;
    onLeave: () => void;
    onRemind: (every: Reminder, amount?: number) => void;
}) {
    const t = useListTokens();
    const { theme } = t;
    const meta = KIND_META[plan.kind];
    const c = plan.current_cycle;
    const due = c ? Number(c.my_due) : 0;
    const per = c ? Number(c.my_amount ?? c.amount_per_member) : 0;
    const scheduled = plan.frequency !== 'FLEXIBLE';
    const payCycle = (cycle: number, owed: number) => onPay({ title: tx('{title} · cycle {cycle}', { title: plan.title, cycle }), item: { plan: plan.id, cycle }, owed, hint: tx('Pay all of it, or any part from KES {min}.', { min: 10 }) });
    return (
        <Card>
            <Pressable onPress={onToggle} className="flex-row items-center" style={{ gap: 12 }}>
                <View className="w-11 h-11 rounded-2xl items-center justify-center" style={{ backgroundColor: `${meta.color}18` }}>
                    <Ionicons name={meta.icon as IconName} size={20} color={meta.color} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{plan.title}</Text>
                    <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {meta.label} · {scheduled ? `${money(plan.amount)} ${FREQUENCY_LABEL[plan.frequency].toLowerCase()}` : tx('any amount, any time')}
                        {plan.rotation_enabled ? tx(' · rotating') : ''}
                    </Text>
                </View>
                {!plan.enrolled ? <Pill label={tx('Not joined')} /> : due > 0 ? <Pill label={tx('Due {due}', { due: money(due) })} tone="warning" /> : scheduled ? <Pill label={tx('Paid')} tone="success" icon="checkmark" /> : null}
                <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={theme.textDark} />
            </Pressable>

            {plan.enrolled && c ? (
                <View style={{ gap: 6 }}>
                    <View className="flex-row justify-between gap-3">
                        <Text style={{ flexShrink: 1, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Cycle {number} · due {day}', { number: c.number, day: day(c.due_on) })}</Text>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>
                            {money(c.my_paid)} / {money(per)}
                        </Text>
                    </View>
                    <Progress value={per ? Number(c.my_paid) / per : 0} tone={due > 0 ? 'warning' : 'success'} />
                    {c.recipient ? (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {tx('This cycle\'s pot goes to')} <Text style={{ color: theme.text, fontFamily: theme.font.bold }}>{c.recipient.member.name}</Text>
                        </Text>
                    ) : null}
                </View>
            ) : null}

            <View className="flex-row" style={{ gap: 8 }}>
                {!plan.enrolled ? (
                    <SheetButton label={tx('Join this plan')} icon="add-outline" onPress={onJoin} grow />
                ) : scheduled && due > 0 ? (
                    <SheetButton label={tx('Pay {due}', { due: money(due) })} icon="wallet-outline" onPress={() => payCycle(c!.number, due)} grow />
                ) : (
                    <SheetButton label={scheduled ? tx('Pay extra') : tx('Pay')} icon="wallet-outline" variant={scheduled ? 'secondary' : 'primary'} onPress={() => onPay({ title: plan.title, item: { plan: plan.id, kind: 'IMPROMPTU' } })} grow />
                )}
            </View>

            {expanded && plan.enrolled ? (
                <View style={{ gap: 12, paddingTop: 4, borderTopWidth: 1, borderColor: t.divider }}>
                    <KV label={tx('Paid into this plan')} value={money(plan.total_paid)} strong />
                    {Number(plan.paid_ahead) > 0 ? <KV label={tx('Paid ahead')} value={money(plan.paid_ahead)} /> : null}
                    {(plan.ahead ?? []).map((a) => (
                        <KV key={a.cycle} label={tx('Due {day}', { day: day(a.due_on) })} value={Number(a.paid) < Number(a.amount) ? tx('{value} of {value2}', { value: money(a.paid), value2: money(a.amount) }) : money(a.paid)} />
                    ))}
                    {plan.ends_on ? <KV label={tx('Last due date')} value={day(plan.ends_on)} /> : null}
                    {plan.description ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{plan.description}</Text> : null}
                    {plan.arrears.length ? (
                        <View style={{ gap: 8 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Earlier cycles you still owe')}</Text>
                            {plan.arrears.map((a) => (
                                <View key={a.cycle} className="flex-row items-center" style={{ gap: 10 }}>
                                    <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                                        {tx('Cycle {cycle} · {day}', { cycle: a.cycle, day: day(a.due_on) })}
                                    </Text>
                                    <Text style={{ color: C.danger, fontFamily: theme.font.bold, fontSize: 13.5 }}>{money(a.owed)}</Text>
                                    <Pressable onPress={() => payCycle(a.cycle, Number(a.owed))} className="rounded-full px-3 py-1" style={{ backgroundColor: theme.primary }}>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{tx('Pay')}</Text>
                                    </Pressable>
                                </View>
                            ))}
                        </View>
                    ) : null}
                    {plan.rotation_enabled && plan.upcoming.length ? (
                        <View style={{ gap: 8 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Rotation ahead')}</Text>
                            {plan.upcoming.map((u) => (
                                <View key={u.number} className="flex-row items-center" style={{ gap: 10 }}>
                                    <View className="w-7 h-7 rounded-full items-center justify-center" style={{ backgroundColor: u.is_me ? theme.primary : t.chipBg }}>
                                        <Text style={{ color: u.is_me ? '#fff' : theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5 }}>{u.number}</Text>
                                    </View>
                                    <Text style={{ flex: 1, color: theme.text, fontFamily: u.is_me ? theme.font.bold : theme.font.medium, fontSize: 13.5 }}>
                                        {u.is_me ? tx('You') : u.recipient?.member.name ?? '—'}
                                    </Text>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{day(u.due_on)}</Text>
                                </View>
                            ))}
                        </View>
                    ) : null}
                    {scheduled ? <Reminders key={`${plan.enrollment?.reminder}${plan.enrollment?.reminder_amount}`} enrollment={plan.enrollment} byPhone={byPhone} onSave={onRemind} /> : null}
                    {!plan.is_mandatory ? <SheetButton label={tx('Leave this plan')} variant="ghost" icon="exit-outline" onPress={onLeave} /> : null}
                </View>
            ) : null}
        </Card>
    );
}

export function PaymentRow({ payment: c, first, showMember }: { payment: SaccoPayment; first?: boolean; showMember?: boolean }) {
    const { theme } = useListTokens();
    const meta = KIND_META[c.narrative] ?? (c.plan_kind ? KIND_META[c.plan_kind] : KIND_META.OTHER);
    const st = PAY_STATUS[c.status];
    const shares = c.shares ?? [];
    const what = shares.length > 1 ? shares.map((x) => `${x.title}${x.due_on ? `, ${day(x.due_on)}` : ''}: ${money(x.amount)}`).join(' · ') : `${c.narrative_label ?? meta.label}${c.plan_title ? ` · ${c.plan_title}${c.cycle ? ` cycle ${c.cycle}` : ''}` : c.purpose ? ` · ${c.purpose}` : ''}`;
    return (
        <Row
            first={first}
            icon={meta.icon as IconName}
            color={meta.color}
            title={showMember ? c.member_name : shares.length > 1 ? tx('{n} payments in one', { n: shares.length }) : what}
            subtitle={`${showMember || shares.length > 1 ? `${what} · ` : ''}${new Date(c.created).toLocaleString()}${c.reference ? ` · ${c.reference}` : ''}`}
            right={
                <View style={{ alignItems: 'flex-end', gap: 3 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{money(c.amount)}</Text>
                    {Number(c.fee) > 0 ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{tx('+ {fee} fee', { fee: money(c.fee) })}</Text> : null}
                    <Pill label={st.label} tone={st.tone} />
                </View>
            }
        />
    );
}

/* ------------------------------------------------------------------ paying */

function PinCard({ payment, onDone }: { payment: SaccoPayment; onDone: () => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [pin, setPin] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [sent, setSent] = useState(false);
    const poll = useRef<ReturnType<typeof setInterval> | null>(null);
    useEffect(() => () => void (poll.current && clearInterval(poll.current)), []);

    const follow = () => {
        let tries = 0;
        poll.current = setInterval(async () => {
            tries += 1;
            const res: any = await saccoApi.refresh(payment.id).catch(() => null);
            const now: SaccoPayment | undefined = res?.data?.contribution;
            if ((now && now.status !== 'PENDING') || tries >= 24) {
                if (poll.current) clearInterval(poll.current);
                if (now?.status === 'SUCCESS') alert(tx('Paid 🎉'), tx('{amount} reached {sacco_title}. A receipt is on its way.', { amount: money(now.amount), sacco_title: now.sacco_title }), undefined, 'success');
                else if (now?.status === 'FAILED') alert(tx('Not paid'), now.note || tx('The payment did not go through.'));
                onDone();
            }
        }, 5000);
    };

    const resend = async () => {
        setErr(null);
        const res: any = await saccoApi.resendOtp(payment.id).catch(() => null);
        if (isOk(res)) alert(tx('OTP sent'), tx('Check your phone for the new OTP.'), undefined, 'success');
        else setErr(errorOf(res, tx("A new OTP could not be sent.")));
    };

    const send = async () => {
        setErr(null);
        setBusy(true);
        try {
            const res: any = await saccoApi.authorize(payment.id, pin.trim());
            if (isOk(res)) {
                setSent(true);
                follow();
            } else setErr(errorOf(res, tx("The payment was not authorised.")));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Card style={{ borderColor: C.quiet }}>
            <View className="flex-row items-center" style={{ gap: 10 }}>
                <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: C.a(C.quiet, 0.12) }}>
                    <Ionicons name={sent ? 'hourglass-outline' : 'lock-closed-outline'} size={19} color={C.quiet} />
                </View>
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{sent ? tx('Sending your payment…') : tx('Approve with the OTP sent to your phone')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {money(payment.amount)} · {payment.plan_title ?? payment.purpose ?? tx('payment')}
                        {payment.auto_requested ? tx(' · prepared by scheduled payments') : ''}
                    </Text>
                </View>
            </View>
            {!sent ? (
                <>
                    <CustomTextField label="OTP" value={pin} onChangeText={setPin} keyboardType="number-pad" maxLength={8} hint={tx('Enter the OTP we sent to your phone by SMS')} />
                    {err ? <Banner text={err} tone="danger" /> : null}
                    <View className="flex-row" style={{ gap: 8 }}>
                        <SheetButton
                            label={tx('Cancel')}
                            variant="secondary"
                            grow
                            onPress={async () => {
                                await saccoApi.cancel(payment.id).catch(() => null);
                                onDone();
                            }}
                        />
                        <SheetButton label={tx('New OTP')} variant="secondary" grow onPress={resend} />
                        <SheetButton label={tx('Pay now')} icon="send-outline" grow loading={busy} loadingLabel={tx('Sending…')} disabled={!pin.trim()} onPress={send} />
                    </View>
                </>
            ) : (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('We\'ll confirm as soon as it lands. You can leave this screen.')}</Text>
            )}
        </Card>
    );
}

export { MiniStat };
