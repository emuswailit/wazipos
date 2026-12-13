// components/network/SuperAgentConsole.tsx
//
// Super agent console (/superAgent): for the super agent's owner and administrators, once WaziPOS
// has approved it.
//   Agents:            add an existing WaziPOS user (phone / ID) or register a new one (express:
//                      IPRS, ID photos, phone code); approve them once their identity checks and
//                      wallet are done; suspend (their field assistants stop too), reactivate, end.
//   Field assistants:  hired by your agents; you can suspend or end them.
//   Businesses:        everything your agents brought in, with status and flags; move an agent's
//                      businesses (all or some) to another working agent — e.g. when they leave.
//   Earnings:          the super agent's override (paid into its collection wallet) and what your
//                      people have earned.
// api/networkApi.ts, backend network/views.py superAgentAPIView.

import networkApi, { day, errorOf, isOk, ksh, type Membership, type MemberStatus, type NetworkBusiness, type SuperAgentAdministrator, type SuperAgentHome } from '@/api/networkApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminSheet, SheetButton, useListTokens } from '@/components/common/listScreen';
import ExpressStaff from '@/components/staff/ExpressStaff';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Banner, Body, Card, Checklist, EarningsCard, FindPerson, Muted, OptionPicker, Page, Pill, Row, StatementCard, Stats, Tabs, TONES } from './kit';
import { t } from '@/utils/i18n';

type Tab = 'agents' | 'field' | 'businesses' | 'earnings' | 'add';

