// components/credit/CreditHub.tsx
//
// WaziPOS Credit is shelved (2026-12-30): nobody can apply for or be offered a loan, and lenders
// can no longer set up lending or add float. The screen has no menu entry; it only winds down
// what already exists (reached from the wallet's "upcoming payments" or an old notice):
//   My loans   what's left and when it's due; repay full or part, straight to the lender.
//   Lending    a lender with existing loans sees its loan book and withdraws unused float.

import { C } from '@/utils/looks';
import creditApi, { type Facility, type FacilityStatus, type LenderBook, type LenderProfile, type Repayment } from '@/api/creditApi';
import { CustomTextField } from '@/components/common/CustomTextField';
// SHELVED 2026-12-30: original code, kept to restore
// import { AdminSheet, ChoiceChips, FormRow, FormSection } from '@/components/common/listScreen';
// import { SwitchField } from '@/components/common/SwitchField';
import { AdminSheet } from '@/components/common/listScreen';
import { toast } from '@/components/common/Toast';
import { InlineNotice, OfflineNotice, PosHeader, PrimaryCTA, SoftButton, StatusPill } from '@/components/ui/pos';
import { useAuth } from '@/context/AuthContext';
import { useNetworkStatus } from '@/context/NetworkMonitorContext';
import { useCachedList } from '@/hooks/useCachedList';
import { describeResponse } from '@/utils/apiFeedback';
// SHELVED 2026-12-30: original code, kept to restore
// import { isPlatformAdmin } from '@/utils/platformAdmin';
// import { isServerOk } from '@/utils/serverResponse';
// import { useLocalSearchParams } from 'expo-router';
// import { ArrowDownToLine, Building2, HandCoins, Landmark, Plus, Smartphone } from 'lucide-react-native';
// import React, { useEffect, useRef, useState } from 'react';
// import { ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
// import { t as tx, tr } from '@/utils/i18n';
//
// type Tab = 'loans' | 'lending' | 'desk';
// END SHELVED
import { isServerOk } from '@/utils/serverResponse';
import { useLocalSearchParams } from 'expo-router';
import { ArrowDownToLine, HandCoins, Landmark, Smartphone } from 'lucide-react-native';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

type Tab = 'loans' | 'lending';

const pointer = Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : null;
const kes = (n: number) => `KES ${Math.round(Number(n || 0)).toLocaleString('en-KE')}`;
const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });

const STATUS: Record<FacilityStatus, { label: string; tone: 'success' | 'warning' | 'danger' | 'info' }> = {
    ACTIVE: { label: 'Active', tone: 'info' },
    OVERDUE: { label: 'Overdue', tone: 'warning' },
    REPAID: { label: 'Repaid', tone: 'success' },
    DEFAULTED: { label: 'Defaulted', tone: 'danger' },
    WRITTEN_OFF: { label: 'Written off', tone: 'danger' },
};
// SHELVED 2026-12-30: original code, kept to restore
// const SEGMENTS: { value: string; label: string }[] = [
//     { value: 'RETAILER_B2B', label: 'Retailers ← wholesalers' },
//     { value: 'WHOLESALER_B2B', label: 'Wholesalers ← distributors' },
//     { value: 'CUSTOMER', label: 'Shop customers' },
//     { value: 'FOOD', label: 'Restaurant diners' },
// ];
// const REGULATORS = [
//     { value: 'CBK_BANK', label: 'CBK bank' },
//     { value: 'CBK_MFB', label: 'Microfinance bank' },
//     { value: 'CBK_DCP', label: 'Digital credit provider' },
//     { value: 'SASRA', label: 'SACCO (SASRA)' },
//     { value: 'OTHER', label: 'Other' },
// ];
//
// export default function CreditHub() {
//     const { theme, user } = useAuth() as any;
//     const { isOnline } = useNetworkStatus();
//     const params = useLocalSearchParams<{ tab?: string }>();
//     const admin = isPlatformAdmin(user);
//     const [tab, setTab] = useState<Tab>((['lending', 'desk'].includes(String(params.tab)) ? params.tab : 'loans') as Tab);
// END SHELVED
export default function CreditHub() {
    const { theme } = useAuth();
    const { isOnline } = useNetworkStatus();
    const params = useLocalSearchParams<{ tab?: string }>();
    const [tab, setTab] = useState<Tab>(params.tab === 'lending' ? 'lending' : 'loans');
    const [isLender, setIsLender] = useState(false);
    const [repayFor, setRepayFor] = useState<Facility | null>(null);
    const loans = useCachedList<Facility>({ key: 'credit_loans', fetch: () => creditApi.myLoans() as any, pick: (d) => d?.facilities });

    useEffect(() => {
        // SHELVED 2026-12-30: original code, kept to restore
        // creditApi.myLender().then((res: any) => setIsLender(isServerOk(res))).catch(() => undefined);
        creditApi.myLender().then((res: any) => setIsLender(isServerOk(res) && !!res.data?.lender?.profile)).catch(() => undefined);
    }, []);

    const owing = loans.items.filter((f) => ['ACTIVE', 'OVERDUE', 'DEFAULTED'].includes(f.status));
    const totalOwed = owing.reduce((n, f) => n + f.outstanding, 0);
    // SHELVED 2026-12-30: original code, kept to restore
    // const tabs: [Tab, string][] = [['loans', tx("My loans{value}", { value: owing.length ? ` · ${owing.length}` : '' })], ...(isLender ? ([['lending', 'Lending']] as [Tab, string][]) : []), ...(admin ? ([['desk', 'Lenders']] as [Tab, string][]) : [])];
    const tabs: [Tab, string][] = [['loans', tx("My loans{value}", { value: owing.length ? ` · ${owing.length}` : '' })], ...(isLender ? ([['lending', 'Lending']] as [Tab, string][]) : [])];

    // Only a tab this person's bar shows can open (a ?tab= link to another falls back).
    const shown: Tab = tabs.some(([k]) => k === tab) ? tab : 'loans';
    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <ScrollView contentContainerStyle={{ padding: 16, paddingBottom: 40, maxWidth: 1100, width: '100%', alignSelf: 'center' }} refreshControl={<RefreshControl refreshing={loans.refreshing} onRefresh={() => void loans.refresh()} tintColor={theme.primary} />}>
                {
                // SHELVED 2026-12-30: original code, kept to restore
                // <PosHeader icon={HandCoins} title={tx('WaziPOS Credit')} subtitle={tx('Lipa Baadaye — a lender pays your order now, you repay in 7, 14 or 28 days')} />
                }
                <PosHeader icon={HandCoins} title={tx('WaziPOS Credit')} subtitle={tx('New loans are not available. Repay a loan you already have here.')} />
                {tabs.length > 1 ? (
                    <View style={{ flexDirection: 'row', backgroundColor: theme.surfaceAlt, borderRadius: 14, padding: 4, marginBottom: 16 }}>
                        {tabs.map(([k, label]) => {
                            const on = shown === k;
                            return (
                                <Pressable key={k} onPress={() => setTab(k)} style={{ flex: 1, height: 40, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? theme.panel : 'transparent', ...pointer }}>
                                    <Text style={{ color: on ? C.strong : theme.textMuted, fontFamily: theme.font.bold, fontSize: 14 }}>{label}</Text>
                                </Pressable>
                            );
                        })}
                    </View>
                ) : null}
                {
                // SHELVED 2026-12-30: original code, kept to restore
                // {!isOnline ? <OfflineNotice title={tx('Offline')} message={tx('Showing loans saved on this device. Repaying and lending need a connection.')} /> : null}
                }
                {!isOnline ? <OfflineNotice title={tx('Offline')} message={tx('Showing loans saved on this device. Repaying needs a connection.')} /> : null}

                {shown === 'loans' ? (
                    <View style={{ gap: 12 }}>
                        {owing.length ? (
                            <View style={{ padding: 18, borderRadius: 20, backgroundColor: C.primary, gap: 4 }}>
                                <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.semibold, fontSize: 13 }}>{tx('You owe')}</Text>
                                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 30, letterSpacing: -0.6 }}>{kes(totalOwed)}</Text>
                                <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 13.5 }}>
                                    {
                                    // SHELVED 2026-12-30: original code, kept to restore
                                    // {tx('Next due {day} · repaying on time raises your WaziScore and your limit', { day: day(owing.slice().sort((a, b) => a.due_date.localeCompare(b.due_date))[0].due_date) })}
                                    }
                                    {tx('Next due {day}', { day: day(owing.slice().sort((a, b) => a.due_date.localeCompare(b.due_date))[0].due_date) })}
                                </Text>
                            </View>
                        ) : null}
                        {loans.error ? <InlineNotice tone="danger" message={loans.error} /> : null}
                        {loans.loading && !loans.items.length ? <ActivityIndicator color={C.strong} style={{ marginTop: 40 }} /> : null}
                        {!loans.loading && !loans.items.length ? (
                            // SHELVED 2026-12-30: original code, kept to restore
                            // <Empty title={tx('No loans')} message={tx('When you check out, look for “Lipa Baadaye · WaziPOS Credit” — a lender pays the seller and you repay later.')} />
                            <Empty title={tx('No loans')} message={tx('You have no loans to repay.')} />
                        ) : null}
                        {loans.items.map((f) => (
                            <LoanCard key={f.id} f={f} onRepay={() => setRepayFor(f)} />
                        ))}
                    </View>
                // SHELVED 2026-12-30: original code, kept to restore
                // ) : shown === 'lending' ? (
                //     <Lending />
                // ) : (
                //     <Desk />
                // END SHELVED
                ) : (
                    <Lending />
                )}
            </ScrollView>
            <RepaySheet
                facility={repayFor}
                onClose={() => setRepayFor(null)}
                onDone={() => {
                    setRepayFor(null);
                    void loans.refresh();
                }}
            />
        </View>
    );
}

