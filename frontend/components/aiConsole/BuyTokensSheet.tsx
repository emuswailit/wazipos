// components/aiConsole/BuyTokensSheet.tsx — buy WaziPOS AI tokens for yourself (backend aiconsole
// BuyUserTokens). Two ways to pay:
//   Mobile money  a prompt to ANY M-Pesa / Airtel Money number; the status comes live from
//                 ws/subscriptions/payment/<reference>/ with a slower RefreshUserTopUp check alongside.
//   My wallet     from the person's own WaziPOS wallet: JamboPay SMSes an OTP that releases it, then
//                 it is followed like a mobile payment until JamboPay confirms it.
// Packs and bonuses are the same as business tokens (billing/pricing.py); 1 token = KES 1.

import { C } from '@/utils/looks';
import aiConsoleApi, { type ConsoleHome, type Purchase, type TokenPack } from '@/api/aiConsoleApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { AdminSheet, ChoiceChips, FormRow, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { t } from '@/utils/i18n';

const n = (v: string | number | null | undefined) => Number(v ?? 0) || 0;
const fmt = (v: number) => v.toLocaleString(undefined, { maximumFractionDigits: 2 });
const KE_PHONE = /^(?:\+?254|0)?[17]\d{8}$/;
const WATCH_MS = 3 * 60 * 1000;
type Method = 'MOBILE' | 'WALLET';
const dayAfter = (days: number) => new Date(Date.now() + days * 86400000).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' });

