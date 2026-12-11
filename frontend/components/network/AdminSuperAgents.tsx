// components/network/AdminSuperAgents.tsx
//
// Admin → Super agents (WaziPOS admins). WaziPOS approves super agents only; their agents and
// field assistants are approved inside the network.
//   Super agents:  applications with the full checklist, owner ID photos, certificate / CR12,
//                  approve / reject / suspend / reinstate (suspension pauses the whole network).
//   Businesses:    every business an agent brought in; flagged ones (duplicates, far check-in…)
//                  earn nothing until cleared; clawback cancels unpaid earnings for a bad one.
//   Earnings:      all earnings, held ones released by hand.
//   Payouts:       payout cycles (days set in System settings); the super admin can run the
//                  daily job now. Payouts leave the escrow till with the super admin's OTP.
//                  Withholding tax report per cycle (CSV for iTax).
// api/networkApi.ts, backend network/views.py adminAPIView.

import networkApi, { day, errorOf, isOk, ksh, type Earning, type NetworkBusiness, type SuperAgentProfile, type SuperAgentStatus, type WhtReport } from '@/api/networkApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminSheet, SheetButton } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { isPlatformAdmin, isSuperUser } from '@/utils/platformAdmin';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Image, View } from 'react-native';
import { Banner, Body, Card, Checklist, Muted, Page, Pill, Row, Stats, Tabs, TONES } from './kit';
import { downloadNetworkCsv, openSuperAgentDocument } from './openDocument';

type Tab = 'super_agents' | 'businesses' | 'earnings' | 'payouts';
type Cycle = { id: string; starts: string; ends: string; status: string; payouts: number; total: string; paid: string };

export default function AdminSuperAgents() {
    const { user } = useAuth() as any;
    const [tab, setTab] = useState<Tab>('super_agents');
    if (!isPlatformAdmin(user)) {
        return (
            <Page title="Super agents">
                <Banner tone="red">WaziPOS admins only.</Banner>
            </Page>
        );
    }
    return (
        <Page title="Agent network" subtitle="Super agents run networks of agents and field assistants. WaziPOS approves super agents; they approve their own people.">
            <Tabs<Tab>
                value={tab}
                onChange={setTab}
                options={[
                    { key: 'super_agents', label: 'Super agents' },
                    { key: 'businesses', label: 'Businesses' },
                    { key: 'earnings', label: 'Earnings' },
                    { key: 'payouts', label: 'Payouts' },
                ]}
            />
            {tab === 'super_agents' ? <SuperAgentsTab /> : tab === 'businesses' ? <BusinessesTab /> : tab === 'earnings' ? <EarningsTab /> : <PayoutsTab superuser={isSuperUser(user)} />}
        </Page>
    );
}

// ---------------------------------------------------------------- super agents

