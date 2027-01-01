// components/community/SaccoBills.tsx
//
// A member's bills in one sacco (backend saccos/billing.py), used on its page in Community → Saccos:
//   MemberBills   everything they owe now: plan periods, one-off bills, welfare collections, loan
//                 repayments. Tick several to pay with one phone prompt, and add months ahead of any plan.
//   PaySheet      one bill, any part of it, or any amount towards a plan
//   PhoneCard     a phone prompt until it is paid or fails, then the next one when there is more to pay
//   Reminders     when the app reminds the member of a plan, and the part they want to pay each time
//
// A sacco whose own collection wallet is ready (`pays_by_phone`) is paid by phone prompt, for
// exactly the bill: JamboPay applies its own charges. Or from the member's own wallet (`pays_from_wallet`). Others are paid from the member's WaziPOS wallet, one bill at a time,
// approved with an OTP (SaccoCommunity's PinCard).

import { C } from '@/utils/looks';
import saccoApi, {
    errorOf,
    isOk,
    KIND_META,
    REMINDER_LABEL,
    REMINDERS,
    type Bill,
    type BillsPayment,
    type BillsQuote,
    type Enrollment,
    type MyBills,
    type PayItem,
    type PlanAccount,
    type PlanKind,
    type Reminder,
    type SaccoPage,
    type SaccoPayment,
} from '@/api/saccoCommunityApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, day, Empty, KV, money, Pill, Progress, Section, Sheet } from '@/components/ui/mobileKit';
import { useAuth } from '@/context/AuthContext';
import { t as tx } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { Text, View } from 'react-native';

const MIN = 10;
const PHONE = /^(\+?254|0)?[17]\d{8}$/;

/** What paying a plan up to `until` costs, before the fee. */
export const costUntil = (a: PlanAccount, until: number | null) =>
    a.periods.filter((p) => until !== null && p.period <= until).reduce((sum, p) => sum + Number(p.owed), 0);
/** The last unpaid period that has already started, or null when nothing is due. */
export const dueUntil = (a: PlanAccount) => a.periods.filter((p) => p.period <= a.current).at(-1)?.period ?? null;

const shareLabel = (s: { title: string; due_on?: string | null }) => (s.due_on ? tx('{title}, due {day}', { title: s.title, day: day(s.due_on) }) : s.title);

/* ------------------------------------------------------------------ paying by phone */

/** What these very items cover and come to. `ready` is false until they are in, so nobody pays before seeing them. */
function useItemsQuote(sacco: string, items: PayItem[]) {
    const [answer, setAnswer] = useState<{ key: string; quote: BillsQuote | null; problem: string | null } | null>(null);
    const [attempt, setAttempt] = useState(0);
    const wanted = JSON.stringify(items);
    const valid = !!sacco && items.length > 0;
    const key = `${sacco}:${wanted}:${attempt}`;
    useEffect(() => {
        if (!valid) return;
        let stale = false;
        // Wait for typing to stop.
        const timer = setTimeout(async () => {
            const res: any = await saccoApi.quoteBills(sacco, JSON.parse(wanted)).catch(() => null);
            if (!stale) setAnswer(isOk(res) ? { key, quote: res.data.quote, problem: null } : { key, quote: null, problem: errorOf(res, tx('Could not work out the amount.')) });
        }, 400);
        return () => {
            stale = true;
            clearTimeout(timer);
        };
    }, [valid, key, sacco, wanted]);
    const now = valid && answer?.key === key ? answer : null;
    return { quote: now?.quote ?? null, problem: now?.problem ?? null, ready: !!now?.quote, retry: () => setAttempt((n) => n + 1) };
}

