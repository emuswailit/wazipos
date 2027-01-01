// components/admin/haulage/JobsTab.tsx: requests and jobs with everything that happened, and complaints.

import { C } from '@/utils/looks';
import { haulAdmin, type HaulJob, type HaulQuote, type HaulRow } from '@/api/haulageApi';
import { PersonTokens } from '@/components/admin/jobTokens/JobTokensAdmin';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SearchField, SheetButton } from '@/components/common/listScreen';
import { callNumber, Muted } from '@/components/rides/rideParts';
import { Banner, Card, dateTime, Empty, KV, Loading, money, Pill, Row, Section, Sheet, Tabs } from '@/components/ui/mobileKit';
import { t, tr } from '@/utils/i18n';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';

import { JobRow, LoadCard, STATUS } from '../../haulage/hireParts';

type Group = 'OPEN' | 'RUNNING' | 'UNPAID' | 'DONE' | 'CLOSED';
interface AdminRow extends HaulRow {
    customer: string;
    owner: string | null;
    plate: string;
    is_demo: boolean;
}
interface Report {
    id: string;
    request: string;
    code: string;
    kind_label: string;
    details: string;
    resolved: boolean;
    outcome: string;
    raised_by: string;
    phone: string | null;
    handled_by: string | null;
    created: string;
}
interface AdminJob extends HaulJob {
    cleared_reason: string;
    customer: { name: string; phone: string | null };
    owner: { id: string; user: string; name: string; phone: string | null; blocked: boolean } | null;
    quotes: (HaulQuote & { status_label: string })[];
    events: { kind: string; note: string; by: string | null; at: string }[];
    payments: { id: string; method: string; status: string; amount: number; reference: string; is_extra: boolean; created: string }[];
    ratings: { by: 'CUSTOMER' | 'OWNER'; stars: number; comment: string }[];
    reports: Report[];
    tokens_charged: boolean;
}
const EVENT: Record<string, string> = {
    POSTED: 'Posted', OWNERS_TOLD: 'Owners told', QUOTED: 'Price sent', PICKED: 'Owner picked', ON_WAY: 'Set off', ARRIVED: 'Arrived', LOADED: 'Loaded', DELIVERED: 'Delivered',
    PRICE_ASKED: 'New price asked', PRICE_REFUSED: 'New price refused', PAID: 'Paid', PAYMENT_FAILED: 'Payment failed', PROMPT_SENT: 'Payment prompt sent', WALLET_OTP: 'Wallet OTP sent', WALLET_SENT: 'Wallet payment sent', REPORTED: 'Problem reported', OWNER_LEFT: 'Owner cancelled', TOKENS_TAKEN: 'Tokens taken', TOKENS_BACK: 'Tokens given back', PAYMENT_CLEARED: 'Closed without payment', RESOLVED: 'Problem resolved',
};
const readable = (k: string) => tr(EVENT[k] ?? `${k[0]}${k.slice(1).toLowerCase().replace(/_/g, ' ')}`);

