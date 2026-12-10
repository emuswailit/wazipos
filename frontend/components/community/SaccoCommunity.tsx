// components/community/SaccoCommunity.tsx
//
// Community → Saccos (every signed-in user, api/saccoCommunityApi.ts):
//   My saccos     every sacco you belong to (you can be in many) and what is due
//   Find a sacco  search listed saccos and ask to join
//   Requests      your requests to join
//   A sacco       its plans (shares, savings, welfare, subscription, loan repayment…)
//                 with this cycle's due, arrears, the rotation ahead, scheduled
//                 payments on / off; pay a plan or make another payment from your
//                 WaziPOS wallet straight to the sacco (approved with the OTP JamboPay SMSes you).

import { SearchBar } from '@/components/common/SearchBar';
import saccoApi, {
    errorOf,
    FREQUENCY_LABEL,
    isOk,
    KIND_META,
    type FoundSacco,
    type MyPlan,
    type PlanKind,
    type MySacco,
    type SaccoPage,
    type SaccoPayment,
} from '@/api/saccoCommunityApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, day, Empty, Hero, HeroAction, KV, Loading, money, Pill, Progress, Row, Screen, Section, Sheet, Tabs, type IconName } from '@/components/ui/mobileKit';
import { CharitiesHome, CharityScreen, MyGiving } from '@/components/community/Charities';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Switch, Text, View } from 'react-native';

type Tab = 'MINE' | 'FIND' | 'REQUESTS' | 'CHARITIES' | 'GIVING';

export const PAY_STATUS: Record<SaccoPayment['status'], { label: string; tone: 'warning' | 'info' | 'success' | 'danger' }> = {
    AWAITING_PIN: { label: 'Needs OTP', tone: 'warning' },
    PENDING: { label: 'Pending', tone: 'info' },
    SUCCESS: { label: 'Paid', tone: 'success' },
    FAILED: { label: 'Failed', tone: 'danger' },
};

export default function SaccoCommunity() {
    const params = useLocalSearchParams<{ sacco?: string; tab?: string; charity?: string }>();
    const [open, setOpen] = useState<string | null>(params.sacco ? String(params.sacco) : null);
    const [charity, setCharity] = useState<string | null>(params.charity ? String(params.charity) : null);
    const tabOf: Record<string, Tab> = { find: 'FIND', requests: 'REQUESTS', charities: 'CHARITIES', giving: 'GIVING' };
    const [tab, setTab] = useState<Tab>(tabOf[String(params.tab || '')] ?? 'MINE');
    useEffect(() => {
        const t = tabOf[String(params.tab || '')];
        if (t) setTab(t);
    }, [params.tab]); // eslint-disable-line react-hooks/exhaustive-deps

    if (open) return <SaccoDetail id={open} onBack={() => setOpen(null)} />;
    if (charity) return <CharityScreen id={charity} onBack={() => setCharity(null)} />;
    return (
        <Screen title="Community" subtitle="Your saccos and the charities you support, paid from your WaziPOS wallet.">
            <Tabs<Tab>
                value={tab}
                onChange={setTab}
                options={[
                    { value: 'MINE', label: 'My saccos', icon: 'people-outline' },
                    { value: 'FIND', label: 'Find a sacco', icon: 'search-outline' },
                    { value: 'REQUESTS', label: 'Requests', icon: 'mail-outline' },
                    { value: 'CHARITIES', label: 'Charities', icon: 'heart-outline' },
                    { value: 'GIVING', label: 'My giving', icon: 'gift-outline' },
                ]}
            />
            {tab === 'MINE' ? <MySaccos onOpen={setOpen} onFind={() => setTab('FIND')} /> : null}
            {tab === 'FIND' ? <FindSaccos onOpen={setOpen} /> : null}
            {tab === 'REQUESTS' ? <MyRequests /> : null}
            {tab === 'CHARITIES' ? <CharitiesHome onOpen={setCharity} /> : null}
            {tab === 'GIVING' ? <MyGiving /> : null}
        </Screen>
    );
}

/* ------------------------------------------------------------------ my saccos */