export default function SuperAgentConsole() {
    const router = useRouter();
    const [home, setHome] = useState<SuperAgentHome | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<Tab>('agents');
    const [member, setMember] = useState<Membership | null>(null);
    const [move, setMove] = useState<{ from?: string } | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await networkApi.superAgent();
            if (isOk(res)) {
                setHome(res.data.data);
                setError(null);
            } else setError(errorOf(res, t("Could not load your super agent.")));
        } finally {
            setLoading(false);
        }
    }, []);
    useFocusEffect(useCallback(() => void load(), [load]));

    if (!home) {
        return (
            <Page title={t('Super agent')} loading={loading} onRefresh={load}>
                {error ? (
                    <>
                        <Banner tone="red">{error}</Banner>
                        <SheetButton variant="secondary" label={t('My network')} onPress={() => router.push('/myNetwork' as any)} />
                    </>
                ) : (
                    <Muted>{t('Loading…')}</Muted>
                )}
            </Page>
        );
    }

    const { profile, members, businesses, earnings } = home;
    const agents = members.filter((m) => m.role === 'AGENT');
    const fas = members.filter((m) => m.role === 'FIELD_ASSISTANT');
    const pendingAgents = agents.filter((m) => m.status === 'PENDING').length;
    const orphaned = businesses.filter((b) => b.agent_working === false && b.status !== 'CLAWED_BACK');
    const approved = profile.status === 'APPROVED';

    return (
        <Page title={profile.title} subtitle={t('Your network of agents and field assistants.')} loading={loading} onRefresh={load}>
            {!approved ? <Banner tone="red">{profile.status_label}: {profile.review_note || t('your network is paused.')}</Banner> : null}
            {!profile.wallet ? <Banner>{t('Open the super agent\'s collection wallet: its earnings are paid into it.')}</Banner> : null}
            <Stats
                items={[
                    { label: t('Agents'), value: String(agents.filter((a) => a.status === 'ACTIVE').length) },
                    { label: t('Waiting for you'), value: String(pendingAgents), color: pendingAgents ? TONES.amber : undefined },
                    { label: t('Field assistants'), value: String(fas.filter((a) => a.status === 'ACTIVE').length) },
                    { label: t('Businesses'), value: String(businesses.length) },
                    { label: t('Your people earned'), value: ksh(home.network_earnings.agents) },
                ]}
            />
            <Tabs<Tab>
                value={tab}
                onChange={setTab}
                options={[
                    { key: 'agents', label: t('Agents'), count: agents.length },
                    { key: 'field', label: t('Field assistants'), count: fas.length },
                    { key: 'businesses', label: t('Businesses'), count: businesses.length },
                    { key: 'earnings', label: t('Earnings') },
                    ...(approved ? [{ key: 'add' as Tab, label: t('+ Add agent') }] : []),
                ]}
            />

            {tab === 'agents' || tab === 'field' ? (
                <Card>
                    {(tab === 'agents' ? agents : fas).length ? (
                        (tab === 'agents' ? agents : fas).map((m) => (
                            <Row
                                key={m.id}
                                title={m.user.name}
                                sub={[
                                    m.user.phone,
                                    m.agent_name ? `for ${m.agent_name}` : null,
                                    m.businesses !== undefined ? `${m.businesses} businesses` : null,
                                    `earned ${ksh(m.earned)}`,
                                    m.grace_until ? `checks due ${day(m.grace_until)}` : null,
                                    m.status === 'ACTIVE' && m.blocked_reason ? `off: ${m.blocked_reason.replace(/^Your /, 'their ')}` : null,
                                ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                right={<Pill status={m.status} label={m.status === 'PENDING' && m.role === 'AGENT' ? t('To approve') : undefined} />}
                                onPress={() => setMember(m)}
                            />
                        ))
                    ) : (
                        <Muted>{tab === 'agents' ? t('No agents yet. Add your first one.') : t('Your agents hire field assistants from their agent desk.')}</Muted>
                    )}
                </Card>
            ) : null}

            {tab === 'businesses' ? (
                <Card>
                    {orphaned.length ? (
                        <Banner tone="red">{t('{count} business(es) have no working agent (they left or are suspended). Move them to another agent so they keep their support.', { count: orphaned.length })}
                        </Banner>
                    ) : null}
                    {approved && businesses.length ? <SheetButton variant="secondary" icon="swap-horizontal-outline" label={t('Move businesses to another agent')} onPress={() => setMove({})} /> : null}
                    {businesses.length ? (
                        businesses.map((b) => (
                            <Row
                                key={b.id}
                                title={`${b.title} · ${b.entity_type}`}
                                sub={[
                                    b.agent + (b.agent_working === false ? ' (not working)' : ''),
                                    day(b.onboarded_at),
                                    b.moved_at ? `moved ${day(b.moved_at)}${b.onboarded_by ? `, brought in by ${b.onboarded_by}` : ''}` : null,
                                    b.flags.length ? `${b.flags.length} flag(s): held until WaziPOS clears them` : null,
                                ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                right={<Pill status={b.flags.length ? 'HELD' : b.agent_working === false ? 'SUSPENDED' : b.status} label={b.flags.length ? t('Flagged') : b.agent_working === false ? t('No agent') : b.status_label} />}
                            />
                        ))
                    ) : (
                        <Muted>{t('No businesses yet.')}</Muted>
                    )}
                </Card>
            ) : null}

            {tab === 'earnings' ? (
                <>
                    <EarningsCard earnings={earnings} payTo={t("{title}'s collection wallet{value}", { title: profile.title, value: profile.wallet ? ` (${profile.wallet.account_number})` : '' })} />
                    <StatementCard who="super_agent" />
                </>
            ) : null}

            {tab === 'add' ? (
                <>
                    <Card title={t('Add an existing WaziPOS user')} icon="person-add-outline">
                        <Muted>
                            {t('Agents need an IPRS-checked national ID, both ID photos, a confirmed phone and email, and their own WaziPOS wallet. You approve them once those are done. One person can only be in one network, in one role.')}
                        </Muted>
                        <FindPerson
                            find={networkApi.findAgent}
                            actionLabel={t('Add as agent')}
                            onPick={async (id) => {
                                const res: any = await networkApi.addAgent(id);
                                if (isOk(res)) {
                                    await load();
                                    setTab('agents');
                                } else throw new Error(errorOf(res, t("Not added.")));
                            }}
                        />
                    </Card>
                    <Card title={t('Register someone new')} icon="id-card-outline">
                        <Muted>{t('Not on WaziPOS yet: check their ID with IPRS, take both ID photos and confirm their phone, in one go. Pick “Agent”.')}</Muted>
                        <View style={{ minHeight: 400 }}>
                            <ExpressStaff network />
                        </View>
                    </Card>
                    <AdministratorsCard />
                </>
            ) : null}

            {member ? (
                <MemberSheet
                    member={member}
                    approve={networkApi.approveAgent}
                    setStatus={networkApi.setMemberStatusAsSuperAgent}
                    onMove={approved && member.role === 'AGENT' && (member.businesses ?? 0) > 0 ? () => {
                        setMove({ from: member.id });
                        setMember(null);
                    } : undefined}
                    onClose={() => setMember(null)}
                    onChanged={async () => {
                        setMember(null);
                        await load();
                    }}
                />
            ) : null}
            {move ? (
                <MoveSheet
                    agents={agents}
                    businesses={businesses}
                    from={move.from}
                    onClose={() => setMove(null)}
                    onMoved={async () => {
                        setMove(null);
                        await load();
                    }}
                />
            ) : null}
        </Page>
    );
}

/** Hand an agent's businesses (all, or the ones ticked) to another working agent. */
function MoveSheet({ agents, businesses, from: initialFrom, onClose, onMoved }: {
    agents: Membership[];
    businesses: NetworkBusiness[];
    from?: string;
    onClose: () => void;
    onMoved: () => void;
}) {
    const alert = useAlert();
    const { theme } = useListTokens();
    const [from, setFrom] = useState(initialFrom ?? '');
    const [to, setTo] = useState('');
    const [picked, setPicked] = useState<string[]>([]);
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const src = agents.find((a) => a.id === from);
    const theirs = businesses.filter((b) => src && b.agent_id === src.agent && b.status !== 'CLAWED_BACK');
    const targets = agents.filter((a) => a.id !== from && a.status === 'ACTIVE' && a.working !== false);
    const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));
    const save = async () => {
        if (!from || !to) return alert(t('Pick both agents'), t('Choose whose businesses to move, and to whom.'));
        setBusy(true);
        try {
            const res: any = await networkApi.moveBusinesses(from, to, picked, note.trim() || undefined);
            if (isOk(res)) {
                alert(t('Moved'), t('{value} business(es) moved.', { value: res.data.result?.moved ?? '' }), undefined, 'success');
                onMoved();
            } else alert(t('Not moved'), errorOf(res, t("Not moved.")));
        } finally {
            setBusy(false);
        }
    };
    return (
        <AdminSheet
            visible
            onClose={onClose}
            title={t('Move businesses')}
            icon="swap-horizontal-outline"
            footer={<SheetButton grow label={picked.length ? t('Move {count} business(es)', { count: picked.length }) : t('Move all {count}', { count: theirs.length })} icon="swap-horizontal-outline" loading={busy} disabled={!from || !to || !theirs.length} onPress={save} />}
        >
            <View style={{ gap: 12 }}>
                <Muted>
                    {t('The new agent supports them and earns their usage share from today. Bounties not yet earned are not paid on moved businesses. Open leads move with them.')}
                </Muted>
                <OptionPicker
                    label={t('From agent')}
                    required
                    value={from}
                    onChange={(v) => {
                        setFrom(v);
                        setPicked([]);
                    }}
                    options={agents.filter((a) => (a.businesses ?? 0) > 0).map((a) => ({ value: a.id, label: t('{name} · {businesses} business(es){value}', { name: a.user.name, businesses: a.businesses, value: a.status === 'ENDED' ? t(' · left') : a.status !== 'ACTIVE' ? ` · ${a.status.toLowerCase()}` : '' }) }))}
                />
                <OptionPicker
                    label={t('To agent')}
                    required
                    value={to}
                    onChange={setTo}
                    options={targets.map((a) => ({ value: a.id, label: `${a.user.name}${a.businesses !== undefined ? ` · ${a.businesses} business(es)` : ''}` }))}
                    placeholder={targets.length ? t('Choose') : t('No other working agent')}
                />
                {theirs.length ? (
                    <View style={{ gap: 4 }}>
                        <Body bold>{t('Their businesses (tick some, or move all)')}</Body>
                        {theirs.map((b) => {
                            const on = picked.includes(b.entity);
                            return (
                                <Pressable key={b.id} onPress={() => toggle(b.entity)} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', paddingVertical: 6 }}>
                                    <Text style={{ fontSize: 16, color: on ? TONES.green : TONES.grey }}>{on ? '☑' : '☐'}</Text>
                                    <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.regular, fontSize: 13.5 }}>
                                        {b.title} · {b.status_label}
                                    </Text>
                                </Pressable>
                            );
                        })}
                    </View>
                ) : from ? (
                    <Muted>{t('This agent has no businesses to move.')}</Muted>
                ) : null}
                <CustomTextField label={t('Note (optional, the agents are told)')} value={note} onChangeText={setNote} multiline />
            </View>
        </AdminSheet>
    );
}

