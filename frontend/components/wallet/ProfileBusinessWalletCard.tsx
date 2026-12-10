// components/wallet/ProfileBusinessWalletCard.tsx
//
// Profile → Business wallet: the signed-in business's own collection wallet
// (backend payments/utils/entity_wallets.py). Optional for every business type except
// manufacturers; hidden for those.
//
//   Opening: the owner administers it, or appoints an employee. The administrator gives their
//     national ID (verified with IPRS) and a mobile-money number, then enters the code SMSed to
//     that number. Only then is the wallet opened (named after the business).
//   Roles: maker and checker are optional; set by the owner or the administrator.
//   Payouts: requested by the maker (or the administrator when there is no maker) → maker and
//     checker consent where set → the administrator generates an OTP (JamboPay SMSes it to the
//     wallet's number) → enters it. No PINs.

import walletApi, { errorOf, isOk, type BusinessPayout, type BusinessWallet, type WalletPerson } from '@/api/walletApi';
import { useAlert } from '@/components/common/AlertProvider';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Text, TextInput, View } from 'react-native';

const GREEN = '#10b981';
const AMBER = '#f59e0b';
const RED = '#f43f5e';

const STATUS_COLOR: Record<string, string> = {
    SUCCESS: GREEN,
    PROCESSING: AMBER,
    OTP_SENT: AMBER,
    PENDING_MAKER: AMBER,
    PENDING_CHECKER: AMBER,
    PENDING_ADMIN: AMBER,
    FAILED: RED,
    REJECTED: RED,
    CANCELLED: '#94a3b8',
};

export default function ProfileBusinessWalletCard({ theme, render }: { theme: any; render: (body: React.ReactNode) => React.ReactNode }) {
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
                return true;
            }
            alert('Not done', errorOf(res, 'Please try again.'));
            return false;
        } finally {
            setBusy(null);
        }
    };

    if (!data || !data.rule) return null;
    // Staff with no role on the wallet (not owner, administrator, maker or checker) have nothing to do here.
    if (!data.can_manage && data.my_roles.length === 0) return null;

    const t = theme;
    const label = (s: string) => <Text style={{ color: t.textDark, fontFamily: t.font.semibold, fontSize: 11.5, textTransform: 'uppercase', letterSpacing: 0.4 }}>{s}</Text>;
    const small = (s: string, color?: string) => <Text style={{ color: color || t.textDark, fontFamily: t.font.medium, fontSize: 12, lineHeight: 17 }}>{s}</Text>;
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
            <Text style={{ color: '#fff', fontFamily: t.font.bold, fontSize: 13 }}>{text}</Text>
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
                <OpenWallet data={data} theme={t} busy={busy} run={run} label={label} small={small} input={input} button={button} chips={chips} />
            ) : (
                <Setup data={data} theme={t} run={run} label={label} small={small} input={input} button={button} chips={chips} />
            )}
        </View>
    );
    return <>{render(body)}</>;
}

function Chip({ theme: t, active, text, onPress }: { theme: any; active: boolean; text: string; onPress: () => void }) {
    return (
        <Pressable onPress={onPress} className="rounded-full px-3 py-1.5" style={{ backgroundColor: active ? t.primary : `${t.primary}12` }}>
            <Text style={{ color: active ? '#fff' : t.text, fontFamily: t.font.semibold, fontSize: 12 }}>{text}</Text>
        </Pressable>
    );
}

