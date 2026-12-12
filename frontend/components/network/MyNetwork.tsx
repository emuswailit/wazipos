// components/network/MyNetwork.tsx
//
// Profile → My network (every signed-in user). Everyone is a user first: the identity checks are
// done once here and reused for every role (IPRS-checked national ID, both ID sides, names from
// IPRS, phone code, confirmed email, and a wallet for agents / field assistants).
//   - no role: what the roles are, how to join (super agents add agents, agents hire field
//     assistants) and "Register a super agent"
//   - a role: where they stand (pending, checks due by, suspended…), a link to their console,
//     and their earnings with the next payout date
//   - the role's terms (accepted before starting), KRA PIN for tax certificates, leaving the network,
//     and an earnings statement (on screen / CSV)
//   - business admins: the support visits their agent logged, to rate them
// api/networkApi.ts, backend network/views.py meAPIView.

import { TAXES_ACTIVE } from '@/utils/taxes';
import networkApi, { day, errorOf, isOk, type Check, type Dispute, type DisputeKind, type MyNetwork as MyNetworkData, type NextOfKin, type SupportVisit } from '@/api/networkApi';
import { type PickedImage } from '@/components/common/imagePicker';
import verifyApi from '@/api/verifyApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminSheet, SheetButton } from '@/components/common/listScreen';
import IdentityVerify from '@/components/identity/IdentityVerify';
import { useAuth } from '@/context/AuthContext';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { Pressable, Share, Text, View } from 'react-native';
import { Banner, Body, Card, Checklist, EarningsCard, Muted, OptionPicker, Page, Pill, Row, StatementCard, TermsView, TONES } from './kit';
import SuperAgentForm, { pickPdfOrImage } from './SuperAgentForm';

const ID_KEYS = ['iprs', 'names', 'id_front', 'id_back', 'phone'];