/** Sends the prompt and follows the payment. `next`: what is left when one prompt can't carry it all. */
export function usePhonePay(sacco: string, onSettled: () => void) {
    const [payment, setPayment] = useState<SaccoPayment | null>(null);
    const [next, setNext] = useState<{ items: PayItem[]; left: string } | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [phone, setPhone] = useState('');
    /** Paid from the bills list: the progress shows there, where the member is looking. */
    const [inBills, setInBills] = useState(false);

    const id = payment?.id;
    const waiting = payment?.status === 'PENDING';
    const settle = (p: SaccoPayment) => {
        setPayment(p);
        if (p.status !== 'PENDING') onSettled();
    };
    useEffect(() => {
        if (!waiting || !id) return;
        const timer = setInterval(async () => {
            const res: any = await saccoApi.refresh(id).catch(() => null);
            if (isOk(res)) settle(res.data.contribution);
        }, 5000);
        return () => clearInterval(timer);
    }, [waiting, id]); // eslint-disable-line react-hooks/exhaustive-deps

    /** Returns whether the prompt went out. */
    const send = async (items: PayItem[], from: string, fromBills = inBills) => {
        const number = from.replace(/\s/g, '');
        if (!PHONE.test(number)) {
            setError(tx('Enter the mobile-money number to pay from.'));
            return false;
        }
        setBusy(true);
        setError(null);
        const res: any = await saccoApi.payBills(sacco, number, items).catch(() => null);
        setBusy(false);
        if (!isOk(res)) {
            setError(errorOf(res, tx('The payment prompt was not sent.')));
            return false;
        }
        const paid: BillsPayment = res.data.payment;
        setPhone(number);
        setInBills(fromBills);
        setPayment(paid.contribution);
        setNext(paid.next_items.length ? { items: paid.next_items, left: paid.left } : null);
        return true;
    };
    const check = async () => {
        if (!id) return;
        setBusy(true);
        const res: any = await saccoApi.refresh(id).catch(() => null);
        setBusy(false);
        if (isOk(res)) settle(res.data.contribution);
        else setError(errorOf(res, tx('Could not check the payment.')));
    };
    const done = () => {
        setPayment(null);
        setNext(null);
        setError(null);
    };
    return { payment, inBills, next, busy, error, setError, send, check, done, payNext: () => (next ? send(next.items, phone) : undefined) };
}
export type PhonePay = ReturnType<typeof usePhonePay>;