type Helpers = {
    data: BusinessWallet;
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

function Setup({ data, theme: t, run, label, small, input, button, chips }: Helpers) {
    const setup = data.setup;
    const isAdmin = data.my_roles.includes('ADMINISTRATOR');
    const [admin, setAdmin] = useState('');
    const [idNumber, setIdNumber] = useState('');
    const [phone, setPhone] = useState(setup?.phone || '');
    const [code, setCode] = useState('');

    // Picking anyone but "Me" appoints that employee, who then gives their own ID and number.
    const appointing = data.can_manage && !!admin && admin !== data.me;
    const others = data.candidates.filter((c) => c.id !== data.me);
    const awaitingCode = setup?.status === 'AWAITING_PHONE_CODE';
    // The owner (no appointment yet, or re-appointing) or the appointed administrator gives ID + number.
    const canStart = isAdmin || data.can_manage;

    return (
        <>
            {small(
                'Optional: open the business\'s own collection wallet so customer payments land straight in it. Without it, WaziPOS collects them and pays your payout account.',
            )}
            {setup?.note ? small(setup.note, setup.status === 'FAILED' ? RED : AMBER) : null}

            {awaitingCode && isAdmin ? (
                <View style={{ gap: 8 }}>
                    {label(`Code sent to ${setup?.phone || 'your number'}`)}
                    {input(code, setCode, '6-digit code', 'number-pad')}
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        {button('code', 'Confirm and open wallet', () =>
                            void run('code', () => walletApi.openBusinessWallet({ code: code.trim() }), ['Wallet open', 'Customer payments now land in your business wallet.']).then((ok) => ok && setCode('')),
                        )}
                        {button('resend', 'Send a new code', () => void run('resend', () => walletApi.openBusinessWallet({ resend: true }), ['Code sent', 'Check your phone for the new code.']), t.textDark, 'refresh-outline')}
                    </View>
                </View>
            ) : null}

            {setup?.status === 'AWAITING_ADMIN' && !isAdmin ? small(`Waiting for ${setup.administrator?.name || 'the administrator'} to give their national ID and mobile-money number.`) : null}

            {canStart ? (
                <View style={{ gap: 8 }}>
                    {data.can_manage && others.length ? (
                        <>
                            {label('Administrator')}
                            {chips(others, admin, setAdmin, 'Me')}
                            {small('The administrator releases payouts with an OTP sent to their mobile-money number. Pick an employee to have them complete it.')}
                        </>
                    ) : null}
                    {appointing ? (
                        button('appoint', 'Appoint administrator', () =>
                            void run('appoint', () => walletApi.openBusinessWallet({ administrator: admin }), ['Administrator appointed', 'We told them to give their national ID and mobile-money number.']),
                        )
                    ) : (
                        <>
                            {label(awaitingCode ? 'Or start again' : 'Your national ID and mobile-money number')}
                            {input(idNumber, setIdNumber, 'National ID number (checked with IPRS)', 'number-pad')}
                            {input(phone, setPhone, 'Safaricom or Airtel number, e.g. 0712345678', 'phone-pad')}
                            {button('start', 'Verify ID and send code', () =>
                                void run('start', () => walletApi.openBusinessWallet({ id_number: idNumber.trim(), phone: phone.trim() }), ['ID verified', 'We sent a code to the number: enter it to open the wallet.']),
                            )}
                        </>
                    )}
                </View>
            ) : null}
        </>
    );
}

// ---------------------------------------------------------------- open

function OpenWallet({ data, theme: t, run, label, small, input, button, chips }: Helpers) {
    const w = data.wallet!;
    const roles = data.my_roles;
    const isAdmin = roles.includes('ADMINISTRATOR');
    const canRequest = isAdmin || roles.includes('MAKER');
    const [maker, setMaker] = useState(data.roles.maker?.id || '');
    const [checker, setChecker] = useState(data.roles.checker?.id || '');
    const [amount, setAmount] = useState('');
    const [account, setAccount] = useState(data.payout_accounts[0]?.id || 'MOBILE');
    const [mobile, setMobile] = useState('');
    const [otp, setOtp] = useState<Record<string, string>>({});
    // Releasing with the administrator's wallet PIN instead of an OTP (when the wallet allows it).
    const [pinFor, setPinFor] = useState<string | null>(null);
    const [pin, setPin] = useState('');
    const others = data.candidates.filter((c) => c.id !== data.roles.administrator?.id);

    const request = () => {
        const value = Number(amount);
        const dest = account === 'MOBILE' ? { account_type: 'MOBILE' as const, account_number: mobile.trim() } : { payout_account: account };
        void run('request', () => walletApi.requestBusinessPayout(value, dest), ['Payout requested', 'It moves on once the maker and checker (where set) consent.']).then((ok) => ok && setAmount(''));
    };

    const actions = (p: BusinessPayout) => {
        const out: React.ReactNode[] = [];
        const consent = (p.status === 'PENDING_MAKER' && roles.includes('MAKER')) || (p.status === 'PENDING_CHECKER' && roles.includes('CHECKER'));
        if (consent) out.push(button(`ok-${p.id}`, 'Consent', () => void run(`ok-${p.id}`, () => walletApi.approveBusinessPayout(p.id))));
        if (p.status === 'PENDING_ADMIN' && isAdmin)
            out.push(button(`otp-${p.id}`, 'Generate OTP', () => void run(`otp-${p.id}`, () => walletApi.sendBusinessPayoutOtp(p.id), ['OTP sent', `Check ${w.phone || 'the wallet phone'} for the OTP.`]), t.primary, 'key-outline'));
        if (p.status === 'OTP_SENT' && isAdmin) {
            out.push(
                <View key={`in-${p.id}`} style={{ minWidth: 130, flex: 1 }}>
                    {input(otp[p.id] || '', (v) => setOtp((o) => ({ ...o, [p.id]: v })), 'OTP', 'number-pad')}
                </View>,
            );
            out.push(button(`auth-${p.id}`, 'Authorise', () => void run(`auth-${p.id}`, () => walletApi.authorizeBusinessPayout(p.id, (otp[p.id] || '').trim()), ['Payout sent', 'Waiting for JamboPay to confirm it.'])));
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
                    button(`pinok-${p.id}`, 'Release with PIN', () => {
                        const typed = pin.trim();
                        setPin(''); // never kept once sent
                        void run(`pinok-${p.id}`, () => walletApi.releaseBusinessPayoutWithPin(p.id, typed), ['Payout sent', 'Released with your wallet PIN. Waiting for JamboPay to confirm it.']).then((ok) => ok && setPinFor(null));
                    }, t.primary, 'lock-closed-outline'),
                );
                out.push(button(`pinx-${p.id}`, 'Use OTP', () => { setPinFor(null); setPin(''); }, t.textDark, 'key-outline'));
            } else {
                out.push(button(`pin-${p.id}`, 'Use wallet PIN instead', () => { setPinFor(p.id); setPin(''); }, t.textDark, 'lock-closed-outline'));
            }
        }
        const open = ['PENDING_MAKER', 'PENDING_CHECKER', 'PENDING_ADMIN', 'OTP_SENT'].includes(p.status);
        if (open && (consent || isAdmin)) out.push(button(`no-${p.id}`, 'Reject', () => void run(`no-${p.id}`, () => walletApi.rejectBusinessPayout(p.id)), RED, 'close-circle-outline'));
        if (p.status === 'PROCESSING') out.push(button(`re-${p.id}`, 'Refresh', () => void run(`re-${p.id}`, () => walletApi.refreshBusinessPayout(p.id)), t.textDark, 'refresh-outline'));
        return out;
    };

    return (
        <>
            <View className="flex-row items-center" style={{ gap: 12 }}>
                <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: `${GREEN}18` }}>
                    <Ionicons name="business-outline" size={20} color={GREEN} />
                </View>
                <View style={{ flex: 1 }}>
                    <Text style={{ color: t.text, fontFamily: t.font.bold, fontSize: 14 }}>{w.account_name}</Text>
                    {small(`Wallet ${w.account_number} · customer payments land here`)}
                </View>
                {data.balance != null ? <Text style={{ color: t.text, fontFamily: t.font.bold, fontSize: 15 }}>KES {Number(data.balance).toLocaleString()}</Text> : null}
            </View>

            <View style={{ gap: 6 }}>
                {label('Roles')}
                {small(`Administrator: ${data.roles.administrator?.name || '-'}${w.phone ? ` · OTPs to ${w.phone}` : ''}`)}
                {small(`Maker: ${data.roles.maker?.name || 'none'} · Checker: ${data.roles.checker?.name || 'none'}`)}
                {/* Maker / checker are the owner's to set, with the business: Profile → Current business → Payout approvals. */}
                {small(data.can_set_gates ? 'Change the maker and checker under Current business → Payout approvals.' : 'Only the business owner can change the maker and checker.')}
            </View>

            {canRequest ? (
                <View style={{ gap: 8 }}>
                    {label('New payout')}
                    {input(amount, setAmount, 'Amount (KES)', 'number-pad')}
                    <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                        {data.payout_accounts.map((a) => (
                            <Chip key={a.id} theme={t} active={account === a.id} text={`${a.account_type} · ${a.account_name || a.account_number}`} onPress={() => setAccount(a.id)} />
                        ))}
                        <Chip theme={t} active={account === 'MOBILE'} text="Mobile number" onPress={() => setAccount('MOBILE')} />
                    </View>
                    {account === 'MOBILE' ? input(mobile, setMobile, 'Safaricom or Airtel number', 'phone-pad') : null}
                    {button('request', 'Request payout', request, t.primary, 'arrow-up-circle-outline')}
                </View>
            ) : null}

            {data.payouts.length ? (
                <View style={{ gap: 8 }}>
                    {label('Payouts')}
                    {data.payouts.map((p) => (
                        <View key={p.id} className="rounded-xl p-3" style={{ gap: 6, backgroundColor: `${t.primary}08` }}>
                            <View className="flex-row items-center" style={{ gap: 8 }}>
                                <Text style={{ flex: 1, color: t.text, fontFamily: t.font.bold, fontSize: 13.5 }}>
                                    KES {Number(p.amount).toLocaleString()} → {p.destination_name || p.destination_number}
                                </Text>
                                <Text style={{ color: STATUS_COLOR[p.status] || t.textDark, fontFamily: t.font.semibold, fontSize: 12 }}>{p.status_label}</Text>
                            </View>
                            {small(
                                [
                                    p.requested_by ? `Asked by ${p.requested_by.name}` : null,
                                    p.maker_approved_by ? `maker ✓ ${p.maker_approved_by.name}` : null,
                                    p.checker_approved_by ? `checker ✓ ${p.checker_approved_by.name}` : null,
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
