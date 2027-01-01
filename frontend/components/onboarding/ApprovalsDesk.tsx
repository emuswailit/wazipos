// components/onboarding/ApprovalsDesk.tsx — WaziPOS admins: watch sign-ups and approve new businesses.
//
// Approvals: each self-opened business with its owner's checklist (email, phone, ID +
// photo, location, payout account, stock). Approve = one click: the business goes
// live, its payout account is confirmed and its welcome tokens are credited. Send back needs
// a reason (the owner is emailed and texted).
// Pickups & lorries: private owners, their vehicles and logbooks (components/haulage/AdminHaulage).
// Sign-ups: every new account of the last 7 / 14 / 30 days and how far each got.

import { SearchBar } from '@/components/common/SearchBar';
import onboardingApi, { type ApprovalRow, type ApprovalStatus, type SignupRow } from '@/api/onboardingApi';
import { AdminSheet } from '@/components/common/listScreen';
import AdminHaulage from '@/components/haulage/AdminHaulage';
import { useAlert } from '@/components/common/AlertProvider';
import { toast } from '@/components/common/Toast';
import { InlineNotice, PosCard, PosHeader, PrimaryCTA, Segmented, SoftButton, StatusPill } from '@/components/ui/pos';
import { useAuth } from '@/context/AuthContext';
import { describeResponse } from '@/utils/apiFeedback';
import { isPlatformAdmin } from '@/utils/platformAdmin';
import { isServerOk } from '@/utils/serverResponse';
import { useLocalSearchParams } from 'expo-router';
import { Check, FileImage, MapPin, Search, UserPlus, X } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

type Tab = 'approvals' | 'haulage' | 'signups';
/** The typed ID number against the one on the photo. */
const numberLine = (c: { status: string; read: string | null }) =>
    c.status === 'MATCH' ? tx('The number matches the photo.')
    : c.status === 'BY_EYE' ? tx('Number checked by WaziPOS.')
    : c.status === 'MISMATCH' ? tx('The photo shows a different number: {read}', { read: c.read || '—' })
    : c.status === 'UNREADABLE' ? tx("The number on the photo couldn't be read. Compare it by eye.")
    : tx('Number not compared with the photo yet. Compare it by eye.');
const typeLabel = (t: string) => (t || '').replace(/([A-Z])/g, ' $1').trim();
const date = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-KE', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—');

export default function ApprovalsDesk() {
    const { theme, user } = useAuth() as any;
    const params = useLocalSearchParams<{ tab?: string }>();
    const [tab, setTab] = useState<Tab>(params.tab === 'signups' || params.tab === 'haulage' ? params.tab : 'approvals');

    if (!isPlatformAdmin(user)) {
        return (
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: theme.background }}>
                <InlineNotice tone="warning" message={tx('Only WaziPOS admins review sign-ups.')} />
            </View>
        );
    }

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <View style={{ padding: 16, paddingBottom: 0, maxWidth: 1100, width: '100%', alignSelf: 'center', gap: 12 }}>
                <PosHeader icon={UserPlus} title={tx('Sign-ups & approvals')} subtitle={tx('New accounts and the businesses waiting for your approval')} />
                {
                // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
                // <Segmented options={[['approvals', 'Approvals'], ['haulage', 'Pickups & lorries'], ['signups', 'Sign-ups']]} value={tab} onChange={setTab} />
                }
                <Segmented options={[['approvals', 'Approvals'], ['haulage', 'Vehicle owners'], ['signups', 'Sign-ups']]} value={tab} onChange={setTab} />
            </View>
            {tab === 'approvals' ? <Approvals /> : tab === 'haulage' ? <AdminHaulage /> : <Signups />}
        </View>
    );
}

/* ------------------------------------------------------------ approvals */

