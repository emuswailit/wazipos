// components/wallet/ProfileBusinessWalletCard.tsx
//
// Business wallet → Payouts (components/wallet/BusinessWallet.tsx; on the profile until 2026-12-31):
// the signed-in business's own collection wallet
// (backend payments/utils/entity_wallets.py). Optional for every business type except
// manufacturers; hidden for those.
//
//   Opening: only the business owner holds it (2026-12-11); no employee can be appointed. The administrator gives their
//     ID or passport with photos (IPRS on: national ID, verified with it) and a mobile-money number, then enters the code SMSed to
//     that number. Only then is the wallet opened (named after the business).
//   Approvals (owner only, Business wallet → Approvals): makers, checkers and the business
//     administrator. Payouts: asked for by a maker, the business administrator or the owner → a maker
//     agrees (where set) → every checker agrees → the business administrator agrees (when not the
//     owner) → the owner generates an OTP (JamboPay SMSes it to the wallet's number) and enters it.
//     No approvals set: the owner asks and releases, like a personal wallet. No PINs.
//   Saccos: members' payments go only into this wallet, and payouts are made in Sacco console → Money
//     (from one fund, authorised by the chairperson and the secretary), so there is no payout form here.

import { C } from '@/utils/looks';
import walletApi, { errorOf, isOk, type BusinessPayout, type BusinessWallet, type WalletPerson } from '@/api/walletApi';
import { useAlert } from '@/components/common/AlertProvider';
import { Pressable } from '@/components/common/StablePressable';
import IdentityVerify from '@/components/identity/IdentityVerify';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect, useRouter } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Text, TextInput, View } from 'react-native';
import { t as tx } from '@/utils/i18n';





const STATUS_COLOR: Record<string, string> = {
    get SUCCESS() { return C.strong; },
    get PROCESSING() { return C.quiet; },
    get OTP_SENT() { return C.quiet; },
    get PENDING_MAKER() { return C.quiet; },
    get PENDING_CHECKER() { return C.quiet; },
    get PENDING_BIZ_ADMIN() { return C.quiet; },
    get PENDING_ADMIN() { return C.quiet; },
    get FAILED() { return C.danger; },
    get REJECTED() { return C.danger; },
    get CANCELLED() { return C.subtle; },
};

/** embedded: inside the Business wallet screen (the balance and reports are on its first tab). onChanged: after each action. */
export default function ProfileBusinessWalletCard({ theme, render, embedded, onChanged }: { theme: any; render: (body: React.ReactNode) => React.ReactNode; embedded?: boolean; onChanged?: () => void }) {
    const alert = useAlert();
    const [data, setData] = useState<BusinessWallet | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    const load = useCallback(async () => {
        const res: any = await walletApi.businessWallet().catch(() => null);
        setData(isOk(res) ? res.data.collection_wallet : null);
    }, []);
    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    /** Run an action; a collection_wallet reply replaces the card, a payout reply reloads it. */
    const run = async (key: string, fn: () => Promise<any>, ok?: [string, string]) => {
        setBusy(key);
        try {
            const res: any = await fn();
            if (isOk(res)) {
                if (res.data.collection_wallet) setData(res.data.collection_wallet);
                else await load();
                if (ok) alert(ok[0], ok[1], undefined, 'success');
                onChanged?.();
                return true;
            }
            alert(tx('Not done'), errorOf(res, 'Please try again.'));
            return false;
        } finally {
            setBusy(null);
        }
    };

    if (!data || !data.rule) return null;
    // Staff with no role on the wallet (not owner, administrator, maker or checker) have nothing to do here.
    if (!data.can_manage && data.my_roles.length === 0) return null;

    const t = theme;
    const label = (s: string) => <Text style={{ color: t.textDark, fontFamily: t.font.semibold, fontSize: 13, textTransform: 'uppercase', letterSpacing: 0.4 }}>{s}</Text>;
    const small = (s: string, color?: string) => <Text style={{ color: color || t.textDark, fontFamily: t.font.medium, fontSize: 13, lineHeight: 17 }}>{s}</Text>;
    const input = (value: string, onChange: (v: string) => void, placeholder: string, keyboardType: any = 'default', secure = false) => (
        <TextInput
            value={value}
            onChangeText={onChange}
            placeholder={placeholder}
            placeholderTextColor={t.textDark}
            keyboardType={keyboardType}
            secureTextEntry={secure}
            autoComplete={secure ? 'off' : undefined}
            style={{ borderWidth: 1, borderColor: `${t.textDark}40`, borderRadius: 10, paddingHorizontal: 12, height: 42, color: t.text, fontFamily: t.font.medium }}
        />
    );
    const button = (key: string, text: string, onPress: () => void, color = t.primary, icon: any = 'checkmark-circle-outline') => (
        <Pressable
            key={key}
            onPress={onPress}
            disabled={!!busy}
            className="flex-row items-center justify-center rounded-xl h-10 px-3"
            style={{ backgroundColor: color, gap: 6, opacity: busy && busy !== key ? 0.6 : 1 }}
        >
            {busy === key ? <ActivityIndicator color="#fff" size="small" /> : <Ionicons name={icon} size={16} color="#fff" />}
            <Text style={{ color: '#fff', fontFamily: t.font.bold, fontSize: 14 }}>{text}</Text>
        </Pressable>
    );
    const chips = (people: WalletPerson[], value: string, onPick: (id: string) => void, noneLabel?: string) => (
        <View className="flex-row flex-wrap" style={{ gap: 6 }}>
            {noneLabel ? <Chip theme={t} active={!value} text={noneLabel} onPress={() => onPick('')} /> : null}
            {people.map((p) => (
                <Chip key={p.id} theme={t} active={value === p.id} text={p.name} onPress={() => onPick(p.id)} />
            ))}
        </View>
    );

    const body = (
        <View style={{ padding: 14, gap: 12 }}>
            {data.wallet ? (
                <OpenWallet data={data} embedded={embedded} theme={t} busy={busy} run={run} label={label} small={small} input={input} button={button} chips={chips} />
            ) : (
                <Setup data={data} theme={t} run={run} label={label} small={small} input={input} button={button} chips={chips} />
            )}
        </View>
    );
    return <>{render(body)}</>;
}

