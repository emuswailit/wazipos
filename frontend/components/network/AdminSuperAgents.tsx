// components/network/AdminSuperAgents.tsx
//
// Admin → Super agents (WaziPOS admins). WaziPOS approves super agents only; their agents and
// field assistants are approved inside the network.
//   Super agents:  applications with the full checklist, owner ID photos, certificate / CR12,
//                  approve / reject / suspend / reinstate (suspension pauses the whole network);
//                  VAT registration, change of owner, closing (everyone moves to another super
//                  agent) and moving one agent to another super agent.
//   Businesses:    every business an agent brought in; flagged ones (duplicates, far check-in…)
//                  earn nothing until cleared; clawback cancels unpaid earnings for a bad one.
//   Earnings:      all earnings, held ones released by hand; what people who left still owe
//                  (clawbacks above their earnings), written off with a note.
//   Payouts:       payout cycles (days set in System settings); the super admin can run the
//                  daily job now. Payouts leave the escrow till with the super admin's OTP.
//                  Withholding tax report per cycle (CSV for iTax), marked paid to KRA with the
//                  payment reference. The last daily run is shown: failed or late runs stand out.
//   Performance:   per super agent: people, businesses by stage, activation, cost per trading business.
//   Disputes:      raised by agents, field assistants and super agents; answered here.
//   Approvals:     closing a super agent, changing its owner, moving an agent, writing off a debt and
//                  paying a member's estate need a SECOND admin: asked by one, approved here by another.
//                  The log lists every change admins made in the network.
// api/networkApi.ts, backend network/views.py adminAPIView.

import { TAXES_ACTIVE } from '@/utils/taxes';
import networkApi, {
    day,
    errorOf,
    isOk,
    ksh,
    type AdminAction,
    type Dispute,
    type DisputeStatus,
    type FailedPayout,
    type NextOfKin,
    type Earning,
    type Membership,
    type NetworkBusiness,
    type NetworkDebt,
    type NetworkRun,
    type PayoutCycle,
    type SuperAgentPerformance,
    type SuperAgentProfile,
    type SuperAgentStatus,
    type WhtReport,
} from '@/api/networkApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminSheet, SheetButton } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { isPlatformAdmin, isSuperUser } from '@/utils/platformAdmin';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Image, View } from 'react-native';
import { Banner, Body, Card, Checklist, Muted, OptionPicker, Page, Pill, Row, Stats, Tabs, TONES } from './kit';
import { downloadNetworkCsv, openSuperAgentDocument } from './openDocument';
import { t } from '@/utils/i18n';

type Tab = 'super_agents' | 'businesses' | 'earnings' | 'payouts' | 'performance' | 'disputes' | 'approvals';
type Cycle = PayoutCycle;