function Approvals() {
    const { theme } = useAuth();
    const alert = useAlert();
    const [status, setStatus] = useState<ApprovalStatus | 'ALL'>('PENDING');
    const [q, setQ] = useState('');
    const [rows, setRows] = useState<ApprovalRow[] | null>(null);
    const [counts, setCounts] = useState<Record<string, number>>({});
    const [error, setError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);
    const [rejecting, setRejecting] = useState<ApprovalRow | null>(null);

    const load = useCallback(async () => {
        const res: any = await onboardingApi.adminApprovals({ status, q: q.trim() || undefined }).catch(() => null);
        if (isServerOk(res)) {
            setRows(res.data.approvals.results);
            setCounts(res.data.approvals.counts ?? {});
            setError(null);
        } else setError(describeResponse(res, tx("Approvals could not be loaded.")).message);
    }, [status, q]);

    useEffect(() => {
        const t = setTimeout(() => void load(), 250);
        return () => clearTimeout(t);
    }, [load]);

    const approve = (r: ApprovalRow) => {
        const missing = r.steps.filter((s) => s.required && !s.done).map((s) => s.label);
        const differs = r.owner?.identity?.number_check?.status === 'MISMATCH';
        alert(
            tx('Approve {title}?', { title: r.entity.title }),
            differs
                ? tx("The number on the owner's ID photo is different from the one they typed. Approve only if you looked at the photo and the typed number is right.")
                : missing.length
                ? tx('Not done yet: {missing}. Approve anyway? Its welcome tokens are credited now.', { missing: missing.join(', ') })
                : tx('It goes live, its payout account is confirmed and its welcome tokens are credited now.'),
            [
                { text: tx('Cancel'), style: 'cancel' },
                {
                    text: tx('Approve'),
                    onPress: async () => {
                        setBusy(r.entity.id);
                        const res: any = await onboardingApi.approve(r.entity.id, undefined, differs).catch(() => null);
                        setBusy(null);
                        if (isServerOk(res)) {
                            toast.success('Approved', tx("{title} is live. The owner has been told.", { title: r.entity.title }));
                            void load();
                        } else toast.fromResponse(res, tx("Could not approve."));
                    },
                },
            ],
        );
    };

    const filters: [ApprovalStatus | 'ALL', string][] = [
        ['PENDING', `Waiting${counts.PENDING ? ` · ${counts.PENDING}` : ''}`],
        ['SETUP', tx("Setting up{value}", { value: counts.SETUP ? ` · ${counts.SETUP}` : '' })],
        ['REJECTED', 'Sent back'],
        ['APPROVED', 'Approved'],
    ];

    return (
        <ScrollView
            contentContainerStyle={{ padding: 16, paddingBottom: 48, maxWidth: 1100, width: '100%', alignSelf: 'center', gap: 12 }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={async () => { setRefreshing(true); await load(); setRefreshing(false); }} tintColor={theme.primary} />}
        >
            <Segmented options={filters} value={status} onChange={setStatus} />
            <SearchBox value={q} onChange={setQ} placeholder={tx('Search business, owner email or phone')} />
            {error ? <InlineNotice message={error} /> : null}
            {rows === null && !error ? <ActivityIndicator color={theme.primary} /> : null}
            {rows?.length === 0 ? <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, textAlign: 'center', paddingVertical: 30 }}>{tx('Nothing here right now.')}</Text> : null}
            {rows?.map((r) => (
                <PosCard key={r.entity.id} style={{ gap: 10 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                        <View style={{ flex: 1, gap: 2 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{r.entity.title}</Text>
                            <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                                {typeLabel(r.entity.entity_type)} · {[r.entity.building, r.entity.road, r.entity.town].filter(Boolean).join(', ') || tx('No address')}
                            </Text>
                            <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 }}>
                                {r.approval.status === 'PENDING' ? tx('Submitted {date}', { date: date(r.approval.submitted_at) }) : tx('Created {date}', { date: date(r.created) })}
                                {r.approval.submissions > 1 ? tx(' · submission {submissions}', { submissions: r.approval.submissions }) : ''}
                                {r.decided_by ? tx(' · decided by {decided_by}', { decided_by: r.decided_by }) : ''}
                            </Text>
                        </View>
                        <StatusPill
                            tone={r.approval.status === 'APPROVED' ? 'success' : r.approval.status === 'REJECTED' ? 'danger' : r.approval.status === 'PENDING' ? 'info' : 'warning'}
                            label={r.approval.status === 'PENDING' ? tx('Waiting') : r.approval.status === 'SETUP' ? tx('Setting up') : r.approval.status === 'REJECTED' ? tx('Sent back') : tx('Approved')}
                        />
                    </View>

                    {r.owner ? (
                        <View style={{ backgroundColor: theme.surfaceAlt, borderRadius: 14, padding: 10, gap: 3 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{r.owner.name || tx('Owner')}</Text>
                            <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 }}>
                                {r.owner.email || tx('no email')} {r.owner.email_verified ? '✓' : '✗'} · {r.owner.phone || tx('no phone')} {r.owner.phone_verified ? '✓' : '✗'}
                            </Text>
                            <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 }}>
                                {r.owner.identifier_type === 'Passport' ? tx('Passport') : tx('ID')} {r.owner.identifier_number || '—'}
                            </Text>
                            {r.owner.identity?.number_check ? (
                                <Text style={{ color: r.owner.identity.number_check.status === 'MISMATCH' ? theme.danger : theme.textMuted, fontFamily: theme.font.bold, fontSize: 13 }}>{numberLine(r.owner.identity.number_check)}</Text>
                            ) : null}
                        </View>
                    ) : null}

                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {r.steps.map((s) => (
                            <View key={s.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 4, backgroundColor: s.done ? theme.successSoft : s.required ? theme.dangerSoft : theme.surfaceAlt }}>
                                {s.done ? <Check size={12} color={theme.success} /> : <X size={12} color={s.required ? theme.danger : theme.textMuted} />}
                                <Text style={{ color: s.done ? theme.success : s.required ? theme.danger : theme.textMuted, fontFamily: theme.font.bold, fontSize: 12.5 }}>
                                    {s.label}{s.key === 'stock' && s.count != null ? ` (${s.count})` : ''}
                                </Text>
                            </View>
                        ))}
                    </View>

                    {r.payout ? (
                        <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {tx('Paid to: {account_type} {account_number} · {account_name}', { account_type: r.payout.account_type, account_number: r.payout.account_number, account_name: r.payout.account_name })} {r.payout.is_verified ? tx('(verified)') : tx('(confirmed on approval)')}
                        </Text>
                    ) : null}
                    {r.approval.reason ? <InlineNotice tone="warning" message={tx('Sent back: {reason}', { reason: r.approval.reason })} /> : null}

                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        {r.owner?.identity?.id_photos.front ? <SoftButton label={r.owner.identity.identifier_type === 'Passport' ? tx('Photo page') : tx('Front of ID')} icon={FileImage} tone="neutral" onPress={() => void Linking.openURL(r.owner!.identity!.id_photos.front!)} /> : null}
                        {r.owner?.identity?.id_photos.back ? <SoftButton label={r.owner.identity.identifier_type === 'Passport' ? tx('Stamp or permit') : tx('Back of ID')} icon={FileImage} tone="neutral" onPress={() => void Linking.openURL(r.owner!.identity!.id_photos.back!)} /> : null}
                        {r.owner?.document_url && !r.owner.identity?.id_photos.front ? <SoftButton label={tx('ID photo')} icon={FileImage} tone="neutral" onPress={() => void Linking.openURL(r.owner!.document_url!)} /> : null}
                        {r.location ? (
                            <SoftButton label={tx('Location')} icon={MapPin} tone="neutral" onPress={() => void Linking.openURL(`https://www.google.com/maps/search/?api=1&query=${r.location!.latitude},${r.location!.longitude}`)} />
                        ) : null}
                        <View style={{ flex: 1 }} />
                        {r.approval.status !== 'APPROVED' ? (
                            <>
                                <SoftButton label={tx('Send back')} tone="danger" onPress={() => setRejecting(r)} disabled={busy === r.entity.id} />
                                <SoftButton label={busy === r.entity.id ? tx('Approving…') : tx('Approve')} icon={Check} tone="navy" onPress={() => approve(r)} disabled={busy === r.entity.id} />
                            </>
                        ) : null}
                    </View>
                </PosCard>
            ))}
            <RejectSheet row={rejecting} onClose={() => setRejecting(null)} onDone={() => { setRejecting(null); void load(); }} />
        </ScrollView>
    );
}

