// components/saccoConsole/SaccoMoney.tsx
//
// Sacco console → Money (backend saccos/payouts.py, refunds.py, wallet_handover.py). Every sacco
// collects into its own wallet; nothing goes through WaziPOS's account. Every official sees the balance.
//   What is still to set up, with how to do it
//   The wallet: its balance and what each fund has (savings, welfare…)
//   Payouts: the treasurer starts one from a fund, the chairperson and the secretary both authorise
//     it, and only then can the treasurer get the OTP and release it
//   Refunds owed to members, paid out the same way
//   WalletHandover: the wallet's number belongs to the sacco; a new treasurer takes it over with a code
// The server decides what each person may do (`can`, `can_request`, `can_set`, `can_start`).

import { C } from '@/utils/looks';
import saccoApi, { errorOf, isOk, KIND_META, type PlanKind, type SaccoPayout, type SaccoPerson, type SaccoWallet } from '@/api/saccoCommunityApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Banner, Card, dateTime, Empty, KV, Loading, money, Pill, Section, Stat, StatGrid } from '@/components/ui/mobileKit';
import { t as tx } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';

type Message = { tone: 'danger' | 'success' | 'warning'; text: string };
type Act = (key: string, fn: () => Promise<any>, ok: (p: SaccoPayout) => Message) => Promise<boolean>;
const names = (people?: SaccoPerson[]) => (people ?? []).map((p) => p.name).join(', ') || tx('Nobody yet');
const TONE: Record<string, 'warning' | 'success' | 'danger'> = { SUCCESS: 'success', FAILED: 'danger', REJECTED: 'danger', CANCELLED: 'danger' };

export function useSaccoWallet(sacco: string) {
    const [wallet, setWallet] = useState<SaccoWallet | null>(null);
    const [error, setError] = useState<string | null>(null);
    const load = useCallback(async () => {
        const res: any = await saccoApi.wallet(sacco).catch(() => null);
        if (isOk(res)) {
            setWallet(res.data.wallet);
            setError(null);
        } else setError(errorOf(res, tx('Could not load the sacco\'s wallet.')));
    }, [sacco]);
    useEffect(() => {
        setWallet(null);
        void load();
    }, [load]);
    return { wallet, error, load };
}

