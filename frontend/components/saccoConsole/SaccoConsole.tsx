// components/saccoConsole/SaccoConsole.tsx
//
// Sacco console (owner, SaccoSuperAdmin, sacco officers) — api/saccoCommunityApi.ts:
//   Overview   money collected (this month, all time, by kind), plans' current cycles
//   Members    search, add by phone, statement, deactivate / re-activate
//   Requests   people who asked to join: approve / decline
//   Plans      create / edit plans (kind, frequency, amount, first due date,
//              mandatory, rotation); a plan: who paid this cycle, rotation order
//              (move up / down), cycles and recording the pot paid to the recipient
//   Bills      one-off bills for chosen members, and who has paid (SaccoBillsConsole.tsx)
//   Money      the sacco's own wallet: balance, funds, payouts, refunds, handover (SaccoMoney.tsx)
//   Payments   every member payment (scheduled and impromptu)
//   Welfare    welfare collections (bereavement, illness…): raise, who paid, close (SaccoWelfare.tsx)
//   Loans      every loan, paying it, loan types and the scoring rules (SaccoLoansConsole.tsx)
//   Committees who sits on each; the administrator adds and removes them (SaccoCommittees.tsx)
//   Officers   administrator, chair, vice chair, treasurer, secretary, officer
//   Settings   listing in Find a sacco, join requests, about, registration number

import { C } from '@/utils/looks';
import { SearchBar } from '@/components/common/SearchBar';
import saccoApi, {
    errorOf,
    FREQUENCIES,
    FREQUENCY_LABEL,
    isOk,
    KIND_META,
    OFFICER_LABEL,
    type Console,
    type Cycle,
    type JoinRequest,
    type Officer,
    type OfficerRole,
    type Plan,
    type PlanDetail,
    type PlanFrequency,
    type PlanKind,
    type SaccoInfo,
    type SaccoMember,
    type SaccoPayment,
} from '@/api/saccoCommunityApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, FormRow, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { SaccoActivityPicker } from '@/components/saccos/SaccoActivityPicker';
import { useAuth } from '@/context/AuthContext';
import { PICK_ACTIVITY, type SaccoActivity } from '@/utils/saccoActivities';
import { PaymentRow } from '@/components/community/SaccoCommunity';
import { BillsConsole, ChangeAmount, changedLine } from '@/components/saccoConsole/SaccoBillsConsole';
import { MoneyConsole, useSaccoWallet, WalletHandover } from '@/components/saccoConsole/SaccoMoney';
import { Committees } from '@/components/saccoConsole/SaccoCommittees';
import { LoansConsole } from '@/components/saccoConsole/SaccoLoansConsole';
import { WelfareConsole } from '@/components/saccoConsole/SaccoWelfare';
import { Banner, Card, day, Empty, Hero, KV, Loading, money, Pill, Progress, Row, Screen, Section, Sheet, Stat, StatGrid, Tabs, type IconName } from '@/components/ui/mobileKit';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

type Tab = 'OVERVIEW' | 'MEMBERS' | 'REQUESTS' | 'PLANS' | 'BILLS' | 'MONEY' | 'PAYMENTS' | 'WELFARE' | 'LOANS' | 'COMMITTEES' | 'OFFICERS' | 'SETTINGS';

