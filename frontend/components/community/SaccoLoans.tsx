// components/community/SaccoLoans.tsx
//
// A sacco's Loans tab, for its members (backend saccos/loans.py; api/saccoLoansApi.ts):
//   what I can borrow, my loans, loans I am asked to guarantee
//   Apply in three steps: the loan, my income and where the money goes, guarantors
//   Loans to vote on, for members of the loans committee
//   Who sits on the sacco's committees
// Every application goes to the loans committee, whatever the system's score.

import { C } from '@/utils/looks';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { errorOf, isOk, type MemberSacco } from '@/api/saccoCommunityApi';
import loansApi, { type CommitteeLoan, type LoanDetail, type LoanPayoutInput, type LoanProduct, type LoanProducts, type LoanQuote, type MyLoans } from '@/api/saccoLoansApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, FormRow, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Checks, digits, LoanRow, LoanView, PayoutForm, payoutProblem, useLoanData } from '@/components/community/LoanView';
import { Committees } from '@/components/saccoConsole/SaccoCommittees';
import { Banner, Card, Empty, Hero, HeroAction, KV, Loading, money, Pill, Progress, Row, Section, Tabs } from '@/components/ui/mobileKit';
import { useAuth } from '@/context/AuthContext';
import { t as tx } from '@/utils/i18n';

type View_ = 'MINE' | 'VOTE' | 'COMMITTEES';

