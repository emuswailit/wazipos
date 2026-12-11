// components/network/AgentDesk.tsx
//
// Agent desk (/agentNetwork), for active agents.
//   Overview:          tier and the next one, active businesses, earnings with the next payout,
//                      referral link.
//   Businesses:        everything you brought in (status, flags); give starter tokens (WaziPOS-funded,
//                      capped); log support visits and calls (the business rates them).
//   Leads:             prospects you are working on; a lead is yours for a set number of days.
//   Field assistants:  hire an existing user or register a new one; suspend or end them.
// Registering users and their businesses stays on Agent panel → My users / My entities.
// api/networkApi.ts, backend network/views.py agentAPIView.

import networkApi, { day, errorOf, isOk, type AgentHome, type Lead, type LeadStage, type Membership, type NetworkBusiness, type SupportVisit } from '@/api/networkApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminSheet, ChoiceChips, FormRow, SheetButton } from '@/components/common/listScreen';
import ExpressStaff from '@/components/staff/ExpressStaff';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import * as Location from 'expo-location';
import React, { useCallback, useState } from 'react';
import { View } from 'react-native';
import { Banner, Card, EarningsCard, FindPerson, Muted, Page, Pill, Row, StatementCard, Stats, Tabs, TONES } from './kit';
import { ReferralCard } from './MyNetwork';
import { MemberSheet } from './SuperAgentConsole';

type Tab = 'overview' | 'businesses' | 'leads' | 'team';
const STAGES: { value: LeadStage; label: string }[] = [
    { value: 'PROSPECT', label: 'Prospect' },
    { value: 'VISITED', label: 'Visited' },
    { value: 'DEMO', label: 'Demo done' },
    { value: 'LOST', label: 'Lost' },
];