export function PhoneCard({ pay, payment: p }: { pay: PhonePay; payment: SaccoPayment }) {
    const { theme } = useListTokens();
    const shares = p.shares ?? [];
    return (
        <Card style={{ borderColor: p.status === 'SUCCESS' ? C.strong : p.status === 'FAILED' ? C.danger : C.quiet }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>
                {p.status === 'SUCCESS' ? tx('Payment received') : p.status === 'FAILED' ? tx('Not paid') : tx('Check your phone')}
            </Text>
            {shares.length ? shares.map((s, i) => <KV key={i} label={shareLabel(s)} value={money(s.amount)} />) : <KV label={p.plan_title ?? p.purpose ?? p.narrative_label} value={money(p.amount)} />}
            {Number(p.fee) > 0 ? <KV label={tx('Transaction fee')} value={money(p.fee)} /> : null}
            <KV label={tx('You pay')} value={money(p.total ?? p.amount)} strong />
            {pay.error ? <Banner text={pay.error} tone="danger" /> : null}
            {p.status === 'PENDING' ? (
                <>
                    <Banner text={tx('Enter your mobile-money PIN on your phone. This updates when the payment arrives.')} tone="warning" />
                    <SheetButton label={tx('Check now')} variant="secondary" icon="refresh-outline" loading={pay.busy} loadingLabel={tx('Checking…')} onPress={pay.check} />
                </>
            ) : p.status === 'SUCCESS' ? (
                <>
                    {pay.next ? (
                        <>
                            <KV label={tx('Still to pay')} value={money(pay.next.left)} strong />
                            <SheetButton label={tx('Pay the next part')} icon="phone-portrait-outline" loading={pay.busy} loadingLabel={tx('Sending…')} onPress={() => void pay.payNext()} />
                        </>
                    ) : (
                        <Banner text={tx('Thank you! A receipt has been sent to you.')} tone="success" />
                    )}
                    <SheetButton label={tx('Done')} variant="secondary" onPress={pay.done} />
                </>
            ) : (
                <>
                    <Banner text={p.note || tx('This payment did not go through. No money was taken.')} tone="danger" />
                    <SheetButton label={tx('Close')} variant="secondary" onPress={pay.done} />
                </>
            )}
        </Card>
    );
}

/** What the items cover, the number to pay from and the button. */
function PhonePayForm({ sacco, items, pay, inBills = false, onSent }: { sacco: string; items: PayItem[]; pay: PhonePay; inBills?: boolean; onSent: () => void }) {
    const { theme } = useListTokens();
    const { user } = useAuth() as any;
    const [phone, setPhone] = useState(user?.phone && user.phone !== 'None' ? String(user.phone) : '');
    const q = useItemsQuote(sacco, items);
    const shares = q.quote?.shares ?? [];
    return (
        <>
            {shares.length > 1 ? shares.map((s, i) => <KV key={i} label={s.title} value={money(s.amount)} />) : null}
            {q.quote ? (
                <>
                    <KV label={tx('You pay')} value={money(q.quote.total)} strong />
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13 }}>{tx('Mobile-money charges may apply.')}</Text>
                    {q.quote.prompts.length > 1 ? (
                        <Banner text={tx('This is more than one mobile-money payment can carry. You will get {count} prompts, one after the other.', { count: q.quote.prompts.length })} tone="info" />
                    ) : null}
                </>
            ) : null}
            {q.problem ? <Banner text={q.problem} tone="danger" action={{ label: tx('Try again'), onPress: q.retry }} /> : null}
            <CustomTextField label={tx('Mobile-money number')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712345678" hint={tx('You will get a prompt on this phone.')} />
            {pay.error ? <Banner text={pay.error} tone="danger" /> : null}
            <SheetButton
                label={q.quote ? tx('Pay {amount} by phone', { amount: money(q.quote.prompts[0].total) }) : tx('Pay by phone')}
                icon="phone-portrait-outline"
                loading={pay.busy}
                loadingLabel={tx('Sending…')}
                disabled={!q.ready}
                onPress={async () => {
                    if (await pay.send(items, phone, inBills)) onSent();
                }}
            />
        </>
    );
}

/* ------------------------------------------------------------------ paying one thing */

export type PayIntent = {
    title: string;
    /** What is paid, without the amount. Absent: another payment, chosen in the sheet. */
    item?: PayItem;
    /** What is left on it; empty amount pays all of it. */
    owed?: number;
    /** The amount to start with. */
    amount?: number;
    hint?: string;
};