export default function AdminSuperAgents() {
    const { user } = useAuth() as any;
    const [tab, setTab] = useState<Tab>('super_agents');
    if (!isPlatformAdmin(user)) {
        return (
            <Page title={t('Super agents')}>
                <Banner tone="red">{t('WaziPOS admins only.')}</Banner>
            </Page>
        );
    }
    return (
        <Page title={t('Agent network')} subtitle={t('Super agents run networks of agents and field assistants. WaziPOS approves super agents; they approve their own people.')}>
            <Tabs<Tab>
                value={tab}
                onChange={setTab}
                options={[
                    { key: 'super_agents', label: t('Super agents') },
                    { key: 'businesses', label: t('Businesses') },
                    { key: 'earnings', label: t('Earnings') },
                    { key: 'payouts', label: t('Payouts') },
                    { key: 'performance', label: t('Performance') },
                    { key: 'disputes', label: t('Disputes') },
                    { key: 'approvals', label: t('Approvals') },
                ]}
            />
            {tab === 'super_agents' ? (
                <SuperAgentsTab />
            ) : tab === 'businesses' ? (
                <BusinessesTab />
            ) : tab === 'earnings' ? (
                <EarningsTab />
            ) : tab === 'payouts' ? (
                <PayoutsTab superuser={isSuperUser(user)} />
            ) : tab === 'performance' ? (
                <PerformanceTab />
            ) : tab === 'disputes' ? (
                <DisputesTab />
            ) : (
                <ApprovalsTab me={String(user?.id ?? user?.user_id ?? '')} />
            )}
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
        } else setError(errorOf(res, t("Could not load super agents.")));
    }, [status]);
    useFocusEffect(useCallback(() => void load(), [load]));

    return (
        <>
            <Tabs<SuperAgentStatus | ''>
                value={status}
                onChange={setStatus}
                options={[
                    { key: 'PENDING', label: t('To review') },
                    { key: 'APPROVED', label: t('Approved') },
                    { key: 'DRAFT', label: t('Drafts') },
                    { key: 'SUSPENDED', label: t('Suspended') },
                    { key: 'REJECTED', label: t('Rejected') },
                    { key: 'CLOSED', label: t('Closed') },
                    { key: '', label: t('All') },
                ]}
            />
            {error ? <Banner tone="red">{error}</Banner> : null}
            <Card>
                {rows.length ? (
                    rows.map((p) => (
                        <Row
                            key={p.id}
                            title={p.title}
                            sub={t('{value} · {value2} · {agents} agents · {businesses} businesses{value3}', { value: p.owner?.name ?? '—', value2: p.registration_number || t('no reg. no.'), agents: p.counts.agents, businesses: p.counts.businesses, value3: p.submitted_at ? ` · sent ${day(p.submitted_at)}` : '' })}
                            right={<Pill status={p.status} label={p.is_house ? t('House') : p.status_label} />}
                            onPress={() => setOpen(p.id)}
                        />
                    ))
                ) : (
                    <Muted>{t('None here.')}</Muted>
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
    const [manage, setManage] = useState<{ kind: 'close' | 'owner' } | { kind: 'transfer'; member: Membership } | null>(null);
    const [picked, setPicked] = useState<Membership | null>(null);
    const [estate, setEstate] = useState<Membership | null>(null);
    const load = useCallback(async () => {
        const res: any = await networkApi.adminSuperAgent(id);
        if (isOk(res)) setP(res.data.super_agent);
        else setError(errorOf(res, t("Could not load.")));
    }, [id]);
    useFocusEffect(useCallback(() => void load(), [load]));

    const review = async (decision: 'APPROVE' | 'REJECT' | 'SUSPEND' | 'REINSTATE') => {
        if (decision !== 'APPROVE' && !note.trim()) return setError(t('Write a note: the super agent sees it.'));
        setBusy(decision);
        setError(null);
        try {
            const res: any = await networkApi.reviewSuperAgent(id, decision, note.trim() || undefined);
            if (isOk(res)) {
                alert(t('Saved'), res.data.response_message || t('Saved'), undefined, 'success');
                onChanged();
                await load();
            } else setError(errorOf(res, 'Not saved.'));
        } finally {
            setBusy(null);
        }
    };
    const doc = async (d: 'certificate' | 'cr12') => {
        const err = await openSuperAgentDocument(id, d);
        if (err) alert(t('Not opened'), err);
    };
    const ready = !!p && p.checklist.every((c) => c.ok);
    const toggleVat = async () => {
        if (!p) return;
        setBusy('VAT');
        try {
            const res: any = await networkApi.setSuperAgentVat(p.id, !p.vat_registered);
            if (isOk(res)) await load();
            else setError(errorOf(res, 'Not saved.'));
        } finally {
            setBusy(null);
        }
    };
    const live = !!p && !p.is_house && p.status !== 'CLOSED';

    return (
        <AdminSheet
            visible
            onClose={onClose}
            title={p?.title ?? t('Super agent')}
            subtitle={p ? `${p.status_label}${p.is_house ? ' · WaziPOS house network' : ''}` : undefined}
            icon="business-outline"
            width={760}
            footer={
                p && !p.is_house ? (
                    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                        {p.status === 'PENDING' ? (
                            <>
                                <SheetButton variant="danger" label={t('Reject')} loading={busy === 'REJECT'} onPress={() => review('REJECT')} />
                                <SheetButton grow label={t('Approve')} icon="checkmark" disabled={!ready} loading={busy === 'APPROVE'} onPress={() => review('APPROVE')} />
                            </>
                        ) : null}
                        {p.status === 'APPROVED' ? <SheetButton variant="danger" label={t('Suspend network')} loading={busy === 'SUSPEND'} onPress={() => review('SUSPEND')} /> : null}
                        {p.status === 'SUSPENDED' ? <SheetButton grow label={t('Reinstate')} loading={busy === 'REINSTATE'} onPress={() => review('REINSTATE')} /> : null}
                    </View>
                ) : undefined
            }
        >
            {!p ? (
                error ? <Banner tone="red">{error}</Banner> : <Muted>{t('Loading…')}</Muted>
            ) : (
                <View style={{ gap: 14 }}>
                    <Stats
                        items={[
                            { label: t('Agents'), value: String(p.counts.agents) },
                            { label: t('Field assistants'), value: String(p.counts.field_assistants) },
                            { label: t('Businesses'), value: String(p.counts.businesses) },
                        ]}
                    />
                    <Body bold>{t('Registration')}</Body>
                    <Muted>
                        {p.registration_kind === 'COMPANY' ? t('Company') : t('Business name')} {t('· {value} · No. {value2} · KRA PIN {value3}', { value: p.registered_name || '—', value2: p.registration_number || '—', value3: p.kra_pin || '—' })}
                    </Muted>
                    <Muted>
                        {[p.road, p.town, p.sub_county, p.county].filter(Boolean).join(', ') || t('No address')}
                        {p.location ? t(' · GPS {lat}, {lng}', { lat: p.location.lat.toFixed(5), lng: p.location.lng.toFixed(5) }) : t(' · no GPS pin')}
                    </Muted>
                    <Muted>{t('Collection wallet:')} {p.wallet?.account_number ?? t('not open')}</Muted>
                    {TAXES_ACTIVE ? <Muted>{p.vat_registered ? t('VAT registered: VAT is added to its override payouts.') : t('Not VAT registered.')}</Muted> : null}
                    {live ? (
                        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                            {TAXES_ACTIVE ? (
                                <SheetButton
                                    variant="secondary"
                                    icon="receipt-outline"
                                    label={p.vat_registered ? t('Not VAT registered') : t('VAT registered')}
                                    loading={busy === 'VAT'}
                                    onPress={toggleVat}
                                />
                            ) : null}
                            <SheetButton variant="secondary" icon="person-outline" label={t('Change owner')} onPress={() => setManage({ kind: 'owner' })} />
                            <SheetButton variant="danger" icon="close-circle-outline" label={t('Close')} onPress={() => setManage({ kind: 'close' })} />
                        </View>
                    ) : null}
                    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                        <SheetButton variant="secondary" icon="document-text-outline" label={t('Certificate')} disabled={!p.has_certificate} onPress={() => doc('certificate')} />
                        {p.registration_kind === 'COMPANY' ? (
                            <SheetButton variant="secondary" icon="document-text-outline" label="CR12" disabled={!p.has_cr12} onPress={() => doc('cr12')} />
                        ) : null}
                    </View>
                    <Body bold>{t('Owner')}</Body>
                    <Muted>{[p.owner?.name, p.owner?.phone, p.owner?.email].filter(Boolean).join(' · ')}</Muted>
                    <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
                        {(['FRONT', 'BACK'] as const).map((side) =>
                            p.owner_id_photos?.[side] ? (
                                <Image key={side} source={{ uri: p.owner_id_photos[side]! }} style={{ width: 220, height: 140, borderRadius: 10 }} resizeMode="cover" />
                            ) : (
                                <Pill key={side} status="REJECTED" label={t('No ID {side} photo', { side: side.toLowerCase() })} />
                            ),
                        )}
                    </View>
                    <Body bold>{t('Checklist')}</Body>
                    <Checklist items={p.checklist} />
                    {!ready && p.status === 'PENDING' ? <Banner>{t('Approve becomes available once every item is done.')}</Banner> : null}
                    {p.review_note ? <Banner tone="blue">{t('Last note: {review_note}', { review_note: p.review_note })}</Banner> : null}
                    {!p.is_house ? <CustomTextField label={t('Note to the super agent (needed to reject or suspend)')} value={note} onChangeText={setNote} multiline /> : null}
                    {error ? <Banner tone="red">{error}</Banner> : null}
                    {p.members?.length ? (
                        <>
                            <Body bold>{t('People')}</Body>
                            {p.members.map((m) => (
                                <Row
                                    key={m.id}
                                    title={`${m.user.name} · ${m.role_label}`}
                                    sub={t('{value}earned {earned} · paid {paid}{value2}', { value: m.agent_name ? `for ${m.agent_name} · ` : '', earned: ksh(m.earned), paid: ksh(m.paid), value2: m.grace_until ? ` · checks due ${day(m.grace_until)}` : '' })}
                                    right={<Pill status={m.status} />}
                                    onPress={m.role !== 'SUPER_AGENT' ? () => setPicked(m) : undefined}
                                />
                            ))}
                            <Muted>{t('Tap a person to move an agent to another super agent, or to pay a member\'s earnings to their next of kin.')}</Muted>
                        </>
                    ) : null}
                </View>
            )}
            {picked ? (
                <MemberAdminSheet
                    member={picked}
                    canMove={live && picked.role === 'AGENT' && picked.status !== 'ENDED'}
                    onClose={() => setPicked(null)}
                    onMove={() => {
                        setManage({ kind: 'transfer', member: picked });
                        setPicked(null);
                    }}
                    onEstate={() => {
                        setEstate(picked);
                        setPicked(null);
                    }}
                />
            ) : null}
            {estate ? <EstateSheet member={estate} onClose={() => setEstate(null)} /> : null}
            {p && manage ? (
                <ManageSheet
                    profile={p}
                    action={manage}
                    onClose={() => setManage(null)}
                    onDone={async () => {
                        setManage(null);
                        onChanged();
                        await load();
                    }}
                />
            ) : null}
        </AdminSheet>
    );
}

/** Close the super agent, change its owner, or move one of its agents to another super agent. */
function ManageSheet({
    profile,
    action,
    onClose,
    onDone,
}: {
    profile: SuperAgentProfile;
    action: { kind: 'close' | 'owner' } | { kind: 'transfer'; member: Membership };
    onClose: () => void;
    onDone: () => void;
}) {
    const alert = useAlert();
    const member = action.kind === 'transfer' ? action.member : null;
    const [targets, setTargets] = useState<{ value: string; label: string }[]>([]);
    const [target, setTarget] = useState('');
    const [phone, setPhone] = useState('');
    const [idNumber, setIdNumber] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    React.useEffect(() => {
        if (action.kind === 'owner') return;
        networkApi.adminSuperAgents('APPROVED').then((res: any) => {
            if (isOk(res))
                setTargets(
                    ((res.data.super_agents ?? []) as SuperAgentProfile[])
                        .filter((x) => x.id !== profile.id)
                        .map((x) => ({ value: x.id, label: `${x.title}${x.is_house ? t(" (WaziPOS house)") : ''}` })),
                );
        });
    }, [action.kind, profile.id]);

    const submit = async () => {
        setError(null);
        if (!note.trim()) return setError(t('Write a note: the people affected are told.'));
        if (action.kind === 'transfer' && !target) return setError(t('Pick the super agent to move them to.'));
        if (action.kind === 'owner' && !phone.trim() && !idNumber.trim()) return setError(t('Enter the new owner\'s phone number or ID number.'));
        setBusy(true);
        try {
            const res: any =
                action.kind === 'close'
                    ? await networkApi.closeSuperAgent(profile.id, note.trim(), target || undefined)
                    : action.kind === 'owner'
                      ? await networkApi.changeSuperAgentOwner(profile.id, idNumber.trim() ? { id_number: idNumber.trim() } : { phone: phone.trim() }, note.trim())
                      : await networkApi.transferAgent(member!.id, target, note.trim());
            if (isOk(res)) {
                alert(t('Done'), res.data.response_message || t('Done'), undefined, 'success');
                onDone();
            } else setError(errorOf(res, t("Not done.")));
        } finally {
            setBusy(false);
        }
    };

    const title = action.kind === 'close' ? t('Close {title}', { title: profile.title }) : action.kind === 'owner' ? t('Change owner') : t('Move {name}', { name: member!.user.name });
    return (
        <AdminSheet
            visible
            onClose={onClose}
            title={title}
            subtitle={profile.title}
            icon={action.kind === 'close' ? 'close-circle-outline' : action.kind === 'owner' ? 'person-outline' : 'swap-horizontal-outline'}
            footer={
                <SheetButton
                    grow
                    variant={action.kind === 'close' ? 'danger' : 'primary'}
                    label={action.kind === 'close' ? t('Close it') : action.kind === 'owner' ? t('Change owner') : t('Move agent')}
                    loading={busy}
                    onPress={submit}
                />
            }
        >
            <View style={{ gap: 12 }}>
                {action.kind === 'close' ? (
                    <Banner tone="red">
                        {t('Every agent, field assistant and business moves to the super agent picked (or the WaziPOS house network). Its owner and administrators leave the network. Override already earned is still paid.')}
                    </Banner>
                ) : action.kind === 'owner' ? (
                    <Banner>
                        {t('The new owner must have no other network role. The old owner leaves; the business wallet the old owner held is disconnected and the new owner opens their own.')}
                    </Banner>
                ) : (
                    <Banner>{t('The agent moves with their field assistants and businesses. Their history, tier and earnings stay theirs.')}</Banner>
                )}
                {action.kind === 'owner' ? (
                    <>
                        <CustomTextField label={t('New owner\'s phone number')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
                        <CustomTextField label={t('or their national ID number')} value={idNumber} onChangeText={setIdNumber} keyboardType="number-pad" />
                    </>
                ) : (
                    <OptionPicker
                        label={action.kind === 'close' ? t('Move everyone to (default: WaziPOS house)') : t('Move to')}
                        options={targets}
                        value={target}
                        onChange={setTarget}
                        required={action.kind === 'transfer'}
                        placeholder={t('Pick a super agent')}
                    />
                )}
                <CustomTextField label={t('Note (sent to the people affected)')} value={note} onChangeText={setNote} multiline />
                {error ? <Banner tone="red">{error}</Banner> : null}
            </View>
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
        } else setError(errorOf(res, t("Could not load businesses.")));
    }, [flagged]);
    useFocusEffect(useCallback(() => void load(), [load]));

    const act = async () => {
        if (!acting) return;
        if (acting.kind === 'claw' && !text.trim()) return alert(t('Reason needed'), t('Say why the earnings are clawed back.'));
        setBusy(true);
        try {
            const res: any = acting.kind === 'clear' ? await networkApi.clearFlags(acting.b.id, text.trim() || undefined) : await networkApi.clawBack(acting.b.id, text.trim());
            if (isOk(res)) {
                setActing(null);
                setText('');
                await load();
            } else alert(t('Not saved'), errorOf(res, 'Not saved.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <>
            <Tabs<'flagged' | 'all'> value={flagged} onChange={setFlagged} options={[{ key: 'flagged', label: t('Flagged') }, { key: 'all', label: t('All') }]} />
            <Muted>{t('Flagged businesses (same phone, ID, KRA PIN or premises as another; check-in far from the pin) earn nothing until cleared.')}</Muted>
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
                                {b.flags.length ? <SheetButton variant="secondary" label={t('Clear flags')} onPress={() => setActing({ b, kind: 'clear' })} /> : null}
                                {b.status !== 'CLAWED_BACK' ? <SheetButton variant="ghost" label={t('Claw back')} onPress={() => setActing({ b, kind: 'claw' })} /> : null}
                            </View>
                        </View>
                    ))
                ) : (
                    <Muted>{flagged === 'flagged' ? t('No flagged businesses.') : t('No businesses yet.')}</Muted>
                )}
            </Card>
            {acting ? (
                <AdminSheet
                    visible
                    onClose={() => setActing(null)}
                    title={acting.kind === 'clear' ? t('Clear flags') : t('Claw back earnings')}
                    subtitle={acting.b.title}
                    icon={acting.kind === 'clear' ? 'flag-outline' : 'arrow-undo-outline'}
                    footer={<SheetButton grow variant={acting.kind === 'claw' ? 'danger' : 'primary'} label={acting.kind === 'clear' ? t('Clear flags') : t('Claw back')} loading={busy} onPress={act} />}
                >
                    <View style={{ gap: 12 }}>
                        {acting.kind === 'claw' ? (
                            <Banner tone="red">{t('Cancels this business\'s unpaid earnings for the agent and super agent, and records paid ones as a deduction from their next payout.')}</Banner>
                        ) : (
                            <Banner>{t('Clearing lets this business earn its bounties and usage share from the next run.')}</Banner>
                        )}
                        <CustomTextField label={acting.kind === 'claw' ? t('Reason') : t('Note (optional)')} value={text} onChangeText={setText} multiline />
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
        } else setError(errorOf(res, t("Could not load earnings.")));
    }, [status]);
    useFocusEffect(useCallback(() => void load(), [load]));

    const release = async (e: Earning) => {
        const res: any = await networkApi.releaseEarning(e.id);
        if (isOk(res)) await load();
        else alert(t('Not released'), errorOf(res, t("Not released.")));
    };
    const [debts, setDebts] = useState<NetworkDebt[]>([]);
    const [writing, setWriting] = useState<NetworkDebt | null>(null);
    const [wNote, setWNote] = useState('');
    const [wBusy, setWBusy] = useState(false);
    const loadDebts = useCallback(async () => {
        const res: any = await networkApi.debts();
        if (isOk(res)) setDebts(res.data.debts ?? []);
    }, []);
    useFocusEffect(useCallback(() => void loadDebts(), [loadDebts]));
    const writeOff = async () => {
        if (!writing) return;
        if (!wNote.trim()) return alert(t('Note needed'), t('Say why it is written off, or how it was recovered.'));
        setWBusy(true);
        try {
            const res: any = await networkApi.writeOff(writing.user ? { user: writing.user } : { super_agent: writing.super_agent ?? undefined }, wNote.trim());
            if (isOk(res)) {
                setWriting(null);
                setWNote('');
                await Promise.all([loadDebts(), load()]);
            } else alert(t('Not written off'), errorOf(res, t("Not written off.")));
        } finally {
            setWBusy(false);
        }
    };

    return (
        <>
            <Stats
                items={[
                    { label: t('Due'), value: ksh(totals.PENDING), color: TONES.green },
                    { label: t('On hold'), value: ksh(totals.HELD), color: TONES.amber },
                    { label: t('Paid'), value: ksh(totals.PAID) },
                    { label: t('Bounty budget left this month'), value: ksh(budget) },
                ]}
            />
            {cycleEnds ? <Muted>{t('This payout cycle ends {day}.', { day: day(cycleEnds) })}</Muted> : null}
            <Tabs
                value={status}
                onChange={setStatus}
                options={[
                    { key: 'HELD', label: t('On hold') },
                    { key: 'PENDING', label: t('Due') },
                    { key: 'PAID', label: t('Paid') },
                    { key: '', label: t('All') },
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
                            right={e.status === 'HELD' ? <SheetButton variant="secondary" label={t('Release')} onPress={() => release(e)} /> : <Pill status={e.status} label={e.status_label} />}
                        />
                    ))
                ) : (
                    <Muted>{t('None.')}</Muted>
                )}
            </Card>
            {debts.length ? (
                <Card title={t('Owed by people who left')} icon="alert-circle-outline">
                    <Muted>{t('Clawbacks bigger than what they still earn, for people who left the network and closed super agents. Recover it, then write it off with a note.')}</Muted>
                    {debts.map((d) => (
                        <Row
                            key={d.user ?? d.super_agent ?? d.name}
                            title={`${d.name} · ${ksh(d.owed)}`}
                            sub={[d.phone, d.network, d.left ? `left ${day(d.left)}` : null].filter(Boolean).join(' · ')}
                            right={<SheetButton variant="secondary" label={t('Write off')} onPress={() => setWriting(d)} />}
                        />
                    ))}
                </Card>
            ) : null}
            {writing ? (
                <AdminSheet
                    visible
                    onClose={() => setWriting(null)}
                    title={t('Write off')}
                    subtitle={`${writing.name} · ${ksh(writing.owed)}`}
                    icon="trash-outline"
                    footer={<SheetButton grow variant="danger" label={t('Write off')} loading={wBusy} onPress={writeOff} />}
                >
                    <View style={{ gap: 12 }}>
                        <Banner>{t('Their open earnings and clawbacks are cancelled. Kept on record with your note.')}</Banner>
                        <CustomTextField label={t('Note (why, or how it was recovered)')} value={wNote} onChangeText={setWNote} multiline />
                    </View>
                </AdminSheet>
            ) : null}
        </>
    );
}

