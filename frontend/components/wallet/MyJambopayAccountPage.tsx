// components/wallet/MyJambopayAccountPage.tsx
//
// Profile → My JamboPay accounts → one account (/jambopayAccount/<number>): its live balance,
// payouts, the PIN of the JamboPay profile it is on, and recent pay-ins and payouts.
// Backend: payments/utils/my_jambopay_account.py, which checks the account is on one of the
// person's own confirmed phones on every call.
//   - their WaziPOS wallet: payouts go through the wallet's own ledger (same as My Wallet);
//   - an account WaziPOS doesn't use: payouts are made and recorded here;
//   - an account WaziPOS manages elsewhere (e.g. a business collection wallet with maker /
//     checker): no payouts here, so those rules can't be skipped.
// Each payout is released with the OTP JamboPay SMSes to the holder. JamboPay has no statement
// API, so "Recent activity" is what WaziPOS recorded for the account.

import { C } from '@/utils/looks';
import payoutAccountsApi, { type PayoutAccount } from '@/api/payoutAccountsApi';
import walletApi, { errorOf, isOk, jambopayRaw, type AccountActivity, type MyJambopayAccountDetails, type PayoutDestination } from '@/api/walletApi';
import entitiesApi from '@/api/entitiesApi';
import { destinationOf } from '@/components/admin/payoutAccounts/payoutAccountsConfig';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, FilterChips, FormRow, SheetButton, useIsWide, useListTokens } from '@/components/common/listScreen';
import { kes } from '@/components/wallet/WalletOverview';
import { QuickAmounts } from '@/components/wallet/MyWallet';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

const when = (v: string | null | undefined) => {
    if (!v) return '';
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? '' : d.toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
};
const pretty = (phone: string) => (/^254\d{9}$/.test(phone) ? `0${phone.slice(3, 6)} ${phone.slice(6, 9)} ${phone.slice(9)}` : phone);

const STATUS: Record<string, { label: string; color: string }> = {
    SUCCESS: { label: 'Done', get color() { return C.strong; } },
    PENDING: { label: 'Pending', get color() { return C.quiet; } },
    AWAITING_OTP: { label: 'Awaiting OTP', get color() { return C.strong; } },
    FAILED: { label: 'Failed', get color() { return C.danger; } },
};

export default function MyJambopayAccountPage() {
    const tk = useListTokens();
    const { theme } = tk;
    const router = useRouter();
    const wide = useIsWide();
    const { number } = useLocalSearchParams<{ number: string }>();
    const [data, setData] = useState<MyJambopayAccountDetails | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [awaiting, setAwaiting] = useState<AccountActivity | null>(null);

    const load = useCallback(async () => {
        if (!number) return;
        setLoading(true);
        try {
            const res: any = await walletApi.jambopayAccount(String(number));
            if (isOk(res)) {
                setData(res.data.account);
                setError(null);
            } else setError(errorOf(res, t('Could not open this account.')));
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, [number]);

    useEffect(() => {
        void load();
    }, [load]);

    const acc = data?.account;
    const title = acc ? (data?.role === 'WALLET' ? t('Your WaziPOS wallet') : acc.name || acc.description || acc.account_number) : t('JamboPay account');

    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 16, gap: 16, maxWidth: 1040, width: '100%', alignSelf: 'center', paddingBottom: 48 }}
            refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={load} />}
        >
            <View className="flex-row items-center" style={{ gap: 12 }}>
                <Pressable
                    onPress={() => (router.canGoBack() ? router.back() : router.replace((data?.role === 'WALLET' ? '/myWallet' : '/businessWallet') as any))}
                    accessibilityRole="button"
                    accessibilityLabel={t('Back')}
                    className="w-10 h-10 rounded-xl items-center justify-center"
                    style={{ backgroundColor: tk.chipBg }}
                >
                    <Ionicons name="arrow-back" size={18} color={theme.text} />
                </Pressable>
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 20 }}>{title}</Text>
                    <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                        {[acc?.account_number || number, data ? pretty(data.phone) : null, acc?.account_type].filter(Boolean).join(' · ')}
                    </Text>
                </View>
            </View>

            {error ? (
                <View accessibilityRole="alert" className="flex-row items-center rounded-2xl px-3.5 py-3" style={{ gap: 8, backgroundColor: C.a(C.danger, 0.1) }}>
                    <Ionicons name="alert-circle" size={16} color={C.danger} />
                    <Text style={{ flex: 1, color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text>
                </View>
            ) : null}
            {!data && loading ? <ActivityIndicator color={theme.primary} style={{ marginTop: 24 }} /> : null}

            {data && acc ? (
                <>
                    <BalanceCard data={data} onRefresh={load} refreshing={loading} />
                    <View style={{ flexDirection: wide ? 'row' : 'column', gap: 16, alignItems: wide ? 'flex-start' : 'stretch' }}>
                        <View style={wide ? { flex: 3, minWidth: 0, gap: 16 } : { gap: 16 }}>
                            <TopUpCard data={data} onChanged={load} />
                            {data.can_pay_out ? (
                                <PayoutCard data={data} awaiting={awaiting} setAwaiting={setAwaiting} onChanged={load} />
                            ) : (
                                <Card title={t('Pay out')} icon="arrow-up-circle-outline">
                                    <Note
                                        text={
                                            data.role === 'MANAGED'
                                                ? t('Payouts from this account are made where WaziPOS manages it: {label}.', { label: t(data.role_label || 'elsewhere') })
                                                : t('JamboPay shows this account as inactive, so it can\'t pay out.')
                                        }
                                    />
                                </Card>
                            )}
                            <ActivityCard data={data} onResume={(tx) => setAwaiting(tx)} />
                        </View>
                        <View style={wide ? { flex: 2, minWidth: 0 } : undefined}>
                            <PinCard data={data} onChanged={load} />
                        </View>
                    </View>
                </>
            ) : null}
        </ScrollView>
    );
}

