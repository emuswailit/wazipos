// components/account/PhoneNumbers.tsx
//
// My phone numbers: the account phone plus up to 3 ADDITIONAL numbers, each
// confirmed with its own SMS code (backend authentication/utils/extra_phones.py).
//   - PhoneChooser: the list, with "Add another number"; with `value`/`onChange`
//     it is also a picker (My Wallet → which number the wallet is opened on —
//     only confirmed numbers can be picked).
//   - PhoneNumbersCard: Profile → Phone numbers (manage them, no picking).

import { C } from '@/utils/looks';
import verifyApi, { type MyPhone, type MyPhones } from '@/api/verifyApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
const errorOf = (res: any, fallback: string) => {
    const e = Array.isArray(res?.data?.errors) ? res.data.errors : [];
    return (e.length ? e.join(' ') : null) || res?.data?.response_message || res?.problem || fallback;
};
const networkLabel = (n: MyPhone['network']) => (n === 'MPESA' ? 'M-Pesa' : n === 'AIRTELMONEY' ? 'Airtel Money' : null);

export function PhoneChooser({
    phones,
    onPhonesChanged,
    value,
    onChange,
    hint,
}: {
    phones: MyPhones;
    onPhonesChanged: (p: MyPhones) => void;
    /** Picker mode: the picked phone id ("primary" or an additional phone's id). */
    value?: string;
    onChange?: (id: string) => void;
    hint?: string;
}) {
    const { theme } = useListTokens();
    const picking = !!onChange;
    const [adding, setAdding] = useState(false);
    const rows = [phones.primary, ...phones.extra];

    return (
        <View style={{ gap: 8 }}>
            {hint ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>{hint}</Text> : null}
            {rows.map((p) => (
                <PhoneRow
                    key={p.id}
                    phone={p}
                    picked={picking && value === p.id}
                    onPick={picking && p.verified ? () => onChange?.(p.id) : undefined}
                    onPhonesChanged={(next) => {
                        onPhonesChanged(next);
                        // Just confirmed while picking: pick it.
                        const now = next.extra.find((x) => x.id === p.id);
                        if (picking && now?.verified && !p.verified) onChange?.(p.id);
                    }}
                />
            ))}
            {adding ? (
                <AddPhone
                    onCancel={() => setAdding(false)}
                    onAdded={(next) => {
                        onPhonesChanged(next);
                        setAdding(false);
                    }}
                />
            ) : phones.extra.length < phones.max_extra ? (
                <Pressable onPress={() => setAdding(true)} className="flex-row items-center" style={{ gap: 6, paddingVertical: 6 }}>
                    <Ionicons name="add-circle-outline" size={18} color={theme.primary} />
                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>
                        {picking ? tx('Use another number') : tx('Add another number')}
                    </Text>
                </Pressable>
            ) : null}
        </View>
    );
}