function MySaccos({ onOpen, onFind }: { onOpen: (id: string) => void; onFind: () => void }) {
    const { theme } = useListTokens();
    const [list, setList] = useState<MySacco[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        const res: any = await saccoApi.mySaccos().catch(() => null);
        if (isOk(res)) {
            setList(res.data.result ?? []);
            setError(null);
        } else setError(errorOf(res, 'Could not load your saccos.'));
    }, []);
    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    if (error) return <Banner text={error} tone="danger" action={{ label: 'Try again', onPress: load }} />;
    if (!list) return <Loading />;
    if (!list.length)
        return (
            <Empty
                icon="people-circle-outline"
                title="You're not in a sacco yet"
                text="Find your sacco and ask to join, or ask its officials to add you with your phone number."
                action={<SheetButton label="Find a sacco" icon="search-outline" onPress={onFind} />}
            />
        );

    const due = list.reduce((s, x) => s + Number(x.due_now), 0);
    const paid = list.reduce((s, x) => s + Number(x.total_paid), 0);
    return (
        <>
            <Hero eyebrow="Due across your saccos" title={money(due)} subtitle={due > 0 ? 'Pay from your wallet before the due dates.' : "You're up to date. 🎉"}>
                <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 12 }}>
                    {list.length} sacco{list.length === 1 ? '' : 's'} · {money(paid)} paid in total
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
                            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                                Member since {day(s.member_since)} · {s.plans_count} plan{s.plans_count === 1 ? '' : 's'}
                            </Text>
                        </View>
                        {s.is_admin ? <Pill label="Official" tone="brand" /> : null}
                        <Ionicons name="chevron-forward" size={16} color={theme.textDark} />
                    </View>
                    <View className="flex-row" style={{ gap: 10 }}>
                        <MiniStat label="Due now" value={Number(s.due_now) > 0 ? money(s.due_now) : 'Nothing'} tone={Number(s.due_now) > 0 ? '#f59e0b' : '#10b981'} />
                        <MiniStat label="Next due" value={s.next_due_on ? day(s.next_due_on) : '—'} />
                        <MiniStat label="Paid" value={money(s.total_paid, { compact: true })} />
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
            <Text style={{ color: t.theme.textDark, fontFamily: t.theme.font.medium, fontSize: 10.5 }}>{label}</Text>
            <Text numberOfLines={1} style={{ color: tone ?? t.theme.text, fontFamily: t.theme.font.bold, fontSize: 13 }}>{value}</Text>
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
                alert('Request sent', `${asking.title} will review your request. We'll let you know.`, undefined, 'success');
                setAsking(null);
                setNote('');
                void search(q);
            } else alert('Not sent', errorOf(res, 'Could not send your request.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <SearchBar value={q} onChangeText={setQ} placeholder="Search saccos by name or town" grow={false} />
            {!list ? <Loading /> : null}
            {list && !list.length ? <Empty icon="search-outline" title="No saccos found" text="Try another name, or ask your sacco to join WaziPOS." /> : null}
            {list && list.length ? (
                <Card padded={false}>
                    {list.map((s, i) => (
                        <Row
                            key={s.id}
                            first={i === 0}
                            icon="business-outline"
                            title={s.title}
                            subtitle={[s.town, s.about].filter(Boolean).join(' · ') || 'Sacco'}
                            onPress={s.is_member ? () => onOpen(s.id) : undefined}
                            right={
                                s.is_member ? (
                                    <Pill label="Member" tone="success" />
                                ) : s.request_pending ? (
                                    <Pill label="Requested" tone="warning" />
                                ) : s.accepts_join_requests ? (
                                    <Pressable onPress={() => setAsking(s)} className="rounded-full px-3 py-1.5" style={{ backgroundColor: theme.primary }}>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 12 }}>Join</Text>
                                    </Pressable>
                                ) : (
                                    <Pill label="By invite" />
                                )
                            }
                        />
                    ))}
                </Card>
            ) : null}
            <Sheet
                visible={!!asking}
                onClose={() => setAsking(null)}
                title={`Join ${asking?.title ?? ''}`}
                subtitle="The sacco's officials approve new members."
                footer={<SheetButton label="Send request" icon="send-outline" loading={busy} loadingLabel="Sending…" onPress={send} />}
            >
                <CustomTextField label="Message (optional)" value={note} onChangeText={setNote} multiline placeholder="e.g. Your member number, who referred you" />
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
    if (!list.length) return <Empty icon="mail-outline" title="No requests" text="Requests you send to join a sacco appear here." />;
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
                                    else alert('Not withdrawn', errorOf(res, 'Try again.'));
                                }}
                                hitSlop={6}
                            >
                                <Pill label="Withdraw" tone="warning" icon="close" />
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

type PayIntent = { plan: MyPlan | null; mode: 'SCHEDULED' | 'IMPROMPTU'; cycle?: number; owed?: number };