// ---------------------------------------------------------------- payouts

function PayoutsTab({ superuser }: { superuser: boolean }) {
    const alert = useAlert();
    const [rows, setRows] = useState<Cycle[]>([]);
    const [busy, setBusy] = useState(false);
    const [tax, setTax] = useState<Cycle | null>(null);
    const [lastRun, setLastRun] = useState<NetworkRun | null | undefined>(undefined);
    const load = useCallback(async () => {
        const res: any = await networkApi.cycles();
        if (isOk(res)) {
            setRows(res.data.data?.cycles ?? []);
            setLastRun(res.data.data?.last_run ?? null);
        }
    }, []);
    useFocusEffect(useCallback(() => void load(), [load]));
    const run = async () => {
        setBusy(true);
        try {
            const res: any = await networkApi.runNow();
            if (isOk(res)) {
                const r = res.data.result ?? {};
                alert(t('Done'), Object.entries(r).map(([k, v]) => `${k}: ${typeof v === 'object' ? JSON.stringify(v) : v}`).join('\n') || t('Done'), undefined, 'success');
                await load();
            } else alert(t('Not run'), errorOf(res, t("Not run.")));
        } finally {
            setBusy(false);
        }
    };
    return (
        <>
            <Banner tone="blue">
                {t('At the end of each cycle, each person\'s due earnings are grouped into one payout to their wallet (super agents: their collection wallet). Payouts then wait in Payouts (orders) for the super admin\'s OTP from the escrow till.')}
            </Banner>
            {lastRun === null ? (
                <Banner tone="amber">{t('The daily job (02:30) has not run yet. Check that celery beat is running on the server.')}</Banner>
            ) : lastRun ? (
                !lastRun.ok ? (
                    <Banner tone="red">
                        {t('Last daily run ({day}) had errors:', { day: day(lastRun.started) })} {lastRun.errors.join(' · ') || (lastRun.finished ? t('see the server log') : t('it did not finish'))}
                    </Banner>
                ) : lastRun.stale ? (
                    <Banner tone="amber">{t('The daily job last ran {day}: over a day ago. Check celery beat on the server.', { day: day(lastRun.started) })}</Banner>
                ) : (
                    <Muted>{t('Daily job last ran')} {new Date(lastRun.started).toLocaleString('en-KE')}{t(': all steps OK.')}</Muted>
                )
            ) : null}
            {superuser ? <SheetButton label={t('Run the daily job now')} icon="play-outline" loading={busy} loadingLabel={t('Running…')} onPress={run} /> : null}
            <Card title={t('Cycles')} icon="calendar-outline">
                {rows.length ? (
                    rows.map((c) => (
                        <Row
                            key={c.id}
                            title={`${day(c.starts)} – ${day(c.ends)}`}
                            sub={t('{payouts} payouts · {total} · paid {paid}', { payouts: c.payouts, total: ksh(c.total), paid: ksh(c.paid) })}
                            right={<Pill status={c.status} />}
                            onPress={TAXES_ACTIVE && c.status === 'CLOSED' ? () => setTax(c) : undefined}
                        />
                    ))
                ) : (
                    <Muted>{t('No cycles yet: the first opens with the first daily run.')}</Muted>
                )}
                {rows.some((c) => c.status === 'CLOSED') ? <Muted>{t('Tap a closed cycle for its withholding tax report.')}</Muted> : null}
            </Card>
            <FailedPayoutsCard />
            {tax ? <TaxSheet cycle={tax} onClose={() => setTax(null)} /> : null}
        </>
    );
}