/** Opens the business wallet reports (components/wallet/BusinessWalletOverview). */
function ReportsLink({ theme: t }: { theme: any }) {
    const router = useRouter();
    return (
        <Pressable
            onPress={() => router.push('/businessWallet/overview' as any)}
            accessibilityRole="button"
            className="flex-row items-center rounded-xl px-3 h-10"
            style={{ gap: 8, backgroundColor: `${t.primary}12` }}
        >
            <Ionicons name="bar-chart-outline" size={16} color={t.primary} />
            <Text style={{ flex: 1, color: t.primary, fontFamily: t.font.semibold, fontSize: 14 }}>{tx('Reports and activity')}</Text>
            <Ionicons name="chevron-forward" size={15} color={t.primary} />
        </Pressable>
    );
}

function Chip({ theme: t, active, text, onPress }: { theme: any; active: boolean; text: string; onPress: () => void }) {
    return (
        <Pressable onPress={onPress} className="rounded-full px-3 py-1.5" style={{ backgroundColor: active ? t.primary : `${t.primary}12` }}>
            <Text style={{ color: active ? '#fff' : t.text, fontFamily: t.font.semibold, fontSize: 13 }}>{text}</Text>
        </Pressable>
    );
}

type Helpers = {
    data: BusinessWallet;
    embedded?: boolean;
    theme: any;
    busy?: string | null;
    run: (key: string, fn: () => Promise<any>, ok?: [string, string]) => Promise<boolean>;
    label: (s: string) => React.ReactNode;
    small: (s: string, color?: string) => React.ReactNode;
    input: (value: string, onChange: (v: string) => void, placeholder: string, keyboardType?: any, secure?: boolean) => React.ReactNode;
    button: (key: string, text: string, onPress: () => void, color?: string, icon?: any) => React.ReactNode;
    chips: (people: WalletPerson[], value: string, onPick: (id: string) => void, noneLabel?: string) => React.ReactNode;
};

// ---------------------------------------------------------------- not open yet