export default function AgentDesk() {
    const router = useRouter();
    const [home, setHome] = useState<AgentHome | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const { tab: startTab } = useLocalSearchParams<{ tab?: string }>();
    const [tab, setTab] = useState<Tab>((['overview', 'businesses', 'leads', 'team'] as Tab[]).includes(startTab as Tab) ? (startTab as Tab) : 'overview');
    React.useEffect(() => {
        if ((['overview', 'businesses', 'leads', 'team'] as Tab[]).includes(startTab as Tab)) setTab(startTab as Tab);
    }, [startTab]);
    const [business, setBusiness] = useState<NetworkBusiness | null>(null);
    const [lead, setLead] = useState<Lead | 'new' | null>(null);
    const [member, setMember] = useState<Membership | null>(null);
    const [hiring, setHiring] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await networkApi.agentHome();
            if (isOk(res)) {
                setHome(res.data.data);
                setError(null);
            } else setError(errorOf(res, 'Could not load your agent desk.'));
        } finally {
            setLoading(false);
        }
    }, []);
    useFocusEffect(useCallback(() => void load(), [load]));

    if (!home) {
        return (
            <Page title="Agent desk" loading={loading} onRefresh={load}>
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

    const { membership, tier, next_tier, active_businesses, businesses, field_assistants, leads, earnings } = home;
    const openLeads = leads.filter((l) => l.stage !== 'LOST' && l.stage !== 'SIGNED');

    return (
        <Page title="Agent desk" subtitle={`${membership.super_agent.title} network`} loading={loading} onRefresh={load}>
            {membership.grace_until ? <Banner>Finish your identity checks in My network by {day(membership.grace_until)}: your earnings are on hold until then.</Banner> : null}
            <Tabs<Tab>
                value={tab}
                onChange={setTab}
                options={[
                    { key: 'overview', label: 'Overview' },
                    { key: 'businesses', label: 'Businesses', count: businesses.length },
                    { key: 'leads', label: 'Leads', count: openLeads.length },
                    { key: 'team', label: 'Field assistants', count: field_assistants.length },
                ]}
            />

            {tab === 'overview' ? (
                <>
                    <Card title="Your tier" icon="trophy-outline" tint={TONES.amber}>
                        <Stats
                            items={[
                                { label: 'Tier', value: tier?.name ?? 'Starter', color: TONES.amber },
                                { label: 'Active businesses', value: String(active_businesses) },
                                { label: 'Tier bonus', value: tier ? `+${tier.bonus_pct}%` : '—' },
                            ]}
                        />
                        <Muted>
                            {next_tier
                                ? `${Math.max(0, next_tier.min_active - active_businesses)} more active businesses to reach ${next_tier.name} (+${next_tier.bonus_pct}% on your usage share).`
                                : 'You are on the top tier.'}
                        </Muted>
                        <Muted>
                            You earn an activation bounty when a business you brought starts trading (part now, the rest if it is still trading later), and a share of the tokens your businesses
                            use. Businesses that look like duplicates are held until WaziPOS checks them.
                        </Muted>
                        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                            <SheetButton label="Register a user" icon="person-add-outline" onPress={() => router.push('/agentUsers' as any)} />
                            <SheetButton variant="secondary" label="Register a business" icon="storefront-outline" onPress={() => router.push('/agentEntities' as any)} />
                            <SheetButton variant="secondary" label="Stock takes" icon="clipboard-outline" onPress={() => router.push('/agentStockTakes' as any)} />
                        </View>
                    </Card>
                    <EarningsCard earnings={earnings} payTo="your WaziPOS wallet" />
                    <StatementCard who="me" />
                    <ReferralCard agent={home.referral.agent} />
                </>
            ) : null}

            {tab === 'businesses' ? (
                <Card>
                    {businesses.length ? (
                        businesses.map((b) => (
                            <Row
                                key={b.id}
                                title={`${b.title} · ${b.entity_type}`}
                                sub={[
                                    day(b.onboarded_at),
                                    b.source === 'REFERRAL' ? 'from your link' : null,
                                    Number(b.starter_tokens) ? `${b.starter_tokens} starter tokens` : null,
                                    b.flags.length ? 'flagged: held until WaziPOS checks it' : null,
                                ]
                                    .filter(Boolean)
                                    .join(' · ')}
                                right={<Pill status={b.flags.length ? 'HELD' : b.status} label={b.flags.length ? 'Flagged' : b.status_label} />}
                                onPress={() => setBusiness(b)}
                            />
                        ))
                    ) : (
                        <Muted>No businesses yet. Register one from Agent panel → My entities, or share your referral link.</Muted>
                    )}
                </Card>
            ) : null}

            {tab === 'leads' ? (
                <>
                    <SheetButton label="New lead" icon="add" onPress={() => setLead('new')} />
                    <Card>
                        {leads.length ? (
                            leads.map((l) => (
                                <Row
                                    key={l.id}
                                    title={l.business_name}
                                    sub={[l.contact_name, l.phone, l.town, `yours until ${day(l.locked_until)}`].filter(Boolean).join(' · ')}
                                    right={<Pill status={l.stage === 'PROSPECT' || l.stage === 'VISITED' || l.stage === 'DEMO' ? 'PENDING' : l.stage} label={l.stage_label} />}
                                    onPress={() => setLead(l)}
                                />
                            ))
                        ) : (
                            <Muted>Note businesses you are talking to: no other agent can take a lead while it is yours.</Muted>
                        )}
                    </Card>
                </>
            ) : null}

            {tab === 'team' ? (
                <>
                    <SheetButton label="Hire a field assistant" icon="person-add-outline" onPress={() => setHiring(true)} />
                    <Card>
                        {field_assistants.length ? (
                            field_assistants.map((m) => (
                                <Row key={m.id} title={m.user.name} sub={[m.user.phone, m.status === 'PENDING' ? 'starts when their checks and wallet are done' : null].filter(Boolean).join(' · ')} right={<Pill status={m.status} />} onPress={() => setMember(m)} />
                            ))
                        ) : (
                            <Muted>Field assistants sign up businesses, add their stock and count stock on stock takes for you.</Muted>
                        )}
                    </Card>
                </>
            ) : null}

            {business ? <BusinessSheet b={business} maxTokens={home.starter_tokens_max} onClose={() => setBusiness(null)} onChanged={load} /> : null}
            {lead ? (
                <LeadSheet
                    lead={lead === 'new' ? null : lead}
                    onClose={() => setLead(null)}
                    onSaved={() => {
                        setLead(null);
                        void load();
                    }}
                />
            ) : null}
            {member ? (
                <MemberSheet
                    member={member}
                    setStatus={networkApi.setFieldAssistantStatus}
                    onClose={() => setMember(null)}
                    onChanged={() => {
                        setMember(null);
                        void load();
                    }}
                />
            ) : null}
            {hiring ? (
                <AdminSheet visible onClose={() => setHiring(false)} title="Hire a field assistant" icon="person-add-outline" width={760}>
                    <View style={{ gap: 16 }}>
                        <Muted>They need an IPRS-checked national ID, both ID photos, a confirmed phone and email, and their own WaziPOS wallet. One person, one role, one network.</Muted>
                        <FindPerson
                            find={networkApi.findFieldAssistant}
                            actionLabel="Hire"
                            onPick={async (id) => {
                                const res: any = await networkApi.hireFieldAssistant(id);
                                if (!isOk(res)) throw new Error(errorOf(res, 'Not hired.'));
                                setHiring(false);
                                setTab('team');
                                await load();
                            }}
                        />
                        <Muted>Not on WaziPOS yet? Register them here (pick “Field assistant”):</Muted>
                        <View style={{ minHeight: 400 }}>
                            <ExpressStaff network />
                        </View>
                    </View>
                </AdminSheet>
            ) : null}
        </Page>
    );
}

function BusinessSheet({ b, maxTokens, onClose, onChanged }: { b: NetworkBusiness; maxTokens: number; onClose: () => void; onChanged: () => void }) {
    const alert = useAlert();
    const [tokens, setTokens] = useState('');
    const [kind, setKind] = useState<SupportVisit['kind']>('VISIT');
    const [notes, setNotes] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const given = Number(b.starter_tokens) || 0;

    const give = async () => {
        const n = Number(tokens);
        if (!n || n <= 0) return alert('How many?', 'Enter the number of tokens.');
        setBusy('tokens');
        try {
            const res: any = await networkApi.giveStarterTokens(b.entity, n);
            if (isOk(res)) {
                alert('Given', `${n} starter tokens added to ${b.title}.`, undefined, 'success');
                onChanged();
                onClose();
            } else alert('Not given', errorOf(res, 'Not given.'));
        } finally {
            setBusy(null);
        }
    };
    const log = async () => {
        if (!notes.trim()) return alert('What happened?', 'Write a short note.');
        setBusy('log');
        try {
            const res: any = await networkApi.logSupport(b.entity, kind, notes.trim());
            if (isOk(res)) {
                alert('Logged', 'The business can now rate it.', undefined, 'success');
                setNotes('');
            } else alert('Not logged', errorOf(res, 'Not logged.'));
        } finally {
            setBusy(null);
        }
    };

    return (
        <AdminSheet visible onClose={onClose} title={b.title} subtitle={`${b.entity_type} · ${b.status_label}`} icon="storefront-outline">
            <View style={{ gap: 14 }}>
                {b.flags.length ? <Banner>Flagged: {b.flags.join('; ')}. It earns nothing until WaziPOS clears it.</Banner> : null}
                <Muted>
                    Onboarded {day(b.onboarded_at)}
                    {b.activated_at ? ` · trading since ${day(b.activated_at)}` : ' · not trading yet'}
                    {b.retained_at ? ` · retained ${day(b.retained_at)}` : ''}
                </Muted>
                <Card title="Starter tokens" icon="gift-outline">
                    <Muted>
                        Free tokens from WaziPOS to get them going: up to {maxTokens} per business{given ? ` (${given} given already)` : ''}.
                    </Muted>
                    <FormRow>
                        <CustomTextField label="Tokens" keyboardType="number-pad" value={tokens} onChangeText={setTokens} />
                        <SheetButton label="Give" icon="gift-outline" disabled={given >= maxTokens} loading={busy === 'tokens'} onPress={give} />
                    </FormRow>
                </Card>
                <Card title="Log support" icon="chatbubbles-outline">
                    <ChoiceChips
                        value={kind}
                        onChange={setKind}
                        options={[
                            { value: 'VISIT', label: 'Visit' },
                            { value: 'CALL', label: 'Call' },
                            { value: 'TRAINING', label: 'Training' },
                            { value: 'SETUP', label: 'Set-up' },
                            { value: 'ISSUE', label: 'Problem fixed' },
                        ]}
                    />
                    <CustomTextField label="What you did" value={notes} onChangeText={setNotes} multiline />
                    <SheetButton label="Log it" loading={busy === 'log'} onPress={log} />
                </Card>
            </View>
        </AdminSheet>
    );
}

function LeadSheet({ lead, onClose, onSaved }: { lead: Lead | null; onClose: () => void; onSaved: () => void }) {
    const alert = useAlert();
    const [name, setName] = useState(lead?.business_name ?? '');
    const [contact, setContact] = useState(lead?.contact_name ?? '');
    const [phone, setPhone] = useState(lead?.phone ?? '');
    const [type, setType] = useState(lead?.entity_type ?? '');
    const [town, setTown] = useState(lead?.town ?? '');
    const [stage, setStage] = useState<LeadStage>(lead?.stage ?? 'PROSPECT');
    const [notes, setNotes] = useState(lead?.notes ?? '');
    const [point, setPoint] = useState<{ lat: number; lng: number } | null>(lead?.lat != null && lead?.lng != null ? { lat: lead.lat, lng: lead.lng } : null);
    const [busy, setBusy] = useState(false);

    const here = async () => {
        try {
            const perm = await Location.requestForegroundPermissionsAsync();
            if (perm.status !== 'granted') return alert('Location off', 'Allow location to pin the lead.');
            const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
            setPoint({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        } catch {
            alert('No location', 'Could not read your location.');
        }
    };
    const save = async () => {
        setBusy(true);
        try {
            const res: any = await networkApi.saveLead({
                ...(lead ? { lead: lead.id } : {}),
                business_name: name.trim(),
                contact_name: contact.trim(),
                phone: phone.trim(),
                entity_type: type.trim(),
                town: town.trim(),
                stage,
                notes: notes.trim(),
                ...(point ? { lat: point.lat, lng: point.lng } : {}),
            });
            if (isOk(res)) onSaved();
            else alert('Not saved', errorOf(res, 'Not saved.'));
        } finally {
            setBusy(false);
        }
    };
    return (
        <AdminSheet visible onClose={onClose} title={lead ? lead.business_name : 'New lead'} icon="flag-outline" footer={<SheetButton grow label="Save" loading={busy} onPress={save} />}>
            <View style={{ gap: 12 }}>
                {lead?.stage === 'SIGNED' ? <Banner tone="green">Signed: the business is on WaziPOS.</Banner> : null}
                <CustomTextField label="Business name" required value={name} onChangeText={setName} />
                <FormRow>
                    <CustomTextField label="Contact person" value={contact} onChangeText={setContact} />
                    <CustomTextField label="Phone" required keyboardType="phone-pad" value={phone} onChangeText={setPhone} editable={!lead} />
                </FormRow>
                <FormRow>
                    <CustomTextField label="Kind of business" placeholder="Shop, salon, bar…" value={type} onChangeText={setType} />
                    <CustomTextField label="Town" value={town} onChangeText={setTown} />
                </FormRow>
                {lead?.stage !== 'SIGNED' ? <ChoiceChips label="Stage" value={stage} onChange={setStage} options={STAGES} /> : null}
                <CustomTextField label="Notes" value={notes} onChangeText={setNotes} multiline />
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'center' }}>
                    <SheetButton variant="secondary" icon="locate-outline" label={point ? 'Pinned: update' : 'Pin where I am'} onPress={here} />
                    {point ? <Muted>{`${point.lat.toFixed(5)}, ${point.lng.toFixed(5)}`}</Muted> : null}
                </View>
                <Muted>A lead is yours for a set number of days from when you first save it; another agent can't register the same phone in that time.</Muted>
            </View>
        </AdminSheet>
    );
}
