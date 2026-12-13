// components/admin/jambopay/PayInsPanel.tsx
//
// System super admin (JamboPay screen): every customer pay-in and where it went (user rule,
// 2026-12-12):
//   Direct        fulfilment assured (in-store, on the premises, collected): straight into the
//                 business's own collection wallet;
//   Escrow        the vendor or a carrier still has to deliver: into WaziPOS escrow, then each
//                 recipient's share to its wallet on fulfilment (listed under the pay-in);
//   Via WaziPOS   no escrow needed but the business has no wallet: the payout ledger pays it;
//   Person's wallet  Lipa na M-Pesa to the paybill with a person's wallet number;
//   WaziPOS       tokens (and subscriptions, stock-take fees) into WaziPOS's own collection
//                 account, which pays the agent network's commissions and bonuses.
// Read-only. Backend: payments/utils/till_payouts_admin.pay_ins (superuser only).

import jambopayAccountsApi, { errorOf, isOk, type PayIn, type PayInShare, type PayIns } from '@/api/jambopayAccountsApi';
import { formatDateTime, useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { t, tr } from '@/utils/i18n';

const RED = '#f43f5e';
const GREEN = '#10b981';
const AMBER = '#f59e0b';
const BLUE = '#3b82f6';
const VIOLET = '#8b5cf6';

const ROUTES: { key: string; label: string }[] = [
    { key: 'ALL', label: 'All' },
    { key: 'DIRECT', label: 'Direct' },
    { key: 'ESCROW', label: 'Escrow' },
    { key: 'FALLBACK', label: 'Via WaziPOS' },
    { key: 'USER_WALLET', label: "Person's wallet" },
    { key: 'WAZIPOS', label: 'WaziPOS (tokens)' },
    { key: 'DEMO', label: 'Demo businesses' },
];
const ROUTE_COLOR: Record<string, string> = { DIRECT: GREEN, ESCROW: VIOLET, FALLBACK: AMBER, USER_WALLET: BLUE, WAZIPOS: '#0ea5e9', DEMO: '#94a3b8' };
const SHARE_COLOR: Record<string, string> = { HELD: AMBER, RELEASED: GREEN, REFUNDED: RED };
const DESTINATION: Record<string, string> = { ENTITY_WALLET: 'business wallet', USER_WALLET: "person's wallet", PAYOUT_ACCOUNT: 'payout account' };

const money = (v: unknown) => `KES ${Number(v || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export default function PayInsPanel() {
    const { theme, border, chipBg } = useListTokens();
    const [route, setRoute] = useState('ALL');
    const [q, setQ] = useState('');
    const [data, setData] = useState<PayIns | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(
        async (search = q) => {
            setLoading(true);
            setError(null);
            try {
                const res: any = await jambopayAccountsApi.getPayIns(route, search.trim());
                if (isOk(res)) setData(res.data.pay_ins);
                else setError(errorOf(res, t("Could not load pay-ins.")));
            } catch (e: any) {
                setError(e?.message || t('Could not reach the server.'));
            } finally {
                setLoading(false);
            }
        },
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [route],
    );

    useFocusEffect(
        useCallback(() => {
            void load();
        }, [load]),
    );

    const s = data?.summary ?? {};

    return (
        <View className="rounded-2xl p-4" style={{ borderWidth: 1, borderColor: border, backgroundColor: theme.panel, gap: 10 }}>
            <View className="flex-row items-center flex-wrap gap-2">
                <Ionicons name="arrow-down-circle-outline" size={18} color={theme.primary} />
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15, flex: 1 }}>{t('Pay-ins and where they went')}</Text>
                {loading ? <ActivityIndicator size="small" color={theme.primary} /> : null}
                <Pressable onPress={() => void load()} disabled={loading} className="flex-row items-center gap-1 px-3 h-8 rounded-lg" style={{ backgroundColor: chipBg }}>
                    <Ionicons name="refresh" size={14} color={theme.text} />
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12 }}>{t('Refresh')}</Text>
                </Pressable>
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                {t('Paid straight to the business when the sale is complete on the spot (in the shop, on the premises, collected). Held in WaziPOS escrow when the vendor or a carrier still has to deliver, then each recipient\'s share goes to their wallet once they do their part.')}
            </Text>

            {/* Last 30 days by route */}
            <View className="flex-row flex-wrap gap-2">
                {ROUTES.filter((r) => r.key !== 'ALL').map((r) => (
                    <Figure key={r.key} label={t('{label} · 30 days', { label: r.label })} value={`${s[r.key]?.count ?? 0} · ${money(s[r.key]?.amount)}`} tone={ROUTE_COLOR[r.key]} theme={theme} border={border} />
                ))}
            </View>

            <View className="flex-row flex-wrap items-center gap-2">
                <View className="flex-row flex-wrap rounded-xl p-1" style={{ backgroundColor: chipBg }}>
                    {ROUTES.map((r) => (
                        <Pressable key={r.key} onPress={() => setRoute(r.key)} className="px-3 h-8 rounded-lg justify-center" style={{ backgroundColor: route === r.key ? theme.panel : 'transparent' }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12 }}>{tr(r.label)}</Text>
                        </Pressable>
                    ))}
                </View>
                <TextInput
                    value={q}
                    onChangeText={setQ}
                    onSubmitEditing={() => void load(q)}
                    returnKeyType="search"
                    placeholder={t('Reference, order, account or business')}
                    placeholderTextColor={theme.textDark}
                    style={{ flexGrow: 1, minWidth: 200, height: 36, borderRadius: 8, borderWidth: 1, borderColor: border, paddingHorizontal: 10, color: theme.text, fontFamily: theme.font.semibold }}
                />
            </View>

            {error ? <Text style={{ color: RED, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{error}</Text> : null}
            {data && data.rows.length === 0 ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, paddingVertical: 8 }}>{t('No pay-ins here.')}</Text>
            ) : null}
            {(data?.rows ?? []).map((r) => (
                <PayInRow key={r.id} row={r} />
            ))}
            {data && data.rows.length >= 100 ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>{t('Showing the latest 100. Search to find older ones.')}</Text>
            ) : null}
        </View>
    );
}

function PayInRow({ row }: { row: PayIn }) {
    const { theme, chipBg } = useListTokens();
    const color = ROUTE_COLOR[row.route] ?? theme.textDark;
    return (
        <View className="rounded-xl px-3 py-2.5" style={{ backgroundColor: chipBg, gap: 4 }}>
            <View className="flex-row items-center gap-2">
                <View className="flex-1 min-w-0">
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }} numberOfLines={1}>
                        {row.to ?? t('Unknown')} <Text style={{ color, fontFamily: theme.font.bold, fontSize: 11.5 }}>· {row.route_label}</Text>
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }} numberOfLines={2} selectable>
                        {t('From')} {row.payer || t('unknown')}
                        {row.origin_account ? t(' (wallet {origin_account})', { origin_account: row.origin_account }) : ''} {t('→ account {account_to} · {channel}', { account_to: row.account_to, channel: row.channel })}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11 }} numberOfLines={1} selectable>
                        {t('Ref {reference}{value} · {created}', { reference: row.reference, value: row.order_kind ? ` · ${row.order_kind}` : '', created: formatDateTime(row.created) })}
                    </Text>
                </View>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{row.amount != null ? money(row.amount) : '—'}</Text>
            </View>
            {row.route === 'ESCROW' ? (
                row.recipients.length ? (
                    <View style={{ gap: 4, marginTop: 2 }}>
                        {row.recipients.map((share, i) => (
                            <ShareRow key={i} share={share} />
                        ))}
                    </View>
                ) : (
                    <Text style={{ color: AMBER, fontFamily: theme.font.medium, fontSize: 11.5 }}>{t('Not held yet: shares are recorded once the payment succeeds.')}</Text>
                )
            ) : null}
        </View>
    );
}

function ShareRow({ share }: { share: PayInShare }) {
    const { theme, border } = useListTokens();
    const color = SHARE_COLOR[share.status] ?? theme.textDark;
    const where = share.destination ? `${DESTINATION[share.destination_kind] ?? 'account'} ${share.destination}` : 'no wallet known yet';
    return (
        <View className="flex-row items-center gap-2 rounded-lg px-2.5 py-1.5" style={{ borderWidth: 1, borderColor: border }}>
            <View className="flex-1 min-w-0">
                <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 12 }} numberOfLines={1}>
                    {share.payee ?? t('Unknown')} <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11 }}>· {share.payee_kind_label}</Text>
                </Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11 }} numberOfLines={1} selectable>
                    {t('To {where}', { where })}
                    {Number(share.retained_amount) > 0 ? t(' · WaziPOS kept {retained_amount}', { retained_amount: money(share.retained_amount) }) : ''}
                    {share.released_at ? ` · ${formatDateTime(share.released_at)}` : ''}
                </Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12.5 }}>{money(share.status === 'RELEASED' ? share.released_amount : share.amount)}</Text>
                <Text style={{ color, fontFamily: theme.font.bold, fontSize: 10.5 }}>{share.status_label}</Text>
            </View>
        </View>
    );
}

function Figure({ label, value, tone, theme, border }: { label: string; value: string; tone?: string; theme: any; border: string }) {
    return (
        <View className="rounded-xl px-3 py-2" style={{ borderWidth: 1, borderColor: border, minWidth: 140, flexGrow: 1 }}>
            <Text style={{ color: tone ?? theme.textDark, fontFamily: theme.font.medium, fontSize: 11 }}>{label}</Text>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{value}</Text>
        </View>
    );
}