function Setup({ data, theme: t, run, label, small, input, button }: Helpers) {
    const setup = data.setup;
    const isAdmin = data.my_roles.includes('ADMINISTRATOR');
    const [idNumber, setIdNumber] = useState('');
    const [phone, setPhone] = useState(setup?.phone || '');
    const [code, setCode] = useState('');

    // Owner-only (2026-12-11): the business owner holds the collection account; no one else can be appointed.
    const awaitingCode = setup?.status === 'AWAITING_PHONE_CODE';
    const disconnected = setup?.status === 'DISCONNECTED';
    const isOwner = !!data.owner && data.owner.id === data.me;
    const canStart = data.can_manage;
    // IPRS off: no number is asked for here; the owner's ID or passport and its photos must be in.
    const iprs = data.iprs_on !== false;
    const [identified, setIdentified] = useState(data.owner_identified !== false);

    return (
        <>
            {small(
                data.sacco_guide
                    ? tx("The sacco's own collection wallet. Members can pay by phone only once it is open: their money goes straight into it, never into a WaziPOS account.")
                    : tx("Optional: open the business's own collection wallet so customer payments land straight in it. Without it, WaziPOS collects them and pays your payout account."),
            )}
            {data.sacco_guide ? small(tx(data.sacco_guide), C.quiet) : null}
            {data.sacco_guide ? small(tx("Make the treasurer the sacco's owner in WaziPOS before opening it: the person who opens it holds it.")) : null}
            {setup?.note ? small(setup.note, setup.status === 'FAILED' || disconnected ? C.danger : C.quiet) : null}
            {!canStart ? small(tx("Only the business owner{value} can open its collection account.", { value: data.owner?.name ? ` (${data.owner.name})` : '' })) : null}

            {awaitingCode && (isAdmin || isOwner) ? (
                <View style={{ gap: 8 }}>
                    {label(tx("Code sent to {value}", { value: setup?.phone || 'your number' }))}
                    {input(code, setCode, '6-digit code', 'number-pad')}
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        {button('code', tx("Confirm and open wallet"), () =>
                            void run('code', () => walletApi.openBusinessWallet({ code: code.trim() }), ['Wallet open', tx("Customer payments now land in your business wallet.")]).then((ok) => ok && setCode('')),
                        )}
                        {button('resend', 'Send a new code', () => void run('resend', () => walletApi.openBusinessWallet({ resend: true }), [tx("Code sent"), tx("Check your phone for the new code.")]), t.textDark, 'refresh-outline')}
                    </View>
                </View>
            ) : null}

            {canStart && !iprs && !identified ? (
                isOwner ? (
                    <IdentityVerify purpose={tx('so the account is opened in your name')} continueLabel={tx('Continue')} onVerified={() => setIdentified(true)} />
                ) : (
                    small(tx("The owner's ID or passport number and photos of it are needed first. They add them in the app."), C.danger)
                )
            ) : canStart ? (
                <View style={{ gap: 8 }}>
                    {label(awaitingCode ? tx("Or start again") : disconnected ? tx("Open a new collection account in your name") : iprs ? tx("The owner's national ID and mobile-money number") : tx("The owner's mobile-money number"))}
                    {small(
                        !iprs
                            ? tx("The collection account is held by the business owner. Payout OTPs go to this number.")
                            : data.sacco_guide
                            ? tx("Give the treasurer's national ID, and the sacco's own mobile-money number. Payout OTPs go to that number.")
                            : tx("The collection account is held by the business owner: their own national ID and mobile-money number. Payout OTPs go to that number."),
                    )}
                    {iprs && input(idNumber, setIdNumber, tx("National ID number (checked with IPRS)"), 'number-pad')}
                    {input(phone, setPhone, tx("Safaricom or Airtel number, e.g. 0712345678"), 'phone-pad')}
                    {button('start', iprs ? tx('Verify ID and send code') : tx('Send code'), () =>
                        void run('start', () => walletApi.openBusinessWallet({ id_number: iprs ? idNumber.trim() : undefined, phone: phone.trim() }), [iprs ? tx("ID verified") : tx("Code sent"), tx("We sent a code to the number: enter it to open the wallet.")]),
                    )}
                </View>
            ) : null}
        </>
    );
}

// ---------------------------------------------------------------- open