export function MoneyConsole({ sacco }: { sacco: string }) {
    const { theme } = useListTokens();
    const { wallet: w, error, load } = useSaccoWallet(sacco);
    const [busy, setBusy] = useState<string | null>(null);
    const [msg, setMsg] = useState<Message | null>(null);

    const act: Act = async (key, fn, ok) => {
        setBusy(key);
        setMsg(null);
        const res: any = await fn().catch(() => null);
        setBusy(null);
        setMsg(isOk(res) ? ok(res.data.payout) : { tone: 'danger', text: errorOf(res, tx('Try again.')) });
        // Also after a refusal: the payout may have moved on.
        await load();
        return isOk(res);
    };

    if (error && !w) return <Banner text={error} tone="danger" action={{ label: tx('Try again'), onPress: load }} />;
    if (!w) return <Loading />;
    const small = (text: string) => <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>{text}</Text>;
    return (
        <>
            {msg ? <Banner text={msg.text} tone={msg.tone} /> : null}
            <Setup wallet={w} />
            {w.open && w.problem ? <Banner text={w.problem} tone="warning" /> : null}
            {w.open ? (
                <>
                    <StatGrid>
                        {w.wallet_balance != null ? <Stat label={tx('Wallet balance')} value={money(w.wallet_balance)} icon="wallet-outline" tone="brand" /> : null}
                        <Stat label={tx('Ready to pay out')} value={money(w.available)} icon="arrow-up-circle-outline" tone="success" />
                        <Stat label={tx('Paid by members')} value={money(w.collected)} icon="people-outline" />
                        <Stat label={tx('Paid out')} value={money(w.paid_out)} icon="business-outline" />
                    </StatGrid>
                    <Section title={tx('Each fund')}>
                        <Card>
                            {(w.funds ?? []).map((f) => {
                                const kept = Number(f.held_ahead) + Number(f.held_refunds);
                                return (
                                    <View key={f.fund} style={{ gap: 2 }}>
                                        <KV label={f.label} value={tx('{amount} ready', { amount: money(f.available) })} strong />
                                        {small(
                                            [
                                                tx('{amount} paid in', { amount: money(f.collected) }),
                                                tx('{amount} paid out', { amount: money(f.paid_out) }),
                                                Number(f.in_progress) > 0 ? tx('{amount} under way', { amount: money(f.in_progress) }) : null,
                                                kept > 0 ? tx('{amount} kept back', { amount: money(kept) }) : null,
                                            ]
                                                .filter(Boolean)
                                                .join(' · '),
                                        )}
                                    </View>
                                );
                            })}
                            {!w.funds?.length ? small(tx('No member has paid into the wallet yet.')) : null}
                            {Number(w.held) > 0 ? small(tx('Money is kept back when members paid ahead for periods that have not started, or are owed a refund.')) : null}
                            {Number(w.fees) > 0 ? <KV label={tx('Transaction fees members paid on top')} value={money(w.fees)} /> : null}
                            {Number(w.fees) > 0 ? small(tx('Fees are in the wallet balance. They stay there to cover the payment charges.')) : null}
                        </Card>
                    </Section>
                </>
            ) : null}
            <Section title={tx('Who does what')}>
                <Card>
                    <KV label={tx('1. The treasurer starts the payout')} value={names(w.treasurer)} />
                    <KV label={tx('2. The chairperson authorises')} value={names(w.chairperson)} />
                    <KV label={tx('and the secretary authorises')} value={names(w.secretary)} />
                    <KV label={tx('3. The treasurer releases it with the OTP')} value={names(w.open ? w.released_by : w.treasurer)} />
                </Card>
            </Section>
            {w.refunds_due?.length ? (
                <Section title={tx('Refunds due to members')} hint={tx('A refund goes to the member\'s own phone, and needs the same two authorisations.')}>
                    {w.refunds_due.map((r) => {
                        const key = `refund${r.member}${r.fund}`;
                        return (
                            <Card key={key}>
                                <KV label={`${r.name}${r.phone ? `, ${r.phone}` : ''}`} value={money(r.amount)} strong />
                                {r.why.map((why) => (
                                    <React.Fragment key={why}>{small(why)}</React.Fragment>
                                ))}
                                {w.can_request ? (
                                    <SheetButton
                                        label={tx('Start the refund')}
                                        variant="secondary"
                                        loading={busy === key}
                                        loadingLabel={tx('Sending…')}
                                        disabled={!!busy}
                                        onPress={() => void act(key, () => saccoApi.requestRefund(sacco, r.member, r.fund), () => ({ tone: 'success', text: tx('Refund of {amount} to {name} sent for authorisation.', { amount: money(r.amount), name: r.name }) }))}
                                    />
                                ) : null}
                            </Card>
                        );
                    })}
                </Section>
            ) : null}
            {w.can_request ? <RequestForm key={String(w.payouts[0]?.id)} sacco={sacco} wallet={w} busy={busy === 'request'} act={act} /> : null}
            {w.open ? (
                <Section title={tx('Payouts')}>
                    {w.payouts.length ? w.payouts.map((p) => <PayoutCard key={p.id} sacco={sacco} p={p} busy={busy} act={act} />) : <Empty icon="arrow-up-circle-outline" title={tx('No payouts yet')} />}
                </Section>
            ) : null}
            {w.open ? <WalletHandover sacco={sacco} wallet={w} onChanged={load} /> : null}
        </>
    );
}