function SuperAgentsTab() {
    const [status, setStatus] = useState<SuperAgentStatus | ''>('PENDING');
    const [rows, setRows] = useState<SuperAgentProfile[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [open, setOpen] = useState<string | null>(null);
    const load = useCallback(async () => {
        const res: any = await networkApi.adminSuperAgents(status);
        if (isOk(res)) {
            setRows(res.data.super_agents ?? []);
            setError(null);
        } else setError(errorOf(res, 'Could not load super agents.'));
    }, [status]);
    useFocusEffect(useCallback(() => void load(), [load]));

    return (
        <>
            <Tabs<SuperAgentStatus | ''>
                value={status}
                onChange={setStatus}
                options={[
                    { key: 'PENDING', label: 'To review' },
                    { key: 'APPROVED', label: 'Approved' },
                    { key: 'DRAFT', label: 'Drafts' },
                    { key: 'SUSPENDED', label: 'Suspended' },
                    { key: 'REJECTED', label: 'Rejected' },
                    { key: '', label: 'All' },
                ]}
            />
            {error ? <Banner tone="red">{error}</Banner> : null}
            <Card>
                {rows.length ? (
                    rows.map((p) => (
                        <Row
                            key={p.id}
                            title={p.title}
                            sub={`${p.owner?.name ?? '—'} · ${p.registration_number || 'no reg. no.'} · ${p.counts.agents} agents · ${p.counts.businesses} businesses${p.submitted_at ? ` · sent ${day(p.submitted_at)}` : ''}`}
                            right={<Pill status={p.status} label={p.is_house ? 'House' : p.status_label} />}
                            onPress={() => setOpen(p.id)}
                        />
                    ))
                ) : (
                    <Muted>None here.</Muted>
                )}
            </Card>
            {open ? <SuperAgentSheet id={open} onClose={() => setOpen(null)} onChanged={load} /> : null}
        </>
    );
}

function SuperAgentSheet({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => void }) {
    const alert = useAlert();
    const [p, setP] = useState<SuperAgentProfile | null>(null);
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const load = useCallback(async () => {
        const res: any = await networkApi.adminSuperAgent(id);
        if (isOk(res)) setP(res.data.super_agent);
        else setError(errorOf(res, 'Could not load.'));
    }, [id]);
    useFocusEffect(useCallback(() => void load(), [load]));

    const review = async (decision: 'APPROVE' | 'REJECT' | 'SUSPEND' | 'REINSTATE') => {
        if (decision !== 'APPROVE' && !note.trim()) return setError('Write a note: the super agent sees it.');
        setBusy(decision);
        setError(null);
        try {
            const res: any = await networkApi.reviewSuperAgent(id, decision, note.trim() || undefined);
            if (isOk(res)) {
                alert('Saved', res.data.response_message || 'Saved', undefined, 'success');
                onChanged();
                await load();
            } else setError(errorOf(res, 'Not saved.'));
        } finally {
            setBusy(null);
        }
    };
    const doc = async (d: 'certificate' | 'cr12') => {
        const err = await openSuperAgentDocument(id, d);
        if (err) alert('Not opened', err);
    };
    const ready = !!p && p.checklist.every((c) => c.ok);

    return (
        <AdminSheet
            visible
            onClose={onClose}
            title={p?.title ?? 'Super agent'}
            subtitle={p ? `${p.status_label}${p.is_house ? ' · WaziPOS house network' : ''}` : undefined}
            icon="business-outline"
            width={760}
            footer={
                p && !p.is_house ? (
                    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                        {p.status === 'PENDING' ? (
                            <>
                                <SheetButton variant="danger" label="Reject" loading={busy === 'REJECT'} onPress={() => review('REJECT')} />
                                <SheetButton grow label="Approve" icon="checkmark" disabled={!ready} loading={busy === 'APPROVE'} onPress={() => review('APPROVE')} />
                            </>
                        ) : null}
                        {p.status === 'APPROVED' ? <SheetButton variant="danger" label="Suspend network" loading={busy === 'SUSPEND'} onPress={() => review('SUSPEND')} /> : null}
                        {p.status === 'SUSPENDED' ? <SheetButton grow label="Reinstate" loading={busy === 'REINSTATE'} onPress={() => review('REINSTATE')} /> : null}
                    </View>
                ) : undefined
            }
        >
            {!p ? (
                error ? <Banner tone="red">{error}</Banner> : <Muted>Loading…</Muted>
            ) : (
                <View style={{ gap: 14 }}>
                    <Stats
                        items={[
                            { label: 'Agents', value: String(p.counts.agents) },
                            { label: 'Field assistants', value: String(p.counts.field_assistants) },
                            { label: 'Businesses', value: String(p.counts.businesses) },
                        ]}
                    />
                    <Body bold>Registration</Body>
                    <Muted>
                        {p.registration_kind === 'COMPANY' ? 'Company' : 'Business name'} · {p.registered_name || '—'} · No. {p.registration_number || '—'} · KRA PIN {p.kra_pin || '—'}
                    </Muted>
                    <Muted>
                        {[p.road, p.town, p.sub_county, p.county].filter(Boolean).join(', ') || 'No address'}
                        {p.location ? ` · GPS ${p.location.lat.toFixed(5)}, ${p.location.lng.toFixed(5)}` : ' · no GPS pin'}
                    </Muted>
                    <Muted>Collection wallet: {p.wallet?.account_number ?? 'not open'}</Muted>
                    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                        <SheetButton variant="secondary" icon="document-text-outline" label="Certificate" disabled={!p.has_certificate} onPress={() => doc('certificate')} />
                        {p.registration_kind === 'COMPANY' ? (
                            <SheetButton variant="secondary" icon="document-text-outline" label="CR12" disabled={!p.has_cr12} onPress={() => doc('cr12')} />
                        ) : null}
                    </View>
                    <Body bold>Owner</Body>
                    <Muted>{[p.owner?.name, p.owner?.phone, p.owner?.email].filter(Boolean).join(' · ')}</Muted>
                    <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
                        {(['FRONT', 'BACK'] as const).map((side) =>
                            p.owner_id_photos?.[side] ? (
                                <Image key={side} source={{ uri: p.owner_id_photos[side]! }} style={{ width: 220, height: 140, borderRadius: 10 }} resizeMode="cover" />
                            ) : (
                                <Pill key={side} status="REJECTED" label={`No ID ${side.toLowerCase()} photo`} />
                            ),
                        )}
                    </View>
                    <Body bold>Checklist</Body>
                    <Checklist items={p.checklist} />
                    {!ready && p.status === 'PENDING' ? <Banner>Approve becomes available once every item is done.</Banner> : null}
                    {p.review_note ? <Banner tone="blue">Last note: {p.review_note}</Banner> : null}
                    {!p.is_house ? <CustomTextField label="Note to the super agent (needed to reject or suspend)" value={note} onChangeText={setNote} multiline /> : null}
                    {error ? <Banner tone="red">{error}</Banner> : null}
                    {p.members?.length ? (
                        <>
                            <Body bold>People</Body>
                            {p.members.map((m) => (
                                <Row
                                    key={m.id}
                                    title={`${m.user.name} · ${m.role_label}`}
                                    sub={`${m.agent_name ? `for ${m.agent_name} · ` : ''}earned ${ksh(m.earned)} · paid ${ksh(m.paid)}${m.grace_until ? ` · checks due ${day(m.grace_until)}` : ''}`}
                                    right={<Pill status={m.status} />}
                                />
                            ))}
                        </>
                    ) : null}
                </View>
            )}
        </AdminSheet>
    );
}

// ---------------------------------------------------------------- businesses

function BusinessesTab() {
    const alert = useAlert();
    const [flagged, setFlagged] = useState<'flagged' | 'all'>('flagged');
    const [rows, setRows] = useState<NetworkBusiness[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [acting, setActing] = useState<{ b: NetworkBusiness; kind: 'clear' | 'claw' } | null>(null);
    const [text, setText] = useState('');
    const [busy, setBusy] = useState(false);
    const load = useCallback(async () => {
        const res: any = await networkApi.adminBusinesses(flagged === 'flagged');
        if (isOk(res)) {
            setRows(res.data.businesses ?? []);
            setError(null);
        } else setError(errorOf(res, 'Could not load businesses.'));
    }, [flagged]);
    useFocusEffect(useCallback(() => void load(), [load]));

    const act = async () => {
        if (!acting) return;
        if (acting.kind === 'claw' && !text.trim()) return alert('Reason needed', 'Say why the earnings are clawed back.');
        setBusy(true);
        try {
            const res: any = acting.kind === 'clear' ? await networkApi.clearFlags(acting.b.id, text.trim() || undefined) : await networkApi.clawBack(acting.b.id, text.trim());
            if (isOk(res)) {
                setActing(null);
                setText('');
                await load();
            } else alert('Not saved', errorOf(res, 'Not saved.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <Tabs<'flagged' | 'all'> value={flagged} onChange={setFlagged} options={[{ key: 'flagged', label: 'Flagged' }, { key: 'all', label: 'All' }]} />
            <Muted>Flagged businesses (same phone, ID, KRA PIN or premises as another; check-in far from the pin) earn nothing until cleared.</Muted>
            {error ? <Banner tone="red">{error}</Banner> : null}
            <Card>
                {rows.length ? (
                    rows.map((b) => (
                        <View key={b.id}>
                            <Row
                                title={`${b.title} · ${b.entity_type}`}
                                sub={`${b.agent} (${b.super_agent}) · ${b.source === 'REFERRAL' ? 'referral link' : 'agent'} · ${day(b.onboarded_at)}${b.checkin_distance_m !== null ? ` · check-in ${b.checkin_distance_m} m away` : ''}`}
                                right={<Pill status={b.status} label={b.status_label} />}
                            />
                            {b.flags.length ? (
                                <View style={{ gap: 6, paddingVertical: 6 }}>
                                    {b.flags.map((f, i) => (
                                        <Pill key={i} status="HELD" label={f} />
                                    ))}
                                </View>
                            ) : null}
                            <View style={{ flexDirection: 'row', gap: 8, paddingBottom: 8 }}>
                                {b.flags.length ? <SheetButton variant="secondary" label="Clear flags" onPress={() => setActing({ b, kind: 'clear' })} /> : null}
                                {b.status !== 'CLAWED_BACK' ? <SheetButton variant="ghost" label="Claw back" onPress={() => setActing({ b, kind: 'claw' })} /> : null}
                            </View>
                        </View>
                    ))
                ) : (
                    <Muted>{flagged === 'flagged' ? 'No flagged businesses.' : 'No businesses yet.'}</Muted>
                )}
            </Card>
            {acting ? (
                <AdminSheet
                    visible
                    onClose={() => setActing(null)}
                    title={acting.kind === 'clear' ? 'Clear flags' : 'Claw back earnings'}
                    subtitle={acting.b.title}
                    icon={acting.kind === 'clear' ? 'flag-outline' : 'arrow-undo-outline'}
                    footer={<SheetButton grow variant={acting.kind === 'claw' ? 'danger' : 'primary'} label={acting.kind === 'clear' ? 'Clear flags' : 'Claw back'} loading={busy} onPress={act} />}
                >
                    <View style={{ gap: 12 }}>
                        {acting.kind === 'claw' ? (
                            <Banner tone="red">Cancels this business's unpaid earnings for the agent and super agent, and records paid ones as a deduction from their next payout.</Banner>
                        ) : (
                            <Banner>Clearing lets this business earn its bounties and usage share from the next run.</Banner>
                        )}
                        <CustomTextField label={acting.kind === 'claw' ? 'Reason' : 'Note (optional)'} value={text} onChangeText={setText} multiline />
                    </View>
                </AdminSheet>
            ) : null}
        </>
    );
}

// ---------------------------------------------------------------- earnings

function EarningsTab() {
    const alert = useAlert();
    const [status, setStatus] = useState<'HELD' | 'PENDING' | 'PAID' | ''>('HELD');
    const [rows, setRows] = useState<Earning[]>([]);
    const [totals, setTotals] = useState<Record<string, string>>({});
    const [budget, setBudget] = useState('0');
    const [cycleEnds, setCycleEnds] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const load = useCallback(async () => {
        const res: any = await networkApi.adminEarnings(status);
        if (isOk(res)) {
            const d = res.data.data;
            setRows(d.earnings ?? []);
            setTotals(d.totals ?? {});
            setBudget(d.budget_left ?? '0');
            setCycleEnds(d.cycle?.ends ?? null);
            setError(null);
        } else setError(errorOf(res, 'Could not load earnings.'));
    }, [status]);
    useFocusEffect(useCallback(() => void load(), [load]));

    const release = async (e: Earning) => {
        const res: any = await networkApi.releaseEarning(e.id);
        if (isOk(res)) await load();
        else alert('Not released', errorOf(res, 'Not released.'));
    };

    return (
        <>
            <Stats
                items={[
                    { label: 'Due', value: ksh(totals.PENDING), color: TONES.green },
                    { label: 'On hold', value: ksh(totals.HELD), color: TONES.amber },
                    { label: 'Paid', value: ksh(totals.PAID) },
                    { label: 'Bounty budget left this month', value: ksh(budget) },
                ]}
            />
            {cycleEnds ? <Muted>This payout cycle ends {day(cycleEnds)}.</Muted> : null}
            <Tabs
                value={status}
                onChange={setStatus}
                options={[
                    { key: 'HELD', label: 'On hold' },
                    { key: 'PENDING', label: 'Due' },
                    { key: 'PAID', label: 'Paid' },
                    { key: '', label: 'All' },
                ]}
            />
            {error ? <Banner tone="red">{error}</Banner> : null}
            <Card>
                {rows.length ? (
                    rows.map((e) => (
                        <Row
                            key={e.id}
                            title={`${e.payee} · ${e.kind_label} · ${ksh(e.amount)}`}
                            sub={[e.entity, day(e.created), e.hold_reason ? `Held: ${e.hold_reason}` : e.note].filter(Boolean).join(' · ')}
                            right={e.status === 'HELD' ? <SheetButton variant="secondary" label="Release" onPress={() => release(e)} /> : <Pill status={e.status} label={e.status_label} />}
                        />
                    ))
                ) : (
                    <Muted>None.</Muted>
                )}
            </Card>
        </>
    );
}

// ---------------------------------------------------------------- payouts

function PayoutsTab({ superuser }: { superuser: boolean }) {
    const alert = useAlert();
    const [rows, setRows] = useState<Cycle[]>([]);
    const [busy, setBusy] = useState(false);
    const [tax, setTax] = useState<Cycle | null>(null);
    const load = useCallback(async () => {
        const res: any = await networkApi.cycles();
        if (isOk(res)) setRows(res.data.cycles ?? []);
    }, []);
    useFocusEffect(useCallback(() => void load(), [load]));
    const run = async () => {
        setBusy(true);
        try {
            const res: any = await networkApi.runNow();
            if (isOk(res)) {
                const r = res.data.result ?? {};
                alert('Done', Object.entries(r).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('\n') || 'Done', undefined, 'success');
                await load();
            } else alert('Not run', errorOf(res, 'Not run.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <>
            <Banner tone="blue">
                At the end of each cycle, each person's due earnings are grouped into one payout to their wallet (super agents: their collection wallet). Payouts then wait in Payouts (orders)
                for the super admin's OTP from the escrow till.
            </Banner>
            {superuser ? <SheetButton label="Run the daily job now" icon="play-outline" loading={busy} loadingLabel="Running…" onPress={run} /> : null}
            <Card title="Cycles" icon="calendar-outline">
                {rows.length ? (
                    rows.map((c) => (
                        <Row
                            key={c.id}
                            title={`${day(c.starts)} – ${day(c.ends)}`}
                            sub={`${c.payouts} payouts · ${ksh(c.total)} · paid ${ksh(c.paid)}`}
                            right={<Pill status={c.status} />}
                            onPress={c.status === 'CLOSED' ? () => setTax(c) : undefined}
                        />
                    ))
                ) : (
                    <Muted>No cycles yet: the first opens with the first daily run.</Muted>
                )}
                {rows.some((c) => c.status === 'CLOSED') ? <Muted>Tap a closed cycle for its withholding tax report.</Muted> : null}
            </Card>
            {tax ? <TaxSheet cycle={tax} onClose={() => setTax(null)} /> : null}
        </>
    );
}

/** Withholding tax on a cycle's payouts: per payee with KRA PIN, and a CSV for filing on iTax. */
function TaxSheet({ cycle, onClose }: { cycle: Cycle; onClose: () => void }) {
    const [rep, setRep] = useState<WhtReport | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    React.useEffect(() => {
        networkApi.whtReport({ cycle: cycle.id }).then((res: any) => {
            if (isOk(res)) setRep(res.data.report);
            else setError(errorOf(res, 'Could not load the report.'));
        });
    }, [cycle.id]);
    const csv = async () => {
        setBusy(true);
        try {
            const err = await downloadNetworkCsv('wht', { cycle: cycle.id }, `wazipos-withholding-tax-${cycle.ends.slice(0, 10)}.csv`);
            if (err) setError(err);
        } finally {
            setBusy(false);
        }
    };
    return (
        <AdminSheet
            visible
            onClose={onClose}
            title="Withholding tax"
            subtitle={`${day(cycle.starts)} – ${day(cycle.ends)}`}
            icon="receipt-outline"
            footer={<SheetButton grow label="Download CSV" icon="download-outline" loading={busy} onPress={csv} />}
        >
            <View style={{ gap: 10 }}>
                {error ? <Banner tone="red">{error}</Banner> : null}
                {rep ? (
                    <>
                        <Stats items={[{ label: 'Tax withheld (paid payouts)', value: ksh(rep.total_wht) }, { label: 'Payees without a KRA PIN', value: String(rep.missing_pins), color: rep.missing_pins ? TONES.amber : undefined }]} />
                        <Muted>Remit this to KRA and issue each payee a withholding certificate. The rate is set in System settings.</Muted>
                        {rep.rows.map((r, i) => (
                            <Row
                                key={`${r.payee}-${i}`}
                                title={`${r.payee} · ${ksh(r.wht)}`}
                                sub={[r.kind, r.kra_pin ? `PIN ${r.kra_pin}` : 'no KRA PIN', `gross ${ksh(r.gross)} at ${r.wht_rate}%`, r.paid_at ? `paid ${day(r.paid_at)}` : r.status].join(' · ')}
                            />
                        ))}
                        {!rep.rows.length ? <Muted>No tax was withheld in this cycle.</Muted> : null}
                    </>
                ) : !error ? (
                    <Muted>Loading…</Muted>
                ) : null}
            </View>
        </AdminSheet>
    );
}