export function PaySheet({ sacco, intent, pay, onClose, onSent, onPrepared }: { sacco: SaccoPage | null; intent: PayIntent | null; pay: PhonePay; onClose: () => void; onSent: () => void; onPrepared: (p: SaccoPayment) => void }) {
    const router = useRouter();
    const [amount, setAmount] = useState('');
    const [purpose, setPurpose] = useState('');
    const [planId, setPlanId] = useState('');
    const [narrative, setNarrative] = useState<PlanKind | ''>('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        const start = intent?.amount ?? intent?.owed;
        setAmount(start ? String(start) : '');
        setPurpose('');
        setPlanId('');
        setNarrative('');
        setErr(null);
        pay.setError(null);
    }, [intent]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!sacco) return null;
    const general = !!intent && !intent.item;
    const n = Number(amount);
    const plan = sacco.plans.find((p) => p.id === planId);
    const item: PayItem | null = !(n >= MIN)
        ? null
        : intent?.item
          ? { ...intent.item, ...(n !== intent.owed || intent.item.kind === 'IMPROMPTU' ? { amount: n } : {}) }
          : plan
            ? { plan: plan.id, kind: 'IMPROMPTU', amount: n, ...(purpose.trim() ? { purpose: purpose.trim() } : {}) }
            : narrative && (narrative !== 'OTHER' || purpose.trim())
              ? { narrative, kind: 'IMPROMPTU', amount: n, ...(purpose.trim() ? { purpose: purpose.trim() } : {}) }
              : null;

    const fromWallet = async () => {
        if (!item) return;
        setErr(null);
        setBusy(true);
        try {
            const res: any = await saccoApi.payFromWallet(sacco.id, item, !!sacco.pays_from_wallet).catch(() => null);
            if (isOk(res)) onPrepared(res.data.contribution);
            else setErr(errorOf(res, tx('The payment could not be prepared.')));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Sheet
            visible={!!intent}
            onClose={onClose}
            title={tx('Pay {title}', { title: sacco.title })}
            subtitle={intent?.title}
            footer={sacco.pays_by_phone ? undefined : <SheetButton label={tx('Pay from my wallet')} icon="wallet-outline" loading={busy} loadingLabel={tx('Preparing…')} disabled={!item} onPress={fromWallet} />}
        >
            <CustomTextField label={tx('Amount (KES)')} value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="e.g. 1000" hint={intent?.hint ?? tx('At least KES {min}.', { min: MIN })} />
            {general ? (
                <>
                    <ChoiceChips<string>
                        label={tx('Into a plan (optional)')}
                        options={[{ value: '', label: tx('No plan') }, ...sacco.plans.filter((p) => p.enrolled).map((p) => ({ value: p.id, label: p.title }))]}
                        value={planId}
                        onChange={setPlanId}
                    />
                    {!planId ? (
                        <ChoiceChips<PlanKind>
                            label={tx('Payment for')}
                            required
                            options={(Object.keys(KIND_META) as PlanKind[]).map((k) => ({ value: k, label: KIND_META[k].label, icon: KIND_META[k].icon as any, color: KIND_META[k].color }))}
                            value={narrative || null}
                            onChange={setNarrative}
                        />
                    ) : null}
                    <CustomTextField
                        label={narrative === 'OTHER' && !planId ? tx('What it\'s for (required)') : tx('Note (optional)')}
                        value={purpose}
                        onChangeText={setPurpose}
                        placeholder={narrative === 'LOAN_REPAYMENT' ? tx('Loan number') : tx('e.g. Fine, event contribution')}
                    />
                </>
            ) : null}
            {sacco.pays_by_phone ? (
                intent ? (
                    <>
                        <PhonePayForm sacco={sacco.id} items={item ? [item] : []} pay={pay} onSent={onSent} />
                        {sacco.pays_from_wallet ? (
                            <>
                                <SheetButton label={tx('Pay from my wallet')} variant="secondary" icon="wallet-outline" loading={busy} loadingLabel={tx('Preparing…')} disabled={!item || pay.busy} onPress={fromWallet} />
                                {err ? <Banner text={err} tone="danger" action={/wallet/i.test(err) ? { label: tx('Open My Wallet'), onPress: () => router.push('/myWallet' as any) } : undefined} /> : null}
                            </>
                        ) : null}
                    </>
                ) : null
            ) : (
                <>
                    <Banner text={tx('Paid from your WaziPOS wallet straight to {value}. You\'ll approve it with the OTP we send to your phone.', { value: sacco.pays_to ?? tx('the sacco') })} tone="info" />
                    {err ? <Banner text={err} tone="danger" action={/wallet/i.test(err) ? { label: tx('Open My Wallet'), onPress: () => router.push('/myWallet' as any) } : undefined} /> : null}
                </>
            )}
        </Sheet>
    );
}

/* ------------------------------------------------------------------ the bills */

const keyOf = (b: Bill) => JSON.stringify(b.pay);
/** The bill as the server takes it. */
export const itemOf = ({ pay: { plan, cycle, bill, welfare_case, loan } }: Bill): PayItem => ({
    ...(plan ? { plan } : {}),
    ...(cycle ? { cycle } : {}),
    ...(bill ? { bill } : {}),
    ...(welfare_case ? { welfare_case } : {}),
    ...(loan ? { loan } : {}),
});

/**
 * How far ahead to pay a plan. It always starts from the oldest unpaid period, so nothing is skipped.
 * `value`: the last period to pay, null for none.
 */