export default function MyNetwork() {
    const router = useRouter();
    const alert = useAlert();
    const { user } = useAuth() as any;
    const [data, setData] = useState<MyNetworkData | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [verifying, setVerifying] = useState(false);
    const [form, setForm] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);
    const [terms, setTerms] = useState<'member' | 'super_agent' | null>(null);
    const [leaving, setLeaving] = useState(false);
    const [leaveNote, setLeaveNote] = useState('');
    const [pin, setPin] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await networkApi.myNetwork();
            if (isOk(res)) {
                setData(res.data.data);
                setError(null);
            } else setError(errorOf(res, 'Could not load your network.'));
        } finally {
            setLoading(false);
        }
    }, []);
    useFocusEffect(useCallback(() => void load(), [load]));

    const sendEmail = async () => {
        setBusy('email');
        try {
            const res: any = await verifyApi.sendEmailLink();
            if (isOk(res)) alert('Check your email', res.data.response_message || 'Open the link we emailed you.', undefined, 'success');
            else alert('Not sent', errorOf(res, 'Could not send the link. Add an email in Profile first.'));
        } finally {
            setBusy(null);
        }
    };
    // Sending a super agent for approval = accepting the super agent terms (TermsView).
    const submit = async () => {
        const res: any = await networkApi.submitSuperAgent();
        if (!isOk(res)) throw new Error(errorOf(res, 'Not sent.'));
        setTerms(null);
        alert('Sent', res.data.response_message || 'Sent to WaziPOS for approval.', undefined, 'success');
        await load();
    };
    const acceptTerms = async (version: string) => {
        const res: any = await networkApi.acceptTerms(version);
        if (!isOk(res)) throw new Error(errorOf(res, 'Not saved.'));
        setTerms(null);
        alert('Thank you', 'Terms accepted.', undefined, 'success');
        await load();
    };
    const savePin = async () => {
        setBusy('pin');
        try {
            const res: any = await networkApi.setKraPin(String(pin || '').trim().toUpperCase());
            if (isOk(res)) {
                setPin(null);
                await load();
            } else alert('Not saved', errorOf(res, 'Not saved.'));
        } finally {
            setBusy(null);
        }
    };
    const leave = async () => {
        setBusy('leave');
        try {
            const res: any = await networkApi.leaveNetwork(leaveNote.trim() || undefined);
            if (isOk(res)) {
                setLeaving(false);
                setLeaveNote('');
                alert('Done', 'You have left the network. What you earned is still paid out.', undefined, 'success');
                await load();
            } else alert('Not done', errorOf(res, 'Not done.'));
        } finally {
            setBusy(null);
        }
    };

    const m = data?.membership ?? null;
    const sa = data?.super_agent ?? null;
    const identity = data?.identity ?? [];
    const idMissing = identity.some((c) => ID_KEYS.includes(c.key) && !c.ok);
    const emailMissing = identity.some((c) => c.key === 'email' && !c.ok);
    const walletMissing = identity.some((c) => c.key === 'wallet' && !c.ok);
    const saWalletMissing = !!sa && sa.checklist.some((c) => c.key === 'wallet' && !c.ok);
    const inSaBusiness = !!sa && String(user?.entity ?? '') === sa.entity;

    return (
        <Page
            title="My network"
            subtitle="WaziPOS agents bring businesses on board and look after them, and earn from it. Super agents run networks of agents; agents hire field assistants, who also do stock takes."
            loading={loading}
            onRefresh={load}
        >
            {error ? <Banner tone="red">{error}</Banner> : null}
            {data ? (
                <>
                    <Card title="Your identity" icon="id-card-outline" right={identity.every((c) => c.ok) ? <Pill status="ACTIVE" label="All done" /> : null}>
                        <Muted>Done once and used for every role. Names come from the national register (IPRS).</Muted>
                        <Checklist items={identity} />
                        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                            {idMissing ? <SheetButton label="Verify my ID and phone" icon="shield-checkmark-outline" onPress={() => setVerifying(true)} /> : null}
                            {emailMissing ? <SheetButton variant="secondary" label="Email me the link" icon="mail-outline" loading={busy === 'email'} loadingLabel="Sending…" onPress={sendEmail} /> : null}
                            {walletMissing ? <SheetButton variant="secondary" label="Open my wallet" icon="wallet-outline" onPress={() => router.push('/myWallet' as any)} /> : null}
                            {emailMissing ? <SheetButton variant="ghost" label="Add or change email" onPress={() => router.push('/(tabs)/profile' as any)} /> : null}
                        </View>
                    </Card>

                    {m ? (
                        <Card title={`${m.role_label} · ${m.super_agent.title}`} icon="git-network-outline" right={<Pill status={m.status} />}>
                            {m.agent_name ? <Muted>Your agent: {m.agent_name}</Muted> : null}
                            {m.status === 'PENDING' && m.role === 'AGENT' ? (
                                <Banner>Waiting for {m.super_agent.title} to approve you. Finish your identity checks and open your wallet first: they can only approve you then.</Banner>
                            ) : null}
                            {m.status === 'PENDING' && m.role === 'FIELD_ASSISTANT' ? (
                                <Banner>You start as soon as your identity checks are done and your wallet is open.</Banner>
                            ) : null}
                            {m.grace_until ? (
                                <Banner tone="amber">Finish your identity checks by {day(m.grace_until)}. Until then your earnings are kept on hold; after that date your role pauses until they're done, then switches back on by itself.</Banner>
                            ) : null}
                            {m.status === 'SUSPENDED' ? <Banner tone="red">Suspended{m.note ? `: ${m.note}` : ''}. Your earnings are on hold.</Banner> : null}
                            {m.status === 'ACTIVE' && m.blocked_reason ? (
                                <Banner tone="red">You can't work for now: {m.blocked_reason}. Your earnings are on hold until it's sorted.</Banner>
                            ) : null}
                            {!m.terms_accepted ? (
                                <Banner tone={m.status === 'PENDING' ? 'amber' : 'red'}>
                                    Read and accept the {m.role_label.toLowerCase()} terms{m.status === 'PENDING' ? ': you start only after accepting them.' : m.grace_until ? ` by ${day(m.grace_until)}, with your checks.` : '.'}
                                </Banner>
                            ) : !m.terms_current ? (
                                <Banner tone="blue">The terms were updated. Please read and accept the new version.</Banner>
                            ) : null}
                            {/* KRA PIN for withholding tax: not asked while WaziPOS is silent on taxes (utils/taxes.ts). */}
                            {TAXES_ACTIVE ? (
                            <View style={{ gap: 6 }}>
                                <Body bold>KRA PIN</Body>
                                <Muted>Printed on your withholding tax certificates. {m.kra_pin ? `Yours: ${m.kra_pin}` : 'Not given yet.'}</Muted>
                                {!m.kra_pin ? <Banner>Add your KRA PIN: your earnings are held, not paid out, until you do.</Banner> : null}
                                {pin !== null ? (
                                    <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
                                        <View style={{ flex: 1 }}>
                                            <CustomTextField label="KRA PIN" placeholder="A012345678Z" value={pin} onChangeText={(v: string) => setPin(v.toUpperCase())} autoCapitalize="characters" />
                                        </View>
                                        <SheetButton label="Save" onPress={savePin} loading={busy === 'pin'} />
                                    </View>
                                ) : (
                                    <SheetButton variant="ghost" label={m.kra_pin ? 'Change KRA PIN' : 'Add KRA PIN'} onPress={() => setPin(m.kra_pin || '')} />
                                )}
                            </View>
                            ) : null}
                            {m.role !== 'SUPER_AGENT' ? <NextOfKinBlock current={data.next_of_kin ?? null} onSaved={load} /> : null}
                            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                                {m.role === 'AGENT' && m.status === 'ACTIVE' && m.working !== false ? <SheetButton label="Open my agent desk" icon="briefcase-outline" onPress={() => router.push('/agentNetwork' as any)} /> : null}
                                {m.role === 'FIELD_ASSISTANT' && m.status === 'ACTIVE' && m.working !== false ? (
                                    <>
                                        <SheetButton label="Stock takes" icon="clipboard-outline" onPress={() => router.push('/stockTaking' as any)} />
                                        <SheetButton variant="secondary" label="Add stock" icon="cube-outline" onPress={() => router.push('/onboarding' as any)} />
                                    </>
                                ) : null}
                                {m.role !== 'SUPER_AGENT' ? (
                                    <SheetButton
                                        variant={m.terms_current ? 'ghost' : 'secondary'}
                                        icon="document-text-outline"
                                        label={m.terms_current ? 'My terms' : 'Read and accept the terms'}
                                        onPress={() => setTerms('member')}
                                    />
                                ) : null}
                                {m.role !== 'SUPER_AGENT' ? <SheetButton variant="ghost" icon="exit-outline" label="Leave the network" onPress={() => setLeaving(true)} /> : null}
                            </View>
                        </Card>
                    ) : null}

                    {sa ? (
                        <Card title={`Super agent · ${sa.title}`} icon="business-outline" right={<Pill status={sa.status} label={sa.status_label} />}>
                            {sa.status === 'APPROVED' ? (
                                <>
                                    <Muted>
                                        {sa.counts.agents} agents · {sa.counts.field_assistants} field assistants · {sa.counts.businesses} businesses
                                    </Muted>
                                    <SheetButton label="Open the super agent console" icon="people-outline" onPress={() => router.push('/superAgent' as any)} />
                                </>
                            ) : (
                                <>
                                    {sa.status === 'PENDING' ? <Banner tone="blue">With WaziPOS for approval since {day(sa.submitted_at)}.</Banner> : null}
                                    {sa.status === 'REJECTED' ? <Banner tone="red">Not approved: {sa.review_note || 'see the email from WaziPOS'}. Fix it and send it again.</Banner> : null}
                                    {sa.status === 'SUSPENDED' ? <Banner tone="red">Suspended: {sa.review_note}. Your agents and field assistants are paused.</Banner> : null}
                                    {sa.status === 'CLOSED' ? (
                                        <Banner tone="red">Closed by WaziPOS: {sa.review_note}. Its agents and businesses moved to another super agent; override already earned is still paid.</Banner>
                                    ) : null}
                                    <Checklist items={sa.checklist} />
                                    {saWalletMissing ? (
                                        <Banner>
                                            The super agent needs its own collection wallet: its override earnings are paid into it.{' '}
                                            {inSaBusiness ? 'Open it now.' : `Switch to ${sa.title} in My businesses, then open its wallet.`}
                                        </Banner>
                                    ) : null}
                                    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                                        {saWalletMissing ? (
                                            <SheetButton
                                                variant="secondary"
                                                icon="wallet-outline"
                                                label={inSaBusiness ? 'Open the business wallet' : 'My businesses'}
                                                onPress={() => router.push((inSaBusiness ? '/businessWallet' : '/accounts') as any)}
                                            />
                                        ) : null}
                                        {sa.status === 'DRAFT' || sa.status === 'REJECTED' ? (
                                            <>
                                                <SheetButton variant="secondary" icon="create-outline" label="Fix details" onPress={() => setForm(true)} />
                                                <SheetButton
                                                    label="Send for approval"
                                                    icon="send-outline"
                                                    disabled={!sa.checklist.every((c) => c.ok)}
                                                    onPress={() => setTerms('super_agent')}
                                                />
                                            </>
                                        ) : null}
                                    </View>
                                </>
                            )}
                        </Card>
                    ) : null}

                    {!m && !sa ? (
                        <Card title="Join the WaziPOS network" icon="people-circle-outline">
                            <Row title="Agent" sub="Added by a super agent (ask one for your WaziPOS phone or ID number). Brings businesses on board and earns bounties and a share of their token use." />
                            <Row title="Field assistant" sub="Hired by an agent. Signs up businesses, adds their stock, and counts stock on paid stock takes." />
                            <Row title="Super agent" sub="A registered company or business name that runs a network of agents. Approved by WaziPOS." />
                            <Muted>One person holds one role, in one network.</Muted>
                            {data.can_register_super_agent ? (
                                <SheetButton
                                    label="Register a super agent"
                                    icon="business-outline"
                                    disabled={identity.some((c) => c.key !== 'wallet' && !c.ok)}
                                    onPress={() => setForm(true)}
                                />
                            ) : data.register_problem ? (
                                <Muted>{data.register_problem}</Muted>
                            ) : null}
                            {identity.some((c) => c.key !== 'wallet' && !c.ok) ? <Muted>Finish your identity checks above to register a super agent.</Muted> : null}
                        </Card>
                    ) : null}

                    {m || sa ? (
                        <EarningsCard
                            earnings={data.earnings}
                            payTo={sa ? "your WaziPOS wallet (the super agent's own earnings are in its console)" : 'your WaziPOS wallet'}
                        />
                    ) : null}

                    {m || sa ? <StatementCard who="me" /> : null}
                    {m || sa ? <DisputesCard /> : null}
                    {data.referral ? <ReferralCard agent={data.referral.agent} /> : null}
                    <BusinessSupport />
                </>
            ) : null}

            {verifying ? (
                <AdminSheet visible onClose={() => setVerifying(false)} title="Verify your identity" icon="shield-checkmark-outline">
                    <IdentityVerify
                        purpose="for the WaziPOS agent network"
                        continueLabel="Done"
                        onVerified={() => {
                            setVerifying(false);
                            void load();
                        }}
                    />
                </AdminSheet>
            ) : null}
            {terms && (terms === 'super_agent' || m) ? (
                <AdminSheet visible onClose={() => setTerms(null)} title="Network terms" icon="document-text-outline">
                    {terms === 'super_agent' ? (
                        <TermsView role="SUPER_AGENT" onAccept={submit} acceptLabel="Accept and send for approval" />
                    ) : (
                        <TermsView role={m!.role} onAccept={m!.terms_current ? undefined : acceptTerms} />
                    )}
                </AdminSheet>
            ) : null}
            {leaving && m ? (
                <AdminSheet visible onClose={() => setLeaving(false)} title="Leave the network" icon="exit-outline">
                    <Body>
                        You stop working as {m.role === 'AGENT' ? 'an agent' : 'a field assistant'} for {m.super_agent.title} straight away. What you earned so far is still paid out; nothing new is earned.
                    </Body>
                    {m.role === 'AGENT' ? <Banner tone="red">Your field assistants' roles end with yours, and your super agent will move your businesses to another agent.</Banner> : null}
                    <CustomTextField label="Why are you leaving? (optional)" value={leaveNote} onChangeText={setLeaveNote} multiline />
                    <SheetButton label="Leave the network" icon="exit-outline" onPress={leave} loading={busy === 'leave'} />
                </AdminSheet>
            ) : null}
            {form ? (
                <SuperAgentForm
                    existing={sa}
                    onClose={() => setForm(false)}
                    onSaved={() => {
                        setForm(false);
                        alert('Saved', 'Now finish the checklist, then send it for approval.', undefined, 'success');
                        void load();
                    }}
                />
            ) : null}
        </Page>
    );
}

