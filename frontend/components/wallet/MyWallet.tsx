// components/wallet/MyWallet.tsx
//
// Shopping -> My Wallet: the person's own WaziPOS wallet at JamboPay
// (api/walletApi.ts, backend payments/utils/user_wallets.py). Open to everyone,
// with or without a business, and separate from any entity's payout accounts.
//   - not open yet: the ID, date of birth and gender JamboPay needs, then Open
//   - open: balance, Load funds (STK push), Pay out (to a mobile number, till,
//     paybill or one of their payout accounts; the OTP JamboPay SMSes them releases it),
//     "Use as my payout account", and the history.

import payoutAccountsApi, { type PayoutAccount } from '@/api/payoutAccountsApi';
import walletApi, { errorOf, isOk, needsReopen, type MyWallet as MyWalletData, type PayoutDestination, type WalletTransaction } from '@/api/walletApi';
import { destinationOf } from '@/components/admin/payoutAccounts/payoutAccountsConfig';
import { useAlert } from '@/components/common/AlertProvider';
import IdentityVerify from '@/components/identity/IdentityVerify';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { ChoiceChips, FormRow, SheetButton, useListTokens } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import entitiesApi from '@/api/entitiesApi';
import { Formik } from 'formik';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import * as Yup from 'yup';
import { acceptedIdOptions } from '@/utils/idPolicy';
import { PhoneChooser } from '@/components/account/PhoneNumbers';
import type { MyPhones } from '@/api/verifyApi';
import { t as tt } from '@/utils/i18n';
import { useIsWide } from '@/components/common/listScreen';
import { Activity, InOutChart, MonthCompare, SourceBreakdown, Upcoming, WaitingStrip, useWalletSummary } from './WalletOverview';
import PayoutReminderCard from './PayoutReminderCard';
import MyJambopayAccountsCard from './MyJambopayAccountsCard';

const money = (v: string | number | null | undefined) =>
    v === null || v === undefined || v === '' ? '—' : `KES ${Number(v).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`;

