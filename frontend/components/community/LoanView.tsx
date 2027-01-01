// components/community/LoanView.tsx
//
// One sacco loan, for everyone who may open it (backend saccos/loans.py; `can` says what they may do now):
//   the borrower       what happens next, score and checks, where it is paid, guarantors, repaying
//   a guarantor        accept or decline
//   the committee      the whole application and their vote
//   the officials      paying it from the sacco's wallet (treasurer), or recording money that moved outside the app
// Also LoanRow (one line of a list), PayoutForm (where a loan is paid) and useLoanData.

import { C } from '@/utils/looks';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import entitiesApi from '@/api/entitiesApi';
import { errorOf, isOk } from '@/api/saccoCommunityApi';
import loansApi, { type Loan, type LoanCheck, type LoanDetail, type LoanPayoutInput, type LoanStatus, type PayoutType } from '@/api/saccoLoansApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { today } from '@/components/transport/ui';
import { Banner, Card, day, Hero, HeroAction, KV, Loading, money, Pill, Progress, Row, Section, Sheet, type IconName, type Tone } from '@/components/ui/mobileKit';
import { t as tx } from '@/utils/i18n';

export const LOAN_TONE: Record<LoanStatus, Tone> = { PENDING_GUARANTORS: 'warning', SUBMITTED: 'info', APPROVED: 'brand', REJECTED: 'danger', CANCELLED: 'neutral', DISBURSED: 'info', REPAID: 'success' };
export const LOAN_LABEL: Record<LoanStatus, string> = {
    PENDING_GUARANTORS: 'Needs guarantors',
    SUBMITTED: 'With the committee',
    APPROVED: 'Approved',
    REJECTED: 'Not approved',
    CANCELLED: 'Cancelled',
    DISBURSED: 'Being repaid',
    REPAID: 'Repaid',
};
export const digits = (v: string) => v.replace(/[^\d]/g, '');