function PhoneRow({
    phone,
    picked,
    onPick,
    onPhonesChanged,
}: {
    phone: MyPhone;
    picked: boolean;
    onPick?: () => void;
    onPhonesChanged: (p: MyPhones) => void;
}) {
    const t = useListTokens();
    const { theme } = t;
    const router = useRouter();
    const alert = useAlert();
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState<null | 'confirm' | 'resend' | 'remove'>(null);
    const [err, setErr] = useState<string | null>(null);
    const primary = phone.id === 'primary';
    const net = networkLabel(phone.network);

    const run = async (kind: 'confirm' | 'resend' | 'remove', call: () => Promise<any>, ok?: string) => {
        setBusy(kind);
        setErr(null);
        try {
            const res: any = await call();
            if (isOk(res)) {
                onPhonesChanged(res.data.phones);
                setCode('');
                if (ok) alert(tx('Done'), ok, undefined, 'success');
            } else setErr(errorOf(res, tx("Not done.")));
        } catch (e: any) {
            setErr(e?.message || tx('Could not reach the server.'));
        } finally {
            setBusy(null);
        }
    };

    return (
        <Pressable
            onPress={onPick}
            disabled={!onPick}
            className="rounded-xl px-3 py-2.5"
            style={{
                borderWidth: picked ? 2 : 1,
                borderColor: picked ? theme.primary : t.cardBorder,
                backgroundColor: picked ? `${theme.primary}12` : 'transparent',
                gap: 8,
            }}
        >
            <View className="flex-row items-center" style={{ gap: 10 }}>
                {onPick !== undefined || picked ? (
                    <Ionicons name={picked ? 'radio-button-on' : 'radio-button-off'} size={18} color={picked ? theme.primary : theme.textDark} />
                ) : (
                    <Ionicons name="call-outline" size={16} color={theme.textDark} />
                )}
                <View className="flex-1 min-w-0">
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{phone.phone || tx('No phone number yet')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {[primary ? 'Account phone' : phone.label || 'Additional number', net, phone.is_wallet_phone ? 'Wallet number' : null]
                            .filter(Boolean)
                            .join(' · ')}
                    </Text>
                </View>
                <Text style={{ color: phone.verified ? C.strong : C.quiet, fontFamily: theme.font.bold, fontSize: 12.5 }}>
                    {phone.verified ? tx('Confirmed') : tx('Not confirmed')}
                </Text>
            </View>

            {primary && !phone.verified ? (
                <SheetButton label={tx('Confirm my account phone')} icon="call-outline" variant="secondary" onPress={() => router.push('/(tabs)/profile' as any)} />
            ) : null}

            {!primary && !phone.verified ? (
                <View style={{ gap: 8 }}>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {phone.code_pending ? tx('Enter the 6-digit code we texted to this number.') : tx('The code expired. Send a new one.')}
                    </Text>
                    {phone.code_pending ? (
                        <CustomTextField value={code} onChangeText={(x) => setCode(x.replace(/\D/g, '').slice(0, 6))} placeholder={tx('Code')} keyboardType="number-pad" />
                    ) : null}
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        {phone.code_pending ? (
                            <SheetButton
                                label={tx('Confirm')}
                                icon="checkmark-circle-outline"
                                loading={busy === 'confirm'}
                                loadingLabel={tx('Checking…')}
                                disabled={code.length !== 6}
                                onPress={() => run('confirm', () => verifyApi.confirmExtraPhone(phone.id, code))}
                            />
                        ) : null}
                        <SheetButton label={tx('Send a new code')} variant="secondary" loading={busy === 'resend'} loadingLabel={tx('Sending…')} onPress={() => run('resend', () => verifyApi.resendPhoneCode(phone.id))} />
                        <SheetButton label={tx('Remove')} variant="ghost" loading={busy === 'remove'} loadingLabel={tx('Removing…')} onPress={() => run('remove', () => verifyApi.removePhone(phone.id))} />
                    </View>
                </View>
            ) : null}

            {!primary && phone.verified && !phone.is_wallet_phone && !onPick ? (
                <SheetButton label={tx('Remove')} variant="ghost" icon="trash-outline" loading={busy === 'remove'} loadingLabel={tx('Removing…')} onPress={() => run('remove', () => verifyApi.removePhone(phone.id), tx("Number removed."))} />
            ) : null}

            {err ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{err}</Text> : null}
        </Pressable>
    );
}

function AddPhone({ onCancel, onAdded }: { onCancel: () => void; onAdded: (p: MyPhones) => void }) {
    const t = useListTokens();
    const { theme } = t;
    const [phone, setPhone] = useState('');
    const [label, setLabel] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    const send = async () => {
        setBusy(true);
        setErr(null);
        try {
            const res: any = await verifyApi.addPhone(phone.trim(), label.trim() || undefined);
            if (isOk(res)) onAdded(res.data.phones);
            else setErr(errorOf(res, tx("The code could not be sent.")));
        } catch (e: any) {
            setErr(e?.message || tx('Could not reach the server.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <View className="rounded-xl p-3" style={{ borderWidth: 1, borderColor: t.cardBorder, gap: 10 }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('Add a phone number')}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>
                {tx('A Safaricom or Airtel number you use. We text it a code to confirm it’s yours; it’s then saved as an additional number on your account.')}
            </Text>
            <CustomTextField label={tx('Phone number')} required value={phone} onChangeText={setPhone} placeholder="0712345678" keyboardType="phone-pad" />
            <CustomTextField label={tx('Name it (optional)')} value={label} onChangeText={(x) => setLabel(x.slice(0, 40))} placeholder={tx('e.g. Work line')} />
            {err ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{err}</Text> : null}
            <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                <SheetButton label={tx('Send code')} icon="chatbubble-ellipses-outline" loading={busy} loadingLabel={tx('Sending…')} disabled={phone.trim().length < 9} onPress={send} />
                <SheetButton label={tx('Cancel')} variant="ghost" onPress={onCancel} />
            </View>
        </View>
    );
}

/** Profile → Phone numbers. */
export default function PhoneNumbersCard() {
    const { theme } = useListTokens();
    const [phones, setPhones] = useState<MyPhones | null>(null);
    const [err, setErr] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const res: any = await verifyApi.myPhones();
            if (isOk(res)) {
                setPhones(res.data.phones);
                setErr(null);
            } else setErr(errorOf(res, tx("Could not load your phone numbers.")));
        } catch (e: any) {
            setErr(e?.message || tx('Could not reach the server.'));
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    if (err) return <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{err}</Text>;
    if (!phones) return <ActivityIndicator color={theme.primary} />;
    return <PhoneChooser phones={phones} onPhonesChanged={setPhones} hint={tx('Additional numbers are confirmed by SMS code. You can open your WaziPOS wallet on one of them.')} />;
}