/** Withholding tax on a cycle's payouts: per payee with KRA PIN, and a CSV for filing on iTax. */
function TaxSheet({ cycle, onClose }: { cycle: Cycle; onClose: () => void }) {
    const alert = useAlert();
    const [rep, setRep] = useState<WhtReport | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [ref, setRef] = useState('');
    const [marking, setMarking] = useState(false);
    const loadRep = useCallback(() => {
        networkApi.whtReport({ cycle: cycle.id }).then((res: any) => {
            if (isOk(res)) setRep(res.data.report);
            else setError(errorOf(res, t("Could not load the report.")));
        });
    }, [cycle.id]);
    React.useEffect(() => loadRep(), [loadRep]);
    const remit = async () => {
        if (!ref.trim()) return setError(t('Enter the KRA payment reference (iTax payment registration number).'));
        setMarking(true);
        setError(null);
        try {
            const res: any = await networkApi.markWhtRemitted(cycle.id, ref.trim());
            if (isOk(res)) {
                alert(t('Saved'), t('{value} payout(s) marked as paid to KRA.', { value: res.data.result?.marked ?? '' }), undefined, 'success');
                setRef('');
                loadRep();
            } else setError(errorOf(res, 'Not saved.'));
        } finally {
            setMarking(false);
        }
    };
    const owed = Number(rep?.owed_to_kra ?? 0);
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
            title={t('Withholding tax')}
            subtitle={`${day(cycle.starts)} – ${day(cycle.ends)}`}
            icon="receipt-outline"
            footer={<SheetButton grow label={t('Download CSV')} icon="download-outline" loading={busy} onPress={csv} />}
        >
            <View style={{ gap: 10 }}>
                {error ? <Banner tone="red">{error}</Banner> : null}
                {rep ? (
                    <>
                        <Stats
                            items={[
                                { label: t('Tax withheld (paid payouts)'), value: ksh(rep.total_wht) },
                                { label: t('Owed to KRA'), value: ksh(rep.owed_to_kra), color: owed > 0 ? TONES.amber : undefined },
                                { label: t('Paid to KRA'), value: ksh(rep.remitted) },
                                { label: t('Payees without a KRA PIN'), value: String(rep.missing_pins), color: rep.missing_pins ? TONES.amber : undefined },
                            ]}
                        />
                        <Muted>{t('Remit this to KRA and issue each payee a withholding certificate. The rate is set in System settings.')}</Muted>
                        {owed > 0 ? (
                            <>
                                <CustomTextField label={t('KRA payment reference')} value={ref} onChangeText={setRef} />
                                <SheetButton variant="secondary" icon="checkmark" label={t('Mark paid to KRA')} loading={marking} onPress={remit} />
                            </>
                        ) : null}
                        {rep.rows.map((r, i) => (
                            <Row
                                key={`${r.payee}-${i}`}
                                title={`${r.payee} · ${ksh(r.wht)}`}
                                sub={[
                                    r.kind,
                                    r.kra_pin ? `PIN ${r.kra_pin}` : 'no KRA PIN',
                                    `gross ${ksh(r.gross)} at ${r.wht_rate}%`,
                                    r.paid_at ? `paid ${day(r.paid_at)}` : r.status,
                                    r.remitted_at ? `to KRA ${day(r.remitted_at)} (${r.remittance_ref})` : null,
                                ]
                                    .filter(Boolean)
                                    .join(' · ')}
                            />
                        ))}
                        {!rep.rows.length ? <Muted>{t('No tax was withheld in this cycle.')}</Muted> : null}
                    </>
                ) : !error ? (
                    <Muted>{t('Loading…')}</Muted>
                ) : null}
            </View>
        </AdminSheet>
    );
}