function RejectSheet({ row, onClose, onDone }: { row: ApprovalRow | null; onClose: () => void; onDone: () => void }) {
    const { theme } = useAuth();
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    useEffect(() => {
        setReason('');
        setErr(null);
    }, [row]);
    const QUICK = [tx("The ID photo is unclear — please upload a clearer one"), tx("The location pin is not at the business premises"), tx("Add at least a few products to your stock"), tx("The payout account name does not match the owner or business")];
    const send = async () => {
        if (!row) return;
        setBusy(true);
        const res: any = await onboardingApi.reject(row.entity.id, reason.trim()).catch(() => null);
        setBusy(false);
        if (isServerOk(res)) {
            toast.info('Sent back', 'The owner was emailed and texted what to fix.');
            onDone();
        } else setErr(describeResponse(res, tx("Could not send it back.")).message);
    };
    return (
        <AdminSheet visible={!!row} onClose={onClose} title={tx('Send back for changes')} subtitle={row?.entity.title} icon="return-up-back-outline" dismissible={!busy} width={520}>
            <View style={{ gap: 10 }}>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {QUICK.map((t) => (
                        <Pressable key={t} onPress={() => setReason(t)} style={{ borderRadius: 999, paddingHorizontal: 10, paddingVertical: 6, backgroundColor: theme.surfaceAlt }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13 }}>{t}</Text>
                        </Pressable>
                    ))}
                </View>
                <TextInput
                    value={reason}
                    onChangeText={setReason}
                    placeholder={tx('What must the owner fix?')}
                    placeholderTextColor={theme.textMuted}
                    multiline
                    style={{ minHeight: 90, borderRadius: 12, padding: 12, backgroundColor: theme.surfaceAlt, color: theme.text, fontFamily: theme.font.medium, fontSize: 15, textAlignVertical: 'top' }}
                />
                {err ? <InlineNotice message={err} /> : null}
                <PrimaryCTA label={tx('Send back to the owner')} loading={busy} disabled={reason.trim().length < 5} onPress={() => void send()} />
            </View>
        </AdminSheet>
    );
}