/* ------------------------------------------------------------------ pieces */

/** Load the account by mobile money from any number: tap an amount, enter the PIN on the phone. */
function TopUpCard({ data, onChanged }: { data: MyJambopayAccountDetails; onChanged: () => void }) {
    const { theme, border } = useListTokens();
    const { user } = useAuth() as any;
    const [amount, setAmount] = useState('');
    const [phone, setPhone] = useState<string>(user?.phone || '');
    const [busy, setBusy] = useState(false);
    const [msg, setMsg] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
    const later = useRef<ReturnType<typeof setTimeout> | null>(null);
    useEffect(() => () => void (later.current && clearTimeout(later.current)), []);
    const n = Number(amount);
    const submit = async () => {
        setMsg(null);
        if (!n || n < 10) return setMsg({ text: t('Enter an amount of at least KES 10.'), tone: 'error' });
        setBusy(true);
        try {
            const res: any = await walletApi.accountTopUp(String(data.account.account_number), n, phone.replace(/\s+/g, ''));
            if (!isOk(res)) return setMsg({ text: errorOf(res, t('The top-up could not be started.')), tone: 'error' });
            setMsg({ text: res.data.transaction?.note || t('Check your phone and enter your mobile money PIN.'), tone: 'success' });
            setAmount('');
            later.current = setTimeout(onChanged, 25000); // the balance and activity after the PIN
        } catch (e: any) {
            setMsg({ text: e?.message || t('Could not reach the server.'), tone: 'error' });
        } finally {
            setBusy(false);
        }
    };
    return (
        <Card title={t('Top up')} icon="arrow-down-circle-outline">
            <QuickAmounts value={amount} onPick={setAmount} />
            <FormRow>
                <CustomTextField label={t('Amount (KES)')} value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="e.g. 500" />
                <CustomTextField label={t('Pay from (any M-Pesa or Airtel Money number)')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712345678" />
            </FormRow>
            {msg ? <Note text={msg.text} tone={msg.tone} /> : null}
            <View style={{ borderTopWidth: 0, borderColor: border }}>
                <SheetButton
                    label={n >= 10 ? t('Load KES {amount}', { amount: n.toLocaleString() }) : t('Load account')}
                    icon="arrow-down-circle-outline"
                    loading={busy}
                    loadingLabel={t('Sending request…')}
                    onPress={submit}
                />
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13 }}>
                {t('A prompt pops up on that phone; once the PIN is entered the money lands here in seconds.')}
            </Text>
        </Card>
    );
}