export function LoansTab({ sacco, refreshed, onRepay, onChanged }: { sacco: MemberSacco; refreshed?: unknown; onRepay: (l: LoanDetail) => void; onChanged: () => void }) {
    const router = useRouter();
    const { user } = useAuth() as any;
    const waiting = sacco.loans_waiting ?? { votes: 0, guarantees: 0 };
    const [view, setView] = useState<View_>('MINE');
    const [open, setOpen] = useState<string | null>(null);
    const [applying, setApplying] = useState(false);
    const member = sacco.is_member;
    const mine = useLoanData<MyLoans>(() => (member ? loansApi.mine(sacco.id) : Promise.resolve({ ok: true, data: { response_code: 0, result: null } })), 'result', tx('Could not load your loans.'), [sacco.id, refreshed]);
    const types = useLoanData<LoanProducts>(() => loansApi.products(sacco.id), 'result', tx('Could not load the loan types.'), [sacco.id, refreshed]);

    const wallet = sacco.wallet.status === 'ACTIVE' ? sacco.wallet.account_number : null;
    const phone = user?.phone && user.phone !== 'None' ? String(user.phone) : '';
    const openWallet = () => router.push('/myWallet' as any);
    const changed = () => {
        void mine.load();
        onChanged();
    };

    if (open) return <LoanView key={open} sacco={sacco.id} id={open} onBack={() => setOpen(null)} onChanged={changed} onRepay={onRepay} wallet={wallet} phone={phone} onOpenWallet={openWallet} />;
    if (applying && types.data)
        return (
            <Apply
                sacco={sacco.id}
                types={types.data}
                wallet={wallet}
                phone={phone}
                onOpenWallet={openWallet}
                onBack={() => setApplying(false)}
                onSent={(l) => {
                    setApplying(false);
                    setOpen(l.id);
                    changed();
                }}
            />
        );

    const loans = mine.data?.loans ?? [];
    const inProgress = loans.find((l) => ['PENDING_GUARANTORS', 'SUBMITTED', 'APPROVED'].includes(l.status));
    const limits = (types.data?.products ?? []).map((p) => (p.my_limit == null ? null : Number(p.my_limit)));
    const most = limits.length ? Math.max(...limits.map((n) => n ?? 0)) : 0;
    const asks = (mine.data?.guarantees ?? []).filter((g) => g.status === 'PENDING');
    const backing = (mine.data?.guarantees ?? []).filter((g) => g.status === 'ACCEPTED');

    return (
        <>
            {sacco.on_loans_committee || waiting.votes ? (
                <Tabs<View_>
                    value={view}
                    onChange={setView}
                    options={[
                        { value: 'MINE', label: tx('My loans'), icon: 'cash-outline', badge: asks.length || undefined },
                        { value: 'VOTE', label: tx('Loans to vote on'), icon: 'checkbox-outline', badge: waiting.votes || undefined },
                        { value: 'COMMITTEES', label: tx('Committees'), icon: 'people-outline' },
                    ]}
                />
            ) : null}
            {view === 'VOTE' ? <CommitteeDesk sacco={sacco.id} onOpen={setOpen} refreshed={refreshed} /> : null}
            {view === 'COMMITTEES' ? <Committees sacco={sacco.id} /> : null}
            {view === 'MINE' ? (
                <>
                    {mine.error ? <Banner text={mine.error} tone="danger" action={{ label: tx('Try again'), onPress: mine.load }} /> : null}
                    {types.error ? <Banner text={types.error} tone="danger" action={{ label: tx('Try again'), onPress: types.load }} /> : null}
                    {!types.data && !types.error ? <Loading /> : null}
                    {types.data && member ? (
                        <Hero
                            eyebrow={tx('You can borrow up to')}
                            title={limits.includes(null) && !most ? tx('Based on your salary') : money(most)}
                            subtitle={tx('{savings} saved · {free} free to use as cover', { savings: money(types.data.savings), free: money(types.data.free_savings) })}
                        >
                            {inProgress ? (
                                <HeroAction label={tx('See my application')} icon="document-text-outline" onPress={() => setOpen(inProgress.id)} />
                            ) : types.data.products.length ? (
                                <HeroAction label={tx('Apply for a loan')} icon="add-circle-outline" onPress={() => setApplying(true)} />
                            ) : null}
                        </Hero>
                    ) : null}

                    {asks.length ? (
                        <Section title={tx('They ask you to guarantee')}>
                            <Card padded={false}>
                                {asks.map((g, i) => (
                                    <Row key={g.id} first={i === 0} avatar={g.loan.member_name} title={g.loan.member_name} subtitle={tx('Guarantee {amount} of {loan}', { amount: money(g.amount), loan: money(g.loan.amount) })} onPress={() => setOpen(g.loan.id)} right={<Pill label={tx('Answer')} tone="warning" />} />
                                ))}
                            </Card>
                        </Section>
                    ) : null}

                    {mine.data ? (
                        <Section title={tx('My loans')}>
                            {loans.length ? (
                                <Card padded={false}>
                                    {loans.map((l, i) => (
                                        <LoanRow key={l.id} loan={l} first={i === 0} onPress={() => setOpen(l.id)} />
                                    ))}
                                </Card>
                            ) : (
                                <Empty icon="cash-outline" title={tx('No loans yet')} text={tx('Apply here. The sacco\'s loans committee reads every application and votes on it.')} />
                            )}
                        </Section>
                    ) : null}

                    {types.data?.products.length ? (
                        <Section title={tx('Loan types')}>
                            <Card padded={false}>
                                {types.data.products.map((p, i) => (
                                    <Row key={p.id} first={i === 0} icon={p.loan_type === 'FOSA' ? 'briefcase-outline' : 'cash-outline'} color={C.strong} title={p.title} subtitle={`${tx('{rate}% a month · up to {months} months', { rate: Number(p.interest_rate), months: p.max_months })}${p.description ? ` · ${p.description}` : ''}`} />
                                ))}
                            </Card>
                        </Section>
                    ) : null}

                    {backing.length ? (
                        <Section title={tx('Loans I guarantee')}>
                            <Card padded={false}>
                                {backing.map((g, i) => (
                                    <LoanRow key={g.id} loan={g.loan} showMember first={i === 0} extra={tx('you guarantee {amount}', { amount: money(g.amount) })} onPress={() => setOpen(g.loan.id)} />
                                ))}
                            </Card>
                        </Section>
                    ) : null}
                    {!sacco.on_loans_committee && !waiting.votes ? <Committees sacco={sacco.id} /> : null}
                </>
            ) : null}
        </>
    );
}