function OpenWallet({ data, embedded, theme: t, run, label, small, input, button, chips }: Helpers) {
    const router = useRouter();
    const w = data.wallet!;
    const roles = data.my_roles;
    const isAdmin = roles.includes('ADMINISTRATOR');
    const isSacco = !!data.sacco_guide;
    const canRequest = isAdmin || roles.includes('MAKER') || roles.includes('BUSINESS_ADMINISTRATOR');
    const makers = data.roles.makers ?? (data.roles.maker ? [data.roles.maker] : []);
    const checkers = data.roles.checkers ?? (data.roles.checker ? [data.roles.checker] : []);
    const [amount, setAmount] = useState('');
    const [account, setAccount] = useState(data.payout_accounts[0]?.id || 'MOBILE');
    const [mobile, setMobile] = useState('');
    const [otp, setOtp] = useState<Record<string, string>>({});
    // Releasing with the administrator's wallet PIN instead of an OTP (when the wallet allows it).
    const [pinFor, setPinFor] = useState<string | null>(null);
    const [pin, setPin] = useState('');

    const request = () => {
        const value = Number(amount);
        const dest = account === 'MOBILE' ? { account_type: 'MOBILE' as const, account_number: mobile.trim() } : { payout_account: account };
        void run('request', () => walletApi.requestBusinessPayout(value, dest), [tx("Payout requested"), tx("Everyone who must agree has been told. The owner releases it once they have.")]).then((ok) => ok && setAmount(''));
    };

    const actions = (p: BusinessPayout) => {
        const out: React.ReactNode[] = [];
        const consent =
            ['PENDING_MAKER', 'PENDING_CHECKER', 'PENDING_BIZ_ADMIN'].includes(p.status) && !!data.me && (p.waiting_for ?? []).some((x) => x.id === data.me);
        if (consent) out.push(button(`ok-${p.id}`, 'Consent', () => void run(`ok-${p.id}`, () => walletApi.approveBusinessPayout(p.id))));
        if (p.status === 'PENDING_ADMIN' && isAdmin)
            out.push(button(`otp-${p.id}`, tx("Generate OTP"), () => void run(`otp-${p.id}`, () => walletApi.sendBusinessPayoutOtp(p.id), ['OTP sent', tx("Check {value} for the OTP.", { value: w.phone || 'the wallet phone' })]), t.primary, 'key-outline'));
        if (p.status === 'OTP_SENT' && isAdmin) {
            out.push(
                <View key={`in-${p.id}`} style={{ minWidth: 130, flex: 1 }}>
                    {input(otp[p.id] || '', (v) => setOtp((o) => ({ ...o, [p.id]: v })), 'OTP', 'number-pad')}
                </View>,
            );
            out.push(button(`auth-${p.id}`, 'Authorise', () => void run(`auth-${p.id}`, () => walletApi.authorizeBusinessPayout(p.id, (otp[p.id] || '').trim()), [tx("Payout sent"), tx("Waiting for JamboPay to confirm it.")])));
            out.push(button(`otp-${p.id}`, 'New OTP', () => void run(`otp-${p.id}`, () => walletApi.sendBusinessPayoutOtp(p.id)), t.textDark, 'refresh-outline'));
        }
        if ((p.status === 'PENDING_ADMIN' || p.status === 'OTP_SENT') && isAdmin && data.pin_option) {
            if (pinFor === p.id) {
                out.push(
                    <View key={`pin-${p.id}`} style={{ minWidth: 130, flex: 1 }}>
                        {input(pin, (v) => setPin(v.replace(/[^0-9]/g, '').slice(0, 6)), 'Wallet PIN', 'number-pad', true)}
                    </View>,
                );
                out.push(
                    button(`pinok-${p.id}`, tx("Release with PIN"), () => {
                        const typed = pin.trim();
                        setPin(''); // never kept once sent
                        void run(`pinok-${p.id}`, () => walletApi.releaseBusinessPayoutWithPin(p.id, typed), [tx("Payout sent"), tx("Released with your wallet PIN. Waiting for JamboPay to confirm it.")]).then((ok) => ok && setPinFor(null));
                    }, t.primary, 'lock-closed-outline'),
                );
                out.push(button(`pinx-${p.id}`, tx("Use OTP"), () => { setPinFor(null); setPin(''); }, t.textDark, 'key-outline'));
            } else {
                out.push(button(`pin-${p.id}`, tx("Use wallet PIN instead"), () => { setPinFor(p.id); setPin(''); }, t.textDark, 'lock-closed-outline'));
            }
        }
        const open = ['PENDING_MAKER', 'PENDING_CHECKER', 'PENDING_BIZ_ADMIN', 'PENDING_ADMIN', 'OTP_SENT'].includes(p.status);
        if (open && (consent || isAdmin)) out.push(button(`no-${p.id}`, 'Reject', () => void run(`no-${p.id}`, () => walletApi.rejectBusinessPayout(p.id)), C.danger, 'close-circle-outline'));
        if (p.status === 'PROCESSING') out.push(button(`re-${p.id}`, 'Refresh', () => void run(`re-${p.id}`, () => walletApi.refreshBusinessPayout(p.id)), t.textDark, 'refresh-outline'));
        return out;
    };

    return (
        <>
            {embedded ? null : <View className="flex-row items-center" style={{ gap: 12 }}>
                <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: `${C.strong}18` }}>
                    <Ionicons name="business-outline" size={20} color={C.strong} />
                </View>
                <View style={{ flex: 1 }}>
                    <Text style={{ color: t.text, fontFamily: t.font.bold, fontSize: 14 }}>{w.account_name}</Text>
                    {small(tx("Wallet {account_number} · customer payments land here", { account_number: w.account_number }))}
                </View>
                {data.balance != null ? <Text style={{ color: t.text, fontFamily: t.font.bold, fontSize: 15 }}>{tx('KES {balance}', { balance: Number(data.balance).toLocaleString() })}</Text> : null}
            </View>}
            {embedded ? null : <ReportsLink theme={t} />}

            {isSacco ? (
                <View style={{ gap: 6 }}>
                    {small(tx("Payouts, fund balances, refunds and handing the wallet to a new treasurer are in Sacco console → Money."))}
                    {button('money', tx("Open Sacco console"), () => router.push('/saccoConsole?tab=money' as any), t.primary, 'wallet-outline')}
                </View>
            ) : null}
            {isSacco ? null : <View style={{ gap: 6 }}>
                {label('Roles')}
                {small(tx("Owner (releases payouts): {value}{value2}", { value: data.roles.administrator?.name || '-', value2: w.phone ? ` · OTPs to ${w.phone}` : '' }))}
                {small(tx("Business administrator: {value}", { value: data.roles.business_administrator?.name || 'the owner' }))}
                {small(tx("Makers: {value} · Checkers: {value2}", { value: makers.map((x) => x.name).join(', ') || 'none', value2: checkers.map((x) => x.name).join(', ') || 'none' }))}
                {/* The owner's to set: Business wallet → Approvals. */}
                {small(data.can_set_gates ? tx("Change them under Approvals.") : tx("Only the business owner can change them."))}
            </View>}

            {canRequest && !isSacco ? (
                <View style={{ gap: 8 }}>
                    {label('New payout')}
                    {input(amount, setAmount, 'Amount (KES)', 'number-pad')}
                    <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                        {data.payout_accounts.map((a) => (
                            <Chip key={a.id} theme={t} active={account === a.id} text={`${a.account_type} · ${a.account_name || a.account_number}`} onPress={() => setAccount(a.id)} />
                        ))}
                        <Chip theme={t} active={account === 'MOBILE'} text={tx('Mobile number')} onPress={() => setAccount('MOBILE')} />
                    </View>
                    {account === 'MOBILE' ? input(mobile, setMobile, tx("Safaricom or Airtel number"), 'phone-pad') : null}
                    {button('request', tx("Request payout"), request, t.primary, 'arrow-up-circle-outline')}
                </View>
            ) : null}

            {data.payouts.length && !isSacco ? (
                <View style={{ gap: 8 }}>
                    {label('Payouts')}
                    {data.payouts.map((p) => (
                        <View key={p.id} className="rounded-xl p-3" style={{ gap: 6, backgroundColor: `${t.primary}08` }}>
                            <View className="flex-row items-center" style={{ gap: 8 }}>
                                <Text style={{ flex: 1, color: t.text, fontFamily: t.font.bold, fontSize: 14.5 }}>
                                    {tx('KES {amount} → {value}', { amount: Number(p.amount).toLocaleString(), value: p.destination_name || p.destination_number })}
                                </Text>
                                <Text style={{ color: STATUS_COLOR[p.status] || t.textDark, fontFamily: t.font.semibold, fontSize: 13 }}>{p.status_label}</Text>
                            </View>
                            {small(
                                [
                                    p.requested_by ? `Asked by ${p.requested_by.name}` : null,
                                    ...(p.consents
                                        ? p.consents.map((c) => `${c.role_label.toLowerCase()} ✓ ${c.person?.name ?? ''}`)
                                        : [p.maker_approved_by ? `maker ✓ ${p.maker_approved_by.name}` : null, p.checker_approved_by ? `checker ✓ ${p.checker_approved_by.name}` : null]),
                                    p.waiting_for?.length ? `waiting for ${p.waiting_for.map((x) => x.name).join(', ')}` : null,
                                    p.authorized_by ? `authorised by ${p.authorized_by.name}` : null,
                                ]
                                    .filter(Boolean)
                                    .join(' · '),
                            )}
                            {p.note ? small(p.note) : null}
                            <View className="flex-row flex-wrap items-center" style={{ gap: 6 }}>{actions(p)}</View>
                        </View>
                    ))}
                </View>
            ) : null}
        </>
    );
}
