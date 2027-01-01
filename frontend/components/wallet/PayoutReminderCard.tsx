// components/wallet/PayoutReminderCard.tsx
//
// An OPTIONAL payout reminder on a wallet: My Wallet (scope PERSONAL) and the business's
// collection wallet (scope BUSINESS, owner / administrator). Held money is paid into these
// wallets; moving it on to a payout account is the holder's choice. A reminder never moves
// money: the holder still starts each payout and confirms it with an OTP.
// Backend: payments/utils/payout_reminders.py (sent daily at 08:00).

import walletApi, { errorOf, isOk, type PayoutReminder, type PayoutReminderDetails, type ReminderAccount } from '@/api/walletApi';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { CustomTextField } from '@/components/common/CustomTextField';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t as tt } from '@/utils/i18n';

type Scope = 'PERSONAL' | 'BUSINESS';
type Frequency = PayoutReminder['frequency'];

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export default function PayoutReminderCard({ scope }: { scope: Scope }) {
    const t = useListTokens();
    const { theme } = t;
    const [loading, setLoading] = useState(true);
    const [hidden, setHidden] = useState(false);
    const [reminder, setReminder] = useState<PayoutReminder | null>(null);
    const [accounts, setAccounts] = useState<ReminderAccount[]>([]);
    const [editing, setEditing] = useState(false);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    const [frequency, setFrequency] = useState<Frequency>('WEEKLY');
    const [weekday, setWeekday] = useState('4');
    const [monthDay, setMonthDay] = useState('1');
    const [minBalance, setMinBalance] = useState('');
    const [account, setAccount] = useState('');
    const [email, setEmail] = useState(true);
    const [push, setPush] = useState(true);
    const [sms, setSms] = useState(false);

    const fill = (r: PayoutReminder | null) => {
        setFrequency(r?.frequency ?? 'WEEKLY');
        setWeekday(String(r?.weekday ?? 4));
        setMonthDay(String(r?.month_day ?? 1));
        setMinBalance(r?.min_balance ? String(Math.round(Number(r.min_balance))) : '');
        setAccount(r?.payout_account?.id ?? '');
        setEmail(r?.email ?? true);
        setPush(r?.push ?? true);
        setSms(r?.sms ?? false);
    };

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await walletApi.getPayoutReminder(scope);
            if (isOk(res)) {
                const d = res.data.payout_reminder;
                setReminder(d?.reminder ?? null);
                setAccounts(d?.payout_accounts ?? []);
                fill(d?.reminder ?? null);
                setHidden(false);
            } else setHidden(true); // no open wallet, or not allowed: nothing to show
        } catch {
            setHidden(true);
        } finally {
            setLoading(false);
        }
    }, [scope]);

    useEffect(() => {
        void load();
    }, [load]);

    const save = async () => {
        setErr(null);
        setBusy(true);
        try {
            const details: PayoutReminderDetails = {
                frequency,
                weekday: Number(weekday),
                month_day: Number(monthDay),
                min_balance: minBalance.trim(),
                payout_account: account,
                email,
                push,
                sms,
                is_active: true,
            };
            const res: any = await walletApi.savePayoutReminder(scope, details);
            if (!isOk(res)) return setErr(errorOf(res, tt('The reminder could not be saved.')));
            setReminder(res.data.payout_reminder);
            setEditing(false);
        } finally {
            setBusy(false);
        }
    };

    const remove = async () => {
        setBusy(true);
        try {
            const res: any = await walletApi.deletePayoutReminder(scope);
            if (!isOk(res)) return setErr(errorOf(res, tt('The reminder could not be removed.')));
            setReminder(null);
            fill(null);
            setEditing(false);
        } finally {
            setBusy(false);
        }
    };

    if (hidden) return null;

    const toggle = (label: string, on: boolean, set: (v: boolean) => void) => (
        <Pressable
            key={label}
            onPress={() => set(!on)}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            className="flex-row items-center rounded-lg px-3 py-2"
            style={{ gap: 6, borderWidth: 1, borderColor: on ? theme.primary : t.cardBorder, backgroundColor: on ? `${theme.primary}14` : 'transparent' }}
        >
            <Ionicons name={on ? 'checkbox' : 'square-outline'} size={16} color={on ? theme.primary : theme.textDark} />
            <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14.5 }}>{label}</Text>
        </Pressable>
    );

    return (
        <View className="rounded-2xl p-4" style={[{ backgroundColor: theme.panel, borderWidth: 1, borderColor: t.cardBorder, gap: 12 }, t.cardShadow]}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <Ionicons name="alarm-outline" size={18} color={theme.primary} />
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>{tt('Payout reminder (optional)')}</Text>
            </View>
            {loading ? (
                <ActivityIndicator color={theme.primary} />
            ) : !editing ? (
                <>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 15, lineHeight: 19 }}>
                        {reminder
                            ? `${reminder.summary}${reminder.payout_account ? ` · ${tt('to {account}', { account: `${reminder.payout_account.account_name} (${reminder.payout_account.account_number})` })}` : ''}`
                            : tt('Money paid to you stays in this wallet until you pay it out. Ask to be reminded on a schedule, or when the balance reaches an amount. You still confirm every payout with an OTP.')}
                    </Text>
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <SheetButton label={reminder ? tt('Change reminder') : tt('Set a reminder')} icon="alarm-outline" variant={reminder ? 'secondary' : 'primary'} onPress={() => setEditing(true)} />
                        {reminder ? <SheetButton label={tt('Stop reminding me')} icon="close-circle-outline" variant="ghost" loading={busy} loadingLabel={tt('Removing…')} onPress={remove} /> : null}
                    </View>
                </>
            ) : (
                <>
                    <ChoiceChips<Frequency>
                        label={tt('Remind me')}
                        options={[
                            { value: 'DAILY', label: tt('Daily') },
                            { value: 'WEEKLY', label: tt('Weekly') },
                            { value: 'MONTHLY', label: tt('Monthly') },
                            { value: 'NONE', label: tt('When the balance reaches an amount') },
                        ]}
                        value={frequency}
                        onChange={setFrequency}
                    />
                    {frequency === 'WEEKLY' ? (
                        <ChoiceChips<string> label={tt('On')} options={WEEKDAYS.map((d, i) => ({ value: String(i), label: tt(d) }))} value={weekday} onChange={setWeekday} />
                    ) : null}
                    {frequency === 'MONTHLY' ? (
                        <CustomTextField label={tt('Day of the month (1–28)')} value={monthDay} onChangeText={setMonthDay} keyboardType="number-pad" />
                    ) : null}
                    <CustomTextField
                        label={frequency === 'NONE' ? tt('Remind me when the balance reaches (KES)') : tt('Only if at least this is available (KES, optional)')}
                        value={minBalance}
                        onChangeText={setMinBalance}
                        keyboardType="number-pad"
                        placeholder="e.g. 5000"
                    />
                    {accounts.length ? (
                        <ChoiceChips<string>
                            label={tt('Pay out to (optional)')}
                            options={[{ value: '', label: tt('Decide when I pay out') }, ...accounts.map((a) => ({ value: a.id, label: `${a.account_name} · ${a.account_number}` }))]}
                            value={account}
                            onChange={setAccount}
                        />
                    ) : (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                            {tt('No payout accounts saved yet. They are optional: you can still pick where to pay out each time.')}
                        </Text>
                    )}
                    <View style={{ gap: 6 }}>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 14, letterSpacing: 0.5, textTransform: 'uppercase', paddingHorizontal: 2 }}>
                            {tt('Send it by')}
                        </Text>
                        <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                            {toggle(tt('App notification'), push, setPush)}
                            {toggle(tt('Email'), email, setEmail)}
                            {toggle(tt('SMS'), sms, setSms)}
                        </View>
                    </View>
                    {err ? (
                        <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: theme.dangerSoft }}>
                            <Text style={{ color: theme.danger, fontFamily: theme.font.medium, fontSize: 14.5 }}>{err}</Text>
                        </View>
                    ) : null}
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        <SheetButton label={tt('Save reminder')} icon="checkmark" loading={busy} onPress={save} />
                        <SheetButton
                            label={tt('Cancel')}
                            variant="ghost"
                            onPress={() => {
                                fill(reminder);
                                setErr(null);
                                setEditing(false);
                            }}
                        />
                    </View>
                </>
            )}
        </View>
    );
}