/** An agent's referral link: businesses that sign up through it are theirs. */
export function ReferralCard({ agent }: { agent: string }) {
    const link = `https://wazipos.co.ke/getStarted?agent=${agent}`;
    return (
        <Card title="Your referral link" icon="link-outline">
            <Muted>Share it: people who sign up and open a business through it are counted as yours.</Muted>
            <Text selectable style={{ color: TONES.blue, fontSize: 13 }}>
                {link}
            </Text>
            <SheetButton variant="secondary" icon="share-social-outline" label="Share the link" onPress={() => void Share.share({ message: `Get WaziPOS for your business: ${link}` })} />
        </Card>
    );
}

/** Business admins: visits / calls their agent logged, to rate. Hidden for everyone else. */
function BusinessSupport() {
    const alert = useAlert();
    const [visits, setVisits] = useState<SupportVisit[] | null>(null);
    const load = useCallback(async () => {
        const res: any = await networkApi.supportForMyBusiness();
        setVisits(isOk(res) ? res.data.visits ?? [] : null);
    }, []);
    useFocusEffect(useCallback(() => void load(), [load]));
    if (!visits || !visits.length) return null;
    const rate = async (v: SupportVisit, rating: number) => {
        const res: any = await networkApi.rateSupport(v.id, rating);
        if (isOk(res)) await load();
        else alert('Not saved', errorOf(res, 'Not saved.'));
    };
    return (
        <Card title="Support for your business" icon="chatbubbles-outline">
            <Muted>Visits and calls your WaziPOS agent logged. Rate them: WaziPOS uses the ratings to check on agents.</Muted>
            {visits.map((v) => (
                <View key={v.id} style={{ gap: 4, paddingVertical: 6 }}>
                    <Body bold>
                        {v.kind_label} · {v.by} · {day(v.created)}
                    </Body>
                    {v.notes ? <Muted>{v.notes}</Muted> : null}
                    <View style={{ flexDirection: 'row', gap: 4 }}>
                        {[1, 2, 3, 4, 5].map((n) => (
                            <Pressable key={n} onPress={() => rate(v, n)} hitSlop={6}>
                                <Text style={{ fontSize: 20, color: (v.rating ?? 0) >= n ? TONES.amber : '#cbd5e1' }}>★</Text>
                            </Pressable>
                        ))}
                    </View>
                </View>
            ))}
        </Card>
    );
}