// title, subtitle, doneLabel: other screens that sell the same tokens (components/jobTokens). startAmount: KES to suggest.
export default function BuyTokensSheet({ visible, home, onClose, onPaid, title, subtitle, doneLabel, startAmount }: { visible: boolean; home: ConsoleHome; onClose: () => void; onPaid: () => void; title?: string; subtitle?: string; doneLabel?: string; startAmount?: number }) {
    const { theme, border } = useListTokens();
    const { token } = useAuth() as any;
    const packs = home.pricing.packs;
    const [method, setMethod] = useState<Method>('MOBILE');
    const [code, setCode] = useState<string>(startAmount ? 'CUSTOM' : packs[0]?.code ?? 'CUSTOM');
    const [amount, setAmount] = useState(startAmount ? String(startAmount) : '');
    const [phone, setPhone] = useState(home.phone || '');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [info, setInfo] = useState<string | null>(null);
    const [purchase, setPurchase] = useState<Purchase | null>(null);
    const [otp, setOtp] = useState('');
    const [done, setDone] = useState<'SUCCESS' | 'FAILED' | null>(null);
    const [stalled, setStalled] = useState(false);
    const ws = useRef<WebSocket | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const giveUp = useRef<ReturnType<typeof setTimeout> | null>(null);
    const finished = useRef(false);

    const stop = () => {
        if (ws.current) {
            ws.current.onmessage = null;
            ws.current.onerror = null;
            ws.current.close();
            ws.current = null;
        }
        if (timer.current) clearTimeout(timer.current);
        if (giveUp.current) clearTimeout(giveUp.current);
    };
    useEffect(() => {
        if (!visible) {
            stop();
            setPurchase(null);
            setErr(null);
            setInfo(null);
            setBusy(false);
            setDone(null);
            setOtp('');
            setStalled(false);
        }
    }, [visible]);
    useEffect(() => () => stop(), []);

    const chosen: TokenPack | null = code === 'CUSTOM' ? null : packs.find((p) => p.code === code) ?? null;
    const minK = n(home.pricing.custom.min);
    const maxK = n(home.pricing.custom.max);
    const kes = chosen ? n(chosen.pay_kes || chosen.kes) : n(amount);
    const body = chosen ? { pack: chosen.code } : { amount: n(amount) };

    const settle = (status: string | undefined, description?: string | null) => {
        if (finished.current || !status) return;
        const st = String(status).toUpperCase();
        if (['SUCCESS', 'COMPLETED', 'PAID'].includes(st)) {
            finished.current = true;
            stop();
            setBusy(false);
            setDone('SUCCESS');
            setInfo(null);
            onPaid();
        } else if (['FAILED', 'CANCELLED', 'ERROR', 'EXPIRED'].includes(st)) {
            finished.current = true;
            stop();
            setBusy(false);
            setDone('FAILED');
            setErr(description || t('The payment did not go through. Nothing was charged.'));
        } else if (description) setInfo(description);
    };

    const follow = (p: Purchase) => {
        finished.current = false;
        setStalled(false);
        if (p.reference_number && token) {
            try {
                const sock = new WebSocket(`wss://api.wazipos.co.ke/ws/subscriptions/payment/${p.reference_number}/?token=${token}`);
                ws.current = sock;
                sock.onmessage = (event) => {
                    try {
                        const data = JSON.parse(String(event.data));
                        if (data?.payment) settle(data.payment.status, data.payment.description);
                    } catch {
                        /* not a status frame */
                    }
                };
            } catch {
                /* the check below keeps going */
            }
        }
        const poll = () => {
            timer.current = setTimeout(async () => {
                if (finished.current || !p.payment_id) return;
                const r = await aiConsoleApi.refreshTopUp(p.payment_id).catch(() => null);
                if (r) settle(r.status, r.description);
                if (!finished.current) poll();
            }, 6000);
        };
        poll();
        giveUp.current = setTimeout(() => {
            if (finished.current) return;
            stop();
            setBusy(false);
            setStalled(true);
            setInfo(t('No confirmation yet. If you paid, your tokens arrive within a few minutes — tap "Check again".'));
        }, WATCH_MS);
    };

    const pay = async () => {
        setErr(null);
        setInfo(null);
        if (!chosen && (kes < minK || kes > maxK)) return setErr(t('Pay between KES {min} and KES {max}', { min: fmt(minK), max: fmt(maxK) }));
        setBusy(true);
        try {
            if (method === 'MOBILE') {
                const ph = phone.replace(/\s+/g, '');
                if (!KE_PHONE.test(ph)) {
                    setBusy(false);
                    return setErr(t('Enter the M-Pesa / Airtel Money number, e.g. 0712345678'));
                }
                const p = await aiConsoleApi.buyMobile(body, ph);
                setPurchase(p);
                setInfo(t('Check {phone} and enter the PIN to pay KES {kes}.', { phone: ph, kes: fmt(n(p.kes)) }));
                follow(p);
            } else {
                const p = await aiConsoleApi.buyFromWallet(body);
                setPurchase(p);
                setBusy(false);
                setInfo(t('Enter the OTP sent to your phone by SMS to pay KES {kes} from your wallet.', { kes: fmt(n(p.kes)) }));
            }
        } catch (e: any) {
            setBusy(false);
            setErr(e?.message || t('Could not reach the server.'));
        }
    };

    const confirmOtp = async () => {
        if (!purchase?.transaction) return;
        setErr(null);
        setBusy(true);
        try {
            const p = await aiConsoleApi.confirmWallet(purchase.transaction, otp.trim());
            setPurchase(p);
            setInfo(t('Paid from your wallet — waiting for JamboPay to confirm.'));
            follow(p);
        } catch (e: any) {
            setBusy(false);
            setErr(e?.message || t('Could not reach the server.'));
        }
    };

    const resend = async () => {
        if (!purchase?.transaction) return;
        setErr(null);
        try {
            await aiConsoleApi.resendWalletOtp(purchase.transaction);
            setInfo(t('A new OTP is on its way.'));
        } catch (e: any) {
            setErr(e?.message || t('Could not reach the server.'));
        }
    };

    const checkAgain = async () => {
        if (!purchase?.payment_id) return;
        const r = await aiConsoleApi.refreshTopUp(purchase.payment_id).catch(() => null);
        if (!r) return setErr(t('Could not check the payment.'));
        if (String(r.status).toUpperCase() === 'PENDING') return setInfo(t('Still waiting for the payment confirmation.'));
        settle(r.status, r.description);
    };

    const awaitingOtp = method === 'WALLET' && purchase?.status === 'AWAITING_OTP';
    const locked = busy || !!purchase;

    return (
        <AdminSheet visible={visible} onClose={onClose} title={title ?? t('Buy WaziPOS AI tokens')} subtitle={subtitle ?? t('Your own tokens for WaziPOS AI · 1 token = KES 1')} icon="flash-outline" dismissible={!busy} width={600}>
            {done === 'SUCCESS' ? (
                <View style={{ alignItems: 'center', gap: 10, paddingVertical: 16 }}>
                    <Ionicons name="checkmark-circle" size={54} color={C.strong} />
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>{t('{tokens} tokens added', { tokens: fmt(n(purchase?.tokens)) })}</Text>
                    <SheetButton label={doneLabel ?? t('Back to WaziPOS AI')} onPress={onClose} />
                </View>
            ) : (
                <View style={{ gap: 14 }}>
                    <ChoiceChips<Method>
                        label={t('Pay with')}
                        options={[
                            { value: 'MOBILE', label: t('M-Pesa / Airtel Money'), icon: 'phone-portrait-outline' },
                            ...(home.wallet.open ? [{ value: 'WALLET' as Method, label: t('My WaziPOS wallet'), icon: 'wallet-outline' as any }] : []),
                        ]}
                        value={method}
                        onChange={(m) => !locked && setMethod(m)}
                    />
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                        {packs.map((p) => {
                            const on = code === p.code;
                            return (
                                <Pressable
                                    key={p.code}
                                    disabled={locked}
                                    onPress={() => {
                                        setCode(p.code);
                                        setAmount('');
                                    }}
                                    style={{ flexGrow: 1, flexBasis: 150, borderRadius: 16, padding: 12, borderWidth: 1.5, borderColor: on ? theme.primary : border, backgroundColor: on ? `${theme.primary}14` : theme.panel, gap: 2 }}
                                >
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.5 }}>{p.label.toUpperCase()}</Text>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>{`KES ${fmt(n(p.pay_kes || p.kes))}`}</Text>
                                    <Text style={{ color: n(p.bonus) ? C.strong : theme.textDark, fontFamily: theme.font.bold, fontSize: 13 }}>
                                        {t('{tokens} tokens', { tokens: fmt(n(p.tokens)) })}
                                        {n(p.bonus) ? t(' · +{bonus} free', { bonus: fmt(n(p.bonus)) }) : ''}
                                    </Text>
                                </Pressable>
                            );
                        })}
                    </View>
                    <CustomTextField
                        label={t('Or another amount (KES)')}
                        value={amount}
                        onFocus={() => setCode('CUSTOM')}
                        onChangeText={(v: string) => {
                            setCode('CUSTOM');
                            setAmount(v.replace(/[^\d]/g, ''));
                        }}
                        keyboardType="number-pad"
                        placeholder={t('{min} or more', { min: fmt(minK) })}
                        editable={!locked}
                    />
                    {method === 'MOBILE' ? (
                        <CustomTextField
                            label={t('Pay from (any M-Pesa or Airtel Money number)')}
                            value={phone}
                            onChangeText={setPhone}
                            keyboardType="phone-pad"
                            placeholder="0712345678"
                            editable={!locked}
                        />
                    ) : null}
                    {awaitingOtp ? <CustomTextField label="OTP" value={otp} onChangeText={setOtp} keyboardType="number-pad" maxLength={8} /> : null}
                    {info ? (
                        <View className="flex-row items-start rounded-xl px-3 py-2.5" style={{ gap: 8, backgroundColor: `${theme.primary}14` }}>
                            <Ionicons name="information-circle" size={16} color={theme.primary} />
                            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>{info}</Text>
                        </View>
                    ) : null}
                    {err ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{err}</Text> : null}
                    {home.pricing.token_days ? (
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }}>
                            {t('Use these tokens by {day}. What is left then expires. Older tokens are used first.', { day: dayAfter(home.pricing.token_days) })}
                        </Text>
                    ) : null}
                    {awaitingOtp ? (
                        <FormRow>
                            <SheetButton label={t('New OTP')} variant="secondary" onPress={resend} grow />
                            <SheetButton label={t('Pay')} icon="lock-closed-outline" loading={busy} loadingLabel={t('Paying…')} disabled={!otp.trim()} onPress={confirmOtp} grow />
                        </FormRow>
                    ) : stalled ? (
                        <SheetButton label={t('Check again')} variant="secondary" onPress={checkAgain} />
                    ) : done === 'FAILED' ? (
                        <SheetButton
                            label={t('Try again')}
                            variant="secondary"
                            onPress={() => {
                                setPurchase(null);
                                setDone(null);
                                setErr(null);
                                setInfo(null);
                            }}
                        />
                    ) : (
                        <SheetButton
                            label={busy ? t('Waiting for payment…') : t('Pay KES {kes}', { kes: fmt(kes) })}
                            icon={method === 'WALLET' ? 'wallet-outline' : 'phone-portrait-outline'}
                            loading={busy}
                            loadingLabel={t('Waiting for payment…')}
                            disabled={locked || !kes}
                            onPress={pay}
                        />
                    )}
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13 }}>
                        {method === 'WALLET'
                            ? t('The money moves from your WaziPOS wallet to WaziPOS once you enter the OTP JamboPay sends you.')
                            : t('Anyone can pay for you: the prompt goes to the number above.')}
                    </Text>
                </View>
            )}
        </AdminSheet>
    );
}