function SaccoDetail({ id, onBack }: { id: string; onBack: () => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const router = useRouter();
    const [page, setPage] = useState<SaccoPage | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [intent, setIntent] = useState<PayIntent | null>(null);
    const [awaiting, setAwaiting] = useState<SaccoPayment | null>(null);
    const [openPlan, setOpenPlan] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await saccoApi.page(id);
            if (isOk(res)) {
                setPage(res.data.page);
                setError(null);
            } else setError(errorOf(res, 'Could not load the sacco.'));
        } finally {
            setLoading(false);
        }
    }, [id]);
    useEffect(() => {
        void load();
    }, [load]);
    // A payment prepared by "scheduled payments" waiting for the member's OTP.
    useEffect(() => {
        const p = page?.payments.find((x) => x.status === 'AWAITING_PIN');
        if (p && !awaiting && !intent) setAwaiting(p);
    }, [page, awaiting, intent]);

    const act = async (fn: () => Promise<any>, fallback: string) => {
        const res: any = await fn();
        if (isOk(res)) void load();
        else alert('Not done', errorOf(res, fallback));
    };

    return (
        <Screen onBack={onBack} title={page?.title ?? 'Sacco'} subtitle={page?.pays_to ? `Payments go to ${page.pays_to}` : undefined} refreshing={loading && !!page} onRefresh={load}>
            {error ? <Banner text={error} tone="danger" /> : null}
            {!page ? <Loading /> : null}
            {page ? (
                <>
                    <Hero eyebrow="Due now" title={money(page.due_now)} subtitle={`${money(page.total_paid)} paid to ${page.title} so far`}>
                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            <HeroAction label="Other payment" icon="add-circle-outline" onPress={() => setIntent({ plan: null, mode: 'IMPROMPTU' })} />
                            <HeroAction label="My wallet" icon="wallet-outline" onPress={() => router.push('/myWallet' as any)} />
                        </View>
                    </Hero>

                    {awaiting ? <PinCard payment={awaiting} onDone={() => { setAwaiting(null); void load(); }} /> : null}

                    <Section title="Plans" hint="Tap a plan for its schedule, rotation and settings.">
                        {page.plans.length === 0 ? <Empty icon="layers-outline" title="No plans yet" text="The sacco hasn't set up contribution plans on WaziPOS." /> : null}
                        {page.plans.map((p) => (
                            <PlanCard
                                key={p.id}
                                plan={p}
                                expanded={openPlan === p.id}
                                onToggle={() => setOpenPlan(openPlan === p.id ? null : p.id)}
                                onPay={(mode, cycle, owed) => setIntent({ plan: p, mode, cycle, owed })}
                                onJoin={() => act(() => saccoApi.joinPlan(id, p.id), 'Could not join the plan.')}
                                onLeave={() => act(() => saccoApi.leavePlan(id, p.id), 'Could not leave the plan.')}
                                onAuto={(on) => act(() => saccoApi.setAutoRequest(id, p.id, on), 'Could not change scheduled payments.')}
                            />
                        ))}
                    </Section>

                    <Section title="My payments">
                        {page.payments.length === 0 ? (
                            <Empty icon="receipt-outline" title="No payments yet" />
                        ) : (
                            <Card padded={false}>
                                {page.payments.map((c, i) => (
                                    <PaymentRow key={c.id} payment={c} first={i === 0} />
                                ))}
                            </Card>
                        )}
                    </Section>
                </>
            ) : null}

            <PaySheet
                sacco={page}
                intent={intent}
                onClose={() => setIntent(null)}
                onPrepared={(p) => {
                    setIntent(null);
                    setAwaiting(p);
                }}
            />
        </Screen>
    );
}

