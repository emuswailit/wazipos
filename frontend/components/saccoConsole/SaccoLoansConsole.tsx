// components/saccoConsole/SaccoLoansConsole.tsx
//
// Sacco console → Loans (backend saccos/loans.py, scoring.py, loan_payouts.py; api/saccoLoansApi.ts):
//   Loans       every loan by stage; opening one shows it in full, with paying it and recording money (LoanView)
//   Loan types  interest, longest period, limits
//   Rules       points of the eligibility score, the pass mark, and savings that are never lent
// The loans committee votes on its own tab in the member's Loans page, or here when an official sits on it.

import { C } from '@/utils/looks';
import React, { useEffect, useState } from 'react';
import { Switch, Text, View } from 'react-native';

import { errorOf, isOk, type SaccoWallet } from '@/api/saccoCommunityApi';
import loansApi, { type Loan, type LoanProduct, type LoanProducts, type LoanRules, type LoanType } from '@/api/saccoLoansApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, FormRow, SheetButton, useListTokens } from '@/components/common/listScreen';
import { digits, LoanRow, LoanView, useLoanData } from '@/components/community/LoanView';
import { useSaccoWallet } from '@/components/saccoConsole/SaccoMoney';
import { Banner, Card, Empty, KV, Loading, money, Pill, Row, Section, Sheet, Stat, StatGrid, Tabs } from '@/components/ui/mobileKit';
import { t as tx } from '@/utils/i18n';

type Part = 'LOANS' | 'TYPES' | 'RULES';
type Stage = 'WAITING' | 'APPROVED' | 'DISBURSED' | 'ENDED';
const STAGES: Record<Stage, { label: string; statuses: string }> = {
    WAITING: { label: 'Applications', statuses: 'PENDING_GUARANTORS,SUBMITTED' },
    APPROVED: { label: 'To pay out', statuses: 'APPROVED' },
    DISBURSED: { label: 'Being repaid', statuses: 'DISBURSED' },
    ENDED: { label: 'Finished', statuses: 'REPAID,REJECTED,CANCELLED' },
};

export function LoansConsole({ sacco, canManage, onMoney }: { sacco: string; canManage: boolean; onMoney: () => void }) {
    const [part, setPart] = useState<Part>('LOANS');
    const [open, setOpen] = useState<string | null>(null);
    if (open) return <LoanView key={open} sacco={sacco} id={open} onBack={() => setOpen(null)} onMoney={onMoney} />;
    return (
        <>
            <ChoiceChips<Part>
                options={[
                    { value: 'LOANS', label: tx('Loans') },
                    { value: 'TYPES', label: tx('Loan types') },
                    { value: 'RULES', label: tx('Rules') },
                ]}
                value={part}
                onChange={setPart}
            />
            {part === 'LOANS' ? <AllLoans sacco={sacco} onOpen={setOpen} /> : null}
            {part === 'TYPES' ? <Types sacco={sacco} canManage={canManage} /> : null}
            {part === 'RULES' ? <Rules sacco={sacco} /> : null}
        </>
    );
}

function AllLoans({ sacco, onOpen }: { sacco: string; onOpen: (id: string) => void }) {
    const [stage, setStage] = useState<Stage>('WAITING');
    const { data, error, load } = useLoanData<Loan[]>(() => loansApi.all(sacco), 'result', tx('Could not load the loans.'), [sacco]);
    const { wallet } = useSaccoWallet(sacco);
    if (error && !data) return <Banner text={error} tone="danger" action={{ label: tx('Try again'), onPress: load }} />;
    if (!data) return <Loading />;
    const at = (s: Stage) => data.filter((l) => STAGES[s].statuses.split(',').includes(l.status));
    const repaying = at('DISBURSED');
    const sum = (key: 'balance' | 'arrears') => repaying.reduce((n, l) => n + Number(l[key]), 0);
    const rows = at(stage);
    const lending = (wallet as SaccoWallet | null)?.lending;
    return (
        <>
            <StatGrid>
                <Stat label={tx('Out with members')} value={money(sum('balance'))} icon="cash-outline" tone="brand" />
                <Stat label={tx('Late')} value={money(sum('arrears'))} icon="alert-circle-outline" tone={sum('arrears') > 0 ? 'danger' : 'neutral'} />
                {lending ? <Stat label={tx('Can be lent now')} value={money(lending.available)} icon="wallet-outline" tone="success" /> : null}
            </StatGrid>
            <Tabs<Stage> value={stage} onChange={setStage} options={(Object.keys(STAGES) as Stage[]).map((s) => ({ value: s, label: tx(STAGES[s].label), badge: s === 'APPROVED' || s === 'WAITING' ? at(s).length || undefined : undefined }))} />
            {rows.length ? (
                <Card padded={false}>
                    {rows.map((l, i) => (
                        <LoanRow key={l.id} loan={l} first={i === 0} showMember onPress={() => onOpen(l.id)} />
                    ))}
                </Card>
            ) : (
                <Empty icon="cash-outline" title={tx('No loans here')} text={stage === 'WAITING' ? tx('Members apply on their Loans tab.') : undefined} />
            )}
        </>
    );
}