// ---------------------------------------------------------------- performance

function PerformanceTab() {
    const [rows, setRows] = useState<SuperAgentPerformance[]>([]);
    const [error, setError] = useState<string | null>(null);
    const load = useCallback(async () => {
        const res: any = await networkApi.performance();
        if (isOk(res)) {
            setRows(res.data.rows ?? []);
            setError(null);
        } else setError(errorOf(res, t("Could not load.")));
    }, []);
    useFocusEffect(useCallback(() => void load(), [load]));
    return (
        <>
            <Muted>
                {t('Activation = businesses trading (active or retained) out of all brought in. Cost per trading business = everything the network earned (bounties, usage, overrides) per trading business.')}
            </Muted>
            {error ? <Banner tone="red">{error}</Banner> : null}
            {rows.map((r) => (
                <Card key={r.super_agent} title={`${r.title}${r.is_house ? ' · WaziPOS house' : ''}`} icon="stats-chart-outline">
                    <Stats
                        items={[
                            { label: t('Agents'), value: String(r.agents) },
                            { label: t('Field assistants'), value: String(r.field_assistants) },
                            { label: t('Businesses'), value: String(r.businesses) },
                            {
                                label: t('Activation'),
                                value: r.activation_rate === null ? '—' : `${r.activation_rate}%`,
                                color: r.activation_rate !== null && r.activation_rate < 40 ? TONES.amber : undefined,
                            },
                        ]}
                    />
                    <Muted>{t('{onboarded} signed up · {active} active · {retained} retained · {lapsed} lapsed · {clawed_back} clawed back', { onboarded: r.onboarded, active: r.active, retained: r.retained, lapsed: r.lapsed, clawed_back: r.clawed_back })}
                        {r.flagged ? t(' · {flagged} flagged', { flagged: r.flagged }) : ''}
                    </Muted>
                    <Muted>
                        {t('Earned {earned} · paid {paid} ·', { earned: ksh(r.earned), paid: ksh(r.paid) })} {r.cost_per_trading_business ? t('{cost_per_trading_business} per trading business', { cost_per_trading_business: ksh(r.cost_per_trading_business) }) : t('no trading businesses yet')}
                    </Muted>
                    {r.status !== 'APPROVED' ? <Pill status={r.status} /> : null}
                </Card>
            ))}
            {!rows.length && !error ? <Muted>{t('No super agents yet.')}</Muted> : null}
        </>
    );
}