export default function MyWallet() {
    const t = useListTokens();
    const { theme } = t;
    // /myWallet?mode=payout opens straight on "Pay out".
    const { mode: startMode } = useLocalSearchParams<{ mode?: string }>();
    const [data, setData] = useState<MyWalletData | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const wide = useIsWide();
    const overview = useWalletSummary();
    const [reloadKey, setReloadKey] = useState(0);

    const load = useCallback(async () => {
        setLoading(true);
        setReloadKey((k) => k + 1);
        try {
            const res: any = await walletApi.get();
            if (isOk(res)) {
                setData(res.data.wallet);
                setError(null);
                if (res.data.wallet?.wallet?.status === 'ACTIVE') void overview.load();
            } else setError(errorOf(res, tt("Could not load your wallet.")));
        } catch (e: any) {
            setError(e?.message || tt('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, [overview.load]);

    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    const reopen = data?.wallet?.status === 'REOPEN';
    // A wallet flagged for reopening still works: payouts are tried, reopening is optional.
    const active = data?.wallet?.status === 'ACTIVE' || reopen;

    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 16, gap: 16, maxWidth: 1040, width: '100%', alignSelf: 'center', paddingBottom: 48 }}
            refreshControl={<RefreshControl refreshing={loading && !!data} onRefresh={load} />}
        >
            <View style={{ gap: 4 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{tt('My Wallet')}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                    {tt('Your own WaziPOS wallet, held at JamboPay. Load money by M-Pesa or Airtel Money, and pay it out whenever you like.')}
                </Text>
            </View>

            {error ? <Banner text={error} tone="error" /> : null}
            {!data && loading ? <ActivityIndicator color={theme.primary} style={{ marginTop: 24 }} /> : null}

            {data && !active && data.identity_required && data.wallet?.status !== 'SUSPENDED' ? (
                // Signed up with Google / Facebook: phone + national ID (IPRS) first.
                <Card title={tt('Open your wallet')} icon="wallet-outline">
                    <IdentityVerify purpose="to open a wallet in your name" continueLabel={tt('Continue to my wallet')} onVerified={() => void load()} />
                </Card>
            ) : data && !active ? (
                <OpenWallet data={data} onOpened={setData} />
            ) : null}
            {data && active ? (
                <>
                    <BalanceCard data={data} onRefresh={load} refreshing={loading} />
                    {/* Top-up first: a tap on an amount, then the M-Pesa / Airtel PIN on the phone. */}
                    <MoveMoney data={data} onChanged={load} initialMode={startMode === 'payout' ? 'PAYOUT' : startMode === 'ask' ? 'ASK' : 'TOPUP'} />
                    {reopen ? <ReopenWallet data={data} onDone={setData} /> : null}
                    <PayoutReminderCard scope="PERSONAL" />
                    {overview.summary ? <WaitingStrip summary={overview.summary} /> : null}
                    {overview.error ? <Banner text={overview.error} tone="error" /> : null}
                    {overview.summary ? (
                        <>
                            <Upcoming summary={overview.summary} />
                            <View style={{ flexDirection: wide ? 'row' : 'column', gap: 16, alignItems: wide ? 'stretch' : undefined }}>
                                <View style={wide ? { flex: 1, minWidth: 0 } : undefined}>
                                    <MonthCompare summary={overview.summary} />
                                </View>
                                <View style={wide ? { flex: 1, minWidth: 0 } : undefined}>
                                    <InOutChart summary={overview.summary} />
                                </View>
                            </View>
                            <SourceBreakdown summary={overview.summary} />
                        </>
                    ) : overview.loading ? (
                        <ActivityIndicator color={theme.primary} />
                    ) : null}
                    <Activity summary={overview.summary} reloadKey={reloadKey} onChanged={load} />
                </>
            ) : null}
            {data ? <PayoutAccountsLink count={data.payout_accounts} /> : null}
            {/* Vehicle tills held in their own name. Businesses' accounts are on Business wallet. */}
            <MyJambopayAccountsCard
                scope="personal"
                render={(body) => (
                    <Card title={tt('My vehicle accounts')} icon="bus-outline">
                        {body}
                    </Card>
                )}
            />
        </ScrollView>
    );
}

/** Where WaziPOS pays what it owes the person (delivery earnings and the like): their own accounts, not a business's. */
function PayoutAccountsLink({ count }: { count?: number }) {
    const t = useListTokens();
    const router = useRouter();
    return (
        <Pressable
            onPress={() => router.push('/myPayoutAccounts' as any)}
            accessibilityRole="button"
            className="flex-row items-center rounded-2xl p-4"
            style={[{ gap: 12, backgroundColor: t.theme.panel, borderWidth: 1, borderColor: t.cardBorder }, t.cardShadow]}
        >
            <Ionicons name="card-outline" size={20} color={t.theme.primary} />
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={{ color: t.theme.text, fontFamily: t.theme.font.bold, fontSize: 14 }}>{tt('My payout accounts')}</Text>
                <Text style={{ color: t.theme.textDark, fontFamily: t.theme.font.medium, fontSize: 12 }}>
                    {count ? tt('{count} saved. Where your own earnings are paid.', { count }) : tt('Where your own earnings are paid.')}
                </Text>
            </View>
            <Ionicons name="chevron-forward" size={16} color={t.theme.textDark} />
        </Pressable>
    );
}

function ReopenWallet({ data, onDone }: { data: MyWalletData; onDone: (d: MyWalletData) => void }) {
    const { theme } = useListTokens();
    const [err, setErr] = useState<string | null>(null);
    const r = data.reopen;
    // A new JamboPay account needs full KYC: ask here for what sign-up left out.
    const missing = (data.missing || []).filter((m) => ['identifier_type', 'identifier_number', 'date_of_birth', 'gender'].includes(m));
    return (
        <Card title={tt('Reopen your wallet (optional)')} icon="refresh-circle-outline">
            <Banner text={r?.message || tt('You can still pay out. If JamboPay keeps refusing, reopen your wallet to get a new one you fully control.')} tone="info" />
            {r?.old_account ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>
                    {tt('If you reopen, money left in {old_account} stays there until WaziPOS support asks JamboPay to move it; new payments go to your new wallet.', { old_account: r.old_account })}
                </Text>
            ) : null}
            <Formik
                initialValues={{ identifier_type: '' as '' | 'NationalId' | 'Passport', identifier_number: '', date_of_birth: '', gender: '' }}
                validationSchema={openSchema(missing)}
                onSubmit={async (v) => {
                    setErr(null);
                    try {
                        const details = Object.fromEntries(Object.entries(v).filter(([, x]) => !!x)) as Record<string, string>;
                        const res: any = await walletApi.reopen(details);
                        if (isOk(res)) onDone(res.data.wallet);
                        else setErr(errorOf(res, tt('The wallet could not be reopened.')));
                    } catch (e: any) {
                        setErr(e?.message || tt('Could not reach the server.'));
                    }
                }}
            >
                {(f) => (
                    <View style={{ gap: 12 }}>
                        {missing.length ? (
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.semibold, fontSize: 12.5, lineHeight: 18 }}>
                                {tt('JamboPay needs these details to open your new wallet:')}
                            </Text>
                        ) : null}
                        {missing.includes('identifier_type') ? (
                            <ChoiceChips<'' | 'NationalId' | 'Passport'>
                                label={tt('Identity document')}
                                required
                                options={acceptedIdOptions<{ value: '' | 'NationalId' | 'Passport'; label: string; icon: any }>([
                                    { value: 'NationalId', label: tt('National ID'), icon: 'id-card-outline' },
                                    { value: 'Passport', label: tt('Passport'), icon: 'airplane-outline' },
                                ])}
                                value={f.values.identifier_type}
                                onChange={(x) => f.setFieldValue('identifier_type', x)}
                                error={f.submitCount ? (f.errors.identifier_type as string | undefined) : undefined}
                            />
                        ) : null}
                        {missing.includes('identifier_number') || missing.includes('date_of_birth') ? (
                            <FormRow>
                                {missing.includes('identifier_number') ? (
                                    <CustomTextField name="identifier_number" label={f.values.identifier_type === 'Passport' ? tt('Passport number') : tt('ID number')} required autoCapitalize="characters" />
                                ) : null}
                                {missing.includes('date_of_birth') ? <DateField name="date_of_birth" label={tt('Date of birth')} /> : null}
                            </FormRow>
                        ) : null}
                        {missing.includes('gender') ? (
                            <ChoiceChips<string>
                                label={tt('Gender')}
                                required
                                options={[
                                    { value: 'Female', label: tt('Female') },
                                    { value: 'Male', label: tt('Male') },
                                ]}
                                value={f.values.gender}
                                onChange={(g) => f.setFieldValue('gender', g)}
                                error={f.submitCount ? (f.errors.gender as string | undefined) : undefined}
                            />
                        ) : null}
                        {err ? <Banner text={err} tone="error" /> : null}
                        <Pressable
                            disabled={f.isSubmitting}
                            onPress={() => f.handleSubmit()}
                            style={{ alignSelf: 'flex-start', paddingHorizontal: 16, height: 40, borderRadius: 10, justifyContent: 'center', borderWidth: 1, borderColor: theme.primary, opacity: f.isSubmitting ? 0.6 : 1 }}
                        >
                            {f.isSubmitting ? <ActivityIndicator color={theme.primary} /> : <Text style={{ color: theme.primary, fontFamily: theme.font.semibold }}>{tt('Reopen wallet')}</Text>}
                        </Pressable>
                    </View>
                )}
            </Formik>
        </Card>
    );
}

function Card({ children, title, icon }: { children: React.ReactNode; title?: string; icon?: any }) {
    const t = useListTokens();
    return (
        <View className="rounded-2xl p-4" style={[{ backgroundColor: t.theme.panel, borderWidth: 1, borderColor: t.cardBorder, gap: 12 }, t.cardShadow]}>
            {title ? (
                <View className="flex-row items-center" style={{ gap: 8 }}>
                    {icon ? <Ionicons name={icon} size={18} color={t.theme.primary} /> : null}
                    <Text style={{ color: t.theme.text, fontFamily: t.theme.font.bold, fontSize: 15 }}>{title}</Text>
                </View>
            ) : null}
            {children}
        </View>
    );
}

function Banner({ text, tone }: { text: string; tone: 'error' | 'info' | 'success' }) {
    const { theme } = useListTokens();
    const color = tone === 'error' ? '#f43f5e' : tone === 'success' ? '#10b981' : '#0ea5e9';
    return (
        <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: `${color}18` }}>
            <Text style={{ color, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>{text}</Text>
        </View>
    );
}

/* ------------------------------------------------------------------ open */

const openSchema = (missing: string[]) =>
    Yup.object({
        identifier_type: missing.includes('identifier_type') ? Yup.string().oneOf(['NationalId', 'Passport']).required(tt("Pick the document")) : Yup.string().optional(),
        identifier_number: missing.includes('identifier_number') ? Yup.string().trim().required('Enter the document number') : Yup.string().optional(),
        date_of_birth: missing.includes('date_of_birth') ? Yup.string().required(tt("Enter your date of birth")) : Yup.string().optional(),
        gender: missing.includes('gender') ? Yup.string().required(tt("Pick your gender")) : Yup.string().optional(),
    });

function OpenWallet({ data, onOpened }: { data: MyWalletData; onOpened: (d: MyWalletData) => void }) {
    const { theme } = useListTokens();
    const router = useRouter();
    const alert = useAlert();
    const [err, setErr] = useState<string | null>(null);
    const missing = data.missing.filter((m) => ['identifier_type', 'identifier_number', 'date_of_birth', 'gender'].includes(m));
    // The phone is picked below (account phone or a confirmed additional number).
    const otherMissing = data.missing.filter((m) => !missing.includes(m) && m !== 'phone');
    const [phones, setPhones] = useState<MyPhones | null>(data.phones ?? null);
    const firstConfirmed = phones ? [phones.primary, ...phones.extra].find((p) => p.verified)?.id ?? '' : 'primary';
    const [walletPhone, setWalletPhone] = useState<string>(firstConfirmed);
    useEffect(() => {
        if (!walletPhone && firstConfirmed) setWalletPhone(firstConfirmed);
    }, [firstConfirmed, walletPhone]);
    const picked = phones ? [phones.primary, ...phones.extra].find((p) => p.id === walletPhone && p.verified) : null;

    return (
        <Card title={data.wallet?.status === 'FAILED' ? tt('Finish opening your wallet') : tt('Open your wallet')} icon="wallet-outline">
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 19 }}>
                {tt('Free to open, and optional. JamboPay, a licensed payment provider, holds the money in your name. You don\'t need a business to have one.')}
            </Text>
            {data.wallet?.note ? <Banner text={tt('Last try: {note}', { note: data.wallet.note })} tone="error" /> : null}
            {data.wallet?.status === 'SUSPENDED' ? <Banner text={tt('Your wallet was suspended. Contact WaziPOS support.')} tone="error" /> : null}
            {!phones && !data.phone_verified ? (
                <View style={{ gap: 8 }}>
                    <Banner text={tt('Confirm your phone number first: the wallet is opened on it.')} tone="info" />
                    <SheetButton label={tt('Confirm my phone')} icon="call-outline" variant="secondary" onPress={() => router.push('/(tabs)/profile' as any)} />
                </View>
            ) : otherMissing.length ? (
                <Banner text={tt('Add your {replace} on your profile first.', { replace: otherMissing.join(', ').replace(/_/g, ' ') })} tone="info" />
            ) : (
                <Formik
                    initialValues={{ identifier_type: '' as '' | 'NationalId' | 'Passport', identifier_number: '', date_of_birth: '', gender: '' }}
                    // Optional here: if the number already has a JamboPay profile the wallet opens
                    // on it without them; the server asks for them only if JamboPay refuses.
                    validationSchema={openSchema([])}
                    onSubmit={async (v) => {
                        setErr(null);
                        if (phones && !picked) {
                            setErr(tt('Pick a confirmed phone number for your wallet.'));
                            return;
                        }
                        try {
                            const res: any = await walletApi.open({ ...v, ...(phones ? { wallet_phone: walletPhone } : {}) });
                            if (isOk(res)) {
                                onOpened(res.data.wallet);
                                alert(tt('Wallet open'), tt('Your WaziPOS wallet is ready. Load it any time.'), undefined, 'success');
                            } else setErr(errorOf(res, tt("Your wallet could not be opened.")));
                        } catch (e: any) {
                            setErr(e?.message || tt('Could not reach the server.'));
                        }
                    }}
                >
                    {(f) => (
                        <View style={{ gap: 12 }}>
                            {phones ? (
                                <View style={{ gap: 6 }}>
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 11, letterSpacing: 0.6 }}>{tt('WALLET PHONE NUMBER *')}</Text>
                                    <PhoneChooser
                                        phones={phones}
                                        onPhonesChanged={setPhones}
                                        value={walletPhone}
                                        onChange={setWalletPhone}
                                        hint={tt('Your wallet is opened on this number: JamboPay texts its one-time codes (OTPs) here. To use a different number, add it as an additional number first.')}
                                    />
                                </View>
                            ) : null}
                            {missing.length ? (
                                <Text style={{ color: theme.textMuted, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>
                                    {tt('Already have a JamboPay account on this number? Leave these blank and we open the wallet on it. Otherwise JamboPay needs them.')}
                                </Text>
                            ) : null}
                            {missing.includes('identifier_type') ? (
                                <ChoiceChips<'' | 'NationalId' | 'Passport'>
                                    label={tt('Identity document')}
                                    options={acceptedIdOptions<{ value: '' | 'NationalId' | 'Passport'; label: string; icon: any }>([
                                        { value: 'NationalId', label: tt('National ID'), icon: 'id-card-outline' },
                                        { value: 'Passport', label: tt('Passport'), icon: 'airplane-outline' },
                                    ])}
                                    value={f.values.identifier_type}
                                    onChange={(x) => f.setFieldValue('identifier_type', x)}
                                    error={f.submitCount ? (f.errors.identifier_type as string | undefined) : undefined}
                                />
                            ) : null}
                            <FormRow>
                                {missing.includes('identifier_number') ? (
                                    <CustomTextField name="identifier_number" label={f.values.identifier_type === 'Passport' ? tt('Passport number') : tt('ID number')} autoCapitalize="characters" />
                                ) : null}
                                {missing.includes('date_of_birth') ? <DateField name="date_of_birth" label={tt('Date of birth')} /> : null}
                            </FormRow>
                            {missing.includes('gender') ? (
                                <ChoiceChips<string>
                                    label={tt('Gender')}
                                    options={[
                                        { value: 'Female', label: tt('Female') },
                                        { value: 'Male', label: tt('Male') },
                                    ]}
                                    value={f.values.gender}
                                    onChange={(g) => f.setFieldValue('gender', g)}
                                    error={f.submitCount ? (f.errors.gender as string | undefined) : undefined}
                                />
                            ) : null}
                            {err ? <Banner text={err} tone="error" /> : null}
                            <SheetButton label={tt('Open my wallet')} icon="wallet-outline" loading={f.isSubmitting} loadingLabel={tt('Opening…')} onPress={() => f.handleSubmit()} />
                        </View>
                    )}
                </Formik>
            )}
        </Card>
    );
}