/* ------------------------------------------------------------------ loan types */

type Draft = { product?: string; title: string; loan_type: LoanType; interest_rate: string; max_months: string; min_amount: string; max_amount: string; savings_multiplier: string; description: string; is_active: boolean };
const plain = (v: string | null | undefined) => (v == null || v === '' ? '' : String(Number(v)));
const draftOf = (p?: LoanProduct): Draft => ({
    product: p?.id,
    title: p?.title ?? '',
    loan_type: p?.loan_type ?? 'BOSA',
    interest_rate: plain(p?.interest_rate ?? '1'),
    max_months: String(p?.max_months ?? 12),
    min_amount: plain(p?.min_amount),
    max_amount: plain(p?.max_amount),
    savings_multiplier: plain(p ? p.savings_multiplier : '3'),
    description: p?.description ?? '',
    is_active: p?.is_active ?? true,
});

function Types({ sacco, canManage }: { sacco: string; canManage: boolean }) {
    const { theme } = useListTokens();
    const { data, error, load } = useLoanData<LoanProducts>(() => loansApi.products(sacco), 'result', tx('Could not load the loan types.'), [sacco]);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    if (error && !data) return <Banner text={error} tone="danger" action={{ label: tx('Try again'), onPress: load }} />;
    if (!data) return <Loading />;
    const list = data.all_products ?? data.products;
    const set = (part: Partial<Draft>) => setDraft((d) => (d ? { ...d, ...part } : d));
    const dec = (v: string) => v.replace(/[^\d.]/g, '');
    const edit = (p?: LoanProduct) => {
        setErr(null);
        setDraft(draftOf(p));
    };
    const save = async () => {
        setBusy(true);
        const res: any = await loansApi.saveProduct(sacco, { ...draft }).catch(() => null);
        setBusy(false);
        if (!isOk(res)) return setErr(errorOf(res, tx('Try again.')));
        setDraft(null);
        void load();
    };
    return (
        <>
            {canManage ? <SheetButton label={tx('Add a loan type')} icon="add-outline" variant="secondary" onPress={() => edit()} /> : null}
            <Card padded={false}>
                {list.map((p, i) => (
                    <Row
                        key={p.id}
                        first={i === 0}
                        icon={p.loan_type === 'FOSA' ? 'briefcase-outline' : 'cash-outline'}
                        color={C.strong}
                        title={p.title}
                        subtitle={[tx('{rate}% a month · up to {months} months', { rate: Number(p.interest_rate), months: p.max_months }), p.savings_multiplier ? tx('{n} times savings', { n: Number(p.savings_multiplier) }) : null].filter(Boolean).join(' · ')}
                        onPress={canManage ? () => edit(p) : undefined}
                        right={p.is_active ? undefined : <Pill label={tx('Off')} />}
                    />
                ))}
            </Card>
            <Sheet visible={!!draft} onClose={() => setDraft(null)} title={draft?.product ? tx('Change the loan type') : tx('Add a loan type')} footer={<SheetButton label={tx('Save')} icon="save-outline" loading={busy} disabled={!draft?.title.trim()} onPress={() => void save()} />}>
                {draft ? (
                    <>
                        <CustomTextField label={tx('Name')} value={draft.title} onChangeText={(title) => set({ title })} placeholder={tx('e.g. Development loan')} />
                        <ChoiceChips<LoanType> label={tx('Based on')} options={[{ value: 'BOSA', label: tx('Savings') }, { value: 'FOSA', label: tx('Salary') }]} value={draft.loan_type} onChange={(loan_type) => set({ loan_type })} />
                        <FormRow>
                            <CustomTextField label={tx('Interest (% a month)')} value={draft.interest_rate} onChangeText={(v) => set({ interest_rate: dec(v) })} keyboardType="decimal-pad" hint={tx('On the balance still owed.')} />
                            <CustomTextField label={tx('Longest period (months)')} value={draft.max_months} onChangeText={(v) => set({ max_months: digits(v) })} keyboardType="number-pad" />
                        </FormRow>
                        <CustomTextField label={draft.loan_type === 'BOSA' ? tx('How many times their savings?') : tx('How many times their savings? (optional)')} value={draft.savings_multiplier} onChangeText={(v) => set({ savings_multiplier: dec(v) })} keyboardType="decimal-pad" />
                        <FormRow>
                            <CustomTextField label={tx('Smallest loan (optional)')} value={draft.min_amount} onChangeText={(v) => set({ min_amount: digits(v) })} keyboardType="number-pad" />
                            <CustomTextField label={tx('Largest loan (optional)')} value={draft.max_amount} onChangeText={(v) => set({ max_amount: digits(v) })} keyboardType="number-pad" />
                        </FormRow>
                        <CustomTextField label={tx('Description (optional)')} value={draft.description} onChangeText={(description) => set({ description })} />
                        <View className="flex-row items-center justify-between" style={{ gap: 12 }}>
                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{tx('Members can apply for it')}</Text>
                            <Switch value={draft.is_active} onValueChange={(is_active) => set({ is_active })} trackColor={{ true: theme.primary, false: undefined }} />
                        </View>
                        {err ? <Banner text={err} tone="danger" /> : null}
                    </>
                ) : null}
            </Sheet>
        </>
    );
}