export default function SaccoConsole() {
    const params = useLocalSearchParams<{ tab?: string }>();
    const [saccos, setSaccos] = useState<SaccoInfo[] | null>(null);
    const [sacco, setSacco] = useState('');
    const [data, setData] = useState<Console | null>(null);
    const mine = saccos?.find((s) => s.id === sacco)?.permissions;
    /** Older servers don't say: the buttons show and the server decides. */
    const can = (what: string) => !mine || mine.includes(what);
    const [tab, setTab] = useState<Tab>(params.tab === 'money' ? 'MONEY' : params.tab === 'bills' ? 'BILLS' : params.tab === 'settings' ? 'SETTINGS' : params.tab === 'loans' ? 'LOANS' : params.tab === 'committees' ? 'COMMITTEES' : 'OVERVIEW');
    const [plan, setPlan] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    useFocusEffect(
        useCallback(() => {
            saccoApi.myConsoles().then((res: any) => {
                if (isOk(res)) {
                    const list: SaccoInfo[] = res.data.result ?? [];
                    setSaccos(list);
                    setSacco((cur) => cur || list[0]?.id || '');
                } else setError(errorOf(res, tx("Could not load your saccos.")));
            });
        }, []),
    );

    const load = useCallback(async () => {
        if (!sacco) return;
        setLoading(true);
        try {
            const res: any = await saccoApi.console(sacco);
            if (isOk(res)) {
                setData(res.data.console);
                setError(null);
            } else setError(errorOf(res, tx("Could not load the sacco.")));
        } finally {
            setLoading(false);
        }
    }, [sacco]);
    useEffect(() => {
        void load();
    }, [load]);

    if (plan && sacco) return <PlanScreen sacco={sacco} planId={plan} canManage={can('plans.manage')} onBack={() => { setPlan(null); void load(); }} />;

    return (
        <Screen title={tx('Sacco console')} subtitle={data?.title} refreshing={loading && !!data} onRefresh={load} maxWidth={900}>
            {saccos && saccos.length > 1 ? <ChoiceChips<string> options={saccos.map((s) => ({ value: s.id, label: s.title }))} value={sacco} onChange={setSacco} /> : null}
            {saccos && !saccos.length ? <Empty icon="business-outline" title={tx('You don\'t run a sacco')} text={tx('Sacco owners and the officers they appoint see the console.')} /> : null}
            {error ? <Banner text={error} tone="danger" /> : null}
            {!data && sacco ? <Loading /> : null}
            {data ? (
                <>
                    {data.pays_by_phone === false && tab !== 'MONEY' ? (
                        <Banner text={tx('Members can\'t pay by phone yet: the sacco\'s own wallet is not ready.')} tone="warning" action={{ label: tx('Set it up'), onPress: () => setTab('MONEY') }} />
                    ) : null}
                    {!data.pays_by_phone && !data.has_payout_account ? (
                        <Banner text={tx('No active payout account, so members can\'t pay yet. Add the paybill, till, mobile or bank account members pay into.')} tone="warning" />
                    ) : null}
                    {!data.activities?.length && tab !== 'SETTINGS' && can('settings.manage') ? (
                        <Banner text={tx('Tell us what this sacco does: savings, matatus or bodabodas. Menus follow your choice.')} tone="info" icon="options-outline" action={{ label: tx('Choose'), onPress: () => setTab('SETTINGS') }} />
                    ) : null}
                    <Tabs<Tab>
                        value={tab}
                        onChange={setTab}
                        options={[
                            { value: 'OVERVIEW', label: tx('Overview'), icon: 'speedometer-outline' },
                            { value: 'MEMBERS', label: tx('Members'), icon: 'people-outline' },
                            { value: 'REQUESTS', label: tx('Requests'), icon: 'mail-outline', badge: data.pending_requests },
                            { value: 'PLANS', label: tx('Plans'), icon: 'layers-outline' },
                            { value: 'BILLS', label: tx('Bills'), icon: 'document-text-outline' },
                            { value: 'MONEY', label: tx('Money'), icon: 'wallet-outline' },
                            { value: 'PAYMENTS', label: tx('Payments'), icon: 'receipt-outline' },
                            { value: 'WELFARE', label: tx('Welfare'), icon: 'heart-outline' },
                            { value: 'LOANS', label: tx('Loans'), icon: 'cash-outline' },
                            { value: 'COMMITTEES', label: tx('Committees'), icon: 'people-circle-outline' },
                            { value: 'OFFICERS', label: tx('Officers'), icon: 'shield-outline' },
                            { value: 'SETTINGS', label: tx('Settings'), icon: 'settings-outline' },
                        ]}
                    />
                    {tab === 'OVERVIEW' ? <Overview data={data} onOpenPlan={setPlan} onTab={setTab} /> : null}
                    {tab === 'MEMBERS' ? <Members sacco={sacco} onChanged={load} /> : null}
                    {tab === 'REQUESTS' ? <Requests sacco={sacco} onChanged={load} /> : null}
                    {tab === 'PLANS' ? <Plans sacco={sacco} plans={data.plans} onOpen={setPlan} onChanged={load} /> : null}
                    {tab === 'BILLS' ? <BillsConsole key={sacco} sacco={sacco} canManage={can('plans.manage')} /> : null}
                    {tab === 'MONEY' ? <MoneyConsole key={sacco} sacco={sacco} /> : null}
                    {tab === 'PAYMENTS' ? <Payments sacco={sacco} plans={data.plans} /> : null}
                    {tab === 'WELFARE' ? <WelfareConsole sacco={sacco} /> : null}
                    {tab === 'LOANS' ? <LoansConsole key={sacco} sacco={sacco} canManage={can('settings.manage')} onMoney={() => setTab('MONEY')} /> : null}
                    {tab === 'COMMITTEES' ? <Committees key={sacco} sacco={sacco} manage /> : null}
                    {tab === 'OFFICERS' ? <Officers sacco={sacco} /> : null}
                    {tab === 'SETTINGS' ? <Settings data={data} onChanged={load} /> : null}
                </>
            ) : null}
        </Screen>
    );
}

/* ------------------------------------------------------------------ overview */

function Overview({ data, onOpenPlan, onTab }: { data: Console; onOpenPlan: (id: string) => void; onTab: (t: Tab) => void }) {
    const { theme } = useListTokens();
    const kinds = Object.entries(data.this_month_by_kind);
    return (
        <>
            <Hero eyebrow={tx('Collected this month')} title={money(data.collected_this_month)} subtitle={tx('{collected_total} collected on WaziPOS in total', { collected_total: money(data.collected_total) })}>
                <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 13 }}>{data.pays_by_phone ? tx('Paid straight into the sacco\'s own wallet') : data.pays_to ? tx('Paid straight into {pays_to}', { pays_to: data.pays_to }) : tx('No payout account yet')}</Text>
            </Hero>
            <StatGrid>
                <Stat label={tx('Members')} value={String(data.members_count)} icon="people-outline" tone="brand" />
                <Stat label={tx('Requests to join')} value={String(data.pending_requests)} icon="mail-outline" tone={data.pending_requests ? 'warning' : 'neutral'} />
                <Stat label={tx('Active plans')} value={String(data.plans.filter((p) => p.is_active).length)} icon="layers-outline" tone="info" />
            </StatGrid>
            {kinds.length ? (
                <Section title={tx('This month by narrative')}>
                    <Card>
                        {kinds.map(([k, v]) => {
                            const meta = KIND_META[k as PlanKind] ?? KIND_META.OTHER;
                            const share = Number(data.collected_this_month) ? Number(v) / Number(data.collected_this_month) : 0;
                            return (
                                <View key={k} style={{ gap: 6 }}>
                                    <View className="flex-row justify-between gap-3">
                                        <Text style={{ flexShrink: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{meta.label}</Text>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>{money(v)}</Text>
                                    </View>
                                    <Progress value={share} />
                                </View>
                            );
                        })}
                    </Card>
                </Section>
            ) : null}
            <Section title={tx('This cycle')} action={{ label: tx('All plans'), onPress: () => onTab('PLANS') }}>
                {data.plans.filter((p) => p.current_cycle).length === 0 ? <Empty icon="calendar-outline" title={tx('No scheduled plans')} text={tx('Create a plan with a schedule to track who has paid each cycle.')} /> : null}
                {data.plans
                    .filter((p) => p.current_cycle)
                    .map((p) => {
                        const c = p.current_cycle!;
                        const ratio = Number(c.expected) ? Number(c.collected) / Number(c.expected) : 0;
                        return (
                            <Card key={p.id} onPress={() => onOpenPlan(p.id)}>
                                <View className="flex-row items-center" style={{ gap: 10 }}>
                                    <PlanIcon kind={p.kind} />
                                    <View style={{ flex: 1 }}>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{p.title}</Text>
                                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                            {tx('Cycle {number} · due {day}', { number: c.number, day: day(c.due_on) })}
                                            {c.recipient ? tx(' · pot to {name}', { name: c.recipient.member.name }) : ''}
                                        </Text>
                                    </View>
                                    <Ionicons name="chevron-forward" size={16} color={theme.textDark} />
                                </View>
                                <Progress value={ratio} tone={ratio >= 1 ? 'success' : 'brand'} />
                                <KV label={tx('Collected')} value={tx("{value} of {value2}", { value: money(c.collected), value2: money(c.expected) })} />
                            </Card>
                        );
                    })}
            </Section>
            {data.recent.length ? (
                <Section title={tx('Latest payments')} action={{ label: tx('All'), onPress: () => onTab('PAYMENTS') }}>
                    <Card padded={false}>
                        {data.recent.map((c, i) => (
                            <PaymentRow key={c.id} payment={c} first={i === 0} showMember />
                        ))}
                    </Card>
                </Section>
            ) : null}
        </>
    );
}