/* ------------------------------------------------------------------ balance */

function BalanceCard({ data, onRefresh, refreshing }: { data: MyWalletData; onRefresh: () => void; refreshing: boolean }) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [busy, setBusy] = useState(false);

    const useAsPayout = async () => {
        setBusy(true);
        try {
            const res: any = await payoutAccountsApi.saveMyPayoutAccount({ account_type: 'WALLET', is_active: true } as any);
            if (isOk(res)) {
                alert(tt('Payout account set'), tt('Money WaziPOS owes you (e.g. delivery earnings) will now be paid into this wallet.'), undefined, 'success');
                onRefresh();
            } else alert(tt('Not saved'), errorOf(res, tt("Could not set the wallet as your payout account.")));
        } finally {
            setBusy(false);
        }
    };

    return (
        <View className="rounded-2xl p-5" style={{ backgroundColor: theme.primary, gap: 10 }}>
            <View className="flex-row items-center justify-between gap-3">
                <Text style={{ flexShrink: 1, color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 12.5 }}>{tt('Available balance')}</Text>
                <Pressable onPress={onRefresh} hitSlop={8} disabled={refreshing}>
                    {refreshing ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name="refresh" size={18} color="#fff" />}
                </Pressable>
            </View>
            <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 30 }}>{data.balance === null ? tt('Unavailable') : money(data.balance)}</Text>
            <Text style={{ color: 'rgba(255,255,255,0.85)', fontFamily: theme.font.medium, fontSize: 12 }}>{tt('Wallet {account_number}', { account_number: data.wallet?.account_number })}{data.wallet?.phone ? tt(' · on {phone}', { phone: data.wallet.phone }) : ''}</Text>
            {data.uses_as_payout_account ? (
                <View className="flex-row items-center" style={{ gap: 6 }}>
                    <Ionicons name="checkmark-circle" size={15} color="#fff" />
                    <Text style={{ color: '#fff', fontFamily: theme.font.medium, fontSize: 12 }}>{tt('Your payout account: what WaziPOS owes you lands here')}</Text>
                </View>
            ) : (
                <Pressable onPress={useAsPayout} disabled={busy} className="self-start rounded-lg px-3 py-2" style={{ backgroundColor: 'rgba(255,255,255,0.18)' }}>
                    <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 12 }}>{busy ? tt('Saving…') : tt('Use as my payout account')}</Text>
                </Pressable>
            )}
        </View>
    );
}