// ---------------------------------------------------------------- disputes

function DisputesTab() {
    const alert = useAlert();
    const [status, setStatus] = useState<DisputeStatus | 'ALL'>('OPEN');
    const [rows, setRows] = useState<Dispute[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [open, setOpen] = useState<Dispute | null>(null);
    const [answer, setAnswer] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const load = useCallback(async () => {
        const res: any = await networkApi.disputes(status);
        if (isOk(res)) {
            setRows(res.data.disputes ?? []);
            setError(null);
        } else setError(errorOf(res, t("Could not load disputes.")));
    }, [status]);
    useFocusEffect(useCallback(() => void load(), [load]));
    const resolve = async (outcome: 'RESOLVED' | 'REJECTED') => {
        if (!open) return;
        if (!answer.trim()) return alert(t('Answer needed'), t('Write the answer: the person is told.'));
        setBusy(outcome);
        try {
            const res: any = await networkApi.resolveDispute(open.id, outcome, answer.trim());
            if (isOk(res)) {
                setOpen(null);
                setAnswer('');
                await load();
            } else alert(t('Not saved'), errorOf(res, 'Not saved.'));
        } finally {
            setBusy(null);
        }
    };
    return (
        <>
            <Tabs<DisputeStatus | 'ALL'>
                value={status}
                onChange={setStatus}
                options={[
                    { key: 'OPEN', label: t('Open') },
                    { key: 'RESOLVED', label: t('Resolved') },
                    { key: 'REJECTED', label: t('Not upheld') },
                    { key: 'ALL', label: t('All') },
                ]}
            />
            {error ? <Banner tone="red">{error}</Banner> : null}
            <Card>
                {rows.length ? (
                    rows.map((d) => (
                        <Row
                            key={d.id}
                            title={`${d.kind_label} · ${d.raised_by}`}
                            sub={[d.super_agent, d.entity, d.earning_label, day(d.created), d.details.slice(0, 120)].filter(Boolean).join(' · ')}
                            right={<Pill status={d.status} label={d.status_label} />}
                            onPress={() => {
                                setOpen(d);
                                setAnswer(d.resolution || '');
                            }}
                        />
                    ))
                ) : (
                    <Muted>{t('None.')}</Muted>
                )}
            </Card>
            {open ? (
                <AdminSheet
                    visible
                    onClose={() => setOpen(null)}
                    title={open.kind_label}
                    subtitle={`${open.raised_by}${open.raised_by_phone ? ` · ${open.raised_by_phone}` : ''}`}
                    icon="chatbox-ellipses-outline"
                    footer={
                        open.status === 'OPEN' ? (
                            <View style={{ flexDirection: 'row', gap: 8 }}>
                                <SheetButton variant="danger" label={t('Not upheld')} loading={busy === 'REJECTED'} onPress={() => resolve('REJECTED')} />
                                <SheetButton grow label={t('Resolved')} icon="checkmark" loading={busy === 'RESOLVED'} onPress={() => resolve('RESOLVED')} />
                            </View>
                        ) : undefined
                    }
                >
                    <View style={{ gap: 10 }}>
                        <Muted>{[open.super_agent, open.entity, open.earning_label, `raised ${day(open.created)}`].filter(Boolean).join(' · ')}</Muted>
                        <Body>{open.details}</Body>
                        {open.status === 'OPEN' ? (
                            <>
                                <Muted>{t('Fix it first where needed (release or claw back an earning, move a business, change a status), then answer.')}</Muted>
                                <CustomTextField label={t('Answer (sent to them)')} value={answer} onChangeText={setAnswer} multiline />
                            </>
                        ) : (
                            <Banner tone={open.status === 'RESOLVED' ? 'green' : 'red'}>
                                {open.status_label} {day(open.resolved_at)}: {open.resolution}
                            </Banner>
                        )}
                    </View>
                </AdminSheet>
            ) : null}
        </>
    );
}

// ---------------------------------------------------------------- a member: move, or pay their estate

function MemberAdminSheet({ member, canMove, onClose, onMove, onEstate }: { member: Membership; canMove: boolean; onClose: () => void; onMove: () => void; onEstate: () => void }) {
    const [kin, setKin] = useState<{ next_of_kin: NextOfKin | null; payout_to: string | null; payout_to_note: string } | null>(null);
    React.useEffect(() => {
        networkApi.memberNextOfKin(member.id).then((res: any) => {
            if (isOk(res)) setKin(res.data.data);
        });
    }, [member.id]);
    return (
        <AdminSheet visible onClose={onClose} title={member.user.name} subtitle={`${member.role_label} · ${member.status}`} icon="person-outline">
            <View style={{ gap: 12 }}>
                <Muted>
                    {t('Next of kin:')}
                    {kin?.next_of_kin ? `${kin.next_of_kin.name}${kin.next_of_kin.relationship ? ` (${kin.next_of_kin.relationship})` : ''} · ${kin.next_of_kin.phone}` : t('not given')}
                </Muted>
                {kin?.payout_to ? <Banner tone="blue">{t('Earnings are paid to {payout_to}: {payout_to_note}', { payout_to: kin.payout_to, payout_to_note: kin.payout_to_note })}</Banner> : null}
                {canMove ? <SheetButton variant="secondary" icon="swap-horizontal-outline" label={t('Move to another super agent')} onPress={onMove} /> : null}
                <SheetButton variant="ghost" icon="heart-outline" label={t('Pay their earnings to next of kin (death or incapacity)')} onPress={onEstate} />
            </View>
        </AdminSheet>
    );
}

function EstateSheet({ member, onClose }: { member: Membership; onClose: () => void }) {
    const alert = useAlert();
    const [phone, setPhone] = useState('');
    const [idNumber, setIdNumber] = useState('');
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const submit = async () => {
        setError(null);
        if (!phone.trim() && !idNumber.trim()) return setError(t('Enter the receiver\'s phone number or national ID number.'));
        if (!note.trim()) return setError(t('Note the documents checked (death certificate, letters of administration, medical report).'));
        setBusy(true);
        try {
            const res: any = await networkApi.payEstate(member.id, idNumber.trim() ? { id_number: idNumber.trim() } : { phone: phone.trim() }, note.trim());
            if (isOk(res)) {
                alert(t('Sent'), res.data.response_message || t('Sent to a second admin to approve.'), undefined, 'success');
                onClose();
            } else setError(errorOf(res, t("Not sent.")));
        } finally {
            setBusy(false);
        }
    };
    return (
        <AdminSheet
            visible
            onClose={onClose}
            title={t('Pay earnings to next of kin')}
            subtitle={member.user.name}
            icon="heart-outline"
            footer={<SheetButton grow label={t('Ask a second admin to approve')} loading={busy} onPress={submit} />}
        >
            <View style={{ gap: 12 }}>
                <Banner>
                    {t('Check the documents first (death certificate and letters of administration, or a medical report). Once a second admin approves, the role ends and their unpaid earnings are paid into the receiver\'s WaziPOS wallet.')}
                </Banner>
                <CustomTextField label={t('Receiver\'s phone number (a WaziPOS user)')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
                <CustomTextField label={t('or their national ID number')} value={idNumber} onChangeText={setIdNumber} keyboardType="number-pad" />
                <CustomTextField label={t('Documents checked')} value={note} onChangeText={setNote} multiline />
                {error ? <Banner tone="red">{error}</Banner> : null}
            </View>
        </AdminSheet>
    );
}

// ---------------------------------------------------------------- payouts that failed

function FailedPayoutsCard() {
    const alert = useAlert();
    const [rows, setRows] = useState<FailedPayout[]>([]);
    const [busy, setBusy] = useState<string | null>(null);
    const load = useCallback(async () => {
        const res: any = await networkApi.failedPayouts();
        if (isOk(res)) setRows(res.data.payouts ?? []);
    }, []);
    useFocusEffect(useCallback(() => void load(), [load]));
    const act = async (f: FailedPayout, how: 'retry' | 'return') => {
        setBusy(`${how}:${f.id}`);
        try {
            const res: any = how === 'retry' ? await networkApi.retryPayout(f.id) : await networkApi.returnPayout(f.id);
            if (isOk(res)) {
                alert(t('Done'), res.data.response_message || t('Done'), undefined, 'success');
                await load();
            } else alert(t('Not done'), errorOf(res, t("Not done.")));
        } finally {
            setBusy(null);
        }
    };
    if (!rows.length) return null;
    return (
        <Card title={t('Failed payouts')} icon="alert-circle-outline">
            <Muted>
                {t('Every retry failed (closed or wrong wallet). Retry once the payee has fixed their wallet, or return the money to their next payout. A returned payout is never retried.')}
            </Muted>
            {rows.map((f) => (
                <View key={f.id} style={{ gap: 6 }}>
                    <Row title={`${f.payee} · ${ksh(f.amount)}`} sub={[`cycle to ${day(f.cycle_end)}`, f.reason].filter(Boolean).join(' · ')} right={<Pill status="FAILED" />} />
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                        <SheetButton variant="secondary" label={t('Retry')} loading={busy === `retry:${f.id}`} onPress={() => act(f, 'retry')} />
                        <SheetButton variant="ghost" label={t('Return to next payout')} loading={busy === `return:${f.id}`} onPress={() => act(f, 'return')} />
                    </View>
                </View>
            ))}
        </Card>
    );
}

// ---------------------------------------------------------------- approvals (second admin) and the log

function ApprovalsTab({ me }: { me: string }) {
    const alert = useAlert();
    const [status, setStatus] = useState<AdminAction['status'] | 'ALL'>('PENDING');
    const [rows, setRows] = useState<AdminAction[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [open, setOpen] = useState<AdminAction | null>(null);
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const load = useCallback(async () => {
        const res: any = await networkApi.adminActions(status);
        if (isOk(res)) {
            setRows(res.data.actions ?? []);
            setError(null);
        } else setError(errorOf(res, t("Could not load.")));
    }, [status]);
    useFocusEffect(useCallback(() => void load(), [load]));
    const decide = async (decision: 'APPROVE' | 'REJECT' | 'CANCEL') => {
        if (!open) return;
        if (decision === 'REJECT' && !note.trim()) return alert(t('Reason needed'), t('Say why it is rejected.'));
        setBusy(decision);
        try {
            const res: any = await networkApi.decideAdminAction(open.id, decision, note.trim() || undefined);
            if (isOk(res)) {
                const r: AdminAction = res.data.request;
                alert(r.status === 'FAILED' ? t('Not done') : t('Saved'), res.data.response_message || r.status_label, undefined, r.status === 'FAILED' ? undefined : 'success');
                setOpen(null);
                setNote('');
                await load();
            } else alert(t('Not saved'), errorOf(res, 'Not saved.'));
        } finally {
            setBusy(null);
        }
    };
    const mine = open?.requested_by_id === me;
    return (
        <>
            <Muted>
                {t('Closing a super agent, changing its owner, moving an agent, writing off a debt and paying an estate wait here until a different admin approves them. The log keeps every change admins made.')}
            </Muted>
            <Tabs<AdminAction['status'] | 'ALL'>
                value={status}
                onChange={setStatus}
                options={[
                    { key: 'PENDING', label: t('Waiting') },
                    { key: 'DONE', label: t('Done') },
                    { key: 'REJECTED', label: t('Rejected') },
                    { key: 'FAILED', label: t('Failed') },
                    { key: 'ALL', label: t('Full log') },
                ]}
            />
            {error ? <Banner tone="red">{error}</Banner> : null}
            <Card>
                {rows.length ? (
                    rows.map((r) => (
                        <Row
                            key={r.id}
                            title={r.summary || r.label}
                            sub={[`by ${r.requested_by ?? '—'}`, new Date(r.created).toLocaleString('en-KE'), r.decided_by && r.decided_by !== r.requested_by ? `decided by ${r.decided_by}` : null, r.decision_note]
                                .filter(Boolean)
                                .join(' · ')}
                            right={<Pill status={r.status === 'PENDING' ? 'PENDING' : r.status === 'DONE' ? 'PAID' : r.status === 'FAILED' ? 'FAILED' : 'CANCELLED'} label={r.status_label} />}
                            onPress={r.status === 'PENDING' ? () => setOpen(r) : undefined}
                        />
                    ))
                ) : (
                    <Muted>{status === 'PENDING' ? t('Nothing waiting.') : t('None.')}</Muted>
                )}
            </Card>
            {open ? (
                <AdminSheet
                    visible
                    onClose={() => setOpen(null)}
                    title={open.label}
                    subtitle={t('Asked by {value}', { value: open.requested_by ?? '—' })}
                    icon="shield-checkmark-outline"
                    footer={
                        mine ? (
                            <SheetButton grow variant="ghost" label={t('Cancel my request')} loading={busy === 'CANCEL'} onPress={() => decide('CANCEL')} />
                        ) : (
                            <View style={{ flexDirection: 'row', gap: 8 }}>
                                <SheetButton variant="danger" label={t('Reject')} loading={busy === 'REJECT'} onPress={() => decide('REJECT')} />
                                <SheetButton grow label={t('Approve and do it')} icon="checkmark" loading={busy === 'APPROVE'} onPress={() => decide('APPROVE')} />
                            </View>
                        )
                    }
                >
                    <View style={{ gap: 10 }}>
                        <Body>{open.summary}</Body>
                        <Muted>{t('Asked')} {new Date(open.created).toLocaleString('en-KE')}.</Muted>
                        {mine ? (
                            <Banner>{t('A different WaziPOS admin must approve this.')}</Banner>
                        ) : (
                            <CustomTextField label={t('Note (needed to reject)')} value={note} onChangeText={setNote} multiline />
                        )}
                    </View>
                </AdminSheet>
            ) : null}
        </>
    );
}