export function JobsTab() {
    const [group, setGroup] = useState<Group>('OPEN');
    const [q, setQ] = useState('');
    const [rows, setRows] = useState<AdminRow[] | null>(null);
    const [more, setMore] = useState(false);
    const [err, setErr] = useState('');
    const [open, setOpen] = useState<string | null>(null);
    const page = useRef(1);
    const asked = useRef(0);
    const load = useCallback(
        async (n: number) => {
            const mine = ++asked.current;
            const r = await haulAdmin<{ jobs: AdminRow[]; more: boolean }>('Jobs', { group, q: q.trim(), page: n });
            if (mine !== asked.current) return;
            setErr(r.ok ? '' : tr(r.error));
            if (!r.ok) return;
            page.current = n;
            setMore(r.data.more);
            setRows((x) => (n === 1 ? r.data.jobs : [...(x ?? []), ...r.data.jobs]));
        },
        [group, q],
    );
    useEffect(() => {
        const timer = setTimeout(() => void load(1), 300);
        return () => clearTimeout(timer);
    }, [load]);
    return (
        <View style={{ gap: 12 }}>
            <Tabs
                value={group}
                onChange={(g) => { setRows(null); setGroup(g); }}
                options={[
                    { value: 'OPEN', label: t('Waiting for quotes') },
                    { value: 'RUNNING', label: t('Under way') },
                    { value: 'UNPAID', label: t('Payment due') },
                    { value: 'DONE', label: t('Completed') },
                    { value: 'CLOSED', label: t('Closed') },
                ]}
            />
            <SearchField value={q} onChangeText={setQ} placeholder={t('Search a job number, name, phone or number plate')} variant="mobile" />
            {err ? <Banner tone="danger" text={err} action={{ label: t('Try again'), onPress: () => void load(1) }} /> : null}
            {!rows ? err ? null : <Loading /> : rows.length ? (
                <Card padded={false}>
                    {rows.map((r, i) => (
                        <JobRow key={r.id} r={r} first={!i} note={[r.code, r.customer, r.owner, r.status === 'OPEN' ? t('Quotes: {n}', { n: r.quotes ?? 0 }) : '', r.is_demo ? t('Demo') : ''].filter(Boolean).join(' · ')} onPress={() => setOpen(r.id)} />
                    ))}
                </Card>
            ) : (
                <Empty icon="file-tray-outline" title={t('Nothing here right now.')} />
            )}
            {more ? <SheetButton label={t('Show more')} variant="secondary" onPress={() => void load(page.current + 1)} /> : null}
            <JobSheet id={open} onClose={() => { setOpen(null); void load(1); }} />
        </View>
    );
}

type Doing = '' | 'CloseJob' | 'ClearPayment' | 'BlockOwner';
const DOING: Record<Exclude<Doing, ''>, { title: string; hint: string; label: string }> = {
    CloseJob: { title: 'Close this job', hint: 'Both sides are told. The owner gets any tokens back.', label: 'Close job' },
    ClearPayment: { title: 'Close without a payment', hint: 'Use it when they settled it between them.', label: 'Close it' },
    BlockOwner: { title: 'Pause this owner', hint: 'No new work until you switch them back on. They see your reason.', label: 'Pause owner' },
};