/** What must be in place before members can pay into the sacco's own wallet. */
function Setup({ wallet: w }: { wallet: SaccoWallet }) {
    const { theme } = useListTokens();
    const router = useRouter();
    const steps = w.setup ?? [];
    if (!steps.some((s) => !s.done)) return null;
    return (
        <Section title={w.open ? tx('To finish setting up') : tx('Set up the sacco\'s own wallet')} hint={tx('Members\' payments go into the sacco\'s own wallet, never into a WaziPOS account.')}>
            <Card>
                {steps.map((s) => (
                    <View key={s.step} className="flex-row items-start" style={{ gap: 10 }}>
                        <Ionicons name={s.done ? 'checkmark-circle' : 'ellipse-outline'} size={19} color={s.done ? C.strong : theme.textDark} />
                        <View style={{ flex: 1, gap: 2 }}>
                            <Text style={{ color: theme.text, fontFamily: s.done ? theme.font.medium : theme.font.bold, fontSize: 14 }}>{tx(s.step)}</Text>
                            {!s.done && s.how ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>{tx(s.how)}</Text> : null}
                        </View>
                    </View>
                ))}
                <View className="flex-row" style={{ gap: 8 }}>
                    {!w.open ? <SheetButton label={tx('Business wallet')} icon="wallet-outline" grow onPress={() => router.push('/businessWallet' as any)} /> : null}
                    <SheetButton label={tx('Payout accounts')} icon="business-outline" variant="secondary" grow onPress={() => router.push('/payoutAccounts?tab=payoutAccounts' as any)} />
                </View>
            </Card>
        </Section>
    );
}

function RequestForm({ sacco, wallet, busy, act }: { sacco: string; wallet: SaccoWallet; busy: boolean; act: Act }) {
    const { theme } = useListTokens();
    const banks = wallet.bank_accounts;
    const funds = (wallet.funds ?? []).filter((f) => Number(f.available) >= 1);
    const [bank, setBank] = useState<string | null>(null);
    const [picked, setPicked] = useState<PlanKind | null>(null);
    const [amount, setAmount] = useState('');
    const [note, setNote] = useState('');
    const [problem, setProblem] = useState<string | null>(null);
    const fund = funds.find((f) => f.fund === picked) ?? (funds.length === 1 ? funds[0] : null);
    const available = Math.floor(Math.min(Number(wallet.available), Number(fund?.available ?? 0)));
    // A bank account can be kept for some funds only.
    const usable = fund ? banks.filter((b) => !b.for.length || b.for.includes(fund.fund)) : banks;
    const chosen = usable.find((b) => b.id === bank) ?? (usable.length === 1 ? usable[0] : undefined);

    const send = () => {
        const n = Number(amount);
        setProblem(null);
        if (!fund) return setProblem(tx('Choose the fund the money comes from.'));
        if (!chosen) return setProblem(tx('Choose the bank account to pay.'));
        if (!(n > 0)) return setProblem(tx('Enter the amount in whole shillings.'));
        if (n > available) return setProblem(tx('Only {amount} is ready to pay out from this fund.', { amount: money(available) }));
        void act('request', () => saccoApi.requestPayout(sacco, n, fund.fund, chosen.id, note.trim() || undefined), () => ({
            tone: 'success',
            text: tx('Request for {amount} sent. {names} have been told.', { amount: money(n), names: names([...wallet.chairperson, ...(wallet.secretary ?? [])]) }),
        }));
    };

    return (
        <Section title={tx('Start a payout')}>
            <Card>
                {!banks.length ? (
                    <Banner text={tx('The sacco has no saved bank account yet. Add it under Payout accounts.')} tone="warning" />
                ) : !funds.length ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('There is nothing to pay out now.')}</Text>
                ) : (
                    <>
                        <ChoiceChips<PlanKind> label={tx('From which fund?')} options={funds.map((f) => ({ value: f.fund, label: `${f.label}: ${money(f.available)}` }))} value={fund?.fund ?? null} onChange={setPicked} />
                        <ChoiceChips<string> label={tx('Pay to')} options={usable.map((b) => ({ value: b.id, label: `${b.name}, ${b.destination}` }))} value={chosen?.id ?? null} onChange={setBank} />
                        <CustomTextField label={tx('Amount (KES)')} value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" hint={fund ? tx('Up to {amount}.', { amount: money(available) }) : undefined} />
                        <CustomTextField label={tx('Note (optional)')} value={note} onChangeText={setNote} maxLength={60} />
                        {problem ? <Banner text={problem} tone="danger" /> : null}
                        <SheetButton label={tx('Send for authorisation')} icon="send-outline" loading={busy} loadingLabel={tx('Sending…')} disabled={!Number(amount)} onPress={send} />
                    </>
                )}
            </Card>
        </Section>
    );
}