/* ------------------------------------------------------------ sign-ups */

function Signups() {
    const { theme } = useAuth();
    const [days, setDays] = useState<'7' | '14' | '30'>('14');
    const [q, setQ] = useState('');
    const [data, setData] = useState<{ results: SignupRow[]; totals: Record<string, number> } | null>(null);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        const res: any = await onboardingApi.adminSignups({ days: Number(days), q: q.trim() || undefined }).catch(() => null);
        if (isServerOk(res)) {
            setData(res.data.signups);
            setError(null);
        } else setError(describeResponse(res, tx("Sign-ups could not be loaded.")).message);
    }, [days, q]);

    useEffect(() => {
        const t = setTimeout(() => void load(), 250);
        return () => clearTimeout(t);
    }, [load]);

    const t = data?.totals;
    return (
        <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 48, maxWidth: 1100, width: '100%', alignSelf: 'center', gap: 12 }}>
            <Segmented options={[['7', 'Last 7 days'], ['14', '14 days'], ['30', '30 days']]} value={days} onChange={setDays} />
            {t ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                    {[
                        ['Sign-ups', t.signups],
                        ['Email confirmed', t.email_verified],
                        [tx("Phone confirmed"), t.phone_verified],
                        [tx("Businesses opened"), t.businesses],
                        [tx("Waiting approval"), t.pending],
                    ].map(([label, v]) => (
                        <View key={label as string} style={{ flexGrow: 1, flexBasis: 140, backgroundColor: theme.panel, borderRadius: 16, borderWidth: 1, borderColor: theme.border, padding: 12 }}>
                            <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 }}>{label}</Text>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{Number(v ?? 0).toLocaleString()}</Text>
                        </View>
                    ))}
                </View>
            ) : null}
            <SearchBox value={q} onChange={setQ} placeholder={tx('Search name, email or phone')} />
            {error ? <InlineNotice message={error} /> : null}
            {!data && !error ? <ActivityIndicator color={theme.primary} /> : null}
            {data?.results.map((u) => (
                <PosCard key={u.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }} numberOfLines={1}>{u.name || u.email || u.phone}</Text>
                        <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 }} numberOfLines={1}>
                            {u.email || tx('no email')} · {u.phone || tx('no phone')} {tx('· joined {date}', { date: date(u.joined) })}
                        </Text>
                        {u.businesses.length ? (
                            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }} numberOfLines={1}>
                                {u.businesses.map((b) => `${b.title} (${b.status.toLowerCase()})`).join(', ')}
                            </Text>
                        ) : null}
                    </View>
                    <View style={{ gap: 4, alignItems: 'flex-end' }}>
                        <Flag ok={u.email_verified} label={tx('Email')} />
                        <Flag ok={u.phone_verified} label={tx('Phone')} />
                        <Flag ok={!!u.identifier_number} label="ID" />
                    </View>
                </PosCard>
            ))}
        </ScrollView>
    );
}

function Flag({ ok, label }: { ok: boolean; label: string }) {
    const { theme } = useAuth();
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
            {ok ? <Check size={12} color={theme.success} /> : <X size={12} color={theme.textMuted} />}
            <Text style={{ color: ok ? theme.success : theme.textMuted, fontFamily: theme.font.bold, fontSize: 12.5 }}>{label}</Text>
        </View>
    );
}

function SearchBox({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
    return <SearchBar value={value} onChangeText={onChange} placeholder={placeholder} grow={false} />;
}