/** Loads now and whenever `deps` change; keeps the old data while reloading. */
export function useLoanData<T>(fetch: () => Promise<any>, key: string, fallback: string, deps: any[]) {
    const [data, setData] = useState<T | null>(null);
    const [error, setError] = useState<string | null>(null);
    const load = useCallback(async () => {
        const res: any = await fetch().catch(() => null);
        if (isOk(res)) {
            setData(res.data[key]);
            setError(null);
        } else setError(errorOf(res, fallback));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, deps);
    useEffect(() => {
        void load();
    }, [load]);
    return { data, setData, error, load };
}

function Small({ children }: { children: React.ReactNode }) {
    const { theme } = useListTokens();
    return <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>{children}</Text>;
}

export function LoanRow({ loan: l, first, onPress, showMember, extra }: { loan: Loan; first?: boolean; onPress: () => void; showMember?: boolean; extra?: string }) {
    const late = Number(l.arrears) > 0;
    const line =
        l.status === 'DISBURSED'
            ? late
                ? tx('{amount} is late', { amount: money(l.arrears) })
                : tx('{left} left · next {day}', { left: money(l.balance), day: day(l.next_due_on) })
            : tx('{months} months · {instalment} a month', { months: l.months, instalment: money(l.instalment) });
    return (
        <Row
            first={first}
            {...(showMember ? { avatar: l.member_name } : { icon: 'cash-outline' as IconName, color: C.strong })}
            title={showMember ? `${l.member_name} · ${money(l.amount)}` : `${money(l.amount)} · ${l.product_title}`}
            subtitle={[line, extra].filter(Boolean).join(' · ')}
            onPress={onPress}
            right={<Pill label={late ? tx('Late') : tx(LOAN_LABEL[l.status])} tone={late ? 'danger' : LOAN_TONE[l.status]} />}
        />
    );
}

export function Checks({ checks }: { checks: LoanCheck[] }) {
    const { theme } = useListTokens();
    return (
        <>
            {checks.map((c) => (
                <View key={c.key} className="flex-row items-start" style={{ gap: 10 }}>
                    <Ionicons name={c.ok ? 'checkmark-circle' : 'alert-circle'} size={18} color={c.ok ? C.strong : C.quiet} />
                    <View style={{ flex: 1, gap: 1 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{tx(c.label)}</Text>
                        <Small>{c.detail}</Small>
                    </View>
                </View>
            ))}
        </>
    );
}

/* ------------------------------------------------------------------ where a loan is paid */

const WAYS: { value: PayoutType; label: string; icon: IconName }[] = [
    { value: 'WALLET', label: 'My WaziPOS wallet', icon: 'wallet-outline' },
    { value: 'MOBILE', label: 'Mobile money', icon: 'phone-portrait-outline' },
    { value: 'BANK', label: 'Bank', icon: 'business-outline' },
    { value: 'TILL', label: 'Till', icon: 'storefront-outline' },
    { value: 'PAYBILL', label: 'Paybill', icon: 'receipt-outline' },
];

/** What is still missing from the payout details, or null. The server checks them again. */
export function payoutProblem(p: LoanPayoutInput | null, walletOpen: boolean) {
    if (!p) return tx('Choose how you want to receive the money.');
    if (p.type === 'WALLET') return walletOpen ? null : tx('Open your WaziPOS wallet first, or pick another way.');
    if (p.type === 'BANK' && !p.bank) return tx('Pick the bank.');
    if (p.type === 'PAYBILL' && !p.paybill?.trim()) return tx('Enter the paybill number.');
    if (!p.number?.trim()) return tx('Enter the account or phone number.');
    if (p.type !== 'MOBILE' && !p.name?.trim()) return p.type === 'BANK' ? tx('Enter the name on the bank account.') : tx('Enter the name of the business.');
    if ((p.type === 'TILL' || p.type === 'PAYBILL') && !p.why?.trim()) return tx('Say why the loan is paid to this business.');
    return null;
}

export function PayoutForm({ value, onChange, wallet, phone, onOpenWallet }: { value: LoanPayoutInput | null; onChange: (p: LoanPayoutInput) => void; wallet: string | null; phone?: string; onOpenWallet: () => void }) {
    const [banks, setBanks] = useState<{ id: string; title: string }[] | null>(null);
    const [q, setQ] = useState('');
    const type = value?.type;
    useEffect(() => {
        if (type !== 'BANK' || banks) return;
        entitiesApi
            .getBanks()
            .then((res: any) => setBanks(((res?.data?.results ?? (Array.isArray(res?.data) ? res.data : [])) as any[]).map((b) => ({ id: String(b.id), title: String(b.title || tx('Bank')) }))))
            .catch(() => setBanks([]));
    }, [type, banks]);
    const set = (part: Partial<LoanPayoutInput>) => value && onChange({ ...value, ...part });
    const found = (banks ?? []).filter((b) => !q.trim() || b.title.toLowerCase().includes(q.trim().toLowerCase())).slice(0, 8);
    return (
        <>
            <ChoiceChips<PayoutType>
                label={tx('Pay the loan into')}
                required
                options={WAYS.map((w) => ({ ...w, label: tx(w.label) }))}
                value={type ?? null}
                onChange={(t) => onChange(t === 'MOBILE' ? { type: t, number: phone ?? '' } : { type: t })}
            />
            {type === 'WALLET' ? (
                wallet ? (
                    <Banner text={tx('Straight into your own wallet, account {number}. You can pay your bills and instalments from it.', { number: wallet })} tone="success" />
                ) : (
                    <Banner text={tx('You have no WaziPOS wallet yet. It is free to open, and takes about a minute.')} tone="warning" action={{ label: tx('Open my wallet'), onPress: onOpenWallet }} />
                )
            ) : null}
            {type === 'MOBILE' ? <CustomTextField label={tx('M-Pesa or Airtel Money number')} value={value?.number ?? ''} onChangeText={(number) => set({ number })} keyboardType="phone-pad" placeholder="0712345678" hint={tx('Use a number confirmed on your profile. The committee is told when it is not.')} /> : null}
            {type === 'BANK' ? (
                <>
                    <CustomTextField label={tx('Bank')} value={q} onChangeText={setQ} placeholder={tx('Search banks, e.g. Co-operative')} />
                    {banks === null ? (
                        <Loading />
                    ) : (
                        <ChoiceChips<string>
                            options={found.map((b) => ({ value: b.id, label: b.title }))}
                            value={value?.bank ?? null}
                            onChange={(bank) => {
                                set({ bank });
                                setQ(banks.find((b) => b.id === bank)?.title ?? '');
                            }}
                        />
                    )}
                    <CustomTextField label={tx('Account number')} value={value?.number ?? ''} onChangeText={(number) => set({ number })} />
                    <CustomTextField label={tx('Name on the account')} value={value?.name ?? ''} onChangeText={(name) => set({ name })} hint={tx('It should be your own name, as at the bank.')} />
                </>
            ) : null}
            {type === 'TILL' || type === 'PAYBILL' ? (
                <>
                    {type === 'PAYBILL' ? <CustomTextField label={tx('Paybill number')} value={value?.paybill ?? ''} onChangeText={(v) => set({ paybill: digits(v) })} keyboardType="number-pad" /> : null}
                    <CustomTextField label={type === 'TILL' ? tx('Till number') : tx('Account number')} value={value?.number ?? ''} onChangeText={(number) => set({ number })} keyboardType={type === 'TILL' ? 'number-pad' : 'default'} />
                    <CustomTextField label={tx('Business name')} value={value?.name ?? ''} onChangeText={(name) => set({ name })} placeholder={tx('e.g. a school, a hospital or a shop')} />
                    <CustomTextField label={tx('Why pay them directly?')} value={value?.why ?? ''} onChangeText={(why) => set({ why })} placeholder={tx('e.g. School fees for term one')} hint={tx('The committee sees who is paid and why.')} />
                </>
            ) : null}
        </>
    );
}

/* ------------------------------------------------------------------ one loan */

type Ask = 'reject' | 'approve' | 'decline' | 'payout' | 'guarantor' | 'record_payout' | 'record_repayment' | 'pay' | 'cancel' | null;

export function LoanView({
    sacco,
    id,
    onBack,
    onChanged,
    onRepay,
    onMoney,
    wallet = null,
    phone,
    onOpenWallet = () => undefined,
}: {
    sacco: string;
    id: string;
    onBack: () => void;
    onChanged?: () => void;
    /** The borrower repays: any part of what is left. */
    onRepay?: (loan: LoanDetail) => void;
    /** Officials: to the payout, where it is authorised and released. */
    onMoney?: () => void;
    /** The borrower's own open wallet. */
    wallet?: string | null;
    phone?: string;
    onOpenWallet?: () => void;
}) {
    const { theme } = useListTokens();
    const { data: l, setData, error, load } = useLoanData<LoanDetail>(() => loansApi.detail(sacco, id), 'loan', tx('Could not load the loan.'), [sacco, id]);
    const [ask, setAsk] = useState<Ask>(null);
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ tone: Tone; text: string } | null>(null);
    const [note, setNote] = useState('');
    const [amount, setAmount] = useState('');
    const [who, setWho] = useState('');
    const [on, setOn] = useState(today());
    const [payout, setPayout] = useState<LoanPayoutInput | null>(null);
    const [plan, setPlan] = useState(false);

    const open = (a: Ask) => {
        setNote('');
        setAmount('');
        setWho('');
        setOn(today());
        setPayout(null);
        setMsg(null);
        setAsk(a);
    };
    const run = async (fn: () => Promise<any>, ok: string) => {
        setBusy(true);
        const res: any = await fn().catch(() => null);
        setBusy(false);
        if (!isOk(res)) {
            setMsg({ tone: 'danger', text: errorOf(res, tx('Try again.')) });
            return false;
        }
        setAsk(null);
        setMsg({ tone: 'success', text: ok });
        if (res.data.loan) setData(res.data.loan);
        else await load();
        onChanged?.();
        return true;
    };

    const back = (
        <Pressable onPress={onBack} className="flex-row items-center self-start" style={{ gap: 4 }} hitSlop={10} accessibilityRole="button">
            <Ionicons name="chevron-back" size={18} color={theme.primary} />
            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('All loans')}</Text>
        </Pressable>
    );
    if (!l)
        return (
            <>
                {back}
                {error ? <Banner text={error} tone="danger" action={{ label: tx('Try again'), onPress: load }} /> : <Loading />}
            </>
        );

    const can = (a: LoanDetail['can'][number]) => l.can.includes(a);
    const v = l.voting;
    const g = l.my_guarantee;
    const uncovered = Math.max(Number(l.guarantee_needed) - Number(l.guaranteed), 0);
    const asked = l.guarantors.filter((x) => x.status !== 'DECLINED').reduce((n, x) => n + Number(x.amount), 0);
    const next =
        l.status === 'PENDING_GUARANTORS'
            ? tx('Guarantors have covered {got} of {need}.', { got: money(l.guaranteed), need: money(l.guarantee_needed) })
            : l.status === 'SUBMITTED'
              ? v?.waiting_for_members
                  ? tx('Waiting for the sacco to have at least two committee members who can vote.')
                  : v
                    ? tx('{approve} of the {needed} votes needed to approve.', { approve: v.approve, needed: v.needed ?? 0 })
                    : tx('The loans committee is voting on it.')
              : l.status === 'APPROVED'
                ? l.being_paid
                    ? tx('The payment has started. The chairperson and the secretary authorise it, then the treasurer releases it.')
                    : tx('Approved. The treasurer pays it next.')
                : null;
    const text = (label: string, value: string | null | undefined) => (value ? <KV label={label} value={value} /> : null);

    return (
        <>
            {back}
            <Hero eyebrow={l.is_mine ? l.product_title : `${l.member_name} · ${l.product_title}`} title={money(l.amount)} subtitle={tx('{instalment} a month for {months} months at {rate}% a month', { instalment: money(l.instalment), months: l.months, rate: Number(l.interest_rate) })}>
                <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                    <View className="rounded-full px-3 py-1" style={{ backgroundColor: 'rgba(255,255,255,0.2)' }}>
                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{tx(LOAN_LABEL[l.status])}</Text>
                    </View>
                    {can('repay') && onRepay ? <HeroAction label={tx('Pay instalment')} icon="wallet-outline" onPress={() => onRepay(l)} /> : null}
                </View>
            </Hero>

            {msg && !ask ? <Banner text={msg.text} tone={msg.tone} /> : null}
            {next ? <Banner text={next} tone={l.status === 'APPROVED' ? 'success' : 'info'} action={l.being_paid && onMoney ? { label: tx('See the payment'), onPress: onMoney } : undefined} /> : null}
            {l.status === 'REJECTED' && l.decision_note ? <Banner text={tx('Not approved: {reason}', { reason: l.decision_note })} tone="danger" /> : null}

            {g && g.status === 'PENDING' && l.status === 'PENDING_GUARANTORS' ? (
                <Card style={{ borderColor: C.quiet }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('{name} asks you to guarantee {amount}', { name: l.member_name, amount: money(g.amount) })}</Text>
                    <Small>{tx('This much of your savings is held until the loan is repaid. If they don\'t pay, the sacco may ask you to.')}</Small>
                    <View className="flex-row" style={{ gap: 10 }}>
                        <SheetButton label={tx('Decline')} variant="secondary" grow onPress={() => open('decline')} />
                        <SheetButton label={tx('Accept')} icon="checkmark" grow loading={busy} onPress={() => void run(() => loansApi.respond(sacco, l.id, true), tx('Thank you. You guarantee {amount}.', { amount: money(g.amount) }))} />
                    </View>
                </Card>
            ) : null}

            {can('vote') || can('confirm_vote') ? (
                <Card style={{ borderColor: theme.primary }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{can('vote') ? tx('Your vote') : tx('Confirm your vote')}</Text>
                    <Small>
                        {can('vote')
                            ? l.eligible
                                ? tx('The system marked it eligible. You decide: read the details below first.')
                                : tx('The system marked it not eligible. You can still approve it, with a reason.')
                            : tx('The committee changed after you voted. Send your vote again to finish the decision.')}
                    </Small>
                    {can('vote') ? (
                        <View className="flex-row" style={{ gap: 10 }}>
                            <SheetButton label={tx('Reject')} variant="danger" icon="close" grow onPress={() => open('reject')} />
                            <SheetButton label={tx('Approve')} icon="checkmark" grow onPress={() => open('approve')} />
                        </View>
                    ) : (
                        <SheetButton label={v?.my_vote === 'REJECT' ? tx('Confirm: reject') : tx('Confirm: approve')} loading={busy} onPress={() => void run(() => loansApi.vote(sacco, l.id, v!.my_vote!), tx('Vote confirmed.'))} />
                    )}
                </Card>
            ) : null}

            {can('pay') || can('record_payout') || can('record_repayment') ? (
                <Card style={{ borderColor: theme.primary }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{l.status === 'APPROVED' ? tx('Pay out this loan') : tx('Repayment outside the app')}</Text>
                    {can('pay') ? <SheetButton label={tx('Pay {amount} from the sacco\'s wallet', { amount: money(l.amount) })} icon="send-outline" onPress={() => open('pay')} /> : null}
                    {can('record_payout') ? <SheetButton label={tx('It was sent from the bank: record it')} variant="secondary" onPress={() => open('record_payout')} /> : null}
                    {can('record_repayment') ? <SheetButton label={tx('Record a repayment')} variant="secondary" icon="create-outline" onPress={() => open('record_repayment')} /> : null}
                </Card>
            ) : null}

            {l.status === 'DISBURSED' || l.status === 'REPAID' ? (
                <Card>
                    <KV label={tx('Paid')} value={tx('{paid} of {total}', { paid: money(l.paid), total: money(l.total_payable) })} strong />
                    <Progress value={Number(l.paid) / Number(l.total_payable)} tone={Number(l.arrears) > 0 ? 'warning' : 'success'} />
                    {l.status === 'DISBURSED' ? (
                        <>
                            <KV label={tx('Left to pay')} value={money(l.balance)} />
                            {Number(l.arrears) > 0 ? <Banner text={tx('{amount} is late. Pay it to keep a good record.', { amount: money(l.arrears) })} tone="danger" /> : <KV label={tx('Next instalment')} value={`${money(l.pay_now)} · ${day(l.next_due_on)}`} />}
                        </>
                    ) : null}
                </Card>
            ) : null}

            {l.score != null && l.review ? (
                <Section title={tx('Eligibility')} hint={tx('The system advises. The loans committee decides.')}>
                    <Card>
                        <View className="flex-row items-end justify-between" style={{ gap: 12 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 30, letterSpacing: -0.6 }}>
                                {l.score}
                                <Text style={{ color: theme.textDark, fontSize: 14 }}>{tx(' of 100')}</Text>
                            </Text>
                            <Pill label={l.eligible ? tx('Eligible') : tx('Not eligible')} tone={l.eligible ? 'success' : 'warning'} />
                        </View>
                        <Progress value={l.score / 100} tone={l.score >= l.review.pass_mark ? 'success' : 'warning'} />
                        <Small>{tx('The pass mark is {mark}.', { mark: l.review.pass_mark })}</Small>
                        <Checks checks={l.review.checks} />
                    </Card>
                    <Card>
                        {l.review.factors.map((f) => (
                            <View key={f.key} style={{ gap: 5 }}>
                                <KV label={tx(f.label)} value={`${f.points} / ${f.out_of}`} />
                                <Progress value={f.out_of ? f.points / f.out_of : 0} />
                                <Small>{f.why}</Small>
                            </View>
                        ))}
                    </Card>
                </Section>
            ) : null}

            {l.payout ? (
                <Section title={tx('Where it is paid')} action={can('change_payout') ? { label: tx('Change'), onPress: () => open('payout') } : undefined}>
                    <Card>
                        <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{l.payout.text}</Text>
                        {l.payout.why ? <Small>{l.payout.why}</Small> : null}
                        {l.payout.flags.map((f) => (
                            <Banner key={f} text={f} tone="warning" />
                        ))}
                        {l.disbursed_reference ? <KV label={tx('Paid on {day}', { day: day(l.disbursed_at) })} value={l.disbursed_reference} /> : null}
                    </Card>
                </Section>
            ) : can('change_payout') ? (
                <SheetButton label={tx('Say where to pay it')} icon="wallet-outline" onPress={() => open('payout')} />
            ) : null}

            <Section title={tx('The application')}>
                <Card>
                    {text(tx('For'), l.purpose)}
                    {text(tx('Member number'), l.is_mine ? null : l.membership_number)}
                    <KV label={tx('Asked on')} value={day(l.created)} />
                    <KV label={tx('Total to repay')} value={money(l.total_payable)} />
                    {l.savings_at_application ? <KV label={tx('Savings when applying')} value={money(l.savings_at_application)} /> : null}
                    {l.monthly_income ? <KV label={tx('Monthly income')} value={money(l.monthly_income)} /> : null}
                    {text(tx('Employer'), l.employer)}
                    {l.gross_salary ? <KV label={tx('Gross pay')} value={money(l.gross_salary)} /> : null}
                    <SheetButton label={plan ? tx('Hide the instalments') : tx('See the instalments')} variant="ghost" icon={plan ? 'chevron-up' : 'chevron-down'} onPress={() => setPlan(!plan)} />
                    {plan ? l.schedule.map((s) => <KV key={s.number} label={s.due_on ? `${s.number}. ${day(s.due_on)}` : tx('Month {n}', { n: s.number })} value={tx('{payment} ({interest} interest)', { payment: money(s.payment), interest: money(s.interest) })} />) : null}
                </Card>
            </Section>

            {l.guarantors.length || can('add_guarantor') ? (
                <Section
                    title={tx('Guarantors')}
                    hint={uncovered > 0 && l.is_mine ? tx('{amount} still needs a guarantor.', { amount: money(uncovered) }) : undefined}
                    action={can('add_guarantor') ? { label: tx('Add'), onPress: () => { open('guarantor'); setAmount(String(Math.ceil(Math.max(Number(l.guarantee_needed) - asked, 0)) || '')); } } : undefined}
                >
                    {l.guarantors.length ? (
                        <Card padded={false}>
                            {l.guarantors.map((x, i) => (
                                <Row
                                    key={x.id}
                                    first={i === 0}
                                    avatar={x.name}
                                    title={x.name}
                                    subtitle={[money(x.amount), x.note].filter(Boolean).join(' · ')}
                                    right={
                                        <View className="flex-row items-center" style={{ gap: 10 }}>
                                            <Pill label={x.status === 'ACCEPTED' ? tx('Accepted') : x.status === 'DECLINED' ? tx('Declined') : tx('Asked')} tone={x.status === 'ACCEPTED' ? 'success' : x.status === 'DECLINED' ? 'danger' : 'warning'} />
                                            {can('add_guarantor') && x.status !== 'ACCEPTED' ? (
                                                <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel={tx('Remove {name}', { name: x.name })} onPress={() => void run(() => loansApi.removeGuarantor(sacco, l.id, x.id), tx('Removed.'))}>
                                                    <Ionicons name="close-circle-outline" size={20} color={C.danger} />
                                                </Pressable>
                                            ) : null}
                                        </View>
                                    }
                                />
                            ))}
                        </Card>
                    ) : null}
                    {can('submit') ? (
                        <>
                            <Small>{tx('You can send it without full cover. The committee will see that, and it lowers the score.')}</Small>
                            <SheetButton label={tx('Send to the committee as it is')} variant="secondary" loading={busy} loadingLabel={tx('Sending…')} onPress={() => void run(() => loansApi.submit(sacco, l.id), tx('Sent to the loans committee.'))} />
                        </>
                    ) : null}
                </Section>
            ) : null}

            {v?.votes?.length ? (
                <Section title={tx('Votes')}>
                    <Card padded={false}>
                        {v.votes.map((x, i) => (
                            <Row
                                key={i}
                                first={i === 0}
                                avatar={x.official}
                                title={x.official}
                                subtitle={[x.note, x.counts ? null : tx('no longer counts')].filter(Boolean).join(' · ') || day(x.created)}
                                right={<Pill label={x.decision === 'APPROVE' ? tx('Approve') : tx('Reject')} tone={!x.counts ? 'neutral' : x.decision === 'APPROVE' ? 'success' : 'danger'} />}
                            />
                        ))}
                    </Card>
                </Section>
            ) : null}

            {l.repayments.length ? (
                <Section title={tx('Repayments')}>
                    <Card padded={false}>
                        {l.repayments.map((r, i) => (
                            <Row key={r.id} first={i === 0} icon="cash-outline" color={C.strong} title={money(r.amount)} subtitle={[day(r.created), r.reference].filter(Boolean).join(' · ')} right={<Pill label={r.status === 'SUCCESS' ? tx('Paid') : r.status === 'FAILED' ? tx('Failed') : tx('Pending')} tone={r.status === 'SUCCESS' ? 'success' : r.status === 'FAILED' ? 'danger' : 'warning'} />} />
                        ))}
                    </Card>
                </Section>
            ) : null}
            {can('cancel') ? <SheetButton label={tx('Cancel this application')} variant="ghost" onPress={() => open('cancel')} /> : null}

            <Sheet
                visible={!!ask}
                onClose={() => setAsk(null)}
                title={
                    ask === 'approve' ? tx('Approve this loan')
                    : ask === 'reject' ? tx('Reject this loan')
                    : ask === 'decline' ? tx('Decline to guarantee')
                    : ask === 'payout' ? tx('Where to pay the loan')
                    : ask === 'guarantor' ? tx('Ask a guarantor')
                    : ask === 'record_payout' ? tx('Record the payment')
                    : ask === 'record_repayment' ? tx('Record a repayment')
                    : ask === 'pay' ? tx('Pay this loan')
                    : tx('Cancel this application?')
                }
                footer={
                    ask === 'approve' ? (
                        <SheetButton label={tx('Approve')} icon="checkmark" loading={busy} disabled={!l.eligible && !note.trim()} onPress={() => void run(() => loansApi.vote(sacco, l.id, 'APPROVE', note.trim() || undefined), tx('Your vote is saved.'))} />
                    ) : ask === 'reject' ? (
                        <SheetButton label={tx('Reject')} variant="danger" loading={busy} disabled={!note.trim()} onPress={() => void run(() => loansApi.vote(sacco, l.id, 'REJECT', note.trim()), tx('Your vote is saved.'))} />
                    ) : ask === 'decline' ? (
                        <SheetButton label={tx('Decline')} variant="danger" loading={busy} onPress={() => void run(() => loansApi.respond(sacco, l.id, false, note.trim() || undefined), tx('You declined.'))} />
                    ) : ask === 'payout' ? (
                        <SheetButton label={tx('Save')} loading={busy} disabled={!!payoutProblem(payout, !!wallet)} onPress={() => void run(() => loansApi.changePayout(sacco, l.id, payout!), tx('Saved.'))} />
                    ) : ask === 'guarantor' ? (
                        <SheetButton
                            label={tx('Ask them')}
                            icon="send-outline"
                            loading={busy}
                            loadingLabel={tx('Sending…')}
                            disabled={who.trim().length < 4 || !Number(amount)}
                            onPress={() =>
                                void run(async () => {
                                    const res: any = await loansApi.findMember(sacco, who.trim());
                                    if (!isOk(res)) return res;
                                    const m = res.data.result?.[0];
                                    return m ? loansApi.addGuarantor(sacco, l.id, m.id, Number(amount)) : { ok: true, data: { response_code: 1, errors: [tx('No active member has that number.')] } };
                                }, tx('We have asked them. You will see here when they answer.'))
                            }
                        />
                    ) : ask === 'record_payout' ? (
                        <SheetButton label={tx('Save')} loading={busy} disabled={!note.trim()} onPress={() => void run(() => loansApi.recordPayout(sacco, l.id, note.trim(), on), tx('Recorded. The member has been told.'))} />
                    ) : ask === 'record_repayment' ? (
                        <SheetButton label={tx('Save')} loading={busy} disabled={!note.trim() || !Number(amount)} onPress={() => void run(() => loansApi.recordRepayment(sacco, l.id, Number(amount), note.trim(), on), tx('Repayment recorded.'))} />
                    ) : ask === 'pay' ? (
                        <SheetButton label={tx('Send for authorisation')} icon="send-outline" loading={busy} loadingLabel={tx('Sending…')} onPress={() => void run(() => loansApi.pay(sacco, l.id), tx('Sent for authorisation. The officials have been told.'))} />
                    ) : (
                        <SheetButton label={tx('Yes, cancel it')} variant="danger" loading={busy} onPress={() => void run(() => loansApi.cancel(sacco, l.id), tx('Application cancelled.'))} />
                    )
                }
            >
                {ask === 'approve' ? <CustomTextField label={l.eligible ? tx('Note (optional)') : tx('Why approve it? (required)')} value={note} onChangeText={setNote} multiline /> : null}
                {ask === 'reject' ? <CustomTextField label={tx('Why not? (required)')} value={note} onChangeText={setNote} multiline hint={tx('The member sees the reason if the loan is not approved.')} /> : null}
                {ask === 'decline' ? <CustomTextField label={tx('Reason (optional)')} value={note} onChangeText={setNote} multiline /> : null}
                {ask === 'payout' ? (
                    <>
                        {l.status !== 'PENDING_GUARANTORS' ? <Banner text={tx('If the committee has started voting, it votes again on the new details.')} tone="warning" /> : null}
                        <PayoutForm value={payout} onChange={setPayout} wallet={wallet} phone={phone} onOpenWallet={onOpenWallet} />
                    </>
                ) : null}
                {ask === 'guarantor' ? (
                    <>
                        <CustomTextField label={tx('Their membership or phone number')} value={who} onChangeText={setWho} placeholder="0712345678" />
                        <CustomTextField label={tx('Amount to guarantee (KES)')} value={amount} onChangeText={(x) => setAmount(digits(x))} keyboardType="number-pad" />
                    </>
                ) : null}
                {ask === 'record_payout' || ask === 'record_repayment' ? (
                    <>
                        <Small>{ask === 'record_payout' ? tx('Only when the money was already sent outside the app. Nothing is paid from here.') : tx('For money paid at the bank, by paybill or by the employer.')}</Small>
                        {ask === 'record_repayment' ? <CustomTextField label={tx('Amount (KES)')} value={amount} onChangeText={(x) => setAmount(digits(x))} keyboardType="number-pad" hint={tx('{amount} is left to pay.', { amount: money(l.balance) })} /> : null}
                        <CustomTextField label={tx('Bank, M-Pesa or cheque reference')} value={note} onChangeText={setNote} autoCapitalize="characters" />
                        <DateField label={tx('Date paid')} value={on} onChangeText={(x: string) => x && setOn(x.slice(0, 10))} />
                    </>
                ) : null}
                {ask === 'pay' ? (
                    <>
                        <KV label={tx('Amount')} value={money(l.amount)} strong />
                        <KV label={tx('To')} value={l.payout?.text ?? '—'} />
                        {(l.payout?.flags ?? []).map((f) => (
                            <Banner key={f} text={f} tone="warning" />
                        ))}
                        <Small>{tx('The member gets the full amount. JamboPay\'s charge, if any, comes from the sacco\'s wallet. The chairperson and the secretary authorise it first, then you release it with the OTP.')}</Small>
                    </>
                ) : null}
                {ask === 'cancel' ? <Small>{tx('Your guarantors are released. You can apply again at any time.')}</Small> : null}
                {ask && msg?.tone === 'danger' ? <Banner text={msg.text} tone="danger" /> : null}
            </Sheet>
        </>
    );
}
