// components/saccoConsole/SaccoConsole.tsx
//
// Sacco console (owner, SaccoSuperAdmin, sacco officers) — api/saccoCommunityApi.ts:
//   Overview   money collected (this month, all time, by kind), plans' current cycles
//   Members    search, add by phone, statement, deactivate / re-activate
//   Requests   people who asked to join: approve / decline
//   Plans      create / edit plans (kind, frequency, amount, first due date,
//              mandatory, rotation); a plan: who paid this cycle, rotation order
//              (move up / down), cycles and recording the pot paid to the recipient
//   Payments   every member payment (scheduled and impromptu)
//   Officers   chair, treasurer, secretary, officer
//   Settings   listing in Find a sacco, join requests, about, registration number

import { SearchBar } from '@/components/common/SearchBar';
import saccoApi, {
    errorOf,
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
import { PaymentRow } from '@/components/community/SaccoCommunity';
import { Banner, Card, day, Empty, Hero, KV, Loading, money, Pill, Progress, Row, Screen, Section, Sheet, Stat, StatGrid, Tabs, type IconName } from '@/components/ui/mobileKit';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';

type Tab = 'OVERVIEW' | 'MEMBERS' | 'REQUESTS' | 'PLANS' | 'PAYMENTS' | 'OFFICERS' | 'SETTINGS';

export default function SaccoConsole() {
    const [saccos, setSaccos] = useState<SaccoInfo[] | null>(null);
    const [sacco, setSacco] = useState('');
    const [data, setData] = useState<Console | null>(null);
    const [tab, setTab] = useState<Tab>('OVERVIEW');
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
                } else setError(errorOf(res, 'Could not load your saccos.'));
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
            } else setError(errorOf(res, 'Could not load the sacco.'));
        } finally {
            setLoading(false);
        }
    }, [sacco]);
    useEffect(() => {
        void load();
    }, [load]);

    if (plan && sacco) return <PlanScreen sacco={sacco} planId={plan} onBack={() => { setPlan(null); void load(); }} />;

    return (
        <Screen title="Sacco console" subtitle={data?.title} refreshing={loading && !!data} onRefresh={load} maxWidth={900}>
            {saccos && saccos.length > 1 ? <ChoiceChips<string> options={saccos.map((s) => ({ value: s.id, label: s.title }))} value={sacco} onChange={setSacco} /> : null}
            {saccos && !saccos.length ? <Empty icon="business-outline" title="You don't run a sacco" text="Sacco owners and the officers they appoint see the console." /> : null}
            {error ? <Banner text={error} tone="danger" /> : null}
            {!data && sacco ? <Loading /> : null}
            {data ? (
                <>
                    {!data.has_payout_account ? (
                        <Banner text="No active payout account, so members can't pay yet. Add the paybill, till, mobile or bank account members pay into." tone="warning" />
                    ) : null}
                    <Tabs<Tab>
                        value={tab}
                        onChange={setTab}
                        options={[
                            { value: 'OVERVIEW', label: 'Overview', icon: 'speedometer-outline' },
                            { value: 'MEMBERS', label: 'Members', icon: 'people-outline' },
                            { value: 'REQUESTS', label: 'Requests', icon: 'mail-outline', badge: data.pending_requests },
                            { value: 'PLANS', label: 'Plans', icon: 'layers-outline' },
                            { value: 'PAYMENTS', label: 'Payments', icon: 'receipt-outline' },
                            { value: 'OFFICERS', label: 'Officers', icon: 'shield-outline' },
                            { value: 'SETTINGS', label: 'Settings', icon: 'settings-outline' },
                        ]}
                    />
                    {tab === 'OVERVIEW' ? <Overview data={data} onOpenPlan={setPlan} onTab={setTab} /> : null}
                    {tab === 'MEMBERS' ? <Members sacco={sacco} onChanged={load} /> : null}
                    {tab === 'REQUESTS' ? <Requests sacco={sacco} onChanged={load} /> : null}
                    {tab === 'PLANS' ? <Plans sacco={sacco} plans={data.plans} onOpen={setPlan} onChanged={load} /> : null}
                    {tab === 'PAYMENTS' ? <Payments sacco={sacco} plans={data.plans} /> : null}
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
            <Hero eyebrow="Collected this month" title={money(data.collected_this_month)} subtitle={`${money(data.collected_total)} collected on WaziPOS in total`}>
                <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 12 }}>{data.pays_to ? `Paid straight into ${data.pays_to}` : 'No payout account yet'}</Text>
            </Hero>
            <StatGrid>
                <Stat label="Members" value={String(data.members_count)} icon="people-outline" tone="brand" />
                <Stat label="Requests to join" value={String(data.pending_requests)} icon="mail-outline" tone={data.pending_requests ? 'warning' : 'neutral'} />
                <Stat label="Active plans" value={String(data.plans.filter((p) => p.is_active).length)} icon="layers-outline" tone="info" />
            </StatGrid>
            {kinds.length ? (
                <Section title="This month by narrative">
                    <Card>
                        {kinds.map(([k, v]) => {
                            const meta = KIND_META[k as PlanKind] ?? KIND_META.OTHER;
                            const share = Number(data.collected_this_month) ? Number(v) / Number(data.collected_this_month) : 0;
                            return (
                                <View key={k} style={{ gap: 6 }}>
                                    <View className="flex-row justify-between">
                                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{meta.label}</Text>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12.5 }}>{money(v)}</Text>
                                    </View>
                                    <Progress value={share} />
                                </View>
                            );
                        })}
                    </Card>
                </Section>
            ) : null}
            <Section title="This cycle" action={{ label: 'All plans', onPress: () => onTab('PLANS') }}>
                {data.plans.filter((p) => p.current_cycle).length === 0 ? <Empty icon="calendar-outline" title="No scheduled plans" text="Create a plan with a schedule to track who has paid each cycle." /> : null}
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
                                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                                            Cycle {c.number} · due {day(c.due_on)}
                                            {c.recipient ? ` · pot to ${c.recipient.member.name}` : ''}
                                        </Text>
                                    </View>
                                    <Ionicons name="chevron-forward" size={16} color={theme.textDark} />
                                </View>
                                <Progress value={ratio} tone={ratio >= 1 ? 'success' : 'brand'} />
                                <KV label="Collected" value={`${money(c.collected)} of ${money(c.expected)}`} />
                            </Card>
                        );
                    })}
            </Section>
            {data.recent.length ? (
                <Section title="Latest payments" action={{ label: 'All', onPress: () => onTab('PAYMENTS') }}>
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
                alert('Member added', `${res.data.member?.name} is now a member and joins every mandatory plan.`, undefined, 'success');
                setAdding(false);
                setPhone('');
                void load();
                onChanged();
            } else alert('Not added', errorOf(res, 'Could not add the member.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <View style={{ flex: 1 }}>
                    <SearchBar value={q} onChangeText={setQ} placeholder="Search members" grow={false} />
                </View>
                <SheetButton label="Add" icon="person-add-outline" onPress={() => setAdding(true)} />
            </View>
            <Tabs<'ACTIVE' | 'INACTIVE'>
                value={status}
                onChange={setStatus}
                options={[
                    { value: 'ACTIVE', label: 'Active' },
                    { value: 'INACTIVE', label: 'Inactive' },
                ]}
            />
            {!list ? <Loading /> : null}
            {list && !list.length ? <Empty icon="people-outline" title="No members here" text="Add members by phone, or approve requests to join." /> : null}
            {list && list.length ? (
                <Card padded={false}>
                    {list.map((m, i) => (
                        <Row key={m.id} first={i === 0} avatar={m.name} title={m.name} subtitle={`${m.phone ?? ''} · since ${day(m.joined)}`} onPress={() => setViewing(m)} right={<Pill label={money(m.total_paid, { compact: true })} tone="success" />} />
                    ))}
                </Card>
            ) : null}
            <Sheet visible={adding} onClose={() => setAdding(false)} title="Add a member" subtitle="They need a WaziPOS account on this number. They can belong to other saccos too." footer={<SheetButton label="Add member" icon="person-add-outline" loading={busy} disabled={!phone.trim()} onPress={add} />}>
                <CustomTextField label="Phone number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712345678" />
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
        } else alert('Not changed', errorOf(res, 'Try again.'));
    };
    return (
        <Sheet
            visible={!!member}
            onClose={onClose}
            title={member?.name ?? ''}
            subtitle={member?.phone ?? undefined}
            footer={<SheetButton label={member?.is_active ? 'Deactivate member' : 'Re-activate member'} variant={member?.is_active ? 'danger' : 'primary'} onPress={toggle} />}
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
                                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>{p.title}</Text>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>
                                        Paid {money(p.total_paid)}
                                        {p.arrears.length ? ` · ${p.arrears.length} cycle${p.arrears.length > 1 ? 's' : ''} behind` : ''}
                                    </Text>
                                </View>
                                {p.current_cycle && Number(p.current_cycle.my_due) > 0 ? <Pill label={`Owes ${money(p.current_cycle.my_due)}`} tone="warning" /> : <Pill label="Up to date" tone="success" />}
                            </View>
                        ))}
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5, marginTop: 6 }}>Payments</Text>
                    {data.payments.length ? (
                        <Card padded={false}>
                            {data.payments.map((c: SaccoPayment, i: number) => (
                                <PaymentRow key={c.id} payment={c} first={i === 0} />
                            ))}
                        </Card>
                    ) : (
                        <Text style={{ color: theme.textDark, fontSize: 12.5 }}>No payments yet.</Text>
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
            alert(decision === 'APPROVE' ? 'Approved' : 'Declined', decision === 'APPROVE' ? `${r.name} is now a member.` : `${r.name} was told.`, undefined, 'success');
            void load();
            onChanged();
        } else alert('Not done', errorOf(res, 'Try again.'));
    };
    if (!list) return <Loading />;
    if (!list.length) return <Empty icon="mail-open-outline" title="No requests waiting" text="People who ask to join from Find a sacco show up here." />;
    return (
        <>
            {list.map((r) => (
                <Card key={r.id}>
                    <Row first avatar={r.name} title={r.name} subtitle={`${r.phone ?? ''} · ${day(r.created)}`} />
                    {r.note ? <Text style={{ fontSize: 12.5, paddingHorizontal: 2 }}>“{r.note}”</Text> : null}
                    <View className="flex-row" style={{ gap: 8 }}>
                        <SheetButton label="Decline" variant="secondary" grow onPress={() => decide(r, 'REJECT')} />
                        <SheetButton label="Approve" icon="checkmark" grow onPress={() => decide(r, 'APPROVE')} />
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
            <SheetButton label="New plan" icon="add-circle-outline" onPress={() => setEditing('new')} />
            {plans.length === 0 ? <Empty icon="layers-outline" title="No plans yet" text="Add shares, savings, welfare, subscription or loan repayment plans. Members pay them from their wallets." /> : null}
            {plans.map((p) => (
                <Card key={p.id} onPress={() => onOpen(p.id)}>
                    <View className="flex-row items-center" style={{ gap: 10 }}>
                        <PlanIcon kind={p.kind} />
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{p.title}</Text>
                            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                                {p.frequency === 'FLEXIBLE' ? 'Flexible' : `${money(p.amount)} ${FREQUENCY_LABEL[p.frequency].toLowerCase()}`} · {p.members} member{p.members === 1 ? '' : 's'}
                            </Text>
                        </View>
                        <Pressable onPress={() => setEditing(p)} hitSlop={8}>
                            <Ionicons name="create-outline" size={18} color={theme.primary} />
                        </Pressable>
                    </View>
                    <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                        {!p.is_active ? <Pill label="Closed" /> : null}
                        {p.is_mandatory ? <Pill label="Every member" tone="brand" /> : <Pill label="Opt-in" />}
                        {p.rotation_enabled ? <Pill label="Rotating" tone="info" icon="sync" /> : null}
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
                ...(frequency !== 'FLEXIBLE' ? { amount, ...(start ? { cycle_start: start } : {}), rotation_enabled: rotation } : {}),
                is_mandatory: mandatory,
                is_active: active,
                description,
            });
            if (isOk(res)) {
                alert('Saved', mandatory ? 'Every active member is in this plan.' : 'Members can join it from Community.', undefined, 'success');
                onSaved();
            } else setErr(errorOf(res, 'Could not save the plan.'));
        } finally {
            setBusy(false);
        }
    };

    const flexible = frequency === 'FLEXIBLE';
    return (
        <Sheet visible={!!plan} onClose={onClose} title={existing ? 'Edit plan' : 'New plan'} subtitle="Members pay plans from their WaziPOS wallet." footer={<SheetButton label="Save plan" icon="save-outline" loading={busy} disabled={!title.trim() || (!flexible && !Number(amount))} onPress={save} />}>
            <CustomTextField label="Name" value={title} onChangeText={setTitle} placeholder="e.g. Monthly shares" />
            <ChoiceChips<PlanKind> label="Payment narrative" hint="Every payment to this plan carries this narrative." options={(Object.keys(KIND_META) as PlanKind[]).map((k) => ({ value: k, label: KIND_META[k].label }))} value={kind} onChange={setKind} />
            <ChoiceChips<PlanFrequency>
                label="How often"
                options={(['DAILY', 'WEEKLY', 'FORTNIGHTLY', 'MONTHLY', 'FLEXIBLE'] as PlanFrequency[]).map((f) => ({ value: f, label: FREQUENCY_LABEL[f] }))}
                value={frequency}
                onChange={setFrequency}
                hint={existing ? 'How often and the first due date can change only until money is collected.' : undefined}
            />
            {!flexible ? (
                <FormRow>
                    <CustomTextField label="Per member per cycle (KES)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="e.g. 1000" />
                    <CustomTextField label="First due date" value={start} onChangeText={setStart} placeholder="YYYY-MM-DD (today if blank)" />
                </FormRow>
            ) : null}
            <ToggleRow label="Every member" hint="All active members are in it (e.g. shares, subscription). Otherwise members opt in." value={mandatory} onChange={setMandatory} />
            {!flexible ? <ToggleRow label="Rotate the pot (merry-go-round)" hint="Each cycle's contributions go to the next member, by join order unless you reorder." value={rotation} onChange={setRotation} /> : null}
            {existing ? <ToggleRow label="Open" hint="Closed plans take no new payments." value={active} onChange={setActive} /> : null}
            <CustomTextField label="Description" value={description} onChangeText={setDescription} multiline placeholder="Optional" />
            {err ? <Banner text={err} tone="danger" /> : null}
        </Sheet>
    );
}

function ToggleRow({ label, hint, value, onChange }: { label: string; hint?: string; value: boolean; onChange: (v: boolean) => void }) {
    const { theme } = useListTokens();
    return (
        <View className="flex-row items-center" style={{ gap: 12 }}>
            <View style={{ flex: 1 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{label}</Text>
                {hint ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5, lineHeight: 16 }}>{hint}</Text> : null}
            </View>
            <Switch value={value} onValueChange={onChange} trackColor={{ true: theme.primary, false: undefined }} />
        </View>
    );
}

/* ------------------------------------------------------------------ one plan */

function PlanScreen({ sacco, planId, onBack }: { sacco: string; planId: string; onBack: () => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [plan, setPlan] = useState<PlanDetail | null>(null);
    const [tab, setTab] = useState<'CYCLE' | 'ROTATION' | 'CYCLES'>('CYCLE');
    const [recording, setRecording] = useState<Cycle | null>(null);
    const [loading, setLoading] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await saccoApi.planDetail(sacco, planId);
            if (isOk(res)) setPlan(res.data.plan);
            else alert('Not loaded', errorOf(res, 'Could not load the plan.'));
        } finally {
            setLoading(false);
        }
    }, [sacco, planId]); // eslint-disable-line react-hooks/exhaustive-deps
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
        else alert('Not saved', errorOf(res, 'Could not change the order.'));
    };

    const c = plan?.current_cycle;
    const ratio = c && Number(c.expected) ? Number(c.collected) / Number(c.expected) : 0;
    return (
        <Screen onBack={onBack} title={plan?.title ?? 'Plan'} subtitle={plan ? `${KIND_META[plan.kind].label} · ${plan.frequency === 'FLEXIBLE' ? 'flexible' : `${money(plan.amount)} ${FREQUENCY_LABEL[plan.frequency].toLowerCase()}`}` : undefined} refreshing={loading && !!plan} onRefresh={load}>
            {!plan ? <Loading /> : null}
            {plan && !c ? (
                <>
                    <Hero eyebrow="Collected" title={money(plan.collected_total ?? 0)} subtitle="Flexible plan: members pay any amount, any time." />
                    <Section title={`Members (${plan.enrollments.length})`}>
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
                    <Hero eyebrow={`Cycle ${c.number} · due ${day(c.due_on)}`} title={`${money(c.collected)}`} subtitle={`of ${money(c.expected)} expected from ${plan.enrollments.length} members`}>
                        <View className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'rgba(255,255,255,0.25)' }}>
                            <View className="h-2 rounded-full" style={{ width: `${Math.min(1, ratio) * 100}%`, backgroundColor: '#fff' }} />
                        </View>
                        {c.recipient ? <Text style={{ color: '#fff', fontFamily: theme.font.semibold, fontSize: 12.5 }}>Pot goes to {c.recipient.member.name}</Text> : null}
                    </Hero>
                    <Tabs<'CYCLE' | 'ROTATION' | 'CYCLES'>
                        value={tab}
                        onChange={setTab}
                        options={[
                            { value: 'CYCLE', label: 'Who paid', icon: 'checkmark-done-outline' },
                            ...(plan.rotation_enabled ? [{ value: 'ROTATION' as const, label: 'Rotation order', icon: 'sync-outline' as IconName }] : []),
                            { value: 'CYCLES', label: 'Cycles', icon: 'calendar-outline' },
                        ]}
                    />
                    {tab === 'CYCLE' ? (
                        <Card padded={false}>
                            {c.rows.map((r, i) => {
                                const done = Number(r.owed) <= 0;
                                return <Row key={r.enrollment.id} first={i === 0} avatar={r.enrollment.member.name} title={r.enrollment.member.name} subtitle={`Paid ${money(r.paid)}`} right={<Pill label={done ? 'Paid' : `Owes ${money(r.owed)}`} tone={done ? 'success' : 'warning'} />} />;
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
                                    title={`Cycle ${x.number} · ${day(x.due_on)}`}
                                    subtitle={x.paid_out_at ? `Paid out ${money(x.paid_out_amount)}${x.paid_out_reference ? ` · ${x.paid_out_reference}` : ''}` : x.recipient ? `Pot to ${x.recipient.member.name}` : `${money(x.amount_per_member)} per member`}
                                    right={x.paid_out_at ? <Pill label="Paid out" tone="success" /> : x.recipient ? (
                                        <Pressable onPress={() => setRecording(x)} hitSlop={6}>
                                            <Pill label="Record payout" tone="brand" icon="add" />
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
                alert('Recorded', `${cycle.recipient?.member.name} was notified.`, undefined, 'success');
                onDone();
            } else alert('Not recorded', errorOf(res, 'Try again.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <Sheet visible={!!cycle} onClose={onClose} title={`Cycle ${cycle?.number ?? ''} payout`} subtitle={`Paid from the sacco's account to ${cycle?.recipient?.member.name ?? 'the recipient'}`} footer={<SheetButton label="Record payout" icon="checkmark-done-outline" loading={busy} disabled={!Number(amount)} onPress={save} />}>
            <CustomTextField label="Amount paid (KES)" value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" />
            <CustomTextField label="Reference (e.g. M-Pesa code)" value={reference} onChangeText={setReference} autoCapitalize="characters" />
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
            <Tabs<'' | PlanKind> value={narrative} onChange={setNarrative} options={[{ value: '', label: 'All narratives' }, ...(Object.keys(KIND_META) as PlanKind[]).map((k) => ({ value: k, label: KIND_META[k].label }))]} />
            <Tabs<string> value={plan} onChange={setPlan} options={[{ value: '', label: 'All plans' }, ...plans.map((p) => ({ value: p.id, label: p.title }))]} />
            <Tabs<'' | 'SCHEDULED' | 'IMPROMPTU'>
                value={kind}
                onChange={setKind}
                options={[
                    { value: '', label: 'All' },
                    { value: 'SCHEDULED', label: 'Scheduled' },
                    { value: 'IMPROMPTU', label: 'Impromptu' },
                ]}
            />
            {!list ? <Loading /> : null}
            {list ? <KV label="Received (shown)" value={money(total)} strong /> : null}
            {list && !list.length ? <Empty icon="receipt-outline" title="No payments" /> : null}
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
                alert('Saved', res.data.response_message || 'Officer saved.', undefined, 'success');
                setAdding(false);
                setPhone('');
                void load();
            } else alert('Not saved', errorOf(res, 'Try again.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <>
            <SheetButton label="Appoint an officer" icon="shield-checkmark-outline" onPress={() => setAdding(true)} />
            {!list ? <Loading /> : null}
            {list ? (
                <Card padded={false}>
                    {list.map((o, i) => (
                        <Row
                            key={o.id}
                            first={i === 0}
                            avatar={o.name}
                            title={o.name}
                            subtitle={`${OFFICER_LABEL[o.role]} · ${o.phone ?? ''}`}
                            right={
                                o.role === 'OWNER' ? (
                                    <Pill label="Owner" tone="brand" />
                                ) : (
                                    <Pressable
                                        onPress={async () => {
                                            const res: any = await saccoApi.removeOfficer(sacco, o.id);
                                            if (isOk(res)) void load();
                                            else alert('Not removed', errorOf(res, 'Try again.'));
                                        }}
                                        hitSlop={8}
                                    >
                                        <Ionicons name="trash-outline" size={18} color="#f43f5e" />
                                    </Pressable>
                                )
                            }
                        />
                    ))}
                </Card>
            ) : null}
            <Sheet visible={adding} onClose={() => setAdding(false)} title="Appoint an officer" subtitle="Officers run members, plans and collections here." footer={<SheetButton label="Save" icon="save-outline" loading={busy} disabled={!phone.trim()} onPress={save} />}>
                <CustomTextField label="Phone number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712345678" />
                <ChoiceChips<OfficerRole> label="Role" options={(['CHAIR', 'TREASURER', 'SECRETARY', 'OFFICER'] as OfficerRole[]).map((r) => ({ value: r, label: OFFICER_LABEL[r] }))} value={role} onChange={setRole} />
            </Sheet>
        </>
    );
}

/* ------------------------------------------------------------------ settings */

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
                alert('Saved', 'Sacco details saved.', undefined, 'success');
                onChanged();
            } else alert('Not saved', errorOf(res, 'Try again.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <>
            <Card>
                <CustomTextField label="About the sacco" value={about} onChangeText={setAbout} multiline placeholder="Shown in Find a sacco" />
                <CustomTextField label="Registration number" value={reg} onChangeText={setReg} placeholder="e.g. CS/12345" />
                <ToggleRow label="Listed in Find a sacco" hint="People can find the sacco in Community." value={listed} onChange={setListed} />
                <ToggleRow label="Take requests to join" hint="Officials approve each request." value={requests} onChange={setRequests} />
                <SheetButton label="Save details" icon="save-outline" loading={busy} onPress={save} />
            </Card>
            <Card>
                <KV label="Members pay into" value={data.pays_to ?? 'No payout account'} />
                <SheetButton label="Manage payout account" icon="wallet-outline" variant="secondary" onPress={() => router.push('/payoutAccounts?tab=payoutAccounts' as any)} />
            </Card>
        </>
    );
}
