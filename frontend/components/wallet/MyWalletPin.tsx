// components/wallet/MyWalletPin.tsx
//
// Profile → Wallet → Wallet PIN: the signed-in person's OWN wallet PIN (the PIN that releases
// payouts from their wallet). They only enter PINs: the server always uses the phone on their
// account (backend payments/utils/wallet_pin_admin.manage_my_pin), so nobody can touch another
// person's wallet. Changing it needs the current PIN. PINs are cleared from the form once sent
// and are never stored or shown. JamboPay is asked only when the section is opened.

import { C } from '@/utils/looks';
import walletApi, { errorOf, isOk } from '@/api/walletApi';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { ActivityIndicator, Text, TextInput, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

type Mode = 'CHANGE' | 'SET';



/** JamboPay's /pin/check reply -> true / false when it says, else null (unknown). */
const hasPinFrom = (body: Record<string, any> | null | undefined): boolean | null => {
    if (!body || typeof body !== 'object') return null;
    for (const [k, v] of Object.entries(body)) {
        const key = k.toLowerCase();
        if (typeof v === 'boolean' && (key.includes('pin') || key === 'exists' || key === 'isset' || key === 'status')) return v;
    }
    const msg = String(body.message ?? '').toLowerCase();
    if (/(no|not).{0,12}pin|pin.{0,12}(not set|missing)/.test(msg)) return false;
    if (/pin.{0,12}(set|exists)|has.{0,6}pin/.test(msg)) return true;
    return null;
};

export default function MyWalletPin({
    theme,
    startOpen = false,
    initialMode,
    onDone,
}: {
    theme: any;
    /** Open at once (e.g. My Wallet after a payout was refused for having no PIN). */
    startOpen?: boolean;
    /** 'SET' when the server already said there is no PIN (no need to ask JamboPay). */
    initialMode?: Mode;
    /** Called after the PIN was set / changed. */
    onDone?: () => void;
}) {
    const [open, setOpen] = useState(startOpen);
    const [checking, setChecking] = useState(false);
    const [hasPin, setHasPin] = useState<boolean | null>(initialMode === 'SET' ? false : null);
    const [mode, setMode] = useState<Mode>(initialMode ?? 'CHANGE');
    const [current, setCurrent] = useState('');
    const [pin, setPin] = useState('');
    const [confirm, setConfirm] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

    const check = async () => {
        setChecking(true);
        try {
            const res: any = await walletApi.checkPin();
            if (isOk(res)) {
                const known = hasPinFrom(res.data?.wallet_pin?.jambopay);
                setHasPin(known);
                setMode(known === false ? 'SET' : 'CHANGE');
            } else setResult({ ok: false, text: errorOf(res, tx("Couldn't check your PIN.")) });
        } catch (e: any) {
            setResult({ ok: false, text: e?.message || 'Could not reach the server.' });
        } finally {
            setChecking(false);
        }
    };

    const toggle = () => {
        const next = !open;
        setOpen(next);
        setResult(null);
        if (next && hasPin === null && !checking) void check();
    };

    const four = (s: string) => /^\d{4}$/.test(s);
    const valid = four(pin) && pin === confirm && (mode === 'SET' || (four(current) && current !== pin));

    const submit = async () => {
        if (!valid || busy) return;
        setBusy(true);
        setResult(null);
        const sent = { current, pin };
        // Nothing keeps the PINs once they are sent.
        setCurrent('');
        setPin('');
        setConfirm('');
        try {
            const res: any = mode === 'SET' ? await walletApi.setPin(sent.pin) : await walletApi.changePin(sent.current, sent.pin);
            if (isOk(res)) {
                setResult({ ok: true, text: mode === 'SET' ? tx("Your wallet PIN is set.") : tx("Your wallet PIN was changed.") });
                setHasPin(true);
                setMode('CHANGE');
                onDone?.();
            } else setResult({ ok: false, text: errorOf(res, tx("Your PIN was not changed.")) });
        } catch (e: any) {
            setResult({ ok: false, text: e?.message || 'Could not reach the server.' });
        } finally {
            setBusy(false);
        }
    };

    const pinField = (label: string, value: string, set: (v: string) => void, a11y: string) => (
        <View style={{ flex: 1, minWidth: 120, gap: 4 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.5 }}>{label}</Text>
            <TextInput
                value={value}
                onChangeText={(t) => set(t.replace(/\D/g, '').slice(0, 4))}
                placeholder="••••"
                placeholderTextColor={theme.textDark}
                keyboardType="number-pad"
                secureTextEntry
                maxLength={4}
                autoComplete="off"
                textContentType="oneTimeCode"
                editable={!busy}
                accessibilityLabel={a11y}
                style={{ height: 44, borderRadius: 12, paddingHorizontal: 12, backgroundColor: theme.surfaceAlt ?? `${theme.primary}0d`, color: theme.text, fontFamily: theme.font.bold, fontSize: 16, letterSpacing: 4 }}
            />
        </View>
    );

    return (
        <View style={{ borderTopWidth: 1, borderTopColor: theme.border, paddingTop: 10, gap: 10 }}>
            <Pressable onPress={toggle} className="flex-row items-center" style={{ gap: 10 }} accessibilityRole="button">
                <Ionicons name="key-outline" size={17} color={theme.primary} />
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{tx('Wallet PIN')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {hasPin === true ? tx('Set · releases payouts from your wallet') : hasPin === false ? tx('Not set yet') : tx('Releases payouts from your wallet')}
                    </Text>
                </View>
                {checking ? <ActivityIndicator size="small" color={theme.primary} /> : <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={theme.textDark} />}
            </Pressable>

            {open ? (
                <View style={{ gap: 10 }}>
                    {hasPin === null && !checking ? (
                        // JamboPay didn't say clearly: let the person pick.
                        <View className="flex-row rounded-xl p-1" style={{ backgroundColor: `${theme.primary}0d`, alignSelf: 'flex-start' }}>
                            {(['CHANGE', 'SET'] as Mode[]).map((m) => (
                                <Pressable key={m} onPress={() => setMode(m)} className="px-3 h-8 rounded-lg justify-center" style={{ backgroundColor: mode === m ? theme.panel : 'transparent' }}>
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{m === 'CHANGE' ? tx('Change my PIN') : tx('Set my first PIN')}</Text>
                                </Pressable>
                            ))}
                        </View>
                    ) : null}
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {mode === 'SET'
                            ? tx('Choose a 4-digit PIN. You will enter it to release payouts from your wallet.')
                            : tx('Enter your current PIN, then the new one. Your phone number comes from your account.')}
                    </Text>
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        {mode === 'CHANGE' ? pinField('CURRENT PIN', current, setCurrent, tx("Current wallet PIN")) : null}
                        {pinField(mode === 'SET' ? 'PIN' : 'NEW PIN', pin, setPin, tx("New wallet PIN"))}
                        {pinField('CONFIRM', confirm, setConfirm, tx("Confirm new wallet PIN"))}
                    </View>
                    {confirm.length === 4 && confirm !== pin ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('The new PINs don\'t match')}</Text> : null}
                    {mode === 'CHANGE' && four(current) && current === pin ? (
                        <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('The new PIN must be different')}</Text>
                    ) : null}
                    <Pressable
                        onPress={submit}
                        disabled={!valid || busy}
                        className="flex-row items-center justify-center rounded-xl h-11"
                        style={{ backgroundColor: theme.primary, gap: 8, opacity: valid && !busy ? 1 : 0.45 }}
                        accessibilityRole="button"
                    >
                        {busy ? <ActivityIndicator color="#fff" /> : <Ionicons name="shield-checkmark-outline" size={17} color="#fff" />}
                        <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 14 }}>{mode === 'SET' ? tx('Set PIN') : tx('Change PIN')}</Text>
                    </Pressable>
                    {result ? <Text style={{ color: result.ok ? C.strong : C.danger, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{result.text}</Text> : null}
                </View>
            ) : null}
        </View>
    );
}