function PlanIcon({ kind }: { kind: PlanKind }) {
    const meta = KIND_META[kind] ?? KIND_META.OTHER;
    return (
        <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: `${meta.color}18` }}>
            <Ionicons name={meta.icon as IconName} size={19} color={meta.color} />
        </View>
    );
}

/* ------------------------------------------------------------------ members */

function Members({ sacco, onChanged }: { sacco: string; onChanged: () => void }) {
    const alert = useAlert();
    const [q, setQ] = useState('');
    const [status, setStatus] = useState<'ACTIVE' | 'INACTIVE'>('ACTIVE');
    const [list, setList] = useState<SaccoMember[] | null>(null);
    const [adding, setAdding] = useState(false);
    const [phone, setPhone] = useState('');
    const [busy, setBusy] = useState(false);
    const [viewing, setViewing] = useState<SaccoMember | null>(null);

    const load = useCallback(async () => {
        const res: any = await saccoApi.members(sacco, { q: q.trim() || undefined, status }).catch(() => null);
        setList(isOk(res) ? res.data.result ?? [] : []);
    }, [sacco, q, status]);
    useEffect(() => {
        const h = setTimeout(() => void load(), 250);
        return () => clearTimeout(h);
    }, [load]);

    const add = async () => {
        setBusy(true);
        try {
            const res: any = await saccoApi.addMember(sacco, phone.replace(/\s+/g, ''));
            if (isOk(res)) {
                alert(tx('Member added'), tx('{name} is now a member and joins every mandatory plan.', { name: res.data.member?.name }), undefined, 'success');
                setAdding(false);
                setPhone('');
                void load();
                onChanged();
            } else alert(tx('Not added'), errorOf(res, tx("Could not add the member.")));
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <SearchBar value={q} onChangeText={setQ} placeholder={tx('Search members')} grow={false} />
                </View>
                <SheetButton label={tx('Add')} icon="person-add-outline" onPress={() => setAdding(true)} />
            </View>
            <Tabs<'ACTIVE' | 'INACTIVE'>
                value={status}
                onChange={setStatus}
                options={[
                    { value: 'ACTIVE', label: tx('Active') },
                    { value: 'INACTIVE', label: tx('Inactive') },
                ]}
            />
            {!list ? <Loading /> : null}
            {list && !list.length ? <Empty icon="people-outline" title={tx('No members here')} text={tx('Add members by phone, or approve requests to join.')} /> : null}
            {list && list.length ? (
                <Card padded={false}>
                    {list.map((m, i) => (
                        <Row key={m.id} first={i === 0} avatar={m.name} title={m.name} subtitle={tx('{value} · since {day}', { value: m.phone ?? '', day: day(m.joined) })} onPress={() => setViewing(m)} right={<Pill label={money(m.total_paid, { compact: true })} tone="success" />} />
                    ))}
                </Card>
            ) : null}
            <Sheet visible={adding} onClose={() => setAdding(false)} title={tx('Add a member')} subtitle={tx('They need a WaziPOS account on this number. They can belong to other saccos too.')} footer={<SheetButton label={tx('Add member')} icon="person-add-outline" loading={busy} disabled={!phone.trim()} onPress={add} />}>
                <CustomTextField label={tx('Phone number')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712345678" />
            </Sheet>
            <Statement sacco={sacco} member={viewing} onClose={() => setViewing(null)} onChanged={() => { void load(); onChanged(); }} />
        </>
    );
}

function Statement({ sacco, member, onClose, onChanged }: { sacco: string; member: SaccoMember | null; onClose: () => void; onChanged: () => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [data, setData] = useState<any | null>(null);
    useEffect(() => {
        setData(null);
        if (member) saccoApi.statement(sacco, member.id).then((res: any) => isOk(res) && setData(res.data.statement));
    }, [sacco, member]);
    const toggle = async () => {
        if (!member) return;
        const res: any = await saccoApi.setMemberActive(sacco, member.id, !member.is_active);
        if (isOk(res)) {
            onClose();
            onChanged();
        } else alert(tx('Not changed'), errorOf(res, 'Try again.'));
    };
    return (
        <Sheet
            visible={!!member}
            onClose={onClose}
            title={member?.name ?? ''}
            subtitle={member?.phone ?? undefined}
            footer={<SheetButton label={member?.is_active ? tx('Deactivate member') : tx('Re-activate member')} variant={member?.is_active ? 'danger' : 'primary'} onPress={toggle} />}
        >
            {!data ? <Loading /> : null}
            {data ? (
                <>
                    {data.plans
                        .filter((p: any) => p.enrolled)
                        .map((p: any) => (
                            <View key={p.id} className="flex-row items-center" style={{ gap: 10 }}>
                                <PlanIcon kind={p.kind} />
                                <View style={{ flex: 1 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{p.title}</Text>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                        {tx('Paid {total_paid}', { total_paid: money(p.total_paid) })}
                                        {p.arrears.length ? tx(' · {count} cycle{value} behind', { count: p.arrears.length, value: p.arrears.length > 1 ? 's' : '' }) : ''}
                                    </Text>
                                </View>
                                {p.current_cycle && Number(p.current_cycle.my_due) > 0 ? <Pill label={tx('Owes {my_due}', { my_due: money(p.current_cycle.my_due) })} tone="warning" /> : <Pill label={tx('Up to date')} tone="success" />}
                            </View>
                        ))}
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5, marginTop: 6 }}>{tx('Payments')}</Text>
                    {data.payments.length ? (
                        <Card padded={false}>
                            {data.payments.map((c: SaccoPayment, i: number) => (
                                <PaymentRow key={c.id} payment={c} first={i === 0} />
                            ))}
                        </Card>
                    ) : (
                        <Text style={{ color: theme.textDark, fontSize: 13.5 }}>{tx('No payments yet.')}</Text>
                    )}
                </>
            ) : null}
        </Sheet>
    );
}

/* ------------------------------------------------------------------ requests */

function Requests({ sacco, onChanged }: { sacco: string; onChanged: () => void }) {
    const alert = useAlert();
    const [list, setList] = useState<JoinRequest[] | null>(null);
    const load = useCallback(async () => {
        const res: any = await saccoApi.joinRequests(sacco).catch(() => null);
        setList(isOk(res) ? res.data.result ?? [] : []);
    }, [sacco]);
    useEffect(() => {
        void load();
    }, [load]);
    const decide = async (r: JoinRequest, decision: 'APPROVE' | 'REJECT') => {
        const res: any = await saccoApi.decideRequest(sacco, r.id, decision);
        if (isOk(res)) {
            alert(decision === 'APPROVE' ? tx('Approved') : tx('Declined'), decision === 'APPROVE' ? tx('{name} is now a member.', { name: r.name }) : tx('{name} was told.', { name: r.name }), undefined, 'success');
            void load();
            onChanged();
        } else alert(tx('Not done'), errorOf(res, 'Try again.'));
    };
    if (!list) return <Loading />;
    if (!list.length) return <Empty icon="mail-open-outline" title={tx('No requests waiting')} text={tx('People who ask to join from Find a sacco show up here.')} />;
    return (
        <>
            {list.map((r) => (
                <Card key={r.id}>
                    <Row first avatar={r.name} title={r.name} subtitle={`${r.phone ?? ''} · ${day(r.created)}`} />
                    {r.note ? <Text style={{ fontSize: 13.5, paddingHorizontal: 2 }}>“{r.note}”</Text> : null}
                    <View className="flex-row" style={{ gap: 8 }}>
                        <SheetButton label={tx('Decline')} variant="secondary" grow onPress={() => decide(r, 'REJECT')} />
                        <SheetButton label={tx('Approve')} icon="checkmark" grow onPress={() => decide(r, 'APPROVE')} />
                    </View>
                </Card>
            ))}
        </>
    );
}

/* ------------------------------------------------------------------ plans */

function Plans({ sacco, plans, onOpen, onChanged }: { sacco: string; plans: Console['plans']; onOpen: (id: string) => void; onChanged: () => void }) {
    const { theme } = useListTokens();
    const [editing, setEditing] = useState<Plan | 'new' | null>(null);
    return (
        <>
            <SheetButton label={tx('New plan')} icon="add-circle-outline" onPress={() => setEditing('new')} />
            {plans.length === 0 ? <Empty icon="layers-outline" title={tx('No plans yet')} text={tx('Add shares, savings, welfare, subscription or loan repayment plans. Members pay them from their wallets.')} /> : null}
            {plans.map((p) => (
                <Card key={p.id} onPress={() => onOpen(p.id)}>
                    <View className="flex-row items-center" style={{ gap: 10 }}>
                        <PlanIcon kind={p.kind} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{p.title}</Text>
                            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                {p.frequency === 'FLEXIBLE' ? tx('Flexible') : `${money(p.amount)} ${FREQUENCY_LABEL[p.frequency].toLowerCase()}`} {tx('· {members} member{value}', { members: p.members, value: p.members === 1 ? '' : 's' })}
                            </Text>
                        </View>
                        <Pressable onPress={() => setEditing(p)} hitSlop={8}>
                            <Ionicons name="create-outline" size={18} color={theme.primary} />
                        </Pressable>
                    </View>
                    <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                        {!p.is_active ? <Pill label={tx('Closed')} /> : null}
                        {p.is_mandatory ? <Pill label={tx('Every member')} tone="brand" /> : <Pill label="Opt-in" />}
                        {p.rotation_enabled ? <Pill label={tx('Rotating')} tone="info" icon="sync" /> : null}
                    </View>
                </Card>
            ))}
            <PlanEditor sacco={sacco} plan={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />
        </>
    );
}

function PlanEditor({ sacco, plan, onClose, onSaved }: { sacco: string; plan: Plan | 'new' | null; onClose: () => void; onSaved: () => void }) {
    const alert = useAlert();
    const existing = plan && plan !== 'new' ? plan : null;
    const [title, setTitle] = useState('');
    const [kind, setKind] = useState<PlanKind>('SHARES');
    const [frequency, setFrequency] = useState<PlanFrequency>('MONTHLY');
    const [amount, setAmount] = useState('');
    const [start, setStart] = useState('');
    const [ends, setEnds] = useState('');
    const [mandatory, setMandatory] = useState(false);
    const [rotation, setRotation] = useState(false);
    const [active, setActive] = useState(true);
    const [description, setDescription] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        setTitle(existing?.title ?? '');
        setKind(existing?.kind ?? 'SHARES');
        setFrequency(existing?.frequency ?? 'MONTHLY');
        setAmount(existing?.amount ? String(Number(existing.amount)) : '');
        setStart(existing?.cycle_start ?? '');
        setEnds(existing?.ends_on ?? '');
        setMandatory(existing?.is_mandatory ?? false);
        setRotation(existing?.rotation_enabled ?? false);
        setActive(existing?.is_active ?? true);
        setDescription(existing?.description ?? '');
        setErr(null);
    }, [plan]); // eslint-disable-line react-hooks/exhaustive-deps

    const save = async () => {
        setErr(null);
        setBusy(true);
        try {
            const res: any = await saccoApi.savePlan(sacco, {
                ...(existing ? { plan: existing.id } : {}),
                title: title.trim(),
                kind,
                frequency,
                ...(frequency !== 'FLEXIBLE' ? { amount, ...(start ? { cycle_start: start } : {}), ends_on: ends.trim(), rotation_enabled: rotation } : {}),
                is_mandatory: mandatory,
                is_active: active,
                description,
            });
            if (isOk(res)) {
                alert(tx('Saved'), mandatory ? tx('Every active member is in this plan.') : tx('Members can join it from My saccos.'), undefined, 'success');
                onSaved();
            } else setErr(errorOf(res, tx("Could not save the plan.")));
        } finally {
            setBusy(false);
        }
    };

    const flexible = frequency === 'FLEXIBLE';
    return (
        <Sheet visible={!!plan} onClose={onClose} title={existing ? tx('Edit plan') : tx('New plan')} subtitle={tx('Members can pay a part, all of it, or months ahead.')} footer={<SheetButton label={tx('Save plan')} icon="save-outline" loading={busy} disabled={!title.trim() || (!flexible && !Number(amount))} onPress={save} />}>
            <CustomTextField label={tx('Name')} value={title} onChangeText={setTitle} placeholder={tx('e.g. Monthly shares')} />
            <ChoiceChips<PlanKind> label={tx('Payment narrative')} hint={tx('Every payment to this plan carries this narrative.')} options={(Object.keys(KIND_META) as PlanKind[]).map((k) => ({ value: k, label: KIND_META[k].label }))} value={kind} onChange={setKind} />
            <ChoiceChips<PlanFrequency>
                label={tx('How often')}
                options={FREQUENCIES.map((f) => ({ value: f, label: tx(FREQUENCY_LABEL[f]) }))}
                value={frequency}
                onChange={setFrequency}
                hint={existing ? tx('How often and the first due date can change only until money is collected.') : undefined}
            />
            {!flexible ? (
                <FormRow>
                    <CustomTextField label={tx('Per member per cycle (KES)')} value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="e.g. 1000" />
                    <CustomTextField label={tx('First due date')} value={start} onChangeText={setStart} placeholder={tx('YYYY-MM-DD (today if blank)')} />
                </FormRow>
            ) : null}
            {!flexible ? <CustomTextField label={tx('Last due date (optional)')} value={ends} onChangeText={setEnds} placeholder="YYYY-MM-DD" hint={tx('Leave it empty if the plan has no end.')} /> : null}
            <ToggleRow label={tx('Every member')} hint={tx('All active members are in it (e.g. shares, subscription). Otherwise members opt in.')} value={mandatory} onChange={setMandatory} />
            {!flexible ? <ToggleRow label={tx('Rotate the pot (merry-go-round)')} hint={tx('Each cycle\'s contributions go to the next member, by join order unless you reorder.')} value={rotation} onChange={setRotation} /> : null}
            {existing ? <ToggleRow label={tx('Open')} hint={tx('Closed plans take no new payments.')} value={active} onChange={setActive} /> : null}
            <CustomTextField label={tx('Description')} value={description} onChangeText={setDescription} multiline placeholder={tx('Optional')} />
            {err ? <Banner text={err} tone="danger" /> : null}
        </Sheet>
    );
}

function ToggleRow({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
    const { theme } = useListTokens();
    return (
        <View className="flex-row items-center" style={{ gap: 12 }}>
            <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{label}</Text>
                {hint ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 16 }}>{hint}</Text> : null}
            </View>
            <Switch value={value} onValueChange={onChange} trackColor={{ true: theme.primary, false: undefined }} />
        </View>
    );
}

/* ------------------------------------------------------------------ one plan */

function PlanScreen({ sacco, planId, canManage, onBack }: { sacco: string; planId: string; canManage: boolean; onBack: () => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [plan, setPlan] = useState<PlanDetail | null>(null);
    const [tab, setTab] = useState<'CYCLE' | 'ROTATION' | 'CYCLES'>('CYCLE');
    /** The period shown; null: the current one. */
    const [cycle, setCycle] = useState<number | null>(null);
    const [changing, setChanging] = useState<string | null>(null);
    const [recording, setRecording] = useState<Cycle | null>(null);
    const [loading, setLoading] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await saccoApi.planDetail(sacco, planId, cycle ?? undefined);
            if (isOk(res)) setPlan(res.data.plan);
            else alert(tx('Not loaded'), errorOf(res, tx("Could not load the plan.")));
        } finally {
            setLoading(false);
        }
    }, [sacco, planId, cycle]); // eslint-disable-line react-hooks/exhaustive-deps
    useEffect(() => {
        void load();
    }, [load]);

    const move = async (i: number, by: -1 | 1) => {
        if (!plan) return;
        const order = plan.enrollments.map((e) => e.id);
        const j = i + by;
        if (j < 0 || j >= order.length) return;
        [order[i], order[j]] = [order[j], order[i]];
        const res: any = await saccoApi.reorder(sacco, plan.id, order);
        if (isOk(res)) void load();
        else alert(tx('Not saved'), errorOf(res, tx("Could not change the order.")));
    };

    const c = plan?.current_cycle;
    const ratio = c && Number(c.expected) ? Number(c.collected) / Number(c.expected) : 0;
    return (
        <Screen onBack={onBack} title={plan?.title ?? tx('Plan')} subtitle={plan ? `${KIND_META[plan.kind].label} · ${plan.frequency === 'FLEXIBLE' ? 'flexible' : `${money(plan.amount)} ${FREQUENCY_LABEL[plan.frequency].toLowerCase()}`}` : undefined} refreshing={loading && !!plan} onRefresh={load}>
            {!plan ? <Loading /> : null}
            {plan && !c ? (
                <>
                    <Hero eyebrow={tx('Collected')} title={money(plan.collected_total ?? 0)} subtitle={tx('Flexible plan: members pay any amount, any time.')} />
                    <Section title={tx('Members ({count})', { count: plan.enrollments.length })}>
                        <Card padded={false}>
                            {plan.enrollments.map((e, i) => (
                                <Row key={e.id} first={i === 0} avatar={e.member.name} title={e.member.name} />
                            ))}
                        </Card>
                    </Section>
                </>
            ) : null}
            {plan && c ? (
                <>
                    <Hero eyebrow={tx('Cycle {number} · due {day}', { number: c.number, day: day(c.due_on) })} title={`${money(c.collected)}`} subtitle={tx('of {expected} expected from {count} members', { expected: money(c.expected), count: plan.enrollments.length })}>
                        <View className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'rgba(255,255,255,0.25)' }}>
                            <View className="h-2 rounded-full" style={{ width: `${Math.min(1, ratio) * 100}%`, backgroundColor: '#fff' }} />
                        </View>
                        {c.recipient ? <Text style={{ color: '#fff', fontFamily: theme.font.semibold, fontSize: 13.5 }}>{tx('Pot goes to {name}', { name: c.recipient.member.name })}</Text> : null}
                    </Hero>
                    <View className="flex-row" style={{ gap: 8 }}>
                        <SheetButton label={tx('Earlier')} icon="chevron-back" variant="secondary" grow disabled={loading || c.number <= 1} onPress={() => setCycle(c.number - 1)} />
                        <SheetButton label={tx('Later')} icon="chevron-forward" variant="secondary" grow disabled={loading || (!!plan.last && c.number >= plan.last)} onPress={() => setCycle(c.number + 1)} />
                    </View>
                    {plan.now && c.number > plan.now ? <Banner text={tx('This period has not started. What is shown was paid ahead.')} tone="info" /> : null}
                    <Tabs<'CYCLE' | 'ROTATION' | 'CYCLES'>
                        value={tab}
                        onChange={setTab}
                        options={[
                            { value: 'CYCLE', label: tx('Who paid'), icon: 'checkmark-done-outline' },
                            ...(plan.rotation_enabled ? [{ value: 'ROTATION' as const, label: tx('Rotation order'), icon: 'sync-outline' as IconName }] : []),
                            { value: 'CYCLES', label: tx('Cycles'), icon: 'calendar-outline' },
                        ]}
                    />
                    {tab === 'CYCLE' ? (
                        <Card padded={false}>
                            {c.rows.map((r, i) => {
                                const done = Number(r.owed) <= 0;
                                const { id: member, name } = r.enrollment.member;
                                // Only before they pay: the server refuses it afterwards.
                                const canChange = canManage && plan.is_active && Number(r.paid) === 0;
                                return (
                                    <View key={r.enrollment.id}>
                                        <Row
                                            first={i === 0}
                                            avatar={name}
                                            title={name}
                                            subtitle={[tx('Paid {paid}', { paid: money(r.paid) }), changedLine(r)].filter(Boolean).join(' · ')}
                                            right={
                                                <View style={{ alignItems: 'flex-end', gap: 6 }}>
                                                    <Pill label={done ? (Number(r.paid) > 0 ? tx('Paid') : tx('Waived')) : tx('Owes {owed}', { owed: money(r.owed) })} tone={done ? 'success' : 'warning'} />
                                                    {canChange ? (
                                                        <Pressable onPress={() => setChanging(member)} hitSlop={8} accessibilityRole="button" accessibilityLabel={tx('Change amount for {name}', { name })}>
                                                            <Pill label={tx('Change amount')} tone="brand" icon="create-outline" />
                                                        </Pressable>
                                                    ) : null}
                                                </View>
                                            }
                                        />
                                        {changing === member ? (
                                            <ChangeAmount
                                                name={name}
                                                amount={r.amount ?? c.amount_per_member}
                                                onCancel={() => setChanging(null)}
                                                onSave={async (amount, reason) => {
                                                    const res: any = await saccoApi.changePlanLine(sacco, plan.id, member, c.number, amount, reason).catch(() => null);
                                                    if (!isOk(res)) return alert(tx('Not changed'), errorOf(res, tx('Try again.')));
                                                    setChanging(null);
                                                    void load();
                                                }}
                                            />
                                        ) : null}
                                    </View>
                                );
                            })}
                        </Card>
                    ) : null}
                    {tab === 'ROTATION' ? (
                        <Card padded={false}>
                            {plan.enrollments.map((e, i) => (
                                <Row
                                    key={e.id}
                                    first={i === 0}
                                    avatar={e.member.name}
                                    title={`${e.position}. ${e.member.name}`}
                                    right={
                                        <View className="flex-row" style={{ gap: 14 }}>
                                            <Pressable onPress={() => move(i, -1)} disabled={i === 0} hitSlop={8} style={{ opacity: i === 0 ? 0.3 : 1 }}>
                                                <Ionicons name="arrow-up" size={18} color={theme.textDark} />
                                            </Pressable>
                                            <Pressable onPress={() => move(i, 1)} disabled={i === plan.enrollments.length - 1} hitSlop={8} style={{ opacity: i === plan.enrollments.length - 1 ? 0.3 : 1 }}>
                                                <Ionicons name="arrow-down" size={18} color={theme.textDark} />
                                            </Pressable>
                                        </View>
                                    }
                                />
                            ))}
                        </Card>
                    ) : null}
                    {tab === 'CYCLES' ? (
                        <Card padded={false}>
                            {plan.cycles.map((x, i) => (
                                <Row
                                    key={x.id}
                                    first={i === 0}
                                    icon="calendar-outline"
                                    title={tx('Cycle {number} · {day}', { number: x.number, day: day(x.due_on) })}
                                    subtitle={x.paid_out_at ? tx('Paid out {paid_out_amount}{value}', { paid_out_amount: money(x.paid_out_amount), value: x.paid_out_reference ? ` · ${x.paid_out_reference}` : '' }) : x.recipient ? tx('Pot to {name}', { name: x.recipient.member.name }) : tx('{amount_per_member} per member', { amount_per_member: money(x.amount_per_member) })}
                                    right={x.paid_out_at ? <Pill label={tx('Paid out')} tone="success" /> : x.recipient ? (
                                        <Pressable onPress={() => setRecording(x)} hitSlop={6}>
                                            <Pill label={tx('Record payout')} tone="brand" icon="add" />
                                        </Pressable>
                                    ) : undefined}
                                />
                            ))}
                        </Card>
                    ) : null}
                </>
            ) : null}
            <RecordPayout sacco={sacco} planId={planId} cycle={recording} onClose={() => setRecording(null)} onDone={() => { setRecording(null); void load(); }} />
        </Screen>
    );
}