function Card({ children, title, icon, right }: { children: React.ReactNode; title?: string; icon?: any; right?: React.ReactNode }) {
    const tk = useListTokens();
    return (
        <View className="rounded-2xl p-4" style={[{ backgroundColor: tk.theme.panel, borderWidth: 1, borderColor: tk.cardBorder, gap: 12 }, tk.cardShadow]}>
            {title ? (
                <View className="flex-row items-center" style={{ gap: 8 }}>
                    {icon ? <Ionicons name={icon} size={18} color={tk.theme.primary} /> : null}
                    <Text style={{ flex: 1, color: tk.theme.text, fontFamily: tk.theme.font.bold, fontSize: 15 }}>{title}</Text>
                    {right}
                </View>
            ) : null}
            {children}
        </View>
    );
}

function Note({ text, tone = 'info' }: { text: string; tone?: 'info' | 'error' | 'success' }) {
    const { theme } = useListTokens();
    const color = tone === 'error' ? C.danger : tone === 'success' ? C.strong : C.strong;
    return (
        <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: `${color}18` }}>
            <Text style={{ color, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>{text}</Text>
        </View>
    );
}

function Pill({ text, color }: { text: string; color: string }) {
    const { theme } = useListTokens();
    return (
        <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: `${color}1f` }}>
            <Text numberOfLines={1} style={{ color, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{text}</Text>
        </View>
    );
}

function BalanceCard({ data, onRefresh, refreshing }: { data: MyJambopayAccountDetails; onRefresh: () => void; refreshing: boolean }) {
    const { theme } = useListTokens();
    const b = data.balance;
    const shown = b?.available ?? b?.current ?? data.account.current_balance;
    const book = b?.book ?? data.account.book_balance;
    return (
        <View className="rounded-2xl p-5" style={{ backgroundColor: theme.primary, gap: 8 }}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <Text style={{ flex: 1, color: '#ffffffcc', fontFamily: theme.font.semibold, fontSize: 13.5 }}>
                    {b ? t('Available balance · live') : t('Balance')}
                </Text>
                <Pressable onPress={onRefresh} disabled={refreshing} accessibilityRole="button" accessibilityLabel={t('Refresh')} className="w-9 h-9 rounded-xl items-center justify-center" style={{ backgroundColor: '#ffffff26' }}>
                    {refreshing ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="refresh" size={16} color="#fff" />}
                </Pressable>
            </View>
            <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 30 }}>{kes(shown)}</Text>
            <View className="flex-row flex-wrap items-center" style={{ gap: 8 }}>
                {book !== null && book !== undefined && book !== shown ? (
                    <Text style={{ color: '#ffffffcc', fontFamily: theme.font.medium, fontSize: 13 }}>{t('Book {amount}', { amount: kes(book) })}</Text>
                ) : null}
                <Text style={{ color: '#ffffffb3', fontFamily: theme.font.medium, fontSize: 13 }}>{t('checked {time}', { time: when(b?.checked_at || data.checked_at) })}</Text>
            </View>
            {data.balance_error ? <Text style={{ color: C.a(C.danger, 0.1), fontFamily: theme.font.medium, fontSize: 13 }}>{data.balance_error}</Text> : null}
            <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                {data.role === 'WALLET' ? <WhitePill text={t('In WaziPOS')} /> : null}
                {data.role === 'MANAGED' && data.role_label ? <WhitePill text={t(data.role_label)} /> : null}
                {data.account.is_default ? <WhitePill text={t('Default')} /> : null}
                {!data.account.is_active ? <WhitePill text={t('Inactive')} /> : null}
            </View>
        </View>
    );
}

function WhitePill({ text }: { text: string }) {
    const { theme } = useListTokens();
    return (
        <View className="rounded-full px-2.5 py-0.5" style={{ backgroundColor: '#ffffff26' }}>
            <Text numberOfLines={1} style={{ color: '#fff', fontFamily: theme.font.semibold, fontSize: 12.5 }}>{text}</Text>
        </View>
    );
}

/* ------------------------------------------------------------------ payouts */

type DestKind = 'MPESA' | 'AIRTEL' | 'BANK' | 'TILL' | 'PAYBILL' | 'WALLET' | 'SAVED';
type Bank = { id: string; title: string };