function PeriodPicker({ account, value, onChange }: { account: PlanAccount; value: number | null; onChange: (until: number | null) => void }) {
    const { theme } = useListTokens();
    const all = account.periods;
    const count = value === null ? 0 : all.filter((p) => p.period <= value).length;
    const pick = (n: number) => onChange(n > 0 ? all[Math.min(n, all.length) - 1].period : null);
    const last = all[count - 1];
    const jumps = [3, 6, 12].filter((n) => n < all.length);
    const step = (by: 1 | -1, off: boolean) => (
        <Pressable
            onPress={() => pick(count + by)}
            disabled={off}
            accessibilityRole="button"
            accessibilityLabel={by > 0 ? tx('Pay one more of {title}', { title: account.title }) : tx('Pay one less of {title}', { title: account.title })}
            className="w-11 h-11 rounded-full items-center justify-center"
            style={{ backgroundColor: `${theme.primary}16`, opacity: off ? 0.35 : 1 }}
        >
            <Ionicons name={by > 0 ? 'add' : 'remove'} size={20} color={theme.primary} />
        </Pressable>
    );
    return (
        <View style={{ gap: 10 }}>
            <View className="flex-row items-center" style={{ gap: 10 }}>
                {step(-1, count <= 0)}
                <Text style={{ flex: 1, textAlign: 'center', color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>
                    {last ? tx('Paid up to {day}', { day: day(last.due_on) }) : tx('Nothing chosen')}
                </Text>
                {step(1, count >= all.length)}
            </View>
            <ChoiceChips<string>
                options={[...jumps, all.length].map((n) => ({ value: String(n), label: n === all.length ? tx('All {n}', { n }) : tx('{n} payments', { n }) }))}
                value={count ? String(count) : null}
                onChange={(n) => pick(Number(n))}
            />
            {last ? <KV label={count === 1 ? tx('1 payment') : tx('{n} payments', { n: count })} value={money(costUntil(account, value))} strong /> : null}
        </View>
    );
}

export function MemberBills({ sacco, data, pay, onPay, onPrepared }: { sacco: SaccoPage; data: MyBills; pay: PhonePay; onPay: (i: PayIntent) => void; onPrepared: (p: SaccoPayment) => void }) {
    const { theme } = useListTokens();
    const byPhone = !!sacco.pays_by_phone;
    /** Bills the member unticked: everything else is paid. */
    const [off, setOff] = useState<string[]>([]);
    /** How far ahead each plan is to be paid. A plan here covers its own bills too. */
    const [ahead, setAhead] = useState<Record<string, number>>({});
    const [open, setOpen] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    const bills = data.bills;
    // From the wallet, savings are paid one period at a time (saccos/community.py).
    const plans = (data.plans ?? []).filter((p) => p.periods.length && (byPhone || p.kind !== 'SAVINGS'));
    // A bill whose prompt is out is left alone unless the member opens it.
    const picked = (b: Bill) => !b.problem && !b.prompt_sent && !off.includes(keyOf(b)) && !(b.pay.plan && ahead[b.pay.plan]);
    const items: PayItem[] = byPhone ? [...Object.entries(ahead).map(([plan, until]) => ({ plan, until })), ...bills.filter(picked).map(itemOf)] : [];
    const setPlan = (plan: string, until: number | null) => setAhead(({ [plan]: _, ...rest }) => (until === null ? rest : { ...rest, [plan]: until }));

    const aheadFromWallet = async (plan: string) => {
        setErr(null);
        setBusy(true);
        const res: any = await saccoApi.payFromWallet(sacco.id, { plan, until: ahead[plan] }, !!sacco.pays_from_wallet).catch(() => null);
        setBusy(false);
        if (!isOk(res)) return setErr(errorOf(res, tx('The payment could not be prepared.')));
        setPlan(plan, null);
        setOpen(null);
        onPrepared(res.data.contribution);
    };

    return (
        <>
            {(data.plans ?? [])
                .filter((p) => p.remind_now)
                .map((p) => {
                    const left = costUntil(p, dueUntil(p));
                    const part = p.reminder_amount ? Math.min(Number(p.reminder_amount), left) : null;
                    return (
                        <Banner
                            key={p.plan}
                            tone="warning"
                            icon="alarm-outline"
                            text={
                                part
                                    ? tx('{title}: you planned to pay {part} {when}. {left} is left to pay.', { title: p.title, part: money(part), when: p.reminder === 'DAILY' ? tx('today') : tx('this week'), left: money(left) })
                                    : tx('{title}: {left} is left to pay.', { title: p.title, left: money(left) })
                            }
                            action={{ label: tx('Pay {due}', { due: money(part ?? left) }), onPress: () => onPay({ title: p.title, item: { plan: p.plan }, amount: part ?? left, hint: tx('It pays the oldest unpaid period first.') }) }}
                        />
                    );
                })}
            <Section title={tx('Bills to pay')} hint={byPhone && bills.length > 1 ? tx('Tick the ones to pay together with one phone prompt.') : undefined}>
                {!byPhone ? <Banner text={tx('{title} does not take phone payments yet, because its own collection wallet is not ready. Pay from your WaziPOS wallet for now.', { title: sacco.title })} tone="info" /> : null}
                {!bills.length ? <Empty icon="checkmark-circle-outline" title={tx('Nothing to pay')} text={plans.length ? tx('You can still pay the next months early.') : undefined} /> : null}
                {bills
                    .filter((b) => !(b.pay.plan && ahead[b.pay.plan]))
                    .map((b) => {
                        const paid = Number(b.paid ?? 0);
                        const on = picked(b);
                        const tick = byPhone && !b.prompt_sent;
                        const part = () => onPay({ title: b.title, item: itemOf(b), owed: Number(b.amount), hint: tx('Pay all of it, or any part from KES {min}.', { min: MIN }) });
                        return (
                            <Card key={keyOf(b)}>
                                <View className="flex-row items-start" style={{ gap: 10 }}>
                                    {tick ? (
                                        <Pressable
                                            accessibilityRole="checkbox"
                                            accessibilityState={{ checked: on }}
                                            aria-checked={on}
                                            accessibilityLabel={b.title}
                                            hitSlop={12}
                                            disabled={!!b.problem}
                                            onPress={() => setOff((now) => (now.includes(keyOf(b)) ? now.filter((k) => k !== keyOf(b)) : [...now, keyOf(b)]))}
                                        >
                                            <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={b.problem ? theme.textDark : theme.primary} />
                                        </Pressable>
                                    ) : null}
                                    <View style={{ flex: 1, gap: 3 }}>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{b.title}</Text>
                                        {b.due_on ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Due {day}', { day: day(b.due_on) })}</Text> : null}
                                    </View>
                                    <View style={{ alignItems: 'flex-end', gap: 4 }}>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{money(b.amount)}</Text>
                                        {b.overdue ? <Pill label={tx('Overdue')} tone="danger" /> : null}
                                    </View>
                                </View>
                                {paid > 0 ? (
                                    <>
                                        <Progress value={paid / Number(b.asked)} tone="warning" />
                                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('You have paid {paid} of {asked}', { paid: money(paid), asked: money(b.asked) })}</Text>
                                    </>
                                ) : null}
                                {b.problem ? (
                                    <Banner text={b.problem} tone="warning" />
                                ) : (
                                    <>
                                        {b.prompt_sent ? <Banner text={tx('A prompt is on your phone. Enter your PIN to pay.')} tone="warning" /> : null}
                                        <SheetButton label={byPhone ? tx('Pay a part') : tx('Pay')} variant={byPhone ? 'secondary' : 'primary'} icon={byPhone ? undefined : 'wallet-outline'} onPress={part} />
                                    </>
                                )}
                            </Card>
                        );
                    })}
            </Section>

            {plans.length ? (
                <Section title={tx('Pay ahead')} hint={tx('Pay the next months now, for example a whole year.')}>
                    {err ? <Banner text={err} tone="danger" /> : null}
                    {plans.map((p) => {
                        const until = ahead[p.plan] ?? null;
                        const on = open === p.plan || until !== null;
                        return (
                            <Card key={p.plan}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{p.title}</Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                    {`${money(p.amount)} · ${p.frequency_label} · `}
                                    {p.paid_until ? tx('Paid up to {day}', { day: day(p.paid_until.due_on) }) : tx('This period is not paid yet')}
                                </Text>
                                {on ? (
                                    <>
                                        <PeriodPicker account={p} value={until} onChange={(n) => setPlan(p.plan, n)} />
                                        <View className="flex-row" style={{ gap: 8 }}>
                                            <SheetButton
                                                label={tx('Remove')}
                                                variant="secondary"
                                                grow
                                                onPress={() => {
                                                    setPlan(p.plan, null);
                                                    setOpen(null);
                                                }}
                                            />
                                            {!byPhone ? <SheetButton label={tx('Pay from my wallet')} icon="wallet-outline" grow loading={busy} loadingLabel={tx('Preparing…')} disabled={until === null} onPress={() => void aheadFromWallet(p.plan)} /> : null}
                                        </View>
                                    </>
                                ) : (
                                    <SheetButton
                                        label={tx('Pay ahead')}
                                        variant="secondary"
                                        icon="calendar-outline"
                                        onPress={() => {
                                            setOpen(p.plan);
                                            // Start with what is due and the next period.
                                            const due = dueUntil(p);
                                            setPlan(p.plan, p.periods.find((x) => x.period > (due ?? 0))?.period ?? due);
                                        }}
                                    />
                                )}
                            </Card>
                        );
                    })}
                </Section>
            ) : null}

            {pay.payment && pay.inBills ? <PhoneCard pay={pay} payment={pay.payment} /> : null}
            {items.length && !pay.payment ? (
                <Section title={tx('Pay now')}>
                    <Card>
                        <PhonePayForm
                            sacco={sacco.id}
                            items={items}
                            pay={pay}
                            inBills
                            onSent={() => {
                                setAhead({});
                                setOpen(null);
                            }}
                        />
                    </Card>
                </Section>
            ) : null}
        </>
    );
}

/* ------------------------------------------------------------------ reminders */

/** Every week or day: in the app, for the part the member wants to pay each time. */
export function Reminders({ enrollment, byPhone, onSave }: { enrollment: Enrollment | null; byPhone: boolean; onSave: (every: Reminder, amount?: number) => void }) {
    const saved: Reminder = enrollment?.reminder ?? (enrollment?.auto_request ? 'DUE' : 'OFF');
    const savedAmount = Number(enrollment?.reminder_amount ?? 0);
    const [every, setEvery] = useState<Reminder>(saved);
    const [amount, setAmount] = useState(savedAmount ? String(savedAmount) : '');
    const often = every === 'WEEKLY' || every === 'DAILY';
    const changed = every !== saved || (often && Number(amount) !== savedAmount);
    return (
        <View style={{ gap: 10 }}>
            <ChoiceChips<Reminder>
                label={tx('Remind me to pay')}
                options={REMINDERS.map((r) => ({ value: r, label: tx(REMINDER_LABEL[r]) }))}
                value={every}
                onChange={setEvery}
                hint={
                    every === 'OFF'
                        ? undefined
                        : byPhone
                          ? tx('We text you on each due date.')
                          : tx('On each due date we prepare it from your wallet and text you to approve it with an OTP.')
                }
            />
            {often ? (
                <CustomTextField label={tx('Amount each time (KES, optional)')} hint={tx('For example 100 a day towards 1,000 a month. The app reminds you until the month is paid.')} value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" />
            ) : null}
            {changed ? <SheetButton label={tx('Save reminder')} variant="secondary" onPress={() => onSave(every, often ? Number(amount) || undefined : undefined)} /> : null}
        </View>
    );
}
