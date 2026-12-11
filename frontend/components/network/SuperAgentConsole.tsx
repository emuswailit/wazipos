// components/network/SuperAgentConsole.tsx
//
// Super agent console (/superAgent): for the super agent's owner and administrators, once WaziPOS
// has approved it.
//   Agents:            add an existing WaziPOS user (phone / ID) or register a new one (express:
//                      IPRS, ID photos, phone code); approve them once their identity checks and
//                      wallet are done; suspend (their field assistants stop too), reactivate, end.
//   Field assistants:  hired by your agents; you can suspend or end them.
//   Businesses:        everything your agents brought in, with status and flags.
//   Earnings:          the super agent's override (paid into its collection wallet) and what your
//                      people have earned.
// api/networkApi.ts, backend network/views.py superAgentAPIView.

import networkApi, { day, errorOf, isOk, ksh, type Membership, type MemberStatus, type SuperAgentHome } from '@/api/networkApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminSheet, SheetButton } from '@/components/common/listScreen';
import ExpressStaff from '@/components/staff/ExpressStaff';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { Banner, Card, Checklist, EarningsCard, FindPerson, Muted, Page, Pill, Row, Stats, Tabs, TONES } from './kit';

type Tab = 'agents' | 'field' | 'businesses' | 'earnings' | 'add';

export default function SuperAgentConsole() {
    const router = useRouter();
    const [home, setHome] = useState<SuperAgentHome | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [tab, setTab] = useState<Tab>('agents');
    const [member, setMember] = useState<Membership | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await networkApi.superAgent();
            if (isOk(res)) {
                setHome(res.data.data);
                setError(null);
            } else setError(errorOf(res, 'Could not load your super agent.'));
        } finally {
            setLoading(false);
        }
    }, []);
    useFocusEffect(useCallback(() => void load(), [load]));

    if (!home) {
        return (
            <Page title="Super agent" loading={loading} onRefresh={load}>
                {error ? (
                    <>
                        <Banner tone="red">{error}</Banner>
                        <SheetButton variant="secondary" label="My network" onPress={() => router.push('/myNetwork' as any)} />
                    </>
                ) : (
                    <Muted>Loading…</Muted>
                )}
            </Page>
        );
    }

    const { profile, members, businesses, earnings } = home;
    const agents = members.filter((m) => m.role === 'AGENT');
    const fas = members.filter((m) => m.role === 'FIELD_ASSISTANT');
    const pendingAgents = agents.filter((m) => m.status === 'PENDING').length;
    const approved = profile.status === 'APPROVED';

    return (
        <Page title={profile.title} subtitle="Your network of agents and field assistants." loading={loading} onRefresh={load}>
            {!approved ? <Banner tone="red">{profile.status_label}: {profile.review_note || 'your network is paused.'}</Banner> : null}
            {!profile.wallet ? <Banner>Open the super agent's collection wallet: its earnings are paid into it.</Banner> : null}
            <Stats
                items={[
                    { label: 'Agents', value: String(agents.filter((a) => a.status === 'ACTIVE').length) },
                    { label: 'Waiting for you', value: String(pendingAgents), color: pendingAgents ? TONES.amber : undefined },
                    { label: 'Field assistants', value: String(fas.filter((a) => a.status === 'ACTIVE').length) },
                    { label: 'Businesses', value: String(businesses.length) },
                    { label: 'Your people earned', value: ksh(home.network_earnings.agents) },
                ]}
            />
            <Tabs<Tab>
                value={tab}
                onChange={setTab}
                options={[
                    { key: 'agents', label: 'Agents', count: agents.length },
                    { key: 'field', label: 'Field assistants', count: fas.length },
                    { key: 'businesses', label: 'Businesses', count: businesses.length },
                    { key: 'earnings', label: 'Earnings' },
                    ...(approved ? [{ key: 'add' as Tab, label: '+ Add agent' }] : []),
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
                                right={<Pill status={m.status} label={m.status === 'PENDING' && m.role === 'AGENT' ? 'To approve' : undefined} />}
                                onPress={() => setMember(m)}
                            />
                        ))
                    ) : (
                        <Muted>{tab === 'agents' ? 'No agents yet. Add your first one.' : 'Your agents hire field assistants from their agent desk.'}</Muted>
                    )}
                </Card>
            ) : null}

            {tab === 'businesses' ? (
                <Card>
                    {businesses.length ? (
                        businesses.map((b) => (
                            <Row
                                key={b.id}
                                title={`${b.title} · ${b.entity_type}`}
                                sub={`${b.agent} · ${day(b.onboarded_at)}${b.flags.length ? ` · ${b.flags.length} flag(s): held until WaziPOS clears them` : ''}`}
                                right={<Pill status={b.flags.length ? 'HELD' : b.status} label={b.flags.length ? 'Flagged' : b.status_label} />}
                            />
                        ))
                    ) : (
                        <Muted>No businesses yet.</Muted>
                    )}
                </Card>
            ) : null}

            {tab === 'earnings' ? <EarningsCard earnings={earnings} payTo={`${profile.title}'s collection wallet${profile.wallet ? ` (${profile.wallet.account_number})` : ''}`} /> : null}

            {tab === 'add' ? (
                <>
                    <Card title="Add an existing WaziPOS user" icon="person-add-outline">
                        <Muted>
                            Agents need an IPRS-checked national ID, both ID photos, a confirmed phone and email, and their own WaziPOS wallet. You approve them once those are done. One person can
                            only be in one network, in one role.
                        </Muted>
                        <FindPerson
                            find={networkApi.findAgent}
                            actionLabel="Add as agent"
                            onPick={async (id) => {
                                const res: any = await networkApi.addAgent(id);
                                if (isOk(res)) {
                                    await load();
                                    setTab('agents');
                                } else throw new Error(errorOf(res, 'Not added.'));
                            }}
                        />
                    </Card>
                    <Card title="Register someone new" icon="id-card-outline">
                        <Muted>Not on WaziPOS yet: check their ID with IPRS, take both ID photos and confirm their phone, in one go. Pick “Agent”.</Muted>
                        <View style={{ minHeight: 400 }}>
                            <ExpressStaff network />
                        </View>
                    </Card>
                </>
            ) : null}

            {member ? (
                <MemberSheet
                    member={member}
                    approve={networkApi.approveAgent}
                    setStatus={networkApi.setMemberStatusAsSuperAgent}
                    onClose={() => setMember(null)}
                    onChanged={async () => {
                        setMember(null);
                        await load();
                    }}
                />
            ) : null}
        </Page>
    );
}