/** What waits for this committee member's vote, and what was decided. */
function CommitteeDesk({ sacco, onOpen, refreshed }: { sacco: string; onOpen: (id: string) => void; refreshed?: unknown }) {
    const [status, setStatus] = useState<'SUBMITTED' | 'APPROVED,DISBURSED,REPAID' | 'REJECTED'>('SUBMITTED');
    const { data, setData, error, load } = useLoanData<CommitteeLoan[]>(() => loansApi.toVote(sacco, status), 'result', tx('Could not load the loans.'), [sacco, status, refreshed]);
    return (
        <>
            <ChoiceChips<typeof status>
                options={[
                    { value: 'SUBMITTED', label: tx('Waiting') },
                    { value: 'APPROVED,DISBURSED,REPAID', label: tx('Approved') },
                    { value: 'REJECTED', label: tx('Not approved') },
                ]}
                value={status}
                onChange={(s) => {
                    setData(null);
                    setStatus(s);
                }}
            />
            {error ? <Banner text={error} tone="danger" action={{ label: tx('Try again'), onPress: load }} /> : !data ? <Loading /> : null}
            {data && !data.length ? <Empty icon="checkbox-outline" title={tx('Nothing here')} text={status === 'SUBMITTED' ? tx('New applications show here for your vote.') : undefined} /> : null}
            {data?.length ? (
                <Card padded={false}>
                    {data.map((l, i) => (
                        <Row
                            key={l.id}
                            first={i === 0}
                            avatar={l.member_name}
                            title={`${l.member_name} · ${money(l.amount)}`}
                            subtitle={[l.score != null ? tx('Score {score}', { score: l.score }) : null, l.eligible ? tx('eligible') : tx('not eligible'), tx('{a} approve, {r} reject of {n}', { a: l.voting.approve, r: l.voting.reject, n: l.voting.voters })].filter(Boolean).join(' · ')}
                            onPress={() => onOpen(l.id)}
                            right={l.voting.can_vote || l.voting.can_confirm ? <Pill label={tx('Vote')} tone="warning" /> : l.voting.my_vote ? <Pill label={tx('Voted')} tone="success" /> : undefined}
                        />
                    ))}
                </Card>
            ) : null}
        </>
    );
}

/* ------------------------------------------------------------------ apply */