function PayoutCard({ sacco, p, busy, act }: { sacco: string; p: SaccoPayout; busy: string | null; act: Act }) {
    const { theme } = useListTokens();
    const [otp, setOtp] = useState('');
    const [rejecting, setRejecting] = useState(false);
    const [reason, setReason] = useState('');
    const can = (step: SaccoPayout['can'][number]) => p.can.includes(step);
    const is = (step: string) => busy === p.id + step;
    const run = (step: string, fn: () => Promise<any>, ok: (r: SaccoPayout) => Message) => act(p.id + step, fn, ok);
    const sendOtp = () => void run('otp', () => saccoApi.sendPayoutOtp(sacco, p.id), (r) => ({ tone: 'success', text: r.note || tx('OTP sent to the wallet\'s phone.') }));
    return (
        <Card>
            <View className="flex-row items-center" style={{ gap: 10 }}>
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{money(p.amount)}</Text>
                <Pill label={p.status_label} tone={TONE[p.status] ?? 'warning'} />
            </View>
            <KV label={tx('To')} value={[p.destination_name, p.destination_number].filter(Boolean).join(', ')} />
            {p.loan ? <KV label={tx('Loan to')} value={`${p.loan.member_name}, ${p.loan.product_title}`} strong /> : null}
            {p.fund ? <KV label={tx('Fund')} value={p.fund === 'LOANS' ? tx('Loan repayments, then savings') : (KIND_META[p.fund]?.label ?? p.fund)} /> : null}
            {(p.steps ?? []).map((s) => (
                <KV key={s.step} label={tx(s.step)} value={`${s.done ? '✓ ' : ''}${s.person ?? tx('Nobody in office')}${s.done && s.at ? `, ${dateTime(s.at)}` : ''}`} />
            ))}
            {p.waiting_for.length ? <KV label={tx('Waiting for')} value={names(p.waiting_for)} strong /> : null}
            {p.narration ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{p.narration}</Text> : null}
            {p.note ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{p.note}</Text> : null}
            {can('approve') ? (
                <SheetButton
                    label={tx('Authorise')}
                    icon="checkmark"
                    loading={is('approve')}
                    loadingLabel={tx('Sending…')}
                    disabled={!!busy}
                    onPress={() => void run('approve', () => saccoApi.approvePayout(sacco, p.id), (r) => ({ tone: 'success', text: r.waiting_for.length ? tx('Authorised. Now waiting for {names}.', { names: names(r.waiting_for) }) : tx('Authorised.') }))}
                />
            ) : null}
            {can('release') && !can('authorize') ? <SheetButton label={tx('Get the OTP to release it')} icon="key-outline" loading={is('otp')} loadingLabel={tx('Sending…')} disabled={!!busy} onPress={sendOtp} /> : null}
            {can('authorize') ? (
                <>
                    <CustomTextField label={tx('OTP from the SMS')} value={otp} onChangeText={setOtp} keyboardType="number-pad" maxLength={8} />
                    <View className="flex-row" style={{ gap: 8 }}>
                        <SheetButton label={tx('New OTP')} variant="secondary" grow loading={is('otp')} loadingLabel={tx('Sending…')} disabled={!!busy} onPress={sendOtp} />
                        <SheetButton
                            label={tx('Release {amount}', { amount: money(p.amount) })}
                            icon="lock-open-outline"
                            grow
                            loading={is('auth')}
                            loadingLabel={tx('Sending…')}
                            disabled={!!busy || !otp.trim()}
                            onPress={() => {
                                const code = otp.trim();
                                setOtp('');
                                void run('auth', () => saccoApi.authorizePayout(sacco, p.id, code), (r) => (r.status === 'SUCCESS' ? { tone: 'success', text: tx('{amount} has been paid.', { amount: money(p.amount) }) } : { tone: 'success', text: tx('{amount} is on its way.', { amount: money(p.amount) }) }));
                            }}
                        />
                    </View>
                </>
            ) : null}
            {p.status === 'PROCESSING' ? <SheetButton label={tx('Check now')} variant="secondary" icon="refresh-outline" loading={is('refresh')} loadingLabel={tx('Checking…')} disabled={!!busy} onPress={() => void run('refresh', () => saccoApi.refreshPayout(sacco, p.id), (r) => ({ tone: r.status === 'FAILED' ? 'danger' : 'success', text: r.status_label }))} /> : null}
            {rejecting ? (
                <>
                    <CustomTextField label={tx('Reason')} value={reason} onChangeText={setReason} />
                    <View className="flex-row" style={{ gap: 8 }}>
                        <SheetButton label={tx('Keep it')} variant="secondary" grow onPress={() => setRejecting(false)} />
                        <SheetButton label={tx('Reject')} variant="danger" grow loading={is('reject')} loadingLabel={tx('Sending…')} disabled={!!busy} onPress={() => void run('reject', () => saccoApi.rejectPayout(sacco, p.id, reason.trim() || undefined), () => ({ tone: 'warning', text: tx('Payout rejected.') }))} />
                    </View>
                </>
            ) : can('cancel') ? (
                <SheetButton label={tx('Cancel request')} variant="ghost" loading={is('cancel')} loadingLabel={tx('Sending…')} disabled={!!busy} onPress={() => void run('cancel', () => saccoApi.cancelPayout(sacco, p.id), () => ({ tone: 'warning', text: tx('Payout cancelled.') }))} />
            ) : can('reject') ? (
                <SheetButton label={tx('Reject')} variant="ghost" onPress={() => setRejecting(true)} />
            ) : null}
        </Card>
    );
}