function LoanCard({ f, onRepay, lenderView }: { f: Facility; onRepay?: () => void; lenderView?: boolean }) {
    const { theme } = useAuth();
    const st = STATUS[f.status];
    const pct = f.total_due ? Math.min(1, f.repaid / f.total_due) : 0;
    const open = ['ACTIVE', 'OVERDUE', 'DEFAULTED'].includes(f.status);
    const when = f.days_to_due > 1 ? `due in ${f.days_to_due} days` : f.days_to_due === 1 ? 'due tomorrow' : f.days_to_due === 0 ? 'due today' : tx("{value} days late", { value: -f.days_to_due });
    return (
        <View style={{ borderRadius: 20, backgroundColor: theme.panel, borderWidth: 1, borderColor: f.status === 'OVERDUE' || f.status === 'DEFAULTED' ? theme.warning : theme.border, padding: 16, gap: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ width: 42, height: 42, borderRadius: 13, backgroundColor: `${C.strong}1a`, alignItems: 'center', justifyContent: 'center' }}>
                    <Landmark size={19} color={C.strong} />
                </View>
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{lenderView ? f.borrower : f.lender.name}</Text>
                    <Text numberOfLines={1} style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('{reference} · order {order_reference} at {value}', { reference: f.reference, order_reference: f.order_reference, value: f.seller ?? '—' })}
                    </Text>
                </View>
                <StatusPill tone={st.tone} label={st.label} />
            </View>
            <View style={{ height: 8, borderRadius: 4, backgroundColor: theme.surfaceAlt, overflow: 'hidden' }}>
                <View style={{ width: `${pct * 100}%`, height: '100%', backgroundColor: f.status === 'REPAID' ? theme.success : C.primary }} />
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
                <Mini label={tx('Borrowed')} value={kes(f.principal)} />
                <Mini label={tx('Total')} value={kes(f.total_due)} />
                <Mini label={tx('Repaid')} value={kes(f.repaid)} />
                <Mini label={open ? tx('Left') : tx('Closed')} value={open ? kes(f.outstanding) : f.repaid_at ? day(f.repaid_at) : '—'} />
                <Mini label={tx('Due')} value={`${day(f.due_date)}${open ? ` · ${when}` : ''}`} />
            </View>
            {f.late_fees ? <Text style={{ color: theme.warning, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Late fees so far: {late_fees}', { late_fees: kes(f.late_fees) })}</Text> : null}
            {lenderView && f.borrower_phone ? <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Borrower phone {borrower_phone} · consent by', { borrower_phone: f.borrower_phone })} {f.consent_via === 'OTP' ? tx('SMS code') : tx('app')}</Text> : null}
            {open && onRepay ? <SoftButton label={tx('Repay {outstanding}', { outstanding: kes(f.outstanding) })} icon={Smartphone} tone="navy" onPress={onRepay} /> : null}
        </View>
    );
}

function RepaySheet({ facility, onClose, onDone }: { facility: Facility | null; onClose: () => void; onDone: () => void }) {
    const { theme, user } = useAuth() as any;
    const [amount, setAmount] = useState('');
    const [phone, setPhone] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [pending, setPending] = useState<Repayment | null>(null);
    const timer = useRef<any>(null);

    useEffect(() => {
        if (!facility) return;
        setAmount(String(Math.ceil(facility.outstanding)));
        setPhone(String(user?.phone ?? ''));
        setError(null);
        setPending(null);
        return () => clearInterval(timer.current);
    }, [facility, user]);

    const go = async () => {
        if (!facility) return;
        setBusy(true);
        setError(null);
        const res: any = await creditApi.repay(facility.id, phone.trim(), amount.trim() || undefined).catch(() => null);
        setBusy(false);
        if (!isServerOk(res)) return setError(describeResponse(res, tx("The payment prompt was not sent.")).message);
        const r: Repayment = res.data.repayment;
        setPending(r);
        let n = 0;
        timer.current = setInterval(async () => {
            n += 1;
            const x: any = await creditApi.refreshRepayment(r.id).catch(() => null);
            if (isServerOk(x)) {
                const next: Repayment = x.data.repayment;
                setPending(next);
                if (next.status === 'SUCCESS') {
                    clearInterval(timer.current);
                    toast.success(tx("Repayment received"), tx("{value} paid to {name}.", { value: kes(next.amount), name: facility.lender.name }));
                    onDone();
                } else if (next.status === 'FAILED') {
                    clearInterval(timer.current);
                    setError(tx('The payment didn’t go through. Try again.'));
                    setPending(null);
                }
            }
            if (n > 40) clearInterval(timer.current);
        }, 4000);
    };

    return (
        <AdminSheet visible={!!facility} onClose={onClose} title={tx('Repay loan')} subtitle={facility ? `${facility.reference} · ${facility.lender.name}` : undefined} icon="cash-outline" width={520}>
            {facility ? (
                pending ? (
                    <View style={{ alignItems: 'center', gap: 12, paddingVertical: 24 }}>
                        <Smartphone size={34} color={C.strong} />
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 17 }}>{tx('Check your phone')}</Text>
                        <Text style={{ color: theme.textMuted, fontFamily: theme.font.regular, fontSize: 14, textAlign: 'center' }}>{tx('Enter your PIN to pay {amount} to {name}.', { amount: kes(pending.amount), name: facility.lender.name })}</Text>
                        <ActivityIndicator color={C.strong} />
                        {error ? <InlineNotice tone="danger" message={error} /> : null}
                    </View>
                ) : (
                    <View style={{ gap: 14 }}>
                        <InlineNotice tone="info" message={tx('{outstanding} left, due {day}. You can pay it all or a part — it goes straight to {name}.', { outstanding: kes(facility.outstanding), day: day(facility.due_date), name: facility.lender.name })} />
                        <CustomTextField label={tx('Amount (KES)')} value={amount} onChangeText={(t) => setAmount(t.replace(/\D/g, ''))} keyboardType="number-pad" />
                        <CustomTextField label={tx('Pay from (M-Pesa / Airtel Money)')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
                        {error ? <InlineNotice tone="danger" message={error} /> : null}
                        <PrimaryCTA label={tx('Pay {kes}', { kes: kes(Number(amount) || 0) })} icon={Smartphone} onPress={() => void go()} loading={busy} />
                    </View>
                )
            ) : null}
        </AdminSheet>
    );
}

/* ------------------------------------------------------------------ lenders */

function Lending() {
    // SHELVED 2026-12-30: original code, kept to restore
    // const { theme, user } = useAuth() as any;
    const { theme } = useAuth();
    const [book, setBook] = useState<LenderBook | null>(null);
    const [profile, setProfile] = useState<LenderProfile | null | undefined>(undefined);
    const [filter, setFilter] = useState<FacilityStatus | ''>('');
    // SHELVED 2026-12-30: original code, kept to restore
    // const [editing, setEditing] = useState(false);
    // const [floatSheet, setFloatSheet] = useState<'topup' | 'withdraw' | null>(null);
    const [withdrawing, setWithdrawing] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const load = async () => {
        const res: any = await creditApi.myLender().catch(() => null);
        if (!isServerOk(res)) return setError(describeResponse(res, tx("Could not load your lending.")).message);
        const p: LenderProfile | null = res.data.lender.profile;
        setProfile(p);
        if (p) {
            const b: any = await creditApi.book(filter || undefined).catch(() => null);
            if (isServerOk(b)) setBook(b.data.book);
        }
    };
    useEffect(() => {
        void load();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [filter]);

    if (profile === undefined) return error ? <InlineNotice tone="danger" message={error} /> : <ActivityIndicator color={C.strong} />;
    // SHELVED 2026-12-30: original code, kept to restore
    // if (!profile || editing) return <LenderForm profile={profile} onSaved={() => { setEditing(false); void load(); }} onCancel={profile ? () => setEditing(false) : undefined} />;
    if (!profile) return <Empty title={tx('No loan book')} message={tx('This business has no WaziPOS Credit loans.')} />;

    const st = book?.stats;
    return (
        <View style={{ gap: 14 }}>
            {
            // SHELVED 2026-12-30: original code, kept to restore
            // {profile.status === 'PENDING' ? <InlineNotice tone="warning" message={tx('WaziPOS is checking your licence. You can top up your float now; lending starts once approved.')} /> : null}
            // {profile.status === 'SUSPENDED' ? <InlineNotice tone="danger" message={tx('Lending is suspended by WaziPOS. Existing loans keep running.')} /> : null}
            }
            {!profile.wallet ? <InlineNotice tone="warning" message={tx('Add a JamboPay WALLET payout account — every repayment is paid straight into it.')} /> : null}

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                <View style={{ flexGrow: 1, flexBasis: 260, padding: 18, borderRadius: 20, backgroundColor: C.primary, gap: 6 }}>
                    <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.semibold, fontSize: 13 }}>{tx('Lending float')}</Text>
                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 28 }}>{kes(profile.float_balance)}</Text>
                    {
                    // SHELVED 2026-12-30: original code, kept to restore
                    // <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 12 }}>{tx('Pays sellers instantly when traders borrow')}</Text>
                    // <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                    //     <SoftButton label={tx('Top up')} icon={Plus} tone="neutral" onPress={() => setFloatSheet('topup')} style={{ flexGrow: 1 }} />
                    //     <SoftButton label={tx('Withdraw')} icon={ArrowDownToLine} tone="neutral" onPress={() => setFloatSheet('withdraw')} style={{ flexGrow: 1 }} />
                    // END SHELVED
                    }
                    <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Unused lending money you can take back')}</Text>
                    <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                        <SoftButton label={tx('Withdraw')} icon={ArrowDownToLine} tone="neutral" onPress={() => setWithdrawing(true)} style={{ flexGrow: 1 }} />
                    </View>
                </View>
                {st ? (
                    <View style={{ flexGrow: 2, flexBasis: 320, padding: 16, borderRadius: 20, backgroundColor: theme.panel, borderWidth: 1, borderColor: theme.border, flexDirection: 'row', flexWrap: 'wrap', gap: 16 }}>
                        <Mini label={tx('Disbursed')} value={kes(st.disbursed)} />
                        <Mini label={tx('Outstanding')} value={kes(st.outstanding)} />
                        <Mini label={tx('Collected')} value={kes(st.collected)} />
                        <Mini label={tx('Due this week')} value={kes(st.due_this_week)} />
                        <Mini label={tx('Active / overdue')} value={`${st.active} / ${st.overdue}`} />
                        <Mini label="PAR30" value={`${st.par30_pct}%`} />
                        <Mini label={tx('Income (repaid)')} value={kes(st.income)} />
                    </View>
                ) : null}
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{tx('Loan book')}</Text>
                {
                // SHELVED 2026-12-30: original code, kept to restore
                // <SoftButton label={tx('Pricing & limits')} tone="neutral" onPress={() => setEditing(true)} />
                }
            </View>
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                {(['', 'ACTIVE', 'OVERDUE', 'REPAID', 'DEFAULTED'] as (FacilityStatus | '')[]).map((s) => {
                    const on = filter === s;
                    return (
                        <Pressable key={s || 'all'} onPress={() => setFilter(s)} style={{ height: 34, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1.5, borderColor: on ? C.strong : theme.border, backgroundColor: on ? `${C.strong}14` : theme.panel, justifyContent: 'center', ...pointer }}>
                            <Text style={{ color: on ? C.strong : theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>{s ? STATUS[s].label : tx('All')}</Text>
                        </Pressable>
                    );
                })}
            </ScrollView>
            {
            // SHELVED 2026-12-30: original code, kept to restore
            // {!book ? <ActivityIndicator color={VIOLET} /> : !book.facilities.length ? <Empty title={tx('No loans yet')} message={tx('When traders check out with WaziPOS Credit and pick you, their loans appear here.')} /> : null}
            }
            {!book ? <ActivityIndicator color={C.strong} /> : !book.facilities.length ? <Empty title={tx('No loans yet')} message={tx('Nothing to show here.')} /> : null}
            {(book?.facilities ?? []).map((f) => (
                <LoanCard key={f.id} f={f} lenderView />
            ))}
            {
            // SHELVED 2026-12-30: original code, kept to restore
            // <FloatSheet mode={floatSheet} max={profile.float_balance} phoneDefault={String(user?.phone ?? '')} onClose={() => setFloatSheet(null)} onDone={() => { setFloatSheet(null); void load(); }} />
            }
            <WithdrawSheet visible={withdrawing} max={profile.float_balance} onClose={() => setWithdrawing(false)} onDone={() => { setWithdrawing(false); void load(); }} />
        </View>
    );
}

// SHELVED 2026-12-30: original code, kept to restore
// function FloatSheet({ mode, max, phoneDefault, onClose, onDone }: { mode: 'topup' | 'withdraw' | null; max: number; phoneDefault: string; onClose: () => void; onDone: () => void }) {
//     const { theme } = useAuth();
//     const [amount, setAmount] = useState('');
//     const [phone, setPhone] = useState(phoneDefault);
//     const [busy, setBusy] = useState(false);
//     const [error, setError] = useState<string | null>(null);
//     const [waiting, setWaiting] = useState(false);
//     const timer = useRef<any>(null);
// END SHELVED
function WithdrawSheet({ visible, max, onClose, onDone }: { visible: boolean; max: number; onClose: () => void; onDone: () => void }) {
    const [amount, setAmount] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    useEffect(() => {
        setAmount('');
        setError(null);
    // SHELVED 2026-12-30: original code, kept to restore
    //     setWaiting(false);
    //     return () => clearInterval(timer.current);
    // }, [mode]);
    }, [visible]);

    const go = async () => {
        setBusy(true);
        setError(null);
// SHELVED 2026-12-30: original code, kept to restore
//         if (mode === 'withdraw') {
//             const res: any = await creditApi.withdraw(amount).catch(() => null);
//             setBusy(false);
//             if (isServerOk(res)) {
//                 toast.success(tx("Withdrawal on its way"), tx("{value} to your payout account.", { value: kes(res.data.withdrawal.amount) }));
//                 onDone();
//             } else setError(describeResponse(res, tx("Not withdrawn.")).message);
//             return;
//         }
//         const res: any = await creditApi.topUp(amount, phone.trim()).catch(() => null);
//         setBusy(false);
//         if (!isServerOk(res)) return setError(describeResponse(res, tx("The payment prompt was not sent.")).message);
//         setWaiting(true);
//         const id = res.data.topup.id;
//         let n = 0;
//         timer.current = setInterval(async () => {
//             n += 1;
//             const x: any = await creditApi.refreshTopUp(id).catch(() => null);
//             const status = isServerOk(x) ? x.data.topup.status : null;
//             if (status === 'SUCCESS') {
//                 clearInterval(timer.current);
//                 toast.success(tx("Float topped up"), tx("{value} added.", { value: kes(Number(amount)) }));
//                 onDone();
//             } else if (status === 'FAILED' || n > 40) {
//                 clearInterval(timer.current);
//                 setWaiting(false);
//                 setError(status === 'FAILED' ? tx('The payment didn’t go through.') : tx('Still waiting — check the float shortly.'));
//             }
//         }, 4000);
//     };
//
//     return (
//         <AdminSheet visible={!!mode} onClose={onClose} title={mode === 'withdraw' ? tx('Withdraw float') : tx('Top up float')} icon="wallet-outline" width={480}>
//             {waiting ? (
//                 <View style={{ alignItems: 'center', gap: 12, paddingVertical: 24 }}>
//                     <Smartphone size={34} color={VIOLET} />
//                     <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 17 }}>{tx('Check your phone')}</Text>
//                     <ActivityIndicator color={VIOLET} />
//                 </View>
//             ) : (
//                 <View style={{ gap: 14 }}>
//                     <InlineNotice tone="info" message={mode === 'withdraw' ? tx('You can withdraw up to {max} to your payout account.', { max: kes(max) }) : tx('The float is held in the WaziPOS collection account and pays sellers the moment a trader borrows from you.')} />
//                     <CustomTextField label={tx('Amount (KES)')} value={amount} onChangeText={(t) => setAmount(t.replace(/\D/g, ''))} keyboardType="number-pad" />
//                     {mode === 'topup' ? <CustomTextField label={tx('Pay from (M-Pesa / Airtel Money)')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" /> : null}
//                     {error ? <InlineNotice tone="danger" message={error} /> : null}
//                     <PrimaryCTA label={mode === 'withdraw' ? tx('Withdraw') : tx('Send payment prompt')} onPress={() => void go()} loading={busy} disabled={!Number(amount)} />
//                 </View>
//             )}
//         </AdminSheet>
//     );
// }
//
// function LenderForm({ profile, onSaved, onCancel }: { profile: LenderProfile | null; onSaved: () => void; onCancel?: () => void }) {
//     const [f, setF] = useState<Record<string, any>>(() => ({
//         display_name: profile?.display_name ?? '', regulator: profile?.regulator ?? 'CBK_DCP', licence_number: profile?.licence_number ?? '',
//         segments: profile?.segments?.length ? profile.segments : ['RETAILER_B2B'], rate_7: String(profile?.rate_7 ?? 1.5), rate_14: String(profile?.rate_14 ?? 3),
//         rate_28: String(profile?.rate_28 ?? 5), admin_fee_pct: String(profile?.admin_fee_pct ?? 1), admin_fee_min: String(profile?.admin_fee_min ?? 50),
//         excise_pct: String(profile?.excise_pct ?? 20), late_fee_pct_week: String(profile?.late_fee_pct_week ?? 1), grace_days: String(profile?.grace_days ?? 3),
//         min_amount: String(profile?.min_amount ?? 500), max_amount: String(profile?.max_amount ?? 100000), max_exposure_per_borrower: String(profile?.max_exposure_per_borrower ?? 150000),
//         min_score: String(profile?.min_score ?? 40), auto_collect: profile?.auto_collect ?? true, terms: profile?.terms ?? '', status: profile?.status,
//     }));
//     const [busy, setBusy] = useState(false);
//     const [error, setError] = useState<string | null>(null);
//     const set = (k: string, v: any) => setF((p) => ({ ...p, [k]: v }));
//     const num = (k: string, label: string) => <CustomTextField label={label} value={String(f[k])} onChangeText={(t) => set(k, t.replace(/[^\d.]/g, ''))} keyboardType="numeric" />;
//     const toggleSeg = (v: string) => set('segments', f.segments.includes(v) ? f.segments.filter((x: string) => x !== v) : [...f.segments, v]);
//
//     const save = async () => {
//         setBusy(true);
//         setError(null);
//         const res: any = await creditApi.saveLender(f).catch(() => null);
//         setBusy(false);
//         if (isServerOk(res)) {
//             toast.success(tx("Lending set-up saved"), profile ? undefined : tx("WaziPOS will check your licence and switch lending on."));
//             onSaved();
//         } else setError(describeResponse(res, 'Not saved.').message);
// END SHELVED
        const res: any = await creditApi.withdraw(amount).catch(() => null);
        setBusy(false);
        if (isServerOk(res)) {
            toast.success(tx("Withdrawal on its way"), tx("{value} to your payout account.", { value: kes(res.data.withdrawal.amount) }));
            onDone();
        } else setError(describeResponse(res, tx("Not withdrawn.")).message);
    };

    return (
// SHELVED 2026-12-30: original code, kept to restore
//         <View style={{ gap: 18 }}>
//             <FormSection title={tx('Who you are')} hint={tx('Lenders must be licensed by CBK (bank, microfinance, digital credit provider) or SASRA (SACCO).')}>
//                 <FormRow>
//                     <CustomTextField label={tx('Name traders see')} value={f.display_name} onChangeText={(t) => set('display_name', t)} />
//                     <CustomTextField label={tx('Licence number')} required value={f.licence_number} onChangeText={(t) => set('licence_number', t)} autoCapitalize="characters" />
//                 </FormRow>
//                 <ChoiceChips<string> label={tx('Regulator')} options={REGULATORS} value={f.regulator} onChange={(v) => set('regulator', v)} />
//             </FormSection>
//             <FormSection title={tx('Who you lend to')}>
//                 <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
//                     {SEGMENTS.map((s) => {
//                         const on = f.segments.includes(s.value);
//                         return (
//                             <Pressable key={s.value} onPress={() => toggleSeg(s.value)} style={{ height: 36, paddingHorizontal: 14, borderRadius: 999, borderWidth: 1.5, borderColor: on ? VIOLET : '#cbd5e1', backgroundColor: on ? `${VIOLET}14` : 'transparent', justifyContent: 'center', ...pointer }}>
//                                 <Text style={{ color: on ? VIOLET : '#475569', fontWeight: '700', fontSize: 12.5 }}>{tr(s.label)}</Text>
//                             </Pressable>
//                         );
//                     })}
//                 </View>
//             </FormSection>
//             <FormSection title={tx('Price')} hint={tx('Flat interest for the period. Excise duty applies to fees (20% today). Every offer shows the total cost and APR before the trader accepts.')}>
//                 <FormRow>
//                     {num('rate_7', '7 days interest %')}
//                     {num('rate_14', '14 days interest %')}
//                     {num('rate_28', '28 days interest %')}
//                 </FormRow>
//                 <FormRow>
//                     {num('admin_fee_pct', tx("Admin fee %"))}
//                     {num('admin_fee_min', tx("Minimum admin fee (KES)"))}
//                     {num('excise_pct', tx("Excise duty on fees %"))}
//                 </FormRow>
//                 <FormRow>
//                     {num('late_fee_pct_week', tx("Late fee % a week"))}
//                     {num('grace_days', tx("Grace days"))}
//                 </FormRow>
//             </FormSection>
//             <FormSection title={tx('Limits')} hint={tx('WaziScore (0–100) comes from paid orders, time on WaziPOS and repayment history.')}>
//                 <FormRow>
//                     {num('min_amount', tx("Smallest loan (KES)"))}
//                     {num('max_amount', tx("Largest loan (KES)"))}
//                 </FormRow>
//                 <FormRow>
//                     {num('max_exposure_per_borrower', tx("Most owed per borrower (KES)"))}
//                     {num('min_score', tx("Minimum WaziScore"))}
//                 </FormRow>
//                 <SwitchField label={tx('Send the repayment prompt on the due date')} value={!!f.auto_collect} onChange={(v) => set('auto_collect', v)} hint={tx('Borrowers just enter their PIN.')} />
//                 <CustomTextField label={tx('Your terms (shown to borrowers)')} value={f.terms} onChangeText={(t) => set('terms', t)} multiline numberOfLines={3} />
//                 {profile && (profile.status === 'ACTIVE' || profile.status === 'PAUSED') ? (
//                     <ChoiceChips<string> label={tx('Lending')} options={[{ value: 'ACTIVE', label: tx('On') }, { value: 'PAUSED', label: tx('Paused') }]} value={f.status} onChange={(v) => set('status', v)} />
//                 ) : null}
//             </FormSection>
//             {error ? <InlineNotice tone="danger" message={error} /> : null}
//             <View style={{ flexDirection: 'row', gap: 8 }}>
//                 {onCancel ? <SoftButton label={tx('Cancel')} tone="neutral" onPress={onCancel} /> : null}
//                 <PrimaryCTA label={profile ? tx('Save') : tx('Start lending on WaziPOS')} icon={Building2} onPress={() => void save()} loading={busy} style={{ flex: 1 }} />
//             </View>
//         </View>
//     );
// }
//
// function Desk() {
//     const { theme } = useAuth();
//     const [rows, setRows] = useState<LenderProfile[] | null>(null);
//     const [error, setError] = useState<string | null>(null);
//     const load = async () => {
//         const res: any = await creditApi.deskLenders().catch(() => null);
//         if (isServerOk(res)) setRows(res.data.lenders);
//         else setError(describeResponse(res, tx("Could not load lenders.")).message);
//     };
//     useEffect(() => {
//         void load();
//     }, []);
//     const decide = async (p: LenderProfile, d: 'APPROVE' | 'SUSPEND') => {
//         const res: any = await creditApi.decideLender(p.id, d).catch(() => null);
//         if (isServerOk(res)) {
//             toast.success(d === 'APPROVE' ? tx("Lender approved") : tx("Lender suspended"));
//             void load();
//         } else toast.fromResponse(res, tx("Not updated."));
//     };
//     return (
//         <View style={{ gap: 10 }}>
//             {error ? <InlineNotice tone="danger" message={error} /> : null}
//             {rows === null ? <ActivityIndicator color={VIOLET} /> : !rows.length ? <Empty title={tx('No lenders yet')} message={tx('Banks and facilitators appear here once they set up lending.')} /> : null}
//             {(rows ?? []).map((p) => (
//                 <View key={p.id} style={{ borderRadius: 18, backgroundColor: theme.panel, borderWidth: 1, borderColor: theme.border, padding: 14, gap: 8 }}>
//                     <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
//                         <View style={{ flex: 1 }}>
//                             <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{p.display_name}</Text>
//                             <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12.5 }}>{tx('{title} · {regulator} licence {licence_number} · wallet', { title: p.entity.title, regulator: p.regulator, licence_number: p.licence_number })} {p.wallet ?? tx('none')}</Text>
//                         </View>
//                         <StatusPill tone={p.status === 'ACTIVE' ? 'success' : p.status === 'PENDING' ? 'warning' : 'danger'} label={p.status} />
//                     </View>
//                     <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12.5 }}>{tx('{rate_7}% / {rate_14}% / {rate_28}% · fee {admin_fee_pct}% (min {admin_fee_min}) · float {float_balance} · lent {total_disbursed}', { rate_7: p.rate_7, rate_14: p.rate_14, rate_28: p.rate_28, admin_fee_pct: p.admin_fee_pct, admin_fee_min: kes(p.admin_fee_min), float_balance: kes(p.float_balance), total_disbursed: kes(p.total_disbursed) })}
//                     </Text>
//                     <View style={{ flexDirection: 'row', gap: 8 }}>
//                         {p.status !== 'ACTIVE' ? <SoftButton label={tx('Approve')} tone="navy" onPress={() => void decide(p, 'APPROVE')} /> : null}
//                         {p.status !== 'SUSPENDED' ? <SoftButton label={tx('Suspend')} tone="danger" onPress={() => void decide(p, 'SUSPEND')} /> : null}
//                     </View>
//                 </View>
//             ))}
//         </View>
// END SHELVED
        <AdminSheet visible={visible} onClose={onClose} title={tx('Withdraw float')} icon="wallet-outline" width={480}>
            <View style={{ gap: 14 }}>
                <InlineNotice tone="info" message={tx('You can withdraw up to {max} to your payout account.', { max: kes(max) })} />
                <CustomTextField label={tx('Amount (KES)')} value={amount} onChangeText={(t) => setAmount(t.replace(/\D/g, ''))} keyboardType="number-pad" />
                {error ? <InlineNotice tone="danger" message={error} /> : null}
                <PrimaryCTA label={tx('Withdraw')} onPress={() => void go()} loading={busy} disabled={!Number(amount)} />
            </View>
        </AdminSheet>
    );
}

function Mini({ label, value }: { label: string; value: string }) {
    const { theme } = useAuth();
    return (
        <View>
            <Text style={{ color: theme.textMuted, fontFamily: theme.font.semibold, fontSize: 12.5, letterSpacing: 0.5, textTransform: 'uppercase' }}>{label}</Text>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{value}</Text>
        </View>
    );
}

function Empty({ title, message }: { title: string; message: string }) {
    const { theme } = useAuth();
    return (
        <View style={{ alignItems: 'center', paddingVertical: 48, gap: 8 }}>
            <View style={{ width: 60, height: 60, borderRadius: 20, backgroundColor: `${C.strong}1a`, alignItems: 'center', justifyContent: 'center' }}>
                <HandCoins size={26} color={C.strong} />
            </View>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{title}</Text>
            <Text style={{ color: theme.textMuted, fontFamily: theme.font.regular, fontSize: 14.5, textAlign: 'center', maxWidth: 360 }}>{message}</Text>
        </View>
    );
}
