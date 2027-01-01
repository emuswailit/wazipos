// components/admin/jambopay/EscrowPinCard.tsx
//
// System super admin (JamboPay screen): the WaziPOS escrow's PIN. Automatic escrow releases
// (goods -> seller, delivery done -> rider / courier) are released with this PIN, which the
// server reads from backend/.env (WAZIPOS_SYSTEM_TILL_PIN). Here the super admin can:
//   - see whether the PIN is loaded (masked: length + fingerprint) and accepted by JamboPay
//   - check the .env PIN with JamboPay (3 checks per 15 minutes; a refused PIN is never retried)
//   - set the escrow profile's first PIN, or change it (typed here, sent to JamboPay, never stored)
//   - pause / resume automatic releases
// A changed PIN must then be put in .env and the services restarted; until then the old PIN is
// never tried. Backend: payments/utils/escrow_pin_admin.py (POST /payments/admin/wallet-pin).

import { C } from '@/utils/looks';
import jambopayAccountsApi, { errorOf, isOk, type EscrowPinAction, type EscrowPinStatus, type PinAccount } from '@/api/jambopayAccountsApi';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import { useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { t as tx } from '@/utils/i18n';




const STATE_COLOR: Record<EscrowPinStatus['state'], string> = {
    get ON() { return C.strong; },
    get PAUSED() { return C.quiet; },
    get NO_PIN() { return C.quiet; },
    get REFUSED() { return C.danger; },
    get OFF() { return C.subtle; },
    get NO_ESCROW() { return C.danger; },
    get INACTIVE() { return C.subtle; },
};
const STATE_LABEL: Record<EscrowPinStatus['state'], string> = {
    ON: 'Automatic releases on',
    PAUSED: 'Paused',
    NO_PIN: 'No PIN in .env',
    REFUSED: 'Stopped: PIN refused',
    OFF: 'Switched off',
    NO_ESCROW: 'No account recorded',
    INACTIVE: 'Not used for payouts now',
};

type PinMode = null | 'EscrowSetPin' | 'EscrowChangePin';

/** `account`: ESCROW (the escrow) or COLLECTION (the WaziPOS collection account). */
export default function EscrowPinCard({ account = 'ESCROW' }: { account?: PinAccount }) {
    const isCollection = account === 'COLLECTION';
    const { theme, border, inputBg } = useListTokens();
    const [s, setS] = useState<EscrowPinStatus | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const [msg, setMsg] = useState<{ ok: boolean; text: string; note?: string } | null>(null);
    const [mode, setMode] = useState<PinMode>(null);
    const [pin, setPin] = useState('');
    const [confirm, setConfirm] = useState('');

    const run = useCallback(async (action: EscrowPinAction, sentPin?: string) => {
        setBusy(action);
        if (action !== 'EscrowPinStatus') setMsg(null);
        try {
            const res: any = await jambopayAccountsApi.escrowPin(action, sentPin, account);
            if (isOk(res)) {
                const data: EscrowPinStatus = res.data.wallet_pin;
                setS(data);
                if (action !== 'EscrowPinStatus') setMsg({ ok: true, text: res.data.response_message || tx('Done'), note: data?.note });
                return true;
            }
            setMsg({ ok: false, text: errorOf(res, tx('JamboPay did not accept that.')) });
        } catch (e: any) {
            setMsg({ ok: false, text: e?.message || tx('Could not reach the server.') });
        } finally {
            setBusy(null);
        }
        return false;
    }, [account]);

    useEffect(() => {
        void run('EscrowPinStatus');
    }, [run]);

    const submitPin = async () => {
        if (!mode || !/^\d{4}$/.test(pin) || confirm !== pin) return;
        const sent = pin;
        // Nothing keeps the PIN after it is sent.
        setPin('');
        setConfirm('');
        if (await run(mode, sent)) setMode(null);
    };

    const field = (props: React.ComponentProps<typeof TextInput>) => (
        <TextInput
            placeholderTextColor={theme.textDark}
            editable={!busy}
            keyboardType="number-pad"
            secureTextEntry
            maxLength={4}
            autoComplete="off"
            textContentType="oneTimeCode"
            {...props}
            style={{ flex: 1, minWidth: 140, height: 44, borderRadius: 12, paddingHorizontal: 12, backgroundColor: inputBg, color: theme.text, fontFamily: theme.font.semibold, fontSize: 15 }}
        />
    );

    const button = (label: string, icon: any, onPress: () => void, opts: { key: string; disabled?: boolean; ghost?: boolean } ) => (
        <Pressable
            key={opts.key}
            onPress={onPress}
            disabled={!!busy || opts.disabled}
            className="flex-row items-center gap-2 rounded-xl px-3"
            style={{
                height: 38,
                backgroundColor: opts.ghost ? 'transparent' : theme.primary,
                borderWidth: opts.ghost ? 1 : 0,
                borderColor: border,
                opacity: busy || opts.disabled ? 0.5 : 1,
            }}
            accessibilityRole="button"
        >
            {busy === opts.key ? <ActivityIndicator size="small" color={opts.ghost ? theme.primary : '#fff'} /> : <Ionicons name={icon} size={15} color={opts.ghost ? theme.primary : '#fff'} />}
            <Text style={{ color: opts.ghost ? theme.primary : '#fff', fontFamily: theme.font.bold, fontSize: 13.5 }}>{label}</Text>
        </Pressable>
    );

    const row = (label: string, value: string, color?: string) => (
        <View className="flex-row" style={{ gap: 8 }}>
            <Text style={{ width: 130, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{label}</Text>
            <Text style={{ flex: 1, color: color ?? theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }} selectable>
                {value}
            </Text>
        </View>
    );

    const color = s ? STATE_COLOR[s.state] : theme.textDark;
    const pinOk = /^\d{4}$/.test(pin) && confirm === pin;

    return (
        <View className="rounded-2xl p-4" style={{ borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 10 }}>
            <View className="flex-row items-center gap-2">
                <Ionicons name="lock-closed-outline" size={18} color={theme.primary} />
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{isCollection ? tx('Collection account PIN & automatic payouts') : tx('Escrow PIN & automatic releases')}</Text>
                {s ? (
                    <View className="rounded-full px-2 py-1" style={{ backgroundColor: color + '1f' }}>
                        <Text style={{ color, fontFamily: theme.font.bold, fontSize: 13 }}>{tx(STATE_LABEL[s.state])}</Text>
                    </View>
                ) : null}
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                {isCollection
                    ? tx('While WaziPOS collects every payment into its collection account, the payouts to businesses\' and people\'s payout accounts go out by themselves with this PIN. The PIN is kept only in the server\'s .env file: it is never stored or shown here.')
                    : tx('Payouts the system makes due from the WaziPOS escrow (goods to sellers, delivery pay to riders and couriers) go out by themselves with this PIN. The PIN is kept only in the server\'s .env file: it is never stored or shown here.')}
            </Text>

            {!s ? (
                <ActivityIndicator color={theme.primary} />
            ) : (
                <View style={{ gap: 5 }}>
                    <Text style={{ color, fontFamily: theme.font.bold, fontSize: 13.5 }}>{s.state_text}</Text>
                    {row(isCollection ? tx('Collection account') : tx('Escrow account'), s.escrow_account || tx('Not recorded'))}
                    {row(tx('Profile phone'), s.holder_phone || tx('Not set ({key})', { key: s.phone_key || (isCollection ? 'WAZIPOS_COLLECTION_PHONE' : 'WAZIPOS_SYSTEM_TILL_PHONE') }), s.holder_phone ? undefined : C.danger)}
                    {row(tx('PIN in .env'), s.pin_loaded ? s.pin_description : tx('None'), s.pin_loaded ? undefined : C.quiet)}
                    {row(
                        tx('JamboPay says'),
                        s.pin_refused ? s.pin_refused : s.pin_accepted ? tx('PIN accepted') : s.pin_loaded ? tx('Not checked yet') : '—',
                        s.pin_refused ? C.danger : s.pin_accepted ? C.strong : undefined,
                    )}
                    {s.active === false ? null : row(tx('Waiting to release'), tx('{count} payout(s), {total}', { count: s.due_count, total: formatKES(s.due_total) }))}
                </View>
            )}

            {s ? (
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    {button(tx('Check .env PIN'), 'shield-checkmark-outline', () => void run('EscrowCheckEnvPin'), { key: 'EscrowCheckEnvPin', disabled: !s.pin_loaded || !s.holder_phone })}
                    {button(tx('Set first PIN'), 'key-outline', () => { setMode(mode === 'EscrowSetPin' ? null : 'EscrowSetPin'); setMsg(null); }, { key: 'EscrowSetPin', ghost: true, disabled: !s.holder_phone })}
                    {button(tx('Change PIN'), 'create-outline', () => { setMode(mode === 'EscrowChangePin' ? null : 'EscrowChangePin'); setMsg(null); }, { key: 'EscrowChangePin', ghost: true, disabled: !s.holder_phone })}
                    {s.active === false
                        ? null
                        : s.paused
                        ? button(tx('Resume automatic releases'), 'play-outline', () => void run('EscrowResumeAutoRelease'), { key: 'EscrowResumeAutoRelease' })
                        : button(tx('Pause automatic releases'), 'pause-outline', () => void run('EscrowPauseAutoRelease'), { key: 'EscrowPauseAutoRelease', ghost: true })}
                    {button(tx('Refresh'), 'refresh-outline', () => void run('EscrowPinStatus'), { key: 'EscrowPinStatus', ghost: true })}
                </View>
            ) : null}

            {mode ? (
                <View style={{ gap: 8 }}>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {mode === 'EscrowSetPin'
                            ? (isCollection ? tx('Give the collection account\'s profile its first PIN at JamboPay.') : tx('Give the escrow profile its first PIN at JamboPay.'))
                            : isCollection
                            ? tx('Change the collection account\'s PIN at JamboPay. Afterwards put the same PIN in .env as {key} and restart; until then automatic payouts wait.', { key: s?.pin_key || 'WAZIPOS_COLLECTION_PIN' })
                            : tx('Change the escrow profile\'s PIN at JamboPay. Afterwards put the same PIN in .env and restart; until then automatic releases wait.')}
                    </Text>
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        {field({ value: pin, onChangeText: (t) => setPin(t.replace(/\D/g, '').slice(0, 4)), placeholder: tx('New PIN (4 digits)'), accessibilityLabel: tx('New PIN') })}
                        {field({ value: confirm, onChangeText: (t) => setConfirm(t.replace(/\D/g, '').slice(0, 4)), placeholder: tx('Same 4 digits'), accessibilityLabel: tx('Confirm PIN') })}
                    </View>
                    {confirm.length === 4 && confirm !== pin ? (
                        <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{tx("The two PINs don't match")}</Text>
                    ) : null}
                    <View className="flex-row" style={{ gap: 8 }}>
                        {button(mode === 'EscrowSetPin' ? tx('Set PIN') : tx('Change PIN'), 'shield-checkmark-outline', () => void submitPin(), { key: mode, disabled: !pinOk })}
                        {button(tx('Cancel'), 'close-outline', () => { setMode(null); setPin(''); setConfirm(''); }, { key: 'cancel', ghost: true })}
                    </View>
                </View>
            ) : null}

            {msg ? (
                <View className="rounded-xl px-3 py-2" style={{ backgroundColor: (msg.ok ? C.strong : C.danger) + '1a', gap: 3 }}>
                    <Text style={{ color: msg.ok ? C.strong : C.danger, fontFamily: theme.font.bold, fontSize: 14 }}>{msg.text}</Text>
                    {msg.note ? <Text style={{ color: C.quiet, fontFamily: theme.font.bold, fontSize: 13 }}>{msg.note}</Text> : null}
                </View>
            ) : null}
        </View>
    );
}