function PlanCard({
    plan,
    expanded,
    onToggle,
    onPay,
    onJoin,
    onLeave,
    onAuto,
}: {
    plan: MyPlan;
    expanded: boolean;
    onToggle: () => void;
    onPay: (mode: 'SCHEDULED' | 'IMPROMPTU', cycle?: number, owed?: number) => void;
    onJoin: () => void;
    onLeave: () => void;
    onAuto: (on: boolean) => void;
}) {
    const t = useListTokens();
    const { theme } = t;
    const meta = KIND_META[plan.kind];
    const c = plan.current_cycle;
    const due = c ? Number(c.my_due) : 0;
    const per = c ? Number(c.amount_per_member) : 0;
    const scheduled = plan.frequency !== 'FLEXIBLE';
    return (
        <Card>
            <Pressable onPress={onToggle} className="flex-row items-center" style={{ gap: 12 }}>
                <View className="w-11 h-11 rounded-2xl items-center justify-center" style={{ backgroundColor: `${meta.color}18` }}>
                    <Ionicons name={meta.icon as IconName} size={20} color={meta.color} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{plan.title}</Text>
                    <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                        {meta.label} · {scheduled ? `${money(plan.amount)} ${FREQUENCY_LABEL[plan.frequency].toLowerCase()}` : 'any amount, any time'}
                        {plan.rotation_enabled ? ' · rotating' : ''}
                    </Text>
                </View>
                {!plan.enrolled ? <Pill label="Not joined" /> : due > 0 ? <Pill label={`Due ${money(due)}`} tone="warning" /> : scheduled ? <Pill label="Paid" tone="success" icon="checkmark" /> : null}
                <Ionicons name={expanded ? 'chevron-up' : 'chevron-down'} size={16} color={theme.textDark} />
            </Pressable>

            {plan.enrolled && c ? (
                <View style={{ gap: 6 }}>
                    <View className="flex-row justify-between">
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>Cycle {c.number} · due {day(c.due_on)}</Text>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 11.5 }}>
                            {money(c.my_paid)} / {money(per)}
                        </Text>
                    </View>
                    <Progress value={per ? Number(c.my_paid) / per : 0} tone={due > 0 ? 'warning' : 'success'} />
                    {c.recipient ? (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>
                            This cycle's pot goes to <Text style={{ color: theme.text, fontFamily: theme.font.bold }}>{c.recipient.member.name}</Text>
                        </Text>
                    ) : null}
                </View>
            ) : null}

            <View className="flex-row" style={{ gap: 8 }}>
                {!plan.enrolled ? (
                    <SheetButton label="Join this plan" icon="add-outline" onPress={onJoin} grow />
                ) : scheduled && due > 0 ? (
                    <SheetButton label={`Pay ${money(due)}`} icon="wallet-outline" onPress={() => onPay('SCHEDULED', c?.number, due)} grow />
                ) : (
                    <SheetButton label={scheduled ? 'Pay extra' : 'Pay'} icon="wallet-outline" variant={scheduled ? 'secondary' : 'primary'} onPress={() => onPay('IMPROMPTU')} grow />
                )}
            </View>

            {expanded && plan.enrolled ? (
                <View style={{ gap: 12, paddingTop: 4, borderTopWidth: 1, borderColor: t.divider }}>
                    <KV label="Paid into this plan" value={money(plan.total_paid)} strong />
                    {plan.description ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{plan.description}</Text> : null}
                    {plan.arrears.length ? (
                        <View style={{ gap: 8 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>Earlier cycles you still owe</Text>
                            {plan.arrears.map((a) => (
                                <View key={a.cycle} className="flex-row items-center" style={{ gap: 10 }}>
                                    <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                                        Cycle {a.cycle} · {day(a.due_on)}
                                    </Text>
                                    <Text style={{ color: '#f43f5e', fontFamily: theme.font.bold, fontSize: 12.5 }}>{money(a.owed)}</Text>
                                    <Pressable onPress={() => onPay('SCHEDULED', a.cycle, Number(a.owed))} className="rounded-full px-3 py-1" style={{ backgroundColor: theme.primary }}>
                                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 11.5 }}>Pay</Text>
                                    </Pressable>
                                </View>
                            ))}
                        </View>
                    ) : null}
                    {plan.rotation_enabled && plan.upcoming.length ? (
                        <View style={{ gap: 8 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>Rotation ahead</Text>
                            {plan.upcoming.map((u) => (
                                <View key={u.number} className="flex-row items-center" style={{ gap: 10 }}>
                                    <View className="w-7 h-7 rounded-full items-center justify-center" style={{ backgroundColor: u.is_me ? theme.primary : t.chipBg }}>
                                        <Text style={{ color: u.is_me ? '#fff' : theme.textDark, fontFamily: theme.font.bold, fontSize: 11 }}>{u.number}</Text>
                                    </View>
                                    <Text style={{ flex: 1, color: theme.text, fontFamily: u.is_me ? theme.font.bold : theme.font.medium, fontSize: 12.5 }}>
                                        {u.is_me ? 'You' : u.recipient?.member.name ?? '—'}
                                    </Text>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{day(u.due_on)}</Text>
                                </View>
                            ))}
                        </View>
                    ) : null}
                    {scheduled ? (
                        <View className="flex-row items-center" style={{ gap: 12 }}>
                            <View style={{ flex: 1 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>Scheduled payments</Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5, lineHeight: 16 }}>
                                    On each due date we prepare it from your wallet and text you to approve it with an OTP.
                                </Text>
                            </View>
                            <Switch value={!!plan.enrollment?.auto_request} onValueChange={onAuto} trackColor={{ true: theme.primary, false: undefined }} />
                        </View>
                    ) : null}
                    {!plan.is_mandatory ? <SheetButton label="Leave this plan" variant="ghost" icon="exit-outline" onPress={onLeave} /> : null}
                </View>
            ) : null}
        </Card>
    );
}