function RecordPayout({ sacco, planId, cycle, onClose, onDone }: { sacco: string; planId: string; cycle: Cycle | null; onClose: () => void; onDone: () => void }) {
    const alert = useAlert();
    const [amount, setAmount] = useState('');
    const [reference, setReference] = useState('');
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        setAmount('');
        setReference('');
    }, [cycle]);
    const save = async () => {
        if (!cycle) return;
        setBusy(true);
        try {
            const res: any = await saccoApi.recordPayout(sacco, planId, cycle.number, Number(amount), reference.trim() || undefined);
            if (isOk(res)) {
                alert(tx('Recorded'), tx('{name} was notified.', { name: cycle.recipient?.member.name }), undefined, 'success');
                onDone();
            } else alert(tx('Not recorded'), errorOf(res, 'Try again.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <Sheet visible={!!cycle} onClose={onClose} title={tx('Cycle {value} payout', { value: cycle?.number ?? '' })} subtitle={tx('Paid from the sacco\'s account to {value}', { value: cycle?.recipient?.member.name ?? tx('the recipient') })} footer={<SheetButton label={tx('Record payout')} icon="checkmark-done-outline" loading={busy} disabled={!Number(amount)} onPress={save} />}>
            <CustomTextField label={tx('Amount paid (KES)')} value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" />
            <CustomTextField label={tx('Reference (e.g. M-Pesa code)')} value={reference} onChangeText={setReference} autoCapitalize="characters" />
        </Sheet>
    );
}