function PayoutCard({
    data,
    awaiting,
    setAwaiting,
    onChanged,
}: {
    data: MyJambopayAccountDetails;
    awaiting: AccountActivity | null;
    setAwaiting: (tx: AccountActivity | null) => void;
    onChanged: () => void;
}) {
    const { theme } = useListTokens();
    const { user } = useAuth() as any;
    const alert = useAlert();
    const [amount, setAmount] = useState('');
    const [dest, setDest] = useState<DestKind>('MPESA');
    const [number, setNumber] = useState('');
    const [paybill, setPaybill] = useState('');
    const [banks, setBanks] = useState<Bank[] | null>(null);
    const [bankQuery, setBankQuery] = useState('');
    const [bankId, setBankId] = useState('');
    const [holder, setHolder] = useState<string>(`${user?.first_name || ''} ${user?.last_name || ''}`.trim());
    const [saved, setSaved] = useState<PayoutAccount[]>([]);
    const [savedId, setSavedId] = useState('');
    const [otp, setOtp] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    /** JamboPay's exact reply to the last refused step, shown as it came. */
    const [raw, setRaw] = useState<string | null>(null);
    const fail = (res: any, fallback: string) => {
        setErr(errorOf(res, fallback));
        setRaw(jambopayRaw(res));
    };
    const poll = useRef<ReturnType<typeof setInterval> | null>(null);

    useEffect(() => {
        payoutAccountsApi
            .getMyPayoutAccounts()
            .then((res: any) => {
                if (isOk(res)) setSaved((res.data.payout_accounts ?? []).filter((a: PayoutAccount) => a.account_type !== 'WALLET'));
            })
            .catch(() => null);
    }, []);
    useEffect(() => {
        if (dest !== 'BANK' || banks) return;
        entitiesApi
            .getBanks()
            .then((res: any) => {
                const list = res?.data?.results ?? (Array.isArray(res?.data) ? res.data : []);
                setBanks((list as any[]).map((b) => ({ id: String(b.id), title: String(b.title || 'Bank') })));
            })
            .catch(() => setBanks([]));
    }, [dest, banks]);
    useEffect(() => () => void (poll.current && clearInterval(poll.current)), []);
    useEffect(() => setOtp(''), [awaiting?.id]);

    const bankMatches = (banks ?? []).filter((b) => !bankQuery.trim() || b.title.toLowerCase().includes(bankQuery.trim().toLowerCase())).slice(0, 8);

    /** Follow a sent payout for up to two minutes. */
    const follow = (tx: AccountActivity) => {
        if (poll.current) clearInterval(poll.current);
        let tries = 0;
        poll.current = setInterval(async () => {
            tries += 1;
            const res: any = await walletApi.accountRefresh(tx).catch(() => null);
            const now: AccountActivity | undefined = res?.data?.transaction;
            if ((now && now.status !== 'PENDING') || tries >= 24) {
                if (poll.current) clearInterval(poll.current);
                if (now?.status === 'SUCCESS') alert(t('Done'), t('{amount} paid out.', { amount: kes(now.amount) }), undefined, 'success');
                else if (now?.status === 'FAILED') alert(t('Not completed'), now.note || t('The payment did not go through.'));
                onChanged();
            }
        }, 5000);
    };

    const submit = async () => {
        setErr(null);
        setRaw(null);
        const amountNum = Number(amount);
        if (!amountNum || amountNum < 10) return setErr(t('Enter an amount of at least KES 10.'));
        let d: PayoutDestination;
        if (dest === 'SAVED') {
            if (!savedId) return setErr(t('Pick one of your payout accounts.'));
            d = { payout_account: savedId };
        } else if (dest === 'MPESA' || dest === 'AIRTEL') {
            d = { account_type: 'MOBILE', network: dest === 'MPESA' ? 'MPESA' : 'AIRTELMONEY', account_number: number.replace(/\s+/g, '') || undefined };
        } else if (dest === 'BANK') {
            if (!bankId) return setErr(t('Pick the bank.'));
            if (!number.trim()) return setErr(t('Enter the bank account number.'));
            if (!holder.trim()) return setErr(t("Enter the account holder's name."));
            d = { account_type: 'BANK', account_entity: bankId, account_number: number.trim(), account_name: holder.trim() };
        } else if (dest === 'TILL') d = { account_type: 'TILL', account_number: number.trim() };
        else if (dest === 'WALLET') d = { account_type: 'WALLET', account_number: number.trim() };
        else d = { account_type: 'PAYBILL', business_number: paybill.trim(), account_number: number.trim() };
        setBusy(true);
        try {
            const res: any = await walletApi.accountPayout(data.account.account_number, amountNum, d);
            if (!isOk(res)) return fail(res, t('The payout could not be started.'));
            setAwaiting(res.data.transaction);
        } catch (e: any) {
            setErr(e?.message || t('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };

    const authorize = async () => {
        if (!awaiting) return;
        setErr(null);
        setRaw(null);
        setBusy(true);
        try {
            const res: any = await walletApi.accountAuthorize(awaiting, otp.trim());
            if (!isOk(res)) return fail(res, t('The payout was not authorised.'));
            setAwaiting(null);
            setAmount('');
            setNumber('');
            follow(res.data.transaction);
            onChanged();
        } catch (e: any) {
            setErr(e?.message || t('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };

    const resend = async () => {
        if (!awaiting) return;
        setErr(null);
        setRaw(null);
        setBusy(true);
        try {
            const res: any = await walletApi.accountResendOtp(awaiting);
            if (!isOk(res)) return fail(res, t('A new OTP could not be sent.'));
            setAwaiting(res.data.transaction);
            alert(t('OTP sent'), t('Check your phone for the new OTP.'), undefined, 'success');
        } finally {
            setBusy(false);
        }
    };

    const cancel = async () => {
        if (!awaiting) return;
        await walletApi.accountCancel(awaiting).catch(() => null);
        setAwaiting(null);
        onChanged();
    };

    if (awaiting) {
        return (
            <Card title={t('Authorise the payout')} icon="lock-closed-outline">
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 19 }}>
                    {t('{amount} to {value}. Enter the OTP JamboPay sent by SMS to {phone} to send it.', {
                        amount: kes(awaiting.amount),
                        value: awaiting.counterparty || awaiting.destination_number || '—',
                        phone: pretty(data.phone),
                    })}
                </Text>
                <CustomTextField label="OTP" value={otp} onChangeText={setOtp} keyboardType="number-pad" maxLength={8} />
                {err ? <Note text={err} tone="error" /> : null}
                {raw ? <RawReply text={raw} /> : null}
                <FormRow>
                    <SheetButton label={t('Cancel')} variant="secondary" onPress={cancel} grow />
                    <SheetButton label={t('New OTP')} variant="secondary" onPress={resend} grow />
                    <SheetButton label={t('Send')} icon="send-outline" loading={busy} loadingLabel={t('Sending…')} onPress={authorize} disabled={!otp.trim()} grow />
                </FormRow>
            </Card>
        );
    }

    return (
        <Card title={t('Pay out')} icon="arrow-up-circle-outline">
            <CustomTextField label={t('Amount (KES)')} value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="e.g. 500" />
            <ChoiceChips<DestKind>
                label={t('Pay to')}
                options={[
                    { value: 'MPESA', label: 'M-Pesa', icon: 'phone-portrait-outline' },
                    { value: 'AIRTEL', label: t('Airtel Money'), icon: 'phone-portrait-outline' },
                    { value: 'BANK', label: t('Bank'), icon: 'business-outline' },
                    { value: 'TILL', label: t('Till'), icon: 'storefront-outline' },
                    { value: 'PAYBILL', label: t('Paybill'), icon: 'receipt-outline' },
                    { value: 'WALLET', label: t('JamboPay wallet'), icon: 'wallet-outline' },
                    ...(saved.length ? [{ value: 'SAVED' as DestKind, label: t('My payout accounts'), icon: 'bookmark-outline' as any }] : []),
                ]}
                value={dest}
                onChange={(v) => {
                    setDest(v);
                    setErr(null);
                }}
            />
            {dest === 'SAVED' ? (
                <ChoiceChips<string> options={saved.map((a) => ({ value: a.id, label: `${a.account_name} · ${destinationOf(a)}` }))} value={savedId} onChange={setSavedId} />
            ) : (
                <>
                    {dest === 'PAYBILL' ? <CustomTextField label={t('Paybill number')} value={paybill} onChangeText={setPaybill} keyboardType="number-pad" placeholder="e.g. 247247" /> : null}
                    {dest === 'BANK' ? (
                        <>
                            <CustomTextField label={t('Bank')} value={bankQuery} onChangeText={setBankQuery} placeholder={t('Search banks, e.g. Co-operative')} />
                            {banks === null ? (
                                <ActivityIndicator color={theme.primary} />
                            ) : banks.length === 0 ? (
                                <Note text={t("The bank list couldn't be loaded. Try again shortly.")} tone="error" />
                            ) : (
                                <ChoiceChips<string>
                                    options={bankMatches.map((b) => ({ value: b.id, label: b.title }))}
                                    value={bankId}
                                    onChange={(id) => {
                                        setBankId(id);
                                        setBankQuery(banks.find((b) => b.id === id)?.title ?? '');
                                    }}
                                />
                            )}
                            <CustomTextField label={t("Account holder's name")} value={holder} onChangeText={setHolder} placeholder={t('As registered at the bank')} />
                        </>
                    ) : null}
                    <CustomTextField
                        label={
                            dest === 'MPESA'
                                ? t('M-Pesa number')
                                : dest === 'AIRTEL'
                                  ? t('Airtel Money number')
                                  : dest === 'BANK'
                                    ? t('Bank account number')
                                    : dest === 'TILL'
                                      ? t('Till number')
                                      : dest === 'WALLET'
                                        ? t('JamboPay wallet account number')
                                        : t('Account number')
                        }
                        value={number}
                        onChangeText={setNumber}
                        keyboardType={dest === 'PAYBILL' || dest === 'BANK' ? 'default' : 'phone-pad'}
                        placeholder={dest === 'MPESA' || dest === 'AIRTEL' ? t('Leave blank for your own ({value})', { value: user?.phone || t('your phone') }) : undefined}
                    />
                </>
            )}
            {err ? <Note text={err} tone="error" /> : null}
            {raw ? <RawReply text={raw} /> : null}
            <SheetButton label={t('Continue')} icon="arrow-forward" loading={busy} loadingLabel={t('Preparing…')} onPress={submit} />
            <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13 }}>
                {t('JamboPay will SMS an OTP to {phone}; it releases the payout.', { phone: pretty(data.phone) })}
            </Text>
        </Card>
    );
}

/** JamboPay's reply exactly as it came, so the person (or support) can see what JamboPay said. */
function RawReply({ text }: { text: string }) {
    const tk = useListTokens();
    const { theme } = tk;
    return (
        <View className="rounded-xl p-3" style={{ gap: 4, backgroundColor: tk.chipBg, borderWidth: 1, borderColor: tk.cardBorder }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 13 }}>{t("JamboPay's reply")}</Text>
            <Text selectable style={{ color: theme.text, fontFamily: Platform.OS === 'web' ? 'monospace' : undefined, fontSize: 13, lineHeight: 16 }}>
                {text}
            </Text>
        </View>
    );
}

/* ------------------------------------------------------------------ PIN */

function PinCard({ data, onChanged }: { data: MyJambopayAccountDetails; onChanged: () => void }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [mode, setMode] = useState<'Set' | 'Change' | null>(null);
    const [current, setCurrent] = useState('');
    const [pin, setPin] = useState('');
    const [confirm, setConfirm] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [hasPin, setHasPin] = useState<boolean | null>(data.has_pin);

    useEffect(() => setHasPin(data.has_pin), [data.has_pin]);

    const reset = () => {
        setMode(null);
        setCurrent('');
        setPin('');
        setConfirm('');
        setErr(null);
    };

    const save = async () => {
        setErr(null);
        if (!/^\d{4,6}$/.test(pin)) return setErr(t('Enter a PIN of 4 to 6 digits.'));
        if (pin !== confirm) return setErr(t("The PINs don't match."));
        if (mode === 'Change' && !current) return setErr(t('Enter your current PIN.'));
        setBusy(true);
        try {
            const res: any = await walletApi.accountPin(data.account.account_number, mode!, pin, mode === 'Change' ? current : undefined);
            if (!isOk(res)) return setErr(errorOf(res, t('The PIN was not saved.')));
            setHasPin(true);
            reset();
            alert(t('Done'), mode === 'Set' ? t('Your PIN is set.') : t('Your PIN is changed.'), undefined, 'success');
            onChanged();
        } catch (e: any) {
            setErr(e?.message || t('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <Card title={t('Wallet PIN')} icon="keypad-outline">
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <Ionicons
                    name={hasPin ? 'checkmark-circle' : hasPin === false ? 'alert-circle' : 'help-circle'}
                    size={18}
                    color={hasPin ? C.strong : hasPin === false ? C.quiet : theme.textDark}
                />
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>
                    {hasPin ? t('A PIN is set') : hasPin === false ? t('No PIN set yet') : t("JamboPay didn't say whether a PIN is set")}
                </Text>
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13, lineHeight: 17 }}>
                {t('One PIN covers every JamboPay account on {phone}. You use it at JamboPay; WaziPOS never stores it.', { phone: pretty(data.phone) })}
            </Text>
            {mode ? (
                <>
                    {mode === 'Change' ? (
                        <CustomTextField label={t('Current PIN')} value={current} onChangeText={(v) => setCurrent(v.replace(/\D/g, ''))} keyboardType="number-pad" secureTextEntry maxLength={6} />
                    ) : null}
                    <CustomTextField label={t('New PIN')} value={pin} onChangeText={(v) => setPin(v.replace(/\D/g, ''))} keyboardType="number-pad" secureTextEntry maxLength={6} />
                    <CustomTextField label={t('Confirm new PIN')} value={confirm} onChangeText={(v) => setConfirm(v.replace(/\D/g, ''))} keyboardType="number-pad" secureTextEntry maxLength={6} />
                    {err ? <Note text={err} tone="error" /> : null}
                    <FormRow>
                        <SheetButton label={t('Cancel')} variant="secondary" onPress={reset} grow />
                        <SheetButton label={mode === 'Set' ? t('Set PIN') : t('Change PIN')} icon="checkmark" loading={busy} onPress={save} grow />
                    </FormRow>
                </>
            ) : (
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    {hasPin !== true ? <SheetButton label={t('Set PIN')} icon="add" onPress={() => setMode('Set')} /> : null}
                    {hasPin !== false ? <SheetButton label={t('Change PIN')} icon="create-outline" variant="secondary" onPress={() => setMode('Change')} /> : null}
                </View>
            )}
        </Card>
    );
}

/* ------------------------------------------------------------------ activity */

type Dir = 'ALL' | 'IN' | 'OUT';

function ActivityCard({ data, onResume }: { data: MyJambopayAccountDetails; onResume: (tx: AccountActivity) => void }) {
    const tk = useListTokens();
    const { theme } = tk;
    const [dir, setDir] = useState<Dir>('ALL');
    const rows = data.activity.filter((a) => dir === 'ALL' || a.direction === dir);
    const ins = data.activity.filter((a) => a.direction === 'IN').length;

    return (
        <Card title={t('Recent activity')} icon="time-outline">
            <FilterChips<Dir>
                options={[
                    { key: 'ALL', label: 'All', count: data.activity.length },
                    { key: 'IN', label: 'Pay-ins', count: ins },
                    { key: 'OUT', label: 'Payouts', count: data.activity.length - ins },
                ]}
                value={dir}
                onChange={setDir}
            />
            {data.activity_unread?.length ? <Note text={t('Some history could not be read just now. Pull to refresh later.')} tone="error" /> : null}
            {rows.length === 0 ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{t('Nothing recorded for this account yet.')}</Text>
            ) : null}
            {rows.map((a, i) => {
                const s = STATUS[a.status] ?? { label: a.status, color: theme.textDark };
                const incoming = a.direction === 'IN';
                const resumable = a.status === 'AWAITING_OTP' && (a.source === 'ACCOUNT' || a.source === 'WALLET') && data.can_pay_out;
                return (
                    <View key={`${a.source}-${a.id}`} className="flex-row items-center" style={{ gap: 12, paddingTop: i ? 10 : 0, borderTopWidth: i ? 1 : 0, borderColor: tk.divider }}>
                        <View className="w-9 h-9 rounded-xl items-center justify-center" style={{ backgroundColor: incoming ? C.a(C.strong, 0.1) : C.a(C.strong, 0.1) }}>
                            <Ionicons name={incoming ? 'arrow-down' : 'arrow-up'} size={16} color={incoming ? C.strong : C.strong} />
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>
                                {[t(a.kind), a.counterparty].filter(Boolean).join(' · ')}
                            </Text>
                            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13 }}>
                                {[when(a.created), a.note].filter(Boolean).join(' · ')}
                            </Text>
                        </View>
                        <View style={{ alignItems: 'flex-end', gap: 3 }}>
                            <Text style={{ color: incoming ? C.strong : theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                                {a.amount === null ? '—' : `${incoming ? '+' : '−'}${kes(a.amount)}`}
                            </Text>
                            {resumable ? (
                                <Pressable onPress={() => onResume(a)} accessibilityRole="button" className="web:hover:opacity-80">
                                    <Pill text={t('Enter OTP')} color={C.strong} />
                                </Pressable>
                            ) : (
                                <Pill text={t(s.label)} color={s.color} />
                            )}
                        </View>
                    </View>
                );
            })}
            <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13 }}>
                {t('Shows what went through WaziPOS. JamboPay doesn\'t share a full statement.')}
            </Text>
        </Card>
    );
}