export function JobSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
    const [j, setJ] = useState<AdminJob | null>(null);
    const [err, setErr] = useState('');
    const [doing, setDoing] = useState<Doing>('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const load = useCallback(async () => {
        if (!id) return;
        const r = await haulAdmin<AdminJob>('Job', { request: id });
        if (r.ok) setJ(r.data);
        setErr(r.ok ? '' : tr(r.error));
    }, [id]);
    useEffect(() => {
        setJ(null);
        setErr('');
        setDoing('');
        void load();
    }, [load]);
    const act = async (action: string, data: Record<string, any> = {}) => {
        setBusy(true);
        setErr('');
        const r = await haulAdmin(action, { request: id, ...data });
        setBusy(false);
        if (!r.ok) return setErr(tr(r.error));
        setDoing('');
        setReason('');
        void load();
    };
    const start = (d: Doing) => {
        setErr('');
        setReason('');
        setDoing(d);
    };
    const canClose = j && ['OPEN', 'CONFIRMED', 'ON_WAY', 'ARRIVED', 'LOADED'].includes(j.status);
    return (
        <Sheet visible={!!id} onClose={onClose} title={j ? t('Job {code}', { code: j.code }) : t('Job')}>
            {!j ? err ? <Banner tone="danger" text={err} /> : <Loading /> : doing ? (
                <>
                    <Section title={tr(DOING[doing].title)} hint={tr(DOING[doing].hint)}>
                        <CustomTextField label={t('Reason')} required value={reason} onChangeText={setReason} multiline maxLength={300} />
                    </Section>
                    {err ? <Banner tone="danger" text={err} /> : null}
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                        <SheetButton grow label={t('Back')} variant="secondary" onPress={() => setDoing('')} />
                        <SheetButton grow label={tr(DOING[doing].label)} variant="danger" loading={busy} disabled={reason.trim().length < 5} onPress={() => void act(doing, { reason: reason.trim(), ...(doing === 'BlockOwner' ? { owner: j.owner?.id, on: true } : {}) })} />
                    </View>
                </>
            ) : (
                <>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        <Pill label={STATUS[j.status].label} tone={STATUS[j.status].tone} />
                        {j.is_demo ? <Pill label={t('Demo')} /> : null}
                    </View>
                    {err ? <Banner tone="danger" text={err} /> : null}
                    <LoadCard r={j} />
                    <Card padded={false}>
                        <Row first icon="person-outline" title={j.customer.name} subtitle={`${t('Customer')} · ${j.customer.phone ?? '—'}`} onPress={() => callNumber(j.customer.phone)} />
                        {j.owner ? <Row icon="car-outline" title={j.owner.name} subtitle={[t('Owner'), j.plate, j.owner.phone].filter(Boolean).join(' · ')} right={j.owner.blocked ? <Pill label={t('Paused')} tone="danger" /> : undefined} onPress={() => callNumber(j.owner?.phone)} /> : null}
                    </Card>
                    <Card>
                        {j.price ? <KV label={t('Agreed price')} value={money(j.price)} strong /> : null}
                        <KV label={t('Guide price')} value={money(j.guide)} />
                        {j.owner ? <KV label={t('Tokens')} value={j.tokens_charged ? t('Taken') : t('Not taken')} /> : null}
                        {j.cancel_reason ? <KV label={t('Why it ended')} value={j.cancel_reason} /> : null}
                        {j.cleared_reason ? <KV label={t('Closed without payment')} value={j.cleared_reason} /> : null}
                    </Card>
                    {j.quotes.length ? (
                        <Section title={t('Quotes: {n}', { n: j.quotes.length })}>
                            <Card padded={false}>
                                {j.quotes.map((q, i) => (
                                    <Row key={q.id} first={!i} avatar={q.owner.name} title={`${q.owner.name} · ${money(q.total)}`} subtitle={[q.comes, q.includes].filter(Boolean).join(' · ') || null} right={<Pill label={q.status_label} tone={q.status === 'PICKED' ? 'success' : 'neutral'} />} />
                                ))}
                            </Card>
                        </Section>
                    ) : null}
                    {j.payments.length ? (
                        <Section title={t('Payments')}>
                            <Card padded={false}>
                                {j.payments.map((p, i) => (
                                    <Row key={p.id} first={!i} icon="cash-outline" title={`${tr(p.method)} · ${money(p.amount)}`} subtitle={`${p.reference} · ${dateTime(p.created)}`} right={<Pill label={p.is_extra ? t('Paid twice: return it') : tr(p.status)} tone={p.is_extra ? 'danger' : 'neutral'} />} />
                                ))}
                            </Card>
                        </Section>
                    ) : null}
                    {j.ratings.length || j.reports.length ? (
                        <Section title={t('Ratings and problems')}>
                            <Card padded={false}>
                                {j.ratings.map((x, i) => (
                                    <Row key={x.by} first={!i} icon="star-outline" title={`${'★'.repeat(x.stars)} ${x.by === 'CUSTOMER' ? t('from the customer') : t('from the owner')}`} subtitle={x.comment || null} />
                                ))}
                                {j.reports.map((x, i) => (
                                    <Row key={x.id} first={!i && !j.ratings.length} icon="flag-outline" color={C.danger} title={`${tr(x.kind_label)} · ${x.raised_by}`} subtitle={x.details} right={<Pill label={x.resolved ? t('Resolved') : t('Open')} tone={x.resolved ? 'success' : 'warning'} />} />
                                ))}
                            </Card>
                        </Section>
                    ) : null}
                    <Section title={t('What happened')}>
                        <Card>
                            {j.events.map((e, i) => (
                                <KV key={i} label={`${dateTime(e.at)}  ${readable(e.kind)}`} value={[e.by, e.note].filter(Boolean).join(': ') || '—'} />
                            ))}
                        </Card>
                    </Section>
                    {j.owner ? <PersonTokens user={j.owner.user} /> : null}
                    <View style={{ gap: 10 }}>
                        {j.tokens_charged && !canClose ? <SheetButton label={t("Give back the owner's tokens")} variant="secondary" icon="arrow-undo-outline" loading={busy} onPress={() => void act('ReturnTokens')} /> : null}
                        {j.status === 'DELIVERED' ? <SheetButton label={t('Close without a payment')} variant="secondary" icon="checkmark-done-outline" onPress={() => start('ClearPayment')} /> : null}
                        {canClose ? <SheetButton label={t('Close this job')} variant="danger" icon="close" onPress={() => start('CloseJob')} /> : null}
                        {j.owner && !j.owner.blocked ? <SheetButton label={t('Pause this owner')} variant="ghost" icon="pause-circle-outline" onPress={() => start('BlockOwner')} /> : null}
                        {j.owner?.blocked ? <SheetButton label={t('Let this owner work again')} variant="secondary" icon="play-circle-outline" loading={busy} onPress={() => void act('BlockOwner', { owner: j.owner?.id, on: false })} /> : null}
                    </View>
                </>
            )}
        </Sheet>
    );
}