/* ------------------------------------------------------------------ load / pay out */

const QUICK_TOPUPS = [100, 200, 500, 1000, 2000, 5000];

/** One-tap top-up amounts. */
export function QuickAmounts({ value, onPick, amounts = QUICK_TOPUPS }: { value: string; onPick: (v: string) => void; amounts?: number[] }) {
    const { theme, border } = useListTokens();
    return (
        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
            {amounts.map((v) => {
                const on = value === String(v);
                return (
                    <Pressable
                        key={v}
                        onPress={() => onPick(String(v))}
                        accessibilityRole="button"
                        accessibilityLabel={tt('Load KES {amount}', { amount: v.toLocaleString() })}
                        style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, borderWidth: 1.5, borderColor: on ? '#10b981' : border, backgroundColor: on ? '#10b9811f' : 'transparent' }}
                    >
                        <Text style={{ color: on ? '#059669' : theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{`KES ${v.toLocaleString()}`}</Text>
                    </Pressable>
                );
            })}
        </View>
    );
}

type DestKind = 'MPESA' | 'AIRTEL' | 'BANK' | 'TILL' | 'PAYBILL' | 'WALLET' | 'SAVED';

interface Bank {
    id: string;
    title: string;
    bank_code?: string | null;
}

type Mode = 'TOPUP' | 'ASK' | 'PAYOUT';