export type { Check };

const DISPUTE_KINDS: { value: DisputeKind; label: string }[] = [
    { value: 'EARNING', label: 'An earning (missing, wrong amount, held)' },
    { value: 'CLAWBACK', label: 'A clawback' },
    { value: 'BUSINESS', label: 'A business (moved, credited to someone else)' },
    { value: 'STATUS', label: 'My status (suspended, ended)' },
    { value: 'OTHER', label: 'Something else' },
];

/** Raise a dispute with WaziPOS about an earning, a clawback, a business or a status; see the answers. */
function DisputesCard() {
    const alert = useAlert();
    const [rows, setRows] = useState<Dispute[]>([]);
    const [open, setOpen] = useState(false);
    const [kind, setKind] = useState<DisputeKind>('EARNING');
    const [details, setDetails] = useState('');
    const [file, setFile] = useState<PickedImage | null>(null);
    const [busy, setBusy] = useState(false);
    const load = useCallback(async () => {
        const res: any = await networkApi.myDisputes();
        if (isOk(res)) setRows(res.data.disputes ?? []);
    }, []);
    useFocusEffect(useCallback(() => void load(), [load]));
    const send = async () => {
        if (details.trim().length < 10) return alert('More detail', 'Say what happened, which business and which amount.');
        setBusy(true);
        try {
            const res: any = await networkApi.raiseDispute({ kind, details: details.trim() }, file);
            if (isOk(res)) {
                setOpen(false);
                setDetails('');
                setFile(null);
                alert('Sent', res.data.response_message || 'Sent to WaziPOS.', undefined, 'success');
                await load();
            } else alert('Not sent', errorOf(res, 'Not sent.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <Card title="Disputes" icon="chatbox-ellipses-outline" right={<SheetButton variant="ghost" label="Raise one" onPress={() => setOpen(true)} />}>
            <Muted>Something wrong with an earning, a clawback, a business or your status? WaziPOS looks into it and answers you here and by email.</Muted>
            {rows.map((d) => (
                <Row
                    key={d.id}
                    title={`${d.kind_label} · ${day(d.created)}`}
                    sub={`${d.status === 'OPEN' ? d.details.slice(0, 140) : `${d.status_label}: ${d.resolution}`}${d.attachment_url ? ' · attachment sent' : ''}`}
                    right={<Pill status={d.status} label={d.status_label} />}
                />
            ))}
            {open ? (
                <AdminSheet
                    visible
                    onClose={() => setOpen(false)}
                    title="Raise a dispute"
                    icon="chatbox-ellipses-outline"
                    footer={<SheetButton grow label="Send to WaziPOS" icon="send-outline" loading={busy} onPress={send} />}
                >
                    <View style={{ gap: 12 }}>
                        <OptionPicker label="About" options={DISPUTE_KINDS} value={kind} onChange={(v) => setKind(v as DisputeKind)} required />
                        <CustomTextField label="What happened (business, amount, dates)" value={details} onChangeText={setDetails} multiline />
                        <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
                            <SheetButton
                                variant="secondary"
                                icon="attach-outline"
                                label={file ? 'Change attachment' : 'Attach a screenshot or PDF (optional)'}
                                onPress={async () => setFile((await pickPdfOrImage()) ?? file)}
                            />
                            {file ? <Pill status="ACTIVE" label={file.name} /> : null}
                        </View>
                    </View>
                </AdminSheet>
            ) : null}
        </Card>
    );
}

/** Who WaziPOS contacts (and may pay what the member earned) if the member dies or can no longer work. */
function NextOfKinBlock({ current, onSaved }: { current: NextOfKin | null; onSaved: () => void | Promise<void> }) {
    const alert = useAlert();
    const [edit, setEdit] = useState(false);
    const [name, setName] = useState(current?.name ?? '');
    const [phone, setPhone] = useState(current?.phone ?? '');
    const [relationship, setRelationship] = useState(current?.relationship ?? '');
    const [busy, setBusy] = useState(false);
    const save = async () => {
        setBusy(true);
        try {
            const res: any = await networkApi.setNextOfKin({ name: name.trim(), phone: phone.trim(), relationship: relationship.trim() });
            if (isOk(res)) {
                setEdit(false);
                await onSaved();
            } else alert('Not saved', errorOf(res, 'Not saved.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <View style={{ gap: 6 }}>
            <Body bold>Next of kin</Body>
            <Muted>
                {current ? `${current.name}${current.relationship ? ` (${current.relationship})` : ''} · ${current.phone}` : 'Not given.'} If you die or can no longer work,
                WaziPOS contacts them and may pay what you earned to them or your estate.
            </Muted>
            {edit ? (
                <>
                    <CustomTextField label="Their full name" value={name} onChangeText={setName} />
                    <CustomTextField label="Their phone number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
                    <CustomTextField label="Relationship (e.g. spouse, parent)" value={relationship} onChangeText={setRelationship} />
                    <SheetButton label="Save next of kin" onPress={save} loading={busy} />
                </>
            ) : (
                <SheetButton variant="ghost" label={current ? 'Change next of kin' : 'Add next of kin'} onPress={() => setEdit(true)} />
            )}
        </View>
    );
}
