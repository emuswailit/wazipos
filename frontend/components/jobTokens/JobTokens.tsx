// components/jobTokens/JobTokens.tsx: a rider's or vehicle owner's tokens: buying them and where they went.
// The balance is the person's own (the one WaziPOS AI uses); buying is the same sheet and backend.

import aiConsoleApi, { type ConsoleHome, type LedgerRow, type TokenExpiry } from '@/api/aiConsoleApi';
import BuyTokensSheet from '@/components/aiConsole/BuyTokensSheet';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { Banner, Card, dateTime, Empty, Loading, Pill, Row, Sheet } from '@/components/ui/mobileKit';
import { t } from '@/utils/i18n';
import React, { useCallback, useEffect, useState } from 'react';
import { Text } from 'react-native';

const failed = (e: any) => t(e?.message || "We couldn't reach WaziPOS. Check your connection and try again.");

/** `need`: suggest at least this many tokens (KES 1 each). onBought runs once they have arrived. */
export function BuyJobTokens({ visible, need, onClose, onBought }: { visible: boolean; need?: number; onClose: () => void; onBought: () => void }) {
    const [home, setHome] = useState<ConsoleHome | null>(null);
    const [err, setErr] = useState('');
    const load = useCallback(() => {
        setErr('');
        aiConsoleApi.home().then(setHome).catch((e) => setErr(failed(e)));
    }, []);
    useEffect(() => {
        if (visible) load();
    }, [visible, load]);
    if (home) return <BuyTokensSheet visible={visible} home={home} onClose={onClose} onPaid={onBought} title={t('Buy tokens')} subtitle={t('1 token = KES 1, lasts {n} days', { n: home.pricing.token_days ?? 30 })} doneLabel={t('Done')} startAmount={need} />;
    return (
        <Sheet visible={visible} onClose={onClose} title={t('Buy tokens')}>
            {err ? <Banner tone="danger" text={err} action={{ label: t('Try again'), onPress: load }} /> : <Loading />}
        </Sheet>
    );
}

const KINDS: Record<string, string> = { TOPUP: 'Tokens bought', BONUS: 'Free tokens', USAGE: 'Tokens used', ADJUST: 'Changed by WaziPOS', REFUND: 'Tokens given back', EXPIRED: 'Tokens expired' };
const amount = (v: string) => `${Number(v) > 0 ? '+' : ''}${Number(v)}`;

/** Under a balance: the next tokens to expire. Nothing when none of them have a date. */
export function TokenExpiryLine({ expiry }: { expiry?: TokenExpiry }) {
    const { theme } = useListTokens();
    if (!expiry?.expires_at) return null;
    return <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 14, lineHeight: 19 }}>{t('{n} tokens expire on {day}.', { n: Number(expiry.tokens), day: dateTime(expiry.expires_at) })}</Text>;
}

export function TokenRows({ rows }: { rows: LedgerRow[] }) {
    if (!rows.length) return <Empty icon="flash-outline" title={t('No tokens yet')} />;
    return (
        <Card padded={false}>
            {rows.map((r, i) => (
                <Row key={r.id} first={!i} icon={Number(r.tokens) > 0 ? 'add-circle-outline' : 'remove-circle-outline'} title={t(KINDS[r.kind] ?? r.kind)} subtitle={[r.note, r.created ? dateTime(r.created) : ''].filter(Boolean).join(' · ')} right={<Pill label={amount(r.tokens)} tone={Number(r.tokens) > 0 ? 'success' : 'neutral'} />} />
            ))}
        </Card>
    );
}

export function TokenHistory({ visible, onClose }: { visible: boolean; onClose: () => void }) {
    const [rows, setRows] = useState<LedgerRow[] | null>(null);
    const [page, setPage] = useState(1);
    const [count, setCount] = useState(0);
    const [err, setErr] = useState('');
    const load = useCallback((n: number) => {
        aiConsoleApi
            .ledger(n)
            .then((r) => {
                setErr('');
                setPage(n);
                setCount(r.count);
                setRows((x) => (n === 1 ? r.results : [...(x ?? []), ...r.results]));
            })
            .catch((e) => setErr(failed(e)));
    }, []);
    useEffect(() => {
        if (!visible) return;
        setRows(null);
        load(1);
    }, [visible, load]);
    return (
        <Sheet visible={visible} onClose={onClose} title={t('My tokens')} subtitle={t('Bought, used and given back')}>
            {err ? <Banner tone="danger" text={err} action={{ label: t('Try again'), onPress: () => load(page) }} /> : null}
            {rows ? <TokenRows rows={rows} /> : err ? null : <Loading />}
            {rows && rows.length < count ? <SheetButton label={t('Show more')} variant="secondary" onPress={() => load(page + 1)} /> : null}
        </Sheet>
    );
}