/** One member: identity checks, approve (pending agents), suspend / reactivate / end. */
export function MemberSheet({
    member: m,
    approve,
    setStatus,
    onClose,
    onChanged,
}: {
    member: Membership;
    approve?: (membership: string) => Promise<any>;
    setStatus: (membership: string, status: MemberStatus, note?: string) => Promise<any>;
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
                alert('Saved', res.data.response_message || 'Saved', undefined, 'success');
                onChanged();
            } else alert('Not saved', errorOf(res, 'Not saved.'));
        } finally {
            setBusy(null);
        }
    };
    const needNote = (status: MemberStatus) => {
        if (!note.trim()) return alert('Add a note', 'Say why: they are told.');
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
                    {m.status === 'ACTIVE' ? <SheetButton variant="secondary" label="Suspend" loading={busy === 'SUSPENDED'} onPress={() => needNote('SUSPENDED')} /> : null}
                    {m.status === 'SUSPENDED' ? <SheetButton label="Reactivate" loading={busy === 'ACTIVE'} onPress={() => run('ACTIVE', () => setStatus(m.id, 'ACTIVE'))} /> : null}
                    <SheetButton variant="danger" label="End" loading={busy === 'ENDED'} onPress={() => needNote('ENDED')} />
                    {m.status === 'PENDING' && approve ? (
                        <SheetButton
                            grow
                            label="Approve"
                            icon="checkmark"
                            disabled={!!m.identity && !m.identity.every((c) => c.ok)}
                            loading={busy === 'approve'}
                            onPress={() => run('approve', () => approve(m.id))}
                        />
                    ) : null}
                </View>
            }
        >
            <View style={{ gap: 12 }}>
                <Muted>{[m.user.phone, m.user.email].filter(Boolean).join(' · ')}</Muted>
                {m.agent_name ? <Muted>Agent: {m.agent_name}</Muted> : null}
                {m.earned !== undefined ? <Muted>Earned {ksh(m.earned)} · paid {ksh(m.paid)}</Muted> : null}
                {m.grace_until ? <Banner>Moved in from the old agent scheme: checks due by {day(m.grace_until)}. Earnings are held until then.</Banner> : null}
                {m.identity ? (
                    <>
                        <Checklist items={m.identity} />
                        {!m.identity.every((c) => c.ok) ? <Banner>They finish these in WaziPOS → My network. You can approve once all are done.</Banner> : null}
                    </>
                ) : null}
                {m.note ? <Banner tone="blue">{m.note}</Banner> : null}
                {m.status === 'ACTIVE' && m.blocked_reason ? (
                    <Banner tone="red">Can't work for now: {m.blocked_reason.replace(/^Your /, 'their ').replace(/^You are/, 'they are')}</Banner>
                ) : null}
                {m.role === 'AGENT' ? <Muted>Suspending or ending an agent also stops their field assistants.</Muted> : null}
                <CustomTextField label="Note (needed to suspend or end)" value={note} onChangeText={setNote} multiline />
            </View>
        </AdminSheet>
    );
}