export function PaymentRow({ payment: c, first, showMember }: { payment: SaccoPayment; first?: boolean; showMember?: boolean }) {
    const { theme } = useListTokens();
    const meta = KIND_META[c.narrative] ?? (c.plan_kind ? KIND_META[c.plan_kind] : KIND_META.OTHER);
    const st = PAY_STATUS[c.status];
    const what = `${c.narrative_label ?? meta.label}${c.plan_title ? ` · ${c.plan_title}${c.cycle ? ` cycle ${c.cycle}` : ''}` : c.purpose ? ` · ${c.purpose}` : ''}`;
    return (
        <Row
            first={first}
            icon={meta.icon as IconName}
            color={meta.color}
            title={showMember ? c.member_name : what}
            subtitle={`${showMember ? `${what} · ` : ''}${new Date(c.created).toLocaleString()}${c.reference ? ` · ${c.reference}` : ''}`}
            right={
                <View style={{ alignItems: 'flex-end', gap: 3 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{money(c.amount)}</Text>
                    <Pill label={st.label} tone={st.tone} />
                </View>
            }
        />
    );
}

/* ------------------------------------------------------------------ paying */

function PaySheet({ sacco, intent, onClose, onPrepared }: { sacco: SaccoPage | null; intent: PayIntent | null; onClose: () => void; onPrepared: (p: SaccoPayment) => void }) {
    const { theme } = useListTokens();
    const router = useRouter();
    const [amount, setAmount] = useState('');
    const [purpose, setPurpose] = useState('');
    const [planId, setPlanId] = useState<string>('');
    const [narrative, setNarrative] = useState<PlanKind | ''>('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        setAmount(intent?.owed ? String(intent.owed) : '');
        setPurpose('');
        setPlanId(intent?.plan?.id ?? '');
        setNarrative('');
        setErr(null);
    }, [intent]);

    if (!sacco) return null;
    const general = intent?.mode === 'IMPROMPTU' && !intent.plan;
    const title = intent?.plan ? intent.plan.title : 'Other payment';

    const submit = async () => {
        if (!intent) return;
        setErr(null);
        setBusy(true);
        try {
            const n = Number(amount);
            const res: any =
                intent.mode === 'SCHEDULED' && intent.plan
                    ? await saccoApi.payScheduled(sacco.id, intent.plan.id, intent.cycle, n && n !== intent.owed ? n : undefined)
                    : await saccoApi.payImpromptu(sacco.id, n, planId || undefined, purpose.trim() || undefined, planId ? undefined : narrative || undefined);
            if (isOk(res)) onPrepared(res.data.contribution);
            else setErr(errorOf(res, 'The payment could not be prepared.'));
        } finally {
            setBusy(false);
        }
    };

    const quick = general ? [] : intent?.owed ? [intent.owed] : [];
    return (
        <Sheet
            visible={!!intent}
            onClose={onClose}
            title={`Pay ${sacco.title}`}
            subtitle={intent?.mode === 'SCHEDULED' && intent.cycle ? `${title} · cycle ${intent.cycle}` : title}
            footer={
                <SheetButton
                    label="Continue"
                    icon="arrow-forward"
                    loading={busy}
                    loadingLabel="Preparing…"
                    disabled={!Number(amount) || (general && !planId && (!narrative || (narrative === 'OTHER' && !purpose.trim())))}
                    onPress={submit}
                />
            }
        >
            <CustomTextField label="Amount (KES)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="e.g. 1000" />
            {quick.length ? (
                <View className="flex-row" style={{ gap: 8 }}>
                    {quick.map((q) => (
                        <Pressable key={q} onPress={() => setAmount(String(q))} className="rounded-full px-3 py-1.5" style={{ backgroundColor: `${theme.primary}14` }}>
                            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 12 }}>All due · {money(q)}</Text>
                        </Pressable>
                    ))}
                </View>
            ) : null}
            {general ? (
                <>
                    <ChoiceChips<string>
                        label="Into a plan (optional)"
                        options={[{ value: '', label: 'No plan' }, ...sacco.plans.filter((p) => p.enrolled).map((p) => ({ value: p.id, label: p.title }))]}
                        value={planId}
                        onChange={setPlanId}
                    />
                    {!planId ? (
                        <ChoiceChips<PlanKind>
                            label="Payment for"
                            required
                            options={(Object.keys(KIND_META) as PlanKind[]).map((k) => ({ value: k, label: KIND_META[k].label, icon: KIND_META[k].icon as any, color: KIND_META[k].color }))}
                            value={narrative || null}
                            onChange={setNarrative}
                        />
                    ) : null}
                    <CustomTextField
                        label={narrative === 'OTHER' && !planId ? "What it's for (required)" : 'Note (optional)'}
                        value={purpose}
                        onChangeText={setPurpose}
                        placeholder={narrative === 'LOAN_REPAYMENT' ? 'Loan number' : 'e.g. Fine, event contribution'}
                    />
                </>
            ) : intent?.mode === 'IMPROMPTU' ? (
                <CustomTextField label="Note (optional)" value={purpose} onChangeText={setPurpose} placeholder="e.g. Extra savings" />
            ) : null}
            <Banner text={`Paid from your WaziPOS wallet straight to ${sacco.pays_to ?? 'the sacco'}. You'll approve it with the OTP we send to your phone.`} tone="info" />
            {err ? <Banner text={err} tone="danger" action={/wallet/i.test(err) ? { label: 'Open My Wallet', onPress: () => router.push('/myWallet' as any) } : undefined} /> : null}
        </Sheet>
    );
}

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
                if (now?.status === 'SUCCESS') alert('Paid 🎉', `${money(now.amount)} reached ${now.sacco_title}. A receipt is on its way.`, undefined, 'success');
                else if (now?.status === 'FAILED') alert('Not paid', now.note || 'The payment did not go through.');
                onDone();
            }
        }, 5000);
    };

    const resend = async () => {
        setErr(null);
        const res: any = await saccoApi.resendOtp(payment.id).catch(() => null);
        if (isOk(res)) alert('OTP sent', 'Check your phone for the new OTP.', undefined, 'success');
        else setErr(errorOf(res, 'A new OTP could not be sent.'));
    };

    const send = async () => {
        setErr(null);
        setBusy(true);
        try {
            const res: any = await saccoApi.authorize(payment.id, pin.trim());
            if (isOk(res)) {
                setSent(true);
                follow();
            } else setErr(errorOf(res, 'The payment was not authorised.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Card style={{ borderColor: '#f59e0b' }}>
            <View className="flex-row items-center" style={{ gap: 10 }}>
                <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: '#f59e0b1f' }}>
                    <Ionicons name={sent ? 'hourglass-outline' : 'lock-closed-outline'} size={19} color="#f59e0b" />
                </View>
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{sent ? 'Sending your payment…' : 'Approve with the OTP sent to your phone'}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                        {money(payment.amount)} · {payment.plan_title ?? payment.purpose ?? 'payment'}
                        {payment.auto_requested ? ' · prepared by scheduled payments' : ''}
                    </Text>
                </View>
            </View>
            {!sent ? (
                <>
                    <CustomTextField label="OTP" value={pin} onChangeText={setPin} keyboardType="number-pad" maxLength={8} hint="Enter the OTP we sent to your phone by SMS" />
                    {err ? <Banner text={err} tone="danger" /> : null}
                    <View className="flex-row" style={{ gap: 8 }}>
                        <SheetButton
                            label="Cancel"
                            variant="secondary"
                            grow
                            onPress={async () => {
                                await saccoApi.cancel(payment.id).catch(() => null);
                                onDone();
                            }}
                        />
                        <SheetButton label="New OTP" variant="secondary" grow onPress={resend} />
                        <SheetButton label="Pay now" icon="send-outline" grow loading={busy} loadingLabel="Sending…" disabled={!pin.trim()} onPress={send} />
                    </View>
                </>
            ) : (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>We'll confirm as soon as it lands. You can leave this screen.</Text>
            )}
        </Card>
    );
}

export { MiniStat };