/** The wallet's number is the sacco's own, so the wallet outlives its treasurer. Also shown under Officers. */
export function WalletHandover({ sacco, wallet, onChanged }: { sacco: string; wallet: SaccoWallet | null; onChanged: () => void }) {
    const { theme } = useListTokens();
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<Message | null>(null);
    const h = wallet?.handover;
    if (!wallet?.open || !h) return null;
    const act = async (fn: () => Promise<any>, ok: string) => {
        setBusy(true);
        setMsg(null);
        const res: any = await fn().catch(() => null);
        setBusy(false);
        setMsg(isOk(res) ? { tone: 'success', text: ok } : { tone: 'danger', text: errorOf(res, tx('Try again.')) });
        onChanged();
    };
    return (
        <Section title={h.needed ? tx('The new treasurer must take over the wallet') : tx('The wallet\'s phone number')}>
            <Card>
                {h.number ? <KV label={tx('Number')} value={h.number} /> : null}
                {h.holder ? <KV label={tx('Held by')} value={h.holder} /> : null}
                {h.can_set ? (
                    <View className="flex-row items-center" style={{ gap: 12 }}>
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{tx('This number belongs to the sacco')}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 16 }}>
                                {tx('Turn on when the line is registered to the sacco, not to a person. The wallet can then pass to the next treasurer.')}
                            </Text>
                        </View>
                        <Switch accessibilityLabel={tx('This number belongs to the sacco')} value={h.registered} onValueChange={(on) => void act(() => saccoApi.setWalletNumber(sacco, on), tx('Saved.'))} trackColor={{ true: theme.primary, false: undefined }} />
                    </View>
                ) : null}
                {h.guide.map((g, i) => (
                    <Text key={g} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>
                        {h.guide.length > 1 ? `${i + 1}. ` : ''}
                        {tx(g)}
                    </Text>
                ))}
                {msg ? <Banner text={msg.text} tone={msg.tone} /> : null}
                {h.can_start && h.code_sent ? (
                    <>
                        <CustomTextField label={tx('Code sent to the sacco\'s number')} value={code} onChangeText={setCode} keyboardType="number-pad" maxLength={6} />
                        <SheetButton label={tx('Take over the wallet')} loading={busy} disabled={code.trim().length !== 6} onPress={() => void act(() => saccoApi.confirmHandover(sacco, code.trim()), tx('You now hold the sacco\'s wallet.')).then(() => setCode(''))} />
                    </>
                ) : null}
                {h.can_start ? (
                    <SheetButton label={h.code_sent ? tx('Send a new code') : tx('Send a code to the sacco\'s number')} variant={h.code_sent ? 'secondary' : 'primary'} icon="key-outline" loading={busy} loadingLabel={tx('Sending…')} onPress={() => void act(() => saccoApi.startHandover(sacco), tx('Code sent to the sacco\'s number.'))} />
                ) : null}
            </Card>
        </Section>
    );
}