/** One member: identity checks, approve (pending agents), suspend / reactivate / end. */
export function MemberSheet({
    member: m,
    approve,
    setStatus,
    onMove,
    onClose,
    onChanged,
}: {
    member: Membership;
    approve?: (membership: string) => Promise<any>;
    setStatus: (membership: string, status: MemberStatus, note?: string) => Promise<any>;
    /** Super agents: move this agent's businesses to another agent. */
    onMove?: () => void;
    onClose: () => void;
    onChanged: () => void;
}) {
    const alert = useAlert();
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const run = async (key: string, fn: () => Promise<any>) => {
        setBusy(key);
        try {
            const res: any = await fn();
            if (isOk(res)) {
                alert(t('Saved'), res.data.response_message || t('Saved'), undefined, 'success');
                onChanged();
            } else alert(t('Not saved'), errorOf(res, 'Not saved.'));
        } finally {
            setBusy(null);
        }
    };
    const needNote = (status: MemberStatus) => {
        if (!note.trim()) return alert(t('Add a note'), t('Say why: they are told.'));
        void run(status, () => setStatus(m.id, status, note.trim()));
    };
    return (
        <AdminSheet
            visible
            onClose={onClose}
            title={m.user.name}
            subtitle={`${m.role_label} · ${m.status.toLowerCase()}`}
            icon="person-outline"
            footer={
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                    {onMove ? <SheetButton variant="secondary" label={t('Move their businesses')} icon="swap-horizontal-outline" onPress={onMove} /> : null}
                    {m.status === 'ACTIVE' ? <SheetButton variant="secondary" label={t('Suspend')} loading={busy === 'SUSPENDED'} onPress={() => needNote('SUSPENDED')} /> : null}
                    {m.status === 'SUSPENDED' ? <SheetButton label={t('Reactivate')} loading={busy === 'ACTIVE'} onPress={() => run('ACTIVE', () => setStatus(m.id, 'ACTIVE'))} /> : null}
                    {m.status !== 'ENDED' ? <SheetButton variant="danger" label={t('End')} loading={busy === 'ENDED'} onPress={() => needNote('ENDED')} /> : null}
                    {m.status === 'PENDING' && approve ? (
                        <SheetButton
                            grow
                            label={t('Approve')}
                            icon="checkmark"
                            disabled={(!!m.identity && !m.identity.every((c) => c.ok)) || m.terms_accepted === false}
                            loading={busy === 'approve'}
                            onPress={() => run('approve', () => approve(m.id))}
                        />
                    ) : null}
                </View>
            }
        >
            <View style={{ gap: 12 }}>
                <Muted>{[m.user.phone, m.user.email].filter(Boolean).join(' · ')}</Muted>
                {m.agent_name ? <Muted>{t('Agent: {agent_name}', { agent_name: m.agent_name })}</Muted> : null}
                {m.earned !== undefined ? <Muted>{t('Earned {earned} · paid {paid}', { earned: ksh(m.earned), paid: ksh(m.paid) })}</Muted> : null}
                {m.grace_until ? <Banner>{t('Moved in from the old agent scheme: checks due by {day}. Earnings are held until then.', { day: day(m.grace_until) })}</Banner> : null}
                {m.identity ? (
                    <>
                        <Checklist items={m.identity} />
                        {!m.identity.every((c) => c.ok) ? <Banner>{t('They finish these in WaziPOS → My network. You can approve once all are done.')}</Banner> : null}
                    </>
                ) : null}
                {m.note ? <Banner tone="blue">{m.note}</Banner> : null}
                {m.status === 'ENDED' ? <Banner tone="red">{t('Left the network. Move their businesses to another agent.')}</Banner> : null}
                {m.terms_accepted === false && m.status !== 'ENDED' ? <Banner>{t('They haven\'t accepted the {role_label} terms yet (WaziPOS → My network).', { role_label: m.role_label.toLowerCase() })}</Banner> : null}
                {m.status === 'ACTIVE' && m.blocked_reason ? (
                    <Banner tone="red">{t('Can\'t work for now:')} {m.blocked_reason.replace(/^Your /, 'their ').replace(/^You are/, 'they are')}</Banner>
                ) : null}
                {m.role === 'AGENT' ? <Muted>{t('Suspending or ending an agent also stops their field assistants.')}</Muted> : null}
                <CustomTextField label={t('Note (needed to suspend or end)')} value={note} onChangeText={setNote} multiline />
            </View>
        </AdminSheet>
    );
}