function MoveMoney({ data, onChanged, initialMode = 'TOPUP' }: { data: MyWalletData; onChanged: () => void; initialMode?: Mode }) {
    const { theme } = useListTokens();
    const { user } = useAuth() as any;
    const alert = useAlert();
    const [mode, setMode] = useState<Mode>(initialMode);
    // "Get paid": who is asked, and what for.
    const [payer, setPayer] = useState('');
    const [reason, setReason] = useState('');
    const [amount, setAmount] = useState('');
    const [phone, setPhone] = useState<string>(user?.phone || '');
    const [dest, setDest] = useState<DestKind>('MPESA');
    const [number, setNumber] = useState('');
    const [paybill, setPaybill] = useState('');
    // Bank payouts: the bank is picked from WaziPOS's list (the server reads its bank code).
    const [banks, setBanks] = useState<Bank[] | null>(null);
    const [bankQuery, setBankQuery] = useState('');
    const [bankId, setBankId] = useState('');
    const [holder, setHolder] = useState<string>(`${user?.first_name || ''} ${user?.last_name || ''}`.trim());
    useEffect(() => {
        if (dest !== 'BANK' || banks) return;
        entitiesApi
            .getBanks()
            .then((res: any) => {
                const list = res?.data?.results ?? (Array.isArray(res?.data) ? res.data : []);
                setBanks((list as any[]).map((b) => ({ id: String(b.id), title: String(b.title || 'Bank'), bank_code: b.bank_code ?? null })));
            })
            .catch(() => setBanks([]));
    }, [dest, banks]);
    const bankMatches = (banks ?? [])
        .filter((b) => !bankQuery.trim() || b.title.toLowerCase().includes(bankQuery.trim().toLowerCase()))
        .slice(0, 8);
    const [saved, setSaved] = useState<PayoutAccount[]>([]);
    const [savedId, setSavedId] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [awaiting, setAwaiting] = useState<WalletTransaction | null>(null);
    const [otp, setOtp] = useState('');
    const poll = useRef<ReturnType<typeof setInterval> | null>(null);

    useEffect(() => {
        if (mode !== 'PAYOUT') return;
        payoutAccountsApi.getMyPayoutAccounts().then((res: any) => {
            if (isOk(res)) setSaved((res.data.payout_accounts ?? []).filter((a: PayoutAccount) => a.account_type !== 'WALLET'));
        });
    }, [mode]);
    useEffect(() => () => void (poll.current && clearInterval(poll.current)), []);

    /** Follow a pending top-up / payout for up to two minutes. */
    const follow = (tx: WalletTransaction) => {
        if (poll.current) clearInterval(poll.current);
        let tries = 0;
        poll.current = setInterval(async () => {
            tries += 1;
            const res: any = await walletApi.refresh(tx.id).catch(() => null);
            const now: WalletTransaction | undefined = res?.data?.transaction;
            if ((now && now.status !== 'PENDING') || tries >= 24) {
                if (poll.current) clearInterval(poll.current);
                if (now?.status === 'SUCCESS') alert(tt('Done'), tt('{amount} {value} your wallet.', { amount: money(now.amount), value: now.kind === 'TOPUP' ? tt('loaded into') : now.kind === 'RECEIVED' ? tt('received in') : tt('paid out of') }), undefined, 'success');
                else if (now?.status === 'FAILED') alert(tt('Not completed'), now.note || tt('The payment did not go through.'));
                onChanged();
            }
        }, 5000);
    };

    const amountNum = Number(amount);
    const submit = async () => {
        setErr(null);
        if (!amountNum || amountNum < 10) return setErr(tt('Enter an amount of at least KES 10.'));
        setBusy(true);
        try {
            if (mode === 'TOPUP') {
                const res: any = await walletApi.topUp(amountNum, phone.replace(/\s+/g, ''));
                if (!isOk(res)) return setErr(errorOf(res, tt("The top-up could not be started.")));
                alert(tt('Check your phone'), res.data.transaction?.note || tt('Enter your mobile money PIN to load the wallet.'), undefined, 'success');
                setAmount('');
                follow(res.data.transaction);
                onChanged();
            } else if (mode === 'ASK') {
                if (!payer.trim()) return setErr(tt('Enter the phone number of the person paying you.'));
                const res: any = await walletApi.askPayment(payer.replace(/\s+/g, ''), amountNum, reason.trim() || undefined);
                if (!isOk(res)) return setErr(errorOf(res, tt('The payment request was not sent.')));
                alert(tt('Request sent'), tt('They will get a prompt on their phone. The money comes into your wallet when they enter their PIN.'), undefined, 'success');
                setAmount('');
                setReason('');
                follow(res.data.transaction);
                onChanged();
            } else {
                let d: PayoutDestination;
                if (dest === 'SAVED') {
                    if (!savedId) return setErr(tt('Pick one of your payout accounts.'));
                    d = { payout_account: savedId };
                } else if (dest === 'MPESA' || dest === 'AIRTEL') {
                    d = {
                        account_type: 'MOBILE',
                        network: dest === 'MPESA' ? 'MPESA' : 'AIRTELMONEY',
                        account_number: number.replace(/\s+/g, '') || undefined,
                    };
                } else if (dest === 'BANK') {
                    if (!bankId) return setErr(tt('Pick the bank.'));
                    if (!number.trim()) return setErr(tt('Enter the bank account number.'));
                    if (!holder.trim()) return setErr(tt('Enter the account holder\'s name.'));
                    d = { account_type: 'BANK', account_entity: bankId, account_number: number.trim(), account_name: holder.trim() };
                } else if (dest === 'TILL') d = { account_type: 'TILL', account_number: number.trim() };
                else if (dest === 'WALLET') d = { account_type: 'WALLET', account_number: number.trim() };
                else d = { account_type: 'PAYBILL', business_number: paybill.trim(), account_number: number.trim() };
                const res: any = await walletApi.requestPayout(amountNum, d);
                if (needsReopen(res)) onChanged(); // older servers: refresh to show the reopen option
                if (!isOk(res)) return setErr(errorOf(res, tt("The payout could not be started.")));
                // JamboPay SMSed an OTP to the owner: it releases the payout.
                setAwaiting(res.data.transaction);
                setOtp('');
            }
        } catch (e: any) {
            setErr(e?.message || tt('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };

    const authorize = async () => {
        if (!awaiting) return;
        setErr(null);
        setBusy(true);
        try {
            const res: any = await walletApi.authorizePayout(awaiting.id, otp.trim());
            if (!isOk(res)) return setErr(errorOf(res, tt("The payout was not authorised.")));
            setAwaiting(null);
            setAmount('');
            setNumber('');
            follow(res.data.transaction);
            onChanged();
        } finally {
            setBusy(false);
        }
    };

    const resend = async () => {
        if (!awaiting) return;
        setErr(null);
        setBusy(true);
        try {
            const res: any = await walletApi.resendPayoutOtp(awaiting.id);
            if (!isOk(res)) return setErr(errorOf(res, tt("A new OTP could not be sent.")));
            setAwaiting(res.data.transaction);
            setOtp('');
            alert(tt('OTP sent'), tt('Check your phone for the new OTP.'), undefined, 'success');
        } finally {
            setBusy(false);
        }
    };

    const cancel = async () => {
        if (!awaiting) return;
        await walletApi.cancelPayout(awaiting.id).catch(() => null);
        setAwaiting(null);
        onChanged();
    };

    if (awaiting) {
        return (
            <Card title={tt('Authorise the payout')} icon="lock-closed-outline">
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tt('{amount} to {value}', { amount: money(awaiting.amount), value: awaiting.destination_name || awaiting.destination_number })}
                    {awaiting.destination_ref ? ` (${awaiting.destination_type === 'PAYBILL' ? 'paybill ' : ''}${awaiting.destination_ref})` : ''}{tt('. Enter the OTP we sent to your phone by SMS to send it.')}
                </Text>
                <CustomTextField label="OTP" value={otp} onChangeText={setOtp} keyboardType="number-pad" maxLength={8} />
                {err ? <Banner text={err} tone="error" /> : null}
                <FormRow>
                    <SheetButton label={tt('Cancel')} variant="secondary" onPress={cancel} grow />
                    <SheetButton label={tt('New OTP')} variant="secondary" onPress={resend} grow />
                    <SheetButton label={tt('Send')} icon="send-outline" loading={busy} loadingLabel={tt('Sending…')} onPress={authorize} disabled={!otp.trim()} grow />
                </FormRow>
            </Card>
        );
    }

    return (
        <Card>
            <ChoiceChips<Mode>
                options={[
                    { value: 'TOPUP', label: tt('Load funds'), icon: 'arrow-down-circle-outline', color: '#10b981' },
                    { value: 'ASK', label: tt('Get paid'), icon: 'hand-left-outline', color: '#0ea5e9' },
                    { value: 'PAYOUT', label: tt('Pay out'), icon: 'arrow-up-circle-outline', color: '#8b5cf6' },
                ]}
                value={mode}
                onChange={(m) => {
                    setMode(m);
                    setErr(null);
                }}
            />
            {mode === 'TOPUP' ? <QuickAmounts value={amount} onPick={setAmount} /> : null}
            <CustomTextField label={tt('Amount (KES)')} value={amount} onChangeText={(v) => setAmount(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="e.g. 500" />
            {mode === 'TOPUP' ? (
                <>
                    <CustomTextField label={tt('Pay from (any M-Pesa or Airtel Money number)')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712345678" />
                    {user?.phone && phone.replace(/\s+/g, '') !== String(user.phone) ? (
                        <Pressable onPress={() => setPhone(String(user.phone))} className="self-start" hitSlop={6}>
                            <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 12 }}>{tt('Use my number ({phone})', { phone: user.phone })}</Text>
                        </Pressable>
                    ) : null}
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 11.5 }}>
                        {tt('A prompt pops up on that phone: enter the M-Pesa or Airtel Money PIN and the money lands in your wallet in seconds. Anyone can load it for you.')}
                    </Text>
                </>
            ) : mode === 'ASK' ? (
                <>
                    <CustomTextField label={tt('Who is paying? (M-Pesa or Airtel Money number)')} value={payer} onChangeText={setPayer} keyboardType="phone-pad" placeholder="0712345678" />
                    <CustomTextField label={tt('What for? (optional)')} value={reason} onChangeText={setReason} maxLength={80} placeholder={tt('e.g. Two crates of eggs')} />
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 11.5, lineHeight: 16 }}>
                        {data.wallet?.account_number
                            ? tt('They get a prompt on their phone, and the money lands in your wallet. People with a WaziPOS wallet can also send to your account number: {number}.', { number: data.wallet.account_number })
                            : tt('They get a prompt on their phone, and the money lands in your wallet.')}
                    </Text>
                </>
            ) : (
                <>
                    <ChoiceChips<DestKind>
                        label={tt('Pay to')}
                        options={[
                            { value: 'MPESA', label: 'M-Pesa', icon: 'phone-portrait-outline' },
                            { value: 'AIRTEL', label: tt('Airtel Money'), icon: 'phone-portrait-outline' },
                            { value: 'BANK', label: tt('Bank'), icon: 'business-outline' },
                            { value: 'TILL', label: tt('Till'), icon: 'storefront-outline' },
                            { value: 'PAYBILL', label: tt('Paybill'), icon: 'receipt-outline' },
                            { value: 'WALLET', label: tt('JamboPay wallet'), icon: 'wallet-outline' },
                            ...(saved.length ? [{ value: 'SAVED' as DestKind, label: tt('My payout accounts'), icon: 'bookmark-outline' as any }] : []),
                        ]}
                        value={dest}
                        onChange={setDest}
                    />
                    {dest === 'SAVED' ? (
                        <ChoiceChips<string>
                            options={saved.map((a) => ({ value: a.id, label: `${a.account_name} · ${destinationOf(a)}` }))}
                            value={savedId}
                            onChange={setSavedId}
                        />
                    ) : (
                        <>
                            {dest === 'PAYBILL' ? <CustomTextField label={tt('Paybill number')} value={paybill} onChangeText={setPaybill} keyboardType="number-pad" placeholder="e.g. 247247" /> : null}
                            {dest === 'BANK' ? (
                                <>
                                    <CustomTextField label={tt('Bank')} value={bankQuery} onChangeText={setBankQuery} placeholder={tt('Search banks, e.g. Co-operative')} />
                                    {banks === null ? (
                                        <ActivityIndicator color={theme.primary} />
                                    ) : banks.length === 0 ? (
                                        <Banner text={tt('The bank list couldn\'t be loaded. Try again shortly.')} tone="error" />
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
                                    <CustomTextField label={tt('Account holder\'s name')} value={holder} onChangeText={setHolder} placeholder={tt('As registered at the bank')} />
                                </>
                            ) : null}
                            <CustomTextField
                                label={
                                    dest === 'MPESA'
                                        ? tt('M-Pesa number')
                                        : dest === 'AIRTEL'
                                          ? tt('Airtel Money number')
                                          : dest === 'BANK'
                                            ? tt('Bank account number')
                                            : dest === 'TILL'
                                              ? tt('Till number')
                                              : dest === 'WALLET'
                                                ? tt('JamboPay wallet account number')
                                                : tt('Account number')
                                }
                                value={number}
                                onChangeText={setNumber}
                                keyboardType={dest === 'PAYBILL' || dest === 'BANK' ? 'default' : 'phone-pad'}
                                placeholder={dest === 'MPESA' || dest === 'AIRTEL' ? tt('Leave blank for your own ({value})', { value: user?.phone || tt('your phone') }) : undefined}
                            />
                        </>
                    )}
                </>
            )}
            {err ? <Banner text={err} tone="error" /> : null}
            <SheetButton
                label={mode === 'TOPUP' ? (amountNum >= 10 ? tt('Load KES {amount}', { amount: amountNum.toLocaleString() }) : tt('Load wallet')) : mode === 'ASK' ? (amountNum >= 10 ? tt('Ask for KES {amount}', { amount: amountNum.toLocaleString() }) : tt('Ask to be paid')) : tt('Continue')}
                icon={mode === 'TOPUP' ? 'arrow-down-circle-outline' : mode === 'ASK' ? 'send-outline' : 'arrow-forward'}
                loading={busy}
                loadingLabel={mode !== 'PAYOUT' ? tt('Sending request…') : tt('Preparing…')}
                onPress={submit}
            />
        </Card>
    );
}