/* ------------------------------------------------------------------ payments */

function Payments({ sacco, plans }: { sacco: string; plans: Console['plans'] }) {
    const [plan, setPlan] = useState('');
    const [kind, setKind] = useState<'' | 'SCHEDULED' | 'IMPROMPTU'>('');
    const [narrative, setNarrative] = useState<'' | PlanKind>('');
    const [list, setList] = useState<SaccoPayment[] | null>(null);
    useEffect(() => {
        setList(null);
        saccoApi
            .collections(sacco, { ...(plan ? { plan } : {}), ...(kind ? { kind } : {}), ...(narrative ? { narrative } : {}) })
            .then((res: any) => setList(isOk(res) ? res.data.result ?? [] : []));
    }, [sacco, plan, kind, narrative]);
    const total = (list ?? []).filter((c) => c.status === 'SUCCESS').reduce((s, c) => s + Number(c.amount), 0);
    return (
        <>
            <Tabs<'' | PlanKind> value={narrative} onChange={setNarrative} options={[{ value: '', label: tx('All narratives') }, ...(Object.keys(KIND_META) as PlanKind[]).map((k) => ({ value: k, label: KIND_META[k].label }))]} />
            <Tabs<string> value={plan} onChange={setPlan} options={[{ value: '', label: tx('All plans') }, ...plans.map((p) => ({ value: p.id, label: p.title }))]} />
            <Tabs<'' | 'SCHEDULED' | 'IMPROMPTU'>
                value={kind}
                onChange={setKind}
                options={[
                    { value: '', label: tx('All') },
                    { value: 'SCHEDULED', label: tx('Scheduled') },
                    { value: 'IMPROMPTU', label: tx('Impromptu') },
                ]}
            />
            {!list ? <Loading /> : null}
            {list ? <KV label={tx('Received (shown)')} value={money(total)} strong /> : null}
            {list && !list.length ? <Empty icon="receipt-outline" title={tx('No payments')} /> : null}
            {list && list.length ? (
                <Card padded={false}>
                    {list.map((c, i) => (
                        <PaymentRow key={c.id} payment={c} first={i === 0} showMember />
                    ))}
                </Card>
            ) : null}
        </>
    );
}

