// components/wallet/MyJambopayAccountsCard.tsx
//
// Profile → "My JamboPay accounts": every JamboPay account held on the person's OWN confirmed
// phone numbers (walletApi.jambopayAccounts → backend payments/utils/my_jambopay_accounts.py).
// The server picks the numbers (account phone once confirmed + SMS-confirmed extra phones); the
// app never sends one. The ID number arrives masked and only the year of birth is given.
// Answers are kept 60 s on the server, so refreshing more often shows the same reading.
// Accounts WaziPOS ties to this person (their wallet, a collection wallet they hold) are named;
// accounts opened through another JamboPay partner are marked so. Tapping an account opens its
// page (/jambopayAccount/<number>: payouts, PIN, recent activity).

import walletApi, { errorOf, isOk, type MyJambopayAccounts } from '@/api/walletApi';
import { useListTokens } from '@/components/common/listScreen';
import { useRouter } from 'expo-router';
import { kes } from '@/components/wallet/WalletOverview';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

const pretty = (phone: string) => (/^254\d{9}$/.test(phone) ? `0${phone.slice(3, 6)} ${phone.slice(6, 9)} ${phone.slice(9)}` : phone);

export default function MyJambopayAccountsCard() {
    const tk = useListTokens();
    const { theme } = tk;
    const [data, setData] = useState<MyJambopayAccounts | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [open, setOpen] = useState<Record<string, boolean>>({});
    const router = useRouter();

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await walletApi.jambopayAccounts();
            if (isOk(res)) {
                setData(res.data.jambopay_accounts);
                setError(null);
            } else setError(errorOf(res, t('Could not read your JamboPay accounts.')));
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const checked = data ? new Date(data.checked_at) : null;
    const hasPhones = !!data?.phones.length;

    return (
        <View style={{ gap: 12 }}>
            <View className="flex-row items-center" style={{ gap: 10 }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                    {data && hasPhones ? (
                        <>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>{kes(data.total_balance)}</Text>
                            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                                {[
                                    t('{count} accounts', { count: data.count }),
                                    checked && !Number.isNaN(checked.getTime())
                                        ? t('checked {time}', { time: checked.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) })
                                        : null,
                                ]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </Text>
                        </>
                    ) : (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                            {loading ? t('Looking up your JamboPay accounts…') : t('JamboPay accounts on your confirmed phone numbers.')}
                        </Text>
                    )}
                </View>
                <Pressable
                    onPress={() => void load()}
                    disabled={loading}
                    accessibilityRole="button"
                    accessibilityLabel={t('Refresh')}
                    className="w-9 h-9 rounded-xl items-center justify-center"
                    style={{ backgroundColor: tk.chipBg, opacity: loading ? 0.6 : 1 }}
                >
                    {loading ? <ActivityIndicator size="small" color={theme.primary} /> : <Ionicons name="refresh" size={16} color={theme.text} />}
                </Pressable>
            </View>

            {error ? <Text style={{ color: '#f43f5e', fontFamily: theme.font.medium, fontSize: 12.5 }}>{error}</Text> : null}

            {data?.phone_unconfirmed ? (
                <View className="flex-row items-center rounded-xl px-3 py-2.5" style={{ gap: 8, backgroundColor: '#f59e0b1a' }}>
                    <Ionicons name="information-circle-outline" size={16} color="#b45309" />
                    <Text style={{ flex: 1, color: '#b45309', fontFamily: theme.font.medium, fontSize: 12 }}>
                        {t('Confirm your account phone to see the JamboPay accounts on it.')}
                    </Text>
                </View>
            ) : null}

            {data && !hasPhones && !data.phone_unconfirmed ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{t('You have no confirmed phone numbers yet.')}</Text>
            ) : null}

            {data?.phones.map((p) => {
                const name = p.holder ? `${p.holder.first_name ?? ''} ${p.holder.last_name ?? ''}`.trim() : '';
                const showHolder = !!open[p.phone];
                return (
                    <View key={p.phone} className="rounded-2xl p-3.5" style={{ gap: 10, borderWidth: 1, borderColor: tk.cardBorder }}>
                        <View className="flex-row items-center" style={{ gap: 10 }}>
                            <Ionicons name="call-outline" size={16} color={theme.primary} />
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{pretty(p.phone)}</Text>
                                <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 11.5 }}>
                                    {[t(p.label), name || null].filter(Boolean).join(' · ')}
                                </Text>
                            </View>
                            {p.holder ? (
                                <Pressable
                                    onPress={() => setOpen((o) => ({ ...o, [p.phone]: !o[p.phone] }))}
                                    accessibilityRole="button"
                                    accessibilityLabel={showHolder ? t('Hide holder details') : t('Holder details')}
                                    className="flex-row items-center rounded-full px-2.5 py-1 web:hover:opacity-80"
                                    style={{ gap: 4, backgroundColor: tk.chipBg }}
                                >
                                    <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 11.5 }}>{t('Holder')}</Text>
                                    <Ionicons name={showHolder ? 'chevron-up' : 'chevron-down'} size={13} color={theme.text} />
                                </Pressable>
                            ) : null}
                        </View>

                        {showHolder && p.holder ? (
                            <View className="rounded-xl p-3" style={{ gap: 6, backgroundColor: tk.chipBg }}>
                                {(
                                    [
                                        [t('ID type'), p.holder.identity_type],
                                        [t('ID number'), p.holder.identity_number_masked],
                                        [t('Year of birth'), p.holder.birth_year],
                                        [t('Email'), p.holder.email],
                                        [t('County'), p.holder.county],
                                    ] as [string, string | null][]
                                ).map(([label, value]) => (
                                    <View key={label} className="flex-row" style={{ gap: 10 }}>
                                        <Text style={{ width: 100, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{label}</Text>
                                        <Text style={{ flex: 1, minWidth: 0, color: theme.text, fontFamily: theme.font.semibold, fontSize: 12 }}>{value || '—'}</Text>
                                    </View>
                                ))}
                            </View>
                        ) : null}

                        {p.error ? <Text style={{ color: '#f43f5e', fontFamily: theme.font.medium, fontSize: 12 }}>{p.error}</Text> : null}
                        {!p.error && p.accounts.length === 0 ? (
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{t('No JamboPay accounts on this number.')}</Text>
                        ) : null}

                        {p.accounts.map((a, i) => (
                            <Pressable
                                key={a.account_number || i}
                                onPress={() => router.push(`/jambopayAccount/${a.account_number}` as any)}
                                disabled={!a.account_number}
                                accessibilityRole="button"
                                accessibilityLabel={t('Open {name}', { name: a.name || a.account_number })}
                                className="web:hover:opacity-80"
                                style={{ gap: 6, paddingTop: i ? 10 : 0, borderTopWidth: i ? 1 : 0, borderColor: tk.divider }}
                            >
                                <View className="flex-row items-center" style={{ gap: 10 }}>
                                    <View style={{ flex: 1, minWidth: 0 }}>
                                        <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>
                                            {a.in_wazipos ? t(a.in_wazipos) : a.name || a.description || a.account_number}
                                        </Text>
                                        <Text selectable numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 11.5 }}>
                                            {[a.account_number, a.account_type].filter(Boolean).join(' · ')}
                                        </Text>
                                    </View>
                                    <View style={{ alignItems: 'flex-end' }}>
                                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{kes(a.current_balance)}</Text>
                                        {a.book_balance !== a.current_balance ? (
                                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11 }}>{t('Book {amount}', { amount: kes(a.book_balance) })}</Text>
                                        ) : null}
                                    </View>
                                    <Ionicons name="chevron-forward" size={16} color={theme.textDark} />
                                </View>
                                <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                                    {a.in_wazipos ? <Pill text={t('In WaziPOS')} color="#10b981" /> : null}
                                    {a.opened_through === 'OTHER' ? (
                                        <Pill text={a.partner ? t('Opened through {name}', { name: a.partner }) : t('Not opened through WaziPOS')} color="#94a3b8" />
                                    ) : null}
                                    {!a.is_active ? <Pill text={t('Inactive')} color="#f43f5e" /> : null}
                                    {a.is_default ? <Pill text={t('Default')} color={theme.primary} /> : null}
                                </View>
                            </Pressable>
                        ))}
                    </View>
                );
            })}

            {data && hasPhones ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 11.5 }}>
                    {t('Only your confirmed numbers are looked up. The ID number is masked and only the year of birth is shown.')}
                </Text>
            ) : null}
        </View>
    );
}

function Pill({ text, color }: { text: string; color: string }) {
    const { theme } = useListTokens();
    return (
        <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: `${color}1a` }}>
            <Text numberOfLines={1} style={{ color, fontFamily: theme.font.semibold, fontSize: 11 }}>{text}</Text>
        </View>
    );
}