function Apply({ sacco, types, wallet, phone, onOpenWallet, onBack, onSent }: { sacco: string; types: LoanProducts; wallet: string | null; phone: string; onOpenWallet: () => void; onBack: () => void; onSent: (l: LoanDetail) => void }) {
    const { theme } = useListTokens();
    const [step, setStep] = useState(1);
    const [productId, setProduct] = useState(types.products.length === 1 ? types.products[0].id : '');
    const [amount, setAmount] = useState('');
    const [months, setMonths] = useState('');
    const [purpose, setPurpose] = useState('');
    const [income, setIncome] = useState('');
    const [gross, setGross] = useState('');
    const [employer, setEmployer] = useState('');
    const [checkoff, setCheckoff] = useState<'APP' | 'CHECKOFF'>('APP');
    const [payout, setPayout] = useState<LoanPayoutInput | null>(wallet ? { type: 'WALLET' } : null);
    const [backers, setBackers] = useState<{ id: string; name: string; amount: string }[]>([]);
    const [q, setQ] = useState('');
    const [quote, setQuote] = useState<LoanQuote | null>(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    const product: LoanProduct | undefined = types.products.find((p) => p.id === productId);
    const salary = product?.loan_type === 'FOSA';
    const pay = salary ? { gross_salary: Number(gross), net_salary: Number(income) } : {};
    const wanted = product && Number(amount) && Number(months) ? JSON.stringify({ product: productId, amount: Number(amount), months: Number(months), ...pay }) : '';
    useEffect(() => {
        setQuote(null);
        if (!wanted) return;
        let stale = false;
        const timer = setTimeout(async () => {
            const res: any = await loansApi.quote(sacco, JSON.parse(wanted)).catch(() => null);
            if (!stale) setQuote(isOk(res) ? res.data.quote : { problems: [errorOf(res, tx('Could not work out the instalment.'))] });
        }, 400);
        return () => {
            stale = true;
            clearTimeout(timer);
        };
    }, [wanted, sacco]);

    const need = Number(quote?.guarantee_needed ?? 0);
    const asked = backers.reduce((n, b) => n + Number(b.amount), 0);
    // Pay is asked for in step 2, so what is missing from it does not hold back step 1.
    const problems = (quote?.problems ?? []).filter((p) => !(salary && step === 1 && !(Number(gross) && Number(income))));
    const ready = step === 1 ? !!quote?.instalment && !problems.length && !!purpose.trim() : step === 2 ? !!quote && !problems.length && Number(income) > 0 && (!salary || Number(gross) > 0) && !payoutProblem(payout, !!wallet) : !!quote && !problems.length;

    const addBacker = async () => {
        setErr(null);
        setBusy(true);
        const res: any = await loansApi.findMember(sacco, q.trim()).catch(() => null);
        setBusy(false);
        const m = isOk(res) ? res.data.result?.[0] : null;
        if (!m) return setErr(isOk(res) ? tx('No active member has that number.') : errorOf(res, tx('Try again.')));
        if (!backers.some((b) => b.id === m.id)) setBackers([...backers, { id: m.id, name: m.name, amount: String(Math.max(Math.ceil(need - asked), 0) || '') }]);
        setQ('');
    };
    const send = async () => {
        setErr(null);
        setBusy(true);
        const res: any = await loansApi
            .apply(sacco, {
                product: productId,
                amount: Number(amount),
                months: Number(months),
                purpose: purpose.trim(),
                monthly_income: Number(income),
                payout: payout!,
                guarantors: need > 0 ? backers.filter((b) => Number(b.amount)).map((b) => ({ member: b.id, amount: Number(b.amount) })) : [],
                ...(salary ? { ...pay, employer: employer.trim(), repay_by: checkoff } : {}),
            })
            .catch(() => null);
        setBusy(false);
        if (isOk(res)) onSent(res.data.loan);
        else setErr(errorOf(res, tx('The application was not sent.')));
    };
    const last = step === 3 || (step === 2 && need <= 0);

    return (
        <>
            <Pressable onPress={() => (step > 1 ? setStep(step - 1) : onBack())} className="flex-row items-center self-start" style={{ gap: 4 }} hitSlop={10} accessibilityRole="button">
                <Ionicons name="chevron-back" size={18} color={theme.primary} />
                <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>{step > 1 ? tx('Back') : tx('All loans')}</Text>
            </Pressable>
            <View style={{ gap: 6 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 19 }}>{step === 1 ? tx('The loan') : step === 2 ? tx('Your income and payment') : tx('Your guarantors')}</Text>
                <Progress value={step / (need > 0 ? 3 : 2)} />
            </View>

            {step === 1 ? (
                <Card>
                    <ChoiceChips<string> label={tx('Loan type')} required options={types.products.map((p) => ({ value: p.id, label: p.title }))} value={productId || null} onChange={setProduct} />
                    <FormRow>
                        <CustomTextField label={tx('How much? (KES)')} value={amount} onChangeText={(v) => setAmount(digits(v))} keyboardType="number-pad" hint={product?.my_limit != null ? tx('Your limit is {amount}.', { amount: money(product.my_limit) }) : undefined} />
                        <CustomTextField label={tx('Repay over how many months?')} value={months} onChangeText={(v) => setMonths(digits(v))} keyboardType="number-pad" hint={product ? tx('Up to {n} months.', { n: product.max_months }) : undefined} />
                    </FormRow>
                    <CustomTextField label={tx('What is it for?')} value={purpose} onChangeText={setPurpose} placeholder={tx('e.g. School fees, stock for my shop')} />
                </Card>
            ) : null}

            {step === 2 ? (
                <Card>
                    {salary ? (
                        <>
                            <CustomTextField label={tx('Employer')} value={employer} onChangeText={setEmployer} />
                            <FormRow>
                                <CustomTextField label={tx('Gross pay on your payslip (KES)')} value={gross} onChangeText={(v) => setGross(digits(v))} keyboardType="number-pad" />
                                <CustomTextField label={tx('Net pay (KES)')} value={income} onChangeText={(v) => setIncome(digits(v))} keyboardType="number-pad" />
                            </FormRow>
                            <ChoiceChips<'APP' | 'CHECKOFF'> label={tx('How will you repay?')} options={[{ value: 'APP', label: tx('I pay in the app') }, { value: 'CHECKOFF', label: tx('My employer deducts it') }]} value={checkoff} onChange={setCheckoff} />
                        </>
                    ) : (
                        <CustomTextField label={tx('What do you earn in a month? (KES)')} value={income} onChangeText={(v) => setIncome(digits(v))} keyboardType="number-pad" hint={tx('From work, business or farming. Only the committee and officials see it.')} />
                    )}
                    <PayoutForm value={payout} onChange={setPayout} wallet={wallet} phone={phone} onOpenWallet={onOpenWallet} />
                </Card>
            ) : null}

            {step === 3 ? (
                <Card>
                    <Banner text={tx('Your own free savings cover part of it. Ask other members to guarantee {amount}.', { amount: money(need) })} tone="info" />
                    {backers.map((b, i) => (
                        <View key={b.id} className="flex-row items-end" style={{ gap: 10 }}>
                            <View style={{ flex: 1 }}>
                                <CustomTextField label={tx('{name} guarantees (KES)', { name: b.name })} value={b.amount} onChangeText={(v) => setBackers(backers.map((x, j) => (j === i ? { ...x, amount: digits(v) } : x)))} keyboardType="number-pad" />
                            </View>
                            <Pressable onPress={() => setBackers(backers.filter((_, j) => j !== i))} hitSlop={10} accessibilityRole="button" accessibilityLabel={tx('Remove {name}', { name: b.name })} style={{ paddingBottom: 12 }}>
                                <Ionicons name="close-circle-outline" size={22} color={C.danger} />
                            </Pressable>
                        </View>
                    ))}
                    <CustomTextField label={tx('Their membership or phone number')} value={q} onChangeText={setQ} placeholder="0712345678" />
                    <SheetButton label={tx('Add this member')} icon="person-add-outline" variant="secondary" loading={busy} loadingLabel={tx('Checking…')} disabled={q.trim().length < 4} onPress={() => void addBacker()} />
                    <KV label={tx('Asked so far')} value={tx('{asked} of {need}', { asked: money(asked), need: money(need) })} strong />
                    {asked < need ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>{tx('You can apply now and add guarantors later.')}</Text> : null}
                </Card>
            ) : null}

            {quote?.instalment ? (
                <Card>
                    <KV label={tx('You pay each month')} value={money(quote.instalment)} strong />
                    <KV label={tx('Interest in total')} value={money(quote.total_interest)} />
                    <KV label={tx('Total to repay')} value={money(quote.total_payable)} />
                    <KV label={tx('You receive')} value={money(quote.amount)} />
                    <Checks checks={(quote.checks ?? []).filter((c) => !(c.key === 'SALARY' && !(Number(gross) && Number(income))))} />
                </Card>
            ) : null}
            {problems.map((p) => (
                <Banner key={p} text={p} tone="danger" />
            ))}
            {step === 2 && payout ? (payoutProblem(payout, !!wallet) && payout.type !== 'WALLET' ? <Banner text={payoutProblem(payout, !!wallet)!} tone="info" /> : null) : null}
            {err ? <Banner text={err} tone="danger" /> : null}
            {last ? (
                <SheetButton label={tx('Send my application')} icon="send-outline" loading={busy} loadingLabel={tx('Sending…')} disabled={!ready} onPress={() => void send()} />
            ) : (
                <SheetButton label={tx('Next')} icon="arrow-forward" disabled={!ready} onPress={() => setStep(step + 1)} />
            )}
        </>
    );
}