/** The super agent's administrators: the owner makes active office staff administrators (they add and approve agents). */
function AdministratorsCard() {
    const alert = useAlert();
    const [rows, setRows] = useState<SuperAgentAdministrator[]>([]);
    const [isOwner, setIsOwner] = useState(false);
    const [phone, setPhone] = useState('');
    const [idNumber, setIdNumber] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const take = (res: any) => {
        setRows(res.data.data?.administrators ?? []);
        setIsOwner(!!res.data.data?.is_owner);
    };
    const load = useCallback(async () => {
        const res: any = await networkApi.administrators();
        if (isOk(res)) take(res);
    }, []);
    useFocusEffect(useCallback(() => void load(), [load]));
    const add = async () => {
        if (!phone.trim() && !idNumber.trim()) return alert(t('Who?'), t('Enter their phone number or national ID number.'));
        setBusy('add');
        try {
            const res: any = await networkApi.addAdministrator(idNumber.trim() ? { id_number: idNumber.trim() } : { phone: phone.trim() });
            if (isOk(res)) {
                take(res);
                setPhone('');
                setIdNumber('');
            } else alert(t('Not added'), errorOf(res, t("Not added.")));
        } finally {
            setBusy(null);
        }
    };
    const remove = async (a: SuperAgentAdministrator) => {
        setBusy(a.id);
        try {
            const res: any = await networkApi.removeAdministrator(a.id);
            if (isOk(res)) take(res);
            else alert(t('Not removed'), errorOf(res, t("Not removed.")));
        } finally {
            setBusy(null);
        }
    };
    return (
        <Card title={t('Administrators')} icon="shield-checkmark-outline">
            <Muted>
                {t('Administrators add and approve agents and move businesses. They must be active office staff here (register them above as “Office staff”) and can\'t be agents or field assistants. Someone who stops working here stops being an administrator.')}
            </Muted>
            {rows.map((a) => (
                <Row
                    key={a.id}
                    title={`${a.name}${a.is_owner ? ' · owner' : ''}${a.is_business_administrator ? ' · business administrator' : ''}`}
                    sub={a.phone ?? ''}
                    right={
                        !a.active ? (
                            <Pill status="ENDED" label={t('Left: not counted')} />
                        ) : isOwner && !a.is_owner && !a.is_business_administrator ? (
                            <SheetButton variant="ghost" label={t('Remove')} loading={busy === a.id} onPress={() => remove(a)} />
                        ) : undefined
                    }
                />
            ))}
            {isOwner ? (
                <>
                    <CustomTextField label={t('Office staff member\'s phone number')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
                    <CustomTextField label={t('or their national ID number')} value={idNumber} onChangeText={setIdNumber} keyboardType="number-pad" />
                    <SheetButton label={t('Make administrator')} icon="add" loading={busy === 'add'} onPress={add} />
                </>
            ) : (
                <Muted>{t('Only the owner changes administrators.')}</Muted>
            )}
        </Card>
    );
}
