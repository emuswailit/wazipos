// components/admin/jobTokens/JobTokensAdmin.tsx: for WaziPOS admins. Figures and purchases for a service,
// and one person's balance (give or take tokens, with a reason).

import { jobTokensAdmin, type JobService, type TokenFigures, type TokenPerson, type TokenPurchase } from '@/api/jobTokensApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, SheetButton } from '@/components/common/listScreen';
import { TokenExpiryLine, TokenRows } from '@/components/jobTokens/JobTokens';
import { Banner, Card, dateTime, Empty, KV, Loading, money, Pill, Row, Section, Sheet, Stat, StatGrid, type Tone } from '@/components/ui/mobileKit';
import { t } from '@/utils/i18n';
import React, { useCallback, useEffect, useState } from 'react';
import { View } from 'react-native';

const TONES: Record<string, Tone> = { SUCCESS: 'success', PENDING: 'warning', FAILED: 'danger', CANCELLED: 'danger' };
const WORDS: Record<string, string> = { SUCCESS: 'Paid', PENDING: 'Waiting', FAILED: 'Not paid', CANCELLED: 'Not paid' };

export function TokenFiguresView({ service, from, to }: { service: JobService; from: string; to: string }) {
    const [f, setF] = useState<TokenFigures | null>(null);
    const [err, setErr] = useState('');
    useEffect(() => {
        let live = true;
        void jobTokensAdmin<TokenFigures>('Overview', { service, from, to }).then((r) => {
            if (!live) return;
            if (r.ok) setF(r.data);
            setErr(r.ok ? '' : t(r.error));
        });
        return () => {
            live = false;
        };
    }, [service, from, to]);
    return (
        <Section title={t('Tokens')} hint={t('Bought counts every service, because a person has one balance.')}>
            {err ? <Banner tone="danger" text={err} /> : null}
            {f ? (
                <StatGrid>
                    <Stat label={t('Used on jobs')} value={f.used} icon="flash-outline" />
                    <Stat label={t('Given back')} value={f.returned} icon="arrow-undo-outline" tone="warning" />
                    <Stat label={t('Free tokens')} value={f.free} icon="gift-outline" />
                    <Stat label={t('Tokens bought')} value={f.sold} hint={money(f.sold_kes)} icon="cash-outline" tone="success" />
                </StatGrid>
            ) : err ? null : <Loading />}
        </Section>
    );
}

export function TokenPurchases() {
    const [status, setStatus] = useState('');
    const [search, setSearch] = useState('');
    const [rows, setRows] = useState<TokenPurchase[] | null>(null);
    const [page, setPage] = useState(1);
    const [more, setMore] = useState(false);
    const [err, setErr] = useState('');
    const [open, setOpen] = useState<TokenPurchase | null>(null);
    const [busy, setBusy] = useState(false);
    const load = useCallback(
        async (n: number) => {
            const r = await jobTokensAdmin<{ purchases: TokenPurchase[]; more: boolean }>('Purchases', { status, search, page: n });
            if (!r.ok) return setErr(t(r.error));
            setErr('');
            setPage(n);
            setMore(r.data.more);
            setRows((x) => (n === 1 ? r.data.purchases : [...(x ?? []), ...r.data.purchases]));
        },
        [status, search],
    );
    useEffect(() => {
        const timer = setTimeout(() => void load(1), 300);
        return () => clearTimeout(timer);
    }, [load]);
    const recheck = async () => {
        if (!open) return;
        setBusy(true);
        const r = await jobTokensAdmin<TokenPurchase>('Recheck', { payment: open.id });
        setBusy(false);
        if (!r.ok) return setErr(t(r.error));
        setOpen(r.data);
        void load(1);
    };
    return (
        <Section title={t('Tokens people bought')}>
            <Card>
                <CustomTextField placeholder={t('Phone number or payment reference')} value={search} onChangeText={setSearch} />
                <ChoiceChips options={[{ value: '', label: t('All') }, { value: 'SUCCESS', label: t('Paid') }, { value: 'PENDING', label: t('Waiting') }, { value: 'FAILED', label: t('Not paid') }]} value={status} onChange={setStatus} />
            </Card>
            {err ? <Banner tone="danger" text={err} /> : null}
            {!rows ? err ? null : <Loading /> : rows.length ? (
                <Card padded={false}>
                    {rows.map((p, i) => (
                        <Row key={p.id} first={!i} avatar={p.name} title={p.name} subtitle={`${t('{n} tokens', { n: p.tokens })} · ${money(p.amount)} · ${dateTime(p.created)}`} right={<Pill label={t(WORDS[p.status] ?? p.status)} tone={TONES[p.status] ?? 'neutral'} />} onPress={() => setOpen(p)} />
                    ))}
                </Card>
            ) : (
                <Empty icon="flash-outline" title={t('No purchases found')} />
            )}
            {more ? <SheetButton label={t('Show more')} variant="secondary" onPress={() => void load(page + 1)} /> : null}
            <Sheet visible={!!open} onClose={() => setOpen(null)} title={open?.name ?? ''} footer={open && (open.status === 'PENDING' || (open.status === 'SUCCESS' && !open.credited)) ? <SheetButton grow label={t('Check with JamboPay')} icon="refresh" loading={busy} onPress={() => void recheck()} /> : undefined}>
                {open ? (
                    <Card>
                        <KV label={t('Phone')} value={open.phone} />
                        <KV label={t('Tokens')} value={open.tokens} />
                        <KV label={t('Paid')} value={money(open.amount)} />
                        <KV label={t('Reference')} value={open.reference} />
                        <KV label={t('Status')} value={t(WORDS[open.status] ?? open.status)} />
                        <KV label={t('Tokens arrived')} value={open.credited ? t('Yes') : t('No')} />
                        {open.message ? <Banner tone="info" text={open.message} /> : null}
                    </Card>
                ) : null}
            </Sheet>
        </Section>
    );
}