export function ProblemsTab({ onChanged }: { onChanged: () => void }) {
    const [resolved, setResolved] = useState<'no' | 'yes'>('no');
    const [rows, setRows] = useState<Report[] | null>(null);
    const [open, setOpen] = useState<Report | null>(null);
    const [job, setJob] = useState<string | null>(null);
    const [outcome, setOutcome] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    const load = useCallback(async () => {
        const r = await haulAdmin<{ problems: Report[] }>('Problems', { resolved: resolved === 'yes' });
        if (r.ok) setRows(r.data.problems);
        setErr(r.ok ? '' : tr(r.error));
    }, [resolved]);
    useEffect(() => {
        setRows(null);
        void load();
    }, [load]);
    const save = async () => {
        setBusy(true);
        setErr('');
        const r = await haulAdmin('Resolve', { report: open?.id, outcome: outcome.trim() });
        setBusy(false);
        if (!r.ok) return setErr(tr(r.error));
        setOpen(null);
        void load();
        onChanged();
    };
    return (
        <View style={{ gap: 12 }}>
            <Tabs value={resolved} onChange={setResolved} options={[{ value: 'no', label: t('Open') }, { value: 'yes', label: t('Resolved') }]} />
            {err && !open ? <Banner tone="danger" text={err} action={{ label: t('Try again'), onPress: () => void load() }} /> : null}
            {!rows ? err ? null : <Loading /> : rows.length ? (
                <Card padded={false}>
                    {rows.map((r, i) => (
                        <Row key={r.id} first={!i} icon="flag-outline" color={C.danger} title={`${tr(r.kind_label)} · ${r.raised_by}`} subtitle={`${r.code} · ${dateTime(r.created)} · ${r.details}`} onPress={() => { setErr(''); setOutcome(r.outcome); setOpen(r); }} />
                    ))}
                </Card>
            ) : (
                <Empty icon="checkmark-done-outline" title={resolved === 'yes' ? t('Nothing resolved yet') : t('No open problems')} />
            )}
            <Sheet visible={!!open && !job} onClose={() => setOpen(null)} title={open ? tr(open.kind_label) : ''}>
                {open ? (
                    <>
                        <Card>
                            <KV label={t('Raised by')} value={open.raised_by} />
                            <KV label={t('Date')} value={dateTime(open.created)} />
                            <KV label={t('Job number')} value={open.code} />
                        </Card>
                        <Muted>{open.details}</Muted>
                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                            {open.phone ? <SheetButton grow label={t('Call {number}', { number: open.phone })} icon="call" onPress={() => callNumber(open.phone)} /> : null}
                            <SheetButton grow label={t('Open the job')} variant="secondary" icon="car-outline" onPress={() => setJob(open.request)} />
                        </View>
                        {open.resolved ? (
                            <Banner tone="success" text={`${open.outcome}${open.handled_by ? ` (${open.handled_by})` : ''}`} />
                        ) : (
                            <>
                                <CustomTextField label={t('What was done?')} value={outcome} onChangeText={setOutcome} multiline maxLength={1000} />
                                {err ? <Banner tone="danger" text={err} /> : null}
                                <SheetButton label={t('Resolved')} icon="checkmark" loading={busy} loadingLabel={t('Saving…')} disabled={outcome.trim().length < 5} onPress={() => void save()} />
                            </>
                        )}
                    </>
                ) : null}
            </Sheet>
            <JobSheet id={job} onClose={() => setJob(null)} />
        </View>
    );
}