/* ------------------------------------------------------------------ rules */

function Rules({ sacco }: { sacco: string }) {
    const { theme } = useListTokens();
    const { data, setData, error, load } = useLoanData<LoanRules>(() => loansApi.rules(sacco), 'rules', tx('Could not load the rules.'), [sacco]);
    const [points, setPoints] = useState<Record<string, string>>({});
    const [mark, setMark] = useState('');
    const [keep, setKeep] = useState('');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ tone: 'danger' | 'success'; text: string } | null>(null);
    useEffect(() => {
        if (!data) return;
        setPoints(Object.fromEntries(data.factors.map((f) => [f.key, String(f.points)])));
        setMark(String(data.pass_mark));
        setKeep(plain(data.keep_back));
    }, [data]);
    if (error && !data) return <Banner text={error} tone="danger" action={{ label: tx('Try again'), onPress: load }} />;
    if (!data) return <Loading />;
    const total = data.factors.reduce((n, f) => n + Number(points[f.key] || 0), 0);
    const save = async () => {
        setBusy(true);
        const weights = Object.fromEntries(data.factors.map((f) => [f.key, Number(points[f.key] || 0)]));
        const res: any = await loansApi.saveRules(sacco, { weights, pass_mark: Number(mark), keep_back: Number(keep || 0) }).catch(() => null);
        setBusy(false);
        if (isOk(res)) {
            setData(res.data.rules);
            setMsg({ tone: 'success', text: tx('Saved. New applications are scored with these rules.') });
        } else setMsg({ tone: 'danger', text: errorOf(res, tx('Try again.')) });
    };
    const small = (text: string) => <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>{text}</Text>;
    return (
        <>
            <Section title={tx('Eligibility score')} hint={tx('It advises the loans committee. It never rejects anyone.')}>
                <Card>
                    {data.factors.map((f) =>
                        data.can_change ? (
                            <View key={f.key} className="flex-row items-center" style={{ gap: 12 }}>
                                <View style={{ flex: 1, gap: 1 }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{tx(f.label)}</Text>
                                    {small(tx('Usual: {n}', { n: f.standard }))}
                                </View>
                                <View style={{ width: 90 }}>
                                    <CustomTextField value={points[f.key] ?? ''} onChangeText={(v) => setPoints({ ...points, [f.key]: digits(v).slice(0, 3) })} keyboardType="number-pad" accessibilityLabel={tx(f.label)} />
                                </View>
                            </View>
                        ) : (
                            <KV key={f.key} label={tx(f.label)} value={String(f.points)} />
                        ),
                    )}
                    <KV label={tx('Total')} value={tx('{total} of 100', { total })} strong />
                    {total !== 100 ? <Banner text={tx('The points must add up to 100.')} tone="warning" /> : null}
                    {data.can_change ? <CustomTextField label={tx('Pass mark')} value={mark} onChangeText={(v) => setMark(digits(v).slice(0, 3))} keyboardType="number-pad" hint={tx('Usual: {n}', { n: data.standard_pass_mark })} /> : <KV label={tx('Pass mark')} value={String(data.pass_mark)} />}
                </Card>
            </Section>
            <Section title={tx('Money kept back')} hint={tx('Loans are paid from loan repayments and savings only, never from welfare or registration money.')}>
                <Card>
                    {data.can_change ? <CustomTextField label={tx('Never lend the last (KES)')} value={keep} onChangeText={(v) => setKeep(digits(v))} keyboardType="number-pad" hint={tx('Stays in the wallet so members can withdraw savings.')} /> : <KV label={tx('Never lend the last')} value={money(data.keep_back)} />}
                </Card>
            </Section>
            {msg ? <Banner text={msg.text} tone={msg.tone} /> : null}
            {data.can_change ? <SheetButton label={tx('Save the rules')} icon="save-outline" loading={busy} disabled={total !== 100 || !Number(mark)} onPress={() => void save()} /> : null}
        </>
    );
}