/** On a rider's or owner's page: their balance and history, and giving or taking tokens. */
export function PersonTokens({ user }: { user: string }) {
    const [p, setP] = useState<TokenPerson | null>(null);
    const [tokens, setTokens] = useState('');
    const [note, setNote] = useState('');
    const [editing, setEditing] = useState(false);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    useEffect(() => {
        let live = true;
        setP(null);
        setEditing(false);
        void jobTokensAdmin<TokenPerson>('Person', { user }).then((r) => {
            if (!live) return;
            if (r.ok) setP(r.data);
            setErr(r.ok ? '' : t(r.error));
        });
        return () => {
            live = false;
        };
    }, [user]);
    const save = async (sign: 1 | -1) => {
        setBusy(true);
        const r = await jobTokensAdmin<TokenPerson>('Adjust', { user, tokens: sign * Number(tokens), note });
        setBusy(false);
        if (!r.ok) return setErr(t(r.error));
        setErr('');
        setP(r.data);
        setEditing(false);
        setTokens('');
        setNote('');
    };
    const ready = Number(tokens) > 0 && !!note.trim();
    return (
        <Section title={t('Tokens')} action={p && !editing ? { label: t('Give or take'), icon: 'create-outline', onPress: () => setEditing(true) } : undefined}>
            {err ? <Banner tone="danger" text={err} /> : null}
            {p ? (
                <>
                    <Card>
                        <KV label={t('Balance')} value={t('{n} tokens', { n: p.balance })} strong />
                        <TokenExpiryLine expiry={p.expiry} />
                        {editing ? (
                            <>
                                <CustomTextField label={t('Tokens')} value={tokens} onChangeText={(v: string) => setTokens(v.replace(/\D/g, ''))} keyboardType="number-pad" />
                                <CustomTextField label={t('Why (they see this)')} value={note} onChangeText={setNote} maxLength={180} />
                                <View className="flex-row" style={{ gap: 10 }}>
                                    <SheetButton grow label={t('Take')} variant="secondary" loading={busy} disabled={!ready} onPress={() => void save(-1)} />
                                    <SheetButton grow label={t('Give')} loading={busy} disabled={!ready} onPress={() => void save(1)} />
                                </View>
                                <SheetButton label={t('Back')} variant="ghost" onPress={() => setEditing(false)} />
                            </>
                        ) : null}
                    </Card>
                    {p.results.length ? <TokenRows rows={p.results.slice(0, 10)} /> : null}
                </>
            ) : err ? null : <Loading />}
        </Section>
    );
}