/* ------------------------------------------------------------------ officers */

function Officers({ sacco }: { sacco: string }) {
    const alert = useAlert();
    const [list, setList] = useState<Officer[] | null>(null);
    const [adding, setAdding] = useState(false);
    const [phone, setPhone] = useState('');
    const [role, setRole] = useState<OfficerRole>('TREASURER');
    const [busy, setBusy] = useState(false);
    const { wallet, load: loadWallet } = useSaccoWallet(sacco);
    const load = useCallback(async () => {
        const res: any = await saccoApi.officers(sacco).catch(() => null);
        setList(isOk(res) ? res.data.result ?? [] : []);
    }, [sacco]);
    useEffect(() => {
        void load();
    }, [load]);
    const save = async () => {
        setBusy(true);
        try {
            const res: any = await saccoApi.saveOfficer(sacco, phone.replace(/\s+/g, ''), role);
            if (isOk(res)) {
                alert(tx('Saved'), res.data.response_message || tx('Officer saved.'), undefined, 'success');
                setAdding(false);
                setPhone('');
                void load();
                void loadWallet();
            } else alert(tx('Not saved'), errorOf(res, 'Try again.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <>
            <SheetButton label={tx('Appoint an officer')} icon="shield-checkmark-outline" onPress={() => setAdding(true)} />
            {!list ? <Loading /> : null}
            {list ? (
                <Card padded={false}>
                    {list.map((o, i) => (
                        <Row
                            key={o.id}
                            first={i === 0}
                            avatar={o.name}
                            title={o.name}
                            subtitle={`${OFFICER_LABEL[o.role] ?? o.role_label ?? o.role} · ${o.phone ?? ''}`}
                            right={
                                o.role === 'OWNER' ? (
                                    <Pill label={tx('Owner')} tone="brand" />
                                ) : (
                                    <Pressable
                                        onPress={async () => {
                                            const res: any = await saccoApi.removeOfficer(sacco, o.id);
                                            if (isOk(res)) {
                                                void load();
                                                void loadWallet();
                                            } else alert(tx('Not removed'), errorOf(res, 'Try again.'));
                                        }}
                                        hitSlop={8}
                                    >
                                        <Ionicons name="trash-outline" size={18} color={C.danger} />
                                    </Pressable>
                                )
                            }
                        />
                    ))}
                </Card>
            ) : null}
            {/* A new treasurer takes the wallet over: say so where the treasurer changes. */}
            {wallet?.handover?.needed ? <WalletHandover sacco={sacco} wallet={wallet} onChanged={loadWallet} /> : null}
            <Sheet visible={adding} onClose={() => setAdding(false)} title={tx('Appoint an officer')} subtitle={tx('Officers run members, plans and collections here.')} footer={<SheetButton label={tx('Save')} icon="save-outline" loading={busy} disabled={!phone.trim()} onPress={save} />}>
                <CustomTextField label={tx('Phone number')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712345678" />
                <ChoiceChips<OfficerRole> label={tx('Role')} options={(['ADMIN', 'CHAIR', 'VICE_CHAIR', 'TREASURER', 'SECRETARY', 'OFFICER'] as OfficerRole[]).map((r) => ({ value: r, label: OFFICER_LABEL[r] }))} value={role} onChange={setRole} />
            </Sheet>
        </>
    );
}

/* ------------------------------------------------------------------ settings */

/** What the sacco does: savings, matatus, bodabodas. Menus follow it; nothing already there is touched. */
function Activities({ data, onChanged }: { data: Console; onChanged: () => void }) {
    const alert = useAlert();
    const { user, login } = useAuth();
    const saved = data.activities ?? [];
    const [picked, setPicked] = useState<SaccoActivity[]>(saved.length ? saved : data.suggested_activities ?? []);
    const [touched, setTouched] = useState(false);
    const [busy, setBusy] = useState(false);
    const changed = !saved.length || picked.join() !== saved.join();
    const off = saved.filter((a) => !picked.includes(a));
    const save = async () => {
        if (!picked.length) return;
        setBusy(true);
        try {
            const res: any = await saccoApi.saveProfile(data.id, { activities: picked });
            if (!isOk(res)) {
                alert(tx('Not saved'), errorOf(res, 'Try again.'));
                return;
            }
            const token = res.data.sacco?.token;
            // The menu reads the sign-in token: a fresh one shows the change at once.
            if (token && String(user?.entity_id) === data.id) await login(token);
            else {
                alert(tx('Saved'), tx('What the sacco does is saved. Menus change the next time people sign in.'), undefined, 'success');
                onChanged();
            }
        } finally {
            setBusy(false);
        }
    };
    return (
        <Card>
            <SaccoActivityPicker
                value={picked}
                onChange={(v) => { setTouched(true); setPicked(v); }}
                error={picked.length || !touched ? undefined : PICK_ACTIVITY}
                hint={!saved.length && data.suggested_activities?.length ? tx('Suggested from what the sacco already has. Check it and save.') : tx('Pick one or more. Menus follow your choice.')}
            />
            {off.length ? <Banner text={tx('Riders, vehicles and money already there stay as they are. You only stop adding new ones.')} tone="warning" /> : null}
            {changed ? <SheetButton label={tx('Save what we do')} icon="save-outline" loading={busy} disabled={!picked.length} onPress={save} /> : null}
        </Card>
    );
}

function Settings({ data, onChanged }: { data: Console; onChanged: () => void }) {
    const alert = useAlert();
    const router = useRouter();
    const [about, setAbout] = useState(data.about ?? '');
    const [reg, setReg] = useState(data.registration_number ?? '');
    const [listed, setListed] = useState(data.is_listed);
    const [requests, setRequests] = useState(data.accepts_join_requests);
    const [busy, setBusy] = useState(false);
    const save = async () => {
        setBusy(true);
        try {
            const res: any = await saccoApi.saveProfile(data.id, { about, registration_number: reg, is_listed: listed, accepts_join_requests: requests });
            if (isOk(res)) {
                alert(tx('Saved'), tx('Sacco details saved.'), undefined, 'success');
                onChanged();
            } else alert(tx('Not saved'), errorOf(res, 'Try again.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <>
            <Activities data={data} onChanged={onChanged} />
            <Card>
                <CustomTextField label={tx('About the sacco')} value={about} onChangeText={setAbout} multiline placeholder={tx('Shown in Find a sacco')} />
                <CustomTextField label={tx('Registration number')} value={reg} onChangeText={setReg} placeholder={tx('e.g. CS/12345')} />
                <ToggleRow label={tx('Listed in Find a sacco')} hint={tx('People can find the sacco and ask to join.')} value={listed} onChange={setListed} />
                <ToggleRow label={tx('Take requests to join')} hint={tx('Officials approve each request.')} value={requests} onChange={setRequests} />
                <SheetButton label={tx('Save details')} icon="save-outline" loading={busy} onPress={save} />
            </Card>
            <Card>
                <KV label={tx('Members pay into')} value={data.pays_by_phone ? tx('The sacco\'s own wallet') : data.pays_to ?? tx('No payout account')} />
                <SheetButton label={tx('Manage payout account')} icon="wallet-outline" variant="secondary" onPress={() => router.push('/payoutAccounts?tab=payoutAccounts' as any)} />
            </Card>
        </>
    );
}
