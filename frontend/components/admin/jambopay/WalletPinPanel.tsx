// components/admin/jambopay/WalletPinPanel.tsx
//
// System super admin (JamboPay screen): a JamboPay wallet profile's PIN, by its phone number —
// check whether it has one, check a PIN is right, set a first PIN, or change it.
// Backend: POST /payments/admin/wallet-pin (payments/utils/wallet_pin_admin.py). PINs go
// straight to JamboPay; they are never stored, logged or shown back, and the fields are
// cleared after every request. PIN checks are limited to 3 per phone per 15 minutes.

import jambopayAccountsApi, { errorOf, isOk, type WalletPinAction, type WalletPinResult } from '@/api/jambopayAccountsApi';
import { useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { t as tx, tr } from '@/utils/i18n';

const ACTIONS: { key: WalletPinAction; label: string; hint: string }[] = [
    { key: 'CheckWalletPin', label: 'Has a PIN?', hint: 'Does this profile have a PIN set?' },
    { key: 'ValidateWalletPin', label: 'Check PIN', hint: 'Is this PIN right for the profile?' },
    { key: 'SetWalletPin', label: 'Set PIN', hint: 'Give a profile with no PIN its first PIN.' },
    { key: 'UpdateWalletPin', label: 'Change PIN', hint: "Change the profile's PIN." },
];

const RED = '#f43f5e';
const GREEN = '#10b981';
const AMBER = '#f59e0b';

const normalisePhone = (raw: string) => {
    const d = raw.replace(/\D/g, '');
    if (d.length === 10 && d.startsWith('0')) return '254' + d.slice(1);
    return d;
};
const validPhone = (raw: string) => /^254[17]\d{8}$/.test(normalisePhone(raw));

/** JamboPay's reply as short "key: value" lines (nested values flattened). */
const describe = (body: Record<string, any> | null | undefined): string[] => {
    if (!body || typeof body !== 'object') return [];
    return Object.entries(body)
        .filter(([, v]) => v !== null && v !== undefined && v !== '')
        .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join('; ') : typeof v === 'object' ? JSON.stringify(v) : String(v)}`);
};

export default function WalletPinPanel() {
    const { theme, border, chipBg, inputBg } = useListTokens();
    const [action, setAction] = useState<WalletPinAction>('CheckWalletPin');
    const [phone, setPhone] = useState('');
    const [pin, setPin] = useState('');
    const [confirm, setConfirm] = useState('');
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<{ ok: boolean; title: string; lines: string[]; note?: string } | null>(null);

    const needsPin = action !== 'CheckWalletPin';
    const needsConfirm = action === 'SetWalletPin' || action === 'UpdateWalletPin';
    const phoneOk = validPhone(phone);
    const pinOk = !needsPin || /^\d{4}$/.test(pin);
    const confirmOk = !needsConfirm || confirm === pin;
    const canSubmit = !busy && phoneOk && pinOk && confirmOk;

    const pick = (a: WalletPinAction) => {
        setAction(a);
        setPin('');
        setConfirm('');
        setResult(null);
    };

    const submit = async () => {
        if (!canSubmit) return;
        setBusy(true);
        setResult(null);
        const sentPin = needsPin ? pin : undefined;
        // Clear the PIN fields straight away: nothing keeps the PIN after it is sent.
        setPin('');
        setConfirm('');
        try {
            const res: any = await jambopayAccountsApi.walletPin(action, normalisePhone(phone), sentPin);
            if (isOk(res)) {
                const data: WalletPinResult = res.data.wallet_pin;
                setResult({ ok: true, title: res.data.response_message || 'Done', lines: describe(data?.jambopay), note: data?.note });
            } else {
                setResult({ ok: false, title: errorOf(res, tx("JamboPay did not accept that.")), lines: [] });
            }
        } catch (e: any) {
            setResult({ ok: false, title: e?.message || 'Could not reach the server.', lines: [] });
        } finally {
            setBusy(false);
        }
    };

    const field = (props: React.ComponentProps<typeof TextInput>) => (
        <TextInput
            placeholderTextColor={theme.textDark}
            editable={!busy}
            {...props}
            style={[{ height: 44, borderRadius: 12, paddingHorizontal: 12, backgroundColor: inputBg, color: theme.text, fontFamily: theme.font.semibold, fontSize: 15 }, props.style as any]}
        />
    );

    const current = ACTIONS.find((a) => a.key === action)!;

    return (
        <View className="rounded-2xl p-4" style={{ borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 10 }}>
            <View className="flex-row items-center gap-2">
                <Ionicons name="key-outline" size={18} color={theme.primary} />
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{tx('Wallet PINs')}</Text>
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                {tx('Manage the PIN of any JamboPay wallet profile by its phone number. PINs go straight to JamboPay and are never stored or shown.')}
            </Text>

            {/* What to do */}
            <View className="flex-row flex-wrap rounded-xl p-1" style={{ backgroundColor: chipBg, alignSelf: 'flex-start' }}>
                {ACTIONS.map((a) => (
                    <Pressable key={a.key} onPress={() => pick(a.key)} disabled={busy} className="px-3 h-8 rounded-lg justify-center" style={{ backgroundColor: action === a.key ? theme.panel : 'transparent' }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12 }}>{tr(a.label)}</Text>
                    </Pressable>
                ))}
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{current.hint}</Text>

            {/* Phone */}
            <View style={{ gap: 4 }}>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 11, letterSpacing: 0.5 }}>{tx('PROFILE PHONE NUMBER')}</Text>
                {field({
                    value: phone,
                    onChangeText: (t) => setPhone(t.replace(/[^\d+ ]/g, '')),
                    placeholder: tx('0712345678 or 254712345678'),
                    keyboardType: 'phone-pad',
                    autoComplete: 'off',
                    accessibilityLabel: tx('Wallet profile phone number'),
                })}
                {phone && !phoneOk ? <Text style={{ color: RED, fontFamily: theme.font.medium, fontSize: 11.5 }}>{tx('Enter a Kenyan number, e.g. 0712345678')}</Text> : null}
            </View>

            {/* PIN (not for "Has a PIN?") */}
            {needsPin ? (
                <View className="flex-row flex-wrap gap-2">
                    <View style={{ flex: 1, minWidth: 160, gap: 4 }}>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 11, letterSpacing: 0.5 }}>
                            {action === 'UpdateWalletPin' ? tx('NEW PIN') : tx('PIN')}
                        </Text>
                        {field({
                            value: pin,
                            onChangeText: (t) => setPin(t.replace(/\D/g, '').slice(0, 4)),
                            placeholder: tx('4 digits'),
                            keyboardType: 'number-pad',
                            secureTextEntry: true,
                            maxLength: 4,
                            autoComplete: 'off',
                            textContentType: 'oneTimeCode',
                            accessibilityLabel: action === 'UpdateWalletPin' ? tx('New PIN') : 'PIN',
                        })}
                    </View>
                    {needsConfirm ? (
                        <View style={{ flex: 1, minWidth: 160, gap: 4 }}>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 11, letterSpacing: 0.5 }}>{tx('CONFIRM PIN')}</Text>
                            {field({
                                value: confirm,
                                onChangeText: (t) => setConfirm(t.replace(/\D/g, '').slice(0, 4)),
                                placeholder: tx('Same 4 digits'),
                                keyboardType: 'number-pad',
                                secureTextEntry: true,
                                maxLength: 4,
                                autoComplete: 'off',
                                textContentType: 'oneTimeCode',
                                accessibilityLabel: tx('Confirm PIN'),
                            })}
                        </View>
                    ) : null}
                </View>
            ) : null}
            {needsConfirm && confirm.length === 4 && confirm !== pin ? (
                <Text style={{ color: RED, fontFamily: theme.font.medium, fontSize: 11.5 }}>{tx('The two PINs don\'t match')}</Text>
            ) : null}
            {action === 'ValidateWalletPin' ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>
                    {tx('Up to 3 checks per phone every 15 minutes, so a profile can\'t be locked by wrong guesses.')}
                </Text>
            ) : null}

            <Pressable
                onPress={submit}
                disabled={!canSubmit}
                className="flex-row items-center justify-center gap-2 rounded-xl"
                style={{ height: 44, backgroundColor: theme.primary, opacity: canSubmit ? 1 : 0.45 }}
                accessibilityRole="button"
            >
                {busy ? <ActivityIndicator size="small" color="#fff" /> : <Ionicons name="shield-checkmark-outline" size={16} color="#fff" />}
                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13.5 }}>{current.label}</Text>
            </Pressable>

            {result ? (
                <View className="rounded-xl px-3 py-2" style={{ backgroundColor: (result.ok ? GREEN : RED) + '1a', gap: 3 }}>
                    <Text style={{ color: result.ok ? GREEN : RED, fontFamily: theme.font.bold, fontSize: 13 }}>{result.title}</Text>
                    {result.lines.map((l, i) => (
                        <Text key={i} style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 12 }} selectable>
                            {l}
                        </Text>
                    ))}
                    {result.note ? <Text style={{ color: AMBER, fontFamily: theme.font.bold, fontSize: 12 }}>{result.note}</Text> : null}
                </View>
            ) : null}
        </View>
    );
}
