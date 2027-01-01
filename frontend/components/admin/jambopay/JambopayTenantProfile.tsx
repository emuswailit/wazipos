// components/admin/jambopay/JambopayTenantProfile.tsx
//
// System super admin: the main tenant's own JamboPay profile, the one WaziPOS's JamboPay
// credentials belong to (GET /wallet/profile via jambopayAccountsApi.getTenantProfile;
// backend payments/utils/jambopay_tenant_profile.py). The ID number comes masked and only
// the year of birth is given, as on the JamboPay accounts screen. Below it, every account under
// the tenant (GET /wallet/accounts/tenant/{jpAuthId}; the server takes jpAuthId from the profile),
// pushed over ws/payments/jambopay-tenant-accounts/ on open and every 5 minutes (REST as fallback).
// Tapping an account shows its holder and every account on that number (GET /wallet/account?phoneNumber=…),
// each with a "Check balance live" button (POST /wallet/balance, asked now, never cached).

const kes = (v: string | number) => `KES ${Number(v || 0).toLocaleString('en-KE', { maximumFractionDigits: 2 })}`;

import { C } from '@/utils/looks';
import jambopayAccountsApi, { errorOf, isOk, type JambopayAccountDetails, type JambopayLiveBalance, type JambopayTenantAccounts, type JambopayTenantProfile as Profile } from '@/api/jambopayAccountsApi';
import { useJambopayTenantAccountsSocket } from '@/hooks/useJambopayTenantAccountsSocket';
import { FilterChips, SearchField, StatChip, useIsWide, useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

const when = (v: string | null) => {
    if (!v) return '—';
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? v : d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

export default function JambopayTenantProfile() {
    const tk = useListTokens();
    const { theme } = tk;
    const wide = useIsWide();
    const [profile, setProfile] = useState<Profile | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [checkedAt, setCheckedAt] = useState<Date | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await jambopayAccountsApi.getTenantProfile();
            if (isOk(res)) {
                setProfile(res.data.profile);
                setError(null);
                setCheckedAt(new Date());
            } else setError(errorOf(res, t('Could not get the JamboPay profile.')));
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const name = profile ? `${profile.first_name ?? ''} ${profile.last_name ?? ''}`.trim() || '—' : '';
    const groups: { title: string; icon: keyof typeof Ionicons.glyphMap; rows: [string, string | null | undefined][] }[] = profile
        ? [
              {
                  title: t('Identity'),
                  icon: 'id-card-outline',
                  rows: [
                      [t('Name'), name],
                      [t('ID type'), profile.identity_type],
                      [t('ID number'), profile.identity_number_masked],
                      [t('Gender'), profile.gender],
                      [t('Year of birth'), profile.birth_year],
                  ],
              },
              {
                  title: t('Contact'),
                  icon: 'call-outline',
                  rows: [
                      [t('Phone'), profile.phone],
                      [t('Email'), profile.email],
                      [t('County'), profile.county],
                      [t('Physical address'), profile.physical_address],
                  ],
              },
              {
                  title: t('JamboPay record'),
                  icon: 'server-outline',
                  rows: [
                      [t('Profile ID'), profile.id],
                      [t('Auth ID'), profile.jp_auth_id],
                      [t('Created'), when(profile.created)],
                      [t('Last changed'), when(profile.modified)],
                      [t('Created by'), profile.created_by],
                      [t('Changed by'), profile.modified_by],
                  ],
              },
          ]
        : [];

    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 16, gap: 16, maxWidth: 1040, width: '100%', alignSelf: 'center', paddingBottom: 48 }}
            refreshControl={<RefreshControl refreshing={loading && !!profile} onRefresh={load} />}
        >
            <View className="flex-row items-center" style={{ gap: 12 }}>
                <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                    <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{t('JamboPay profile')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                        {t('The main tenant profile WaziPOS uses at JamboPay')}
                        {checkedAt ? ` · ${t('checked {time}', { time: checkedAt.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) })}` : ''}
                    </Text>
                </View>
                <Pressable
                    onPress={() => void load()}
                    disabled={loading}
                    accessibilityRole="button"
                    accessibilityLabel={t('Refresh')}
                    className="w-10 h-10 rounded-xl items-center justify-center"
                    style={{ backgroundColor: tk.chipBg, opacity: loading ? 0.6 : 1 }}
                >
                    {loading ? <ActivityIndicator size="small" color={theme.primary} /> : <Ionicons name="refresh" size={18} color={theme.text} />}
                </Pressable>
            </View>

            {error ? (
                <View accessibilityRole="alert" className="flex-row items-center rounded-2xl px-3.5 py-3" style={{ gap: 8, backgroundColor: C.a(C.danger, 0.1) }}>
                    <Ionicons name="alert-circle" size={16} color={C.danger} />
                    <Text style={{ flex: 1, color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text>
                </View>
            ) : null}
            {!profile && loading ? <ActivityIndicator color={theme.primary} style={{ marginTop: 24 }} /> : null}

            {profile ? (
                <>
                    <View className="rounded-2xl p-5 flex-row items-center" style={[{ gap: 14, backgroundColor: theme.panel, borderWidth: 1, borderColor: tk.cardBorder }, tk.cardShadow]}>
                        <View className="w-12 h-12 rounded-full items-center justify-center" style={{ backgroundColor: `${theme.primary}18` }}>
                            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 17 }}>{name.slice(0, 1).toUpperCase() || 'J'}</Text>
                        </View>
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 17 }}>{name}</Text>
                            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{[profile.phone, profile.email].filter(Boolean).join(' · ')}</Text>
                        </View>
                        <View className="flex-row items-center rounded-full px-2.5 py-1" style={{ gap: 4, backgroundColor: profile.is_active ? C.a(C.strong, 0.12) : C.a(C.danger, 0.12) }}>
                            <Ionicons name={profile.is_active ? 'checkmark-circle' : 'close-circle'} size={13} color={profile.is_active ? C.strong : C.danger} />
                            <Text style={{ color: profile.is_active ? C.strong : C.danger, fontFamily: theme.font.bold, fontSize: 13 }}>{profile.is_active ? t('Active') : t('Inactive')}</Text>
                        </View>
                    </View>

                    <View style={{ flexDirection: wide ? 'row' : 'column', flexWrap: 'wrap', gap: 16 }}>
                        {groups.map((g) => (
                            <View
                                key={g.title}
                                className="rounded-2xl p-4"
                                style={[{ flexGrow: 1, flexBasis: wide ? 300 : undefined, backgroundColor: theme.panel, borderWidth: 1, borderColor: tk.cardBorder, gap: 12 }, tk.cardShadow]}
                            >
                                <View className="flex-row items-center" style={{ gap: 8 }}>
                                    <Ionicons name={g.icon} size={17} color={theme.primary} />
                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{g.title}</Text>
                                </View>
                                {g.rows.map(([label, value], i) => (
                                    <View key={label} className="flex-row" style={{ gap: 12, paddingTop: i ? 10 : 0, borderTopWidth: i ? 1 : 0, borderColor: tk.divider }}>
                                        <Text style={{ width: 118, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{label}</Text>
                                        <Text selectable style={{ flex: 1, minWidth: 0, color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>
                                            {value === null || value === undefined || value === '' ? '—' : String(value)}
                                        </Text>
                                    </View>
                                ))}
                            </View>
                        ))}
                    </View>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13 }}>
                        {t('The ID number is masked and only the year of birth is shown.')}
                    </Text>
                    <TenantAccounts />
                </>
            ) : null}
        </ScrollView>
    );
}

/* ------------------------------------------------------------------ the tenant's accounts */

type Show = 'ALL' | 'LINKED' | 'UNLINKED' | 'INACTIVE';
type TenantAccount = JambopayTenantAccounts['accounts'][number];

/** The number to look an account up by: its holder's phone, else an account number that is a phone. */
const lookupPhone = (a: TenantAccount) => {
    if (a.phone) return a.phone;
    const d = String(a.account_number || '').replace(/\D/g, '');
    return /^254[17]\d{8}$/.test(d) || /^0[17]\d{8}$/.test(d) ? d : null;
};

function TenantAccounts() {
    const tk = useListTokens();
    const { theme } = tk;
    const wide = useIsWide();
    const sock = useJambopayTenantAccountsSocket();
    const [restError, setRestError] = useState<string | null>(null);
    const [restLoading, setRestLoading] = useState(false);
    const [query, setQuery] = useState('');
    const [show, setShow] = useState<Show>('ALL');
    const [open, setOpen] = useState<TenantAccount | null>(null);
    const data = sock.report;
    const { setReport } = sock;

    // Without the socket (signed out of it, or it never answers), fall back to one REST call.
    const loadRest = useCallback(async () => {
        setRestLoading(true);
        try {
            const res: any = await jambopayAccountsApi.getTenantAccounts();
            if (isOk(res)) {
                setReport(res.data.tenant_accounts);
                setRestError(null);
            } else setRestError(errorOf(res, t('Could not get the tenant accounts.')));
        } catch (e: any) {
            setRestError(e?.message || t('Could not reach the server.'));
        } finally {
            setRestLoading(false);
        }
    }, [setReport]);

    const hasData = !!data;
    useEffect(() => {
        if (hasData) return;
        if (sock.stopped) {
            void loadRest();
            return;
        }
        const timer = setTimeout(() => void loadRest(), 20_000);
        return () => clearTimeout(timer);
    }, [hasData, sock.stopped, loadRest]);

    const busy = sock.checking || restLoading;
    const onRefresh = () => {
        if (!sock.refresh()) void loadRest();
    };

    const rows = useMemo(() => {
        const q = query.trim().toLowerCase();
        return (data?.accounts ?? []).filter((a) => {
            if (show === 'LINKED' && !a.linked_to.length) return false;
            if (show === 'UNLINKED' && a.linked_to.length) return false;
            if (show === 'INACTIVE' && a.is_active) return false;
            if (!q) return true;
            return [a.account_number, a.name, a.description, a.account_type, a.phone, a.holder, ...a.linked_to.map((l) => `${l.kind} ${l.label ?? ''}`)]
                .some((v) => String(v ?? '').toLowerCase().includes(q));
        });
    }, [data, query, show]);

    const totals = data?.totals;
    const updated = sock.generatedAt ? new Date(sock.generatedAt) : null;
    const status = [
        sock.live ? t('Live') : t('Offline'),
        updated && !Number.isNaN(updated.getTime()) ? t('updated {time}', { time: updated.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) }) : null,
        sock.live ? t('refreshes every 5 min') : null,
    ]
        .filter(Boolean)
        .join(' · ');
    const errorText = restError || (sock.errors.length ? sock.errors.join(' · ') : null);

    return (
        <View className="rounded-2xl p-4" style={[{ backgroundColor: theme.panel, borderWidth: 1, borderColor: tk.cardBorder, gap: 14 }, tk.cardShadow]}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <Ionicons name="wallet-outline" size={17} color={theme.primary} />
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{t('Tenant accounts')}</Text>
                    <View className="flex-row items-center" style={{ gap: 6 }}>
                        <View style={{ width: 7, height: 7, borderRadius: 4, backgroundColor: sock.live ? C.primary : C.subtle }} />
                        <Text numberOfLines={1} style={{ flexShrink: 1, color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13 }}>
                            {[status, data ? t('jpAuthId {id}', { id: data.jp_auth_id }) : null].filter(Boolean).join(' · ')}
                        </Text>
                    </View>
                </View>
                <Pressable
                    onPress={onRefresh}
                    disabled={busy}
                    accessibilityRole="button"
                    accessibilityLabel={t('Refresh')}
                    className="w-9 h-9 rounded-xl items-center justify-center"
                    style={{ backgroundColor: tk.chipBg, opacity: busy ? 0.6 : 1 }}
                >
                    {busy ? <ActivityIndicator size="small" color={theme.primary} /> : <Ionicons name="refresh" size={16} color={theme.text} />}
                </Pressable>
            </View>

            {sock.notice ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{sock.notice}</Text> : null}
            {errorText ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{errorText}</Text> : null}
            {!data && busy ? <ActivityIndicator color={theme.primary} /> : null}
            {data?.notes.map((n) => (
                <Text key={n} style={{ color: C.quiet, fontFamily: theme.font.medium, fontSize: 13 }}>{n}</Text>
            ))}

            {totals ? (
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <StatChip label="Accounts" value={String(totals.count)} />
                    <StatChip label="Active" value={String(totals.active)} />
                    <StatChip label="Linked" value={String(totals.linked)} />
                    <StatChip label="Balance" value={kes(totals.current_balance)} />
                    <StatChip label="Book" value={kes(totals.book_balance)} />
                </View>
            ) : null}

            {data ? (
                <View style={{ flexDirection: wide ? 'row' : 'column', gap: 10, alignItems: wide ? 'center' : 'stretch' }}>
                    <View style={wide ? { width: 300 } : undefined}>
                        <SearchField value={query} onChangeText={setQuery} placeholder="Number, name or link" variant={wide ? 'web' : 'mobile'} />
                    </View>
                    <FilterChips<Show>
                        options={[
                            { key: 'ALL', label: 'All', count: data.accounts.length },
                            { key: 'LINKED', label: 'Linked', count: totals?.linked },
                            { key: 'UNLINKED', label: 'Not linked', count: (totals?.count ?? 0) - (totals?.linked ?? 0) },
                            { key: 'INACTIVE', label: 'Inactive', count: (totals?.count ?? 0) - (totals?.active ?? 0) },
                        ]}
                        value={show}
                        onChange={setShow}
                    />
                </View>
            ) : null}

            {data && rows.length === 0 ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{t('No accounts match.')}</Text>
            ) : null}

            {rows.map((a, i) => (
                <Pressable
                    key={a.id || a.account_number}
                    onPress={() => setOpen(a)}
                    accessibilityRole="button"
                    accessibilityLabel={t('Details of {name}', { name: a.name || a.account_number })}
                    className="web:hover:opacity-80"
                    style={{ gap: 6, paddingTop: i ? 12 : 0, borderTopWidth: i ? 1 : 0, borderColor: tk.divider }}
                >
                    <View className="flex-row items-center" style={{ gap: 12 }}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{a.name || a.description || a.account_number}</Text>
                            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13 }}>
                                {[a.account_number, a.holder, a.phone, a.account_type].filter(Boolean).join(' · ')}
                            </Text>
                        </View>
                        <View style={{ alignItems: 'flex-end' }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{kes(a.current_balance)}</Text>
                            {a.book_balance !== a.current_balance ? (
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{t('Book {amount}', { amount: kes(a.book_balance) })}</Text>
                            ) : null}
                        </View>
                        <Ionicons name="chevron-forward" size={16} color={theme.textDark} />
                    </View>
                    <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                        {!a.is_active ? <Tag text={t('Inactive')} color={C.danger} /> : null}
                        {a.is_default ? <Tag text={t('Default')} color={theme.primary} /> : null}
                        {a.linked_to.length ? (
                            a.linked_to.map((l, k) => <Tag key={k} text={[l.kind, l.label].filter(Boolean).join(': ')} color={C.strong} />)
                        ) : (
                            <Tag text={t('Not linked in WaziPOS')} color={C.subtle} />
                        )}
                    </View>
                </Pressable>
            ))}

            <AccountDetailsModal account={open} onClose={() => setOpen(null)} />
        </View>
    );
}

/* ------------------------------------------------------------------ one account's details */

function AccountDetailsModal({ account, onClose }: { account: TenantAccount | null; onClose: () => void }) {
    const tk = useListTokens();
    const { theme } = tk;
    const wide = useIsWide();
    const [details, setDetails] = useState<JambopayAccountDetails | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const phone = account ? lookupPhone(account) : null;

    const load = useCallback(async (number: string) => {
        setLoading(true);
        setError(null);
        try {
            const res: any = await jambopayAccountsApi.getAccountByPhone(number);
            if (isOk(res)) setDetails(res.data.account_details);
            else setError(errorOf(res, t('Could not get the account details.')));
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        setDetails(null);
        setError(null);
        if (account && phone) void load(phone);
    }, [account, phone, load]);

    if (!account) return null;
    const h = details?.holder;
    const holderName = h ? `${h.first_name ?? ''} ${h.last_name ?? ''}`.trim() : '';
    const holderRows: [string, string | null | undefined][] = h
        ? [
              [t('Name'), holderName || null],
              [t('Phone'), h.phone],
              [t('Email'), h.email],
              [t('ID type'), h.identity_type],
              [t('ID number'), h.identity_number_masked],
              [t('Gender'), h.gender],
              [t('Year of birth'), h.birth_year],
              [t('County'), h.county],
              [t('Status'), h.is_active === null ? null : h.is_active ? t('Active') : t('Inactive')],
              [t('Profile since'), h.created ? when(h.created) : null],
          ]
        : [];

    return (
        <Modal visible transparent animationType="fade" onRequestClose={onClose}>
            <Pressable onPress={onClose} style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: wide ? 'center' : 'flex-end', alignItems: 'center', padding: wide ? 24 : 0 }}>
                <Pressable
                    onPress={(e) => e.stopPropagation()}
                    style={[
                        {
                            width: '100%',
                            maxWidth: 620,
                            maxHeight: '88%',
                            backgroundColor: theme.panel,
                            borderRadius: 20,
                            borderBottomLeftRadius: wide ? 20 : 0,
                            borderBottomRightRadius: wide ? 20 : 0,
                            overflow: 'hidden',
                        },
                        tk.cardShadow,
                    ]}
                >
                    <View className="flex-row items-center px-4 py-3.5" style={{ gap: 10, borderBottomWidth: 1, borderColor: tk.divider }}>
                        <View style={{ flex: 1, minWidth: 0 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>{account.name || account.account_number}</Text>
                            <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                {[account.account_number, phone].filter(Boolean).join(' · ')}
                            </Text>
                        </View>
                        {phone ? (
                            <Pressable onPress={() => void load(phone)} disabled={loading} accessibilityRole="button" accessibilityLabel={t('Refresh')} className="w-9 h-9 rounded-xl items-center justify-center" style={{ backgroundColor: tk.chipBg, opacity: loading ? 0.6 : 1 }}>
                                {loading ? <ActivityIndicator size="small" color={theme.primary} /> : <Ionicons name="refresh" size={16} color={theme.text} />}
                            </Pressable>
                        ) : null}
                        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel={t('Close')} className="w-9 h-9 rounded-xl items-center justify-center" style={{ backgroundColor: tk.chipBg }}>
                            <Ionicons name="close" size={18} color={theme.text} />
                        </Pressable>
                    </View>

                    <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
                        {!phone ? (
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                                {t('JamboPay gave no phone number for this account, so its details cannot be looked up.')}
                            </Text>
                        ) : null}
                        {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text> : null}
                        {loading && !details ? <ActivityIndicator color={theme.primary} style={{ marginVertical: 16 }} /> : null}

                        {h ? (
                            <View style={{ gap: 10 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{t('Holder')}</Text>
                                {holderRows.map(([label, value], i) => (
                                    <View key={label} className="flex-row" style={{ gap: 12, paddingTop: i ? 8 : 0, borderTopWidth: i ? 1 : 0, borderColor: tk.divider }}>
                                        <Text style={{ width: 110, color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{label}</Text>
                                        <Text selectable style={{ flex: 1, minWidth: 0, color: theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>
                                            {value === null || value === undefined || value === '' ? '—' : String(value)}
                                        </Text>
                                    </View>
                                ))}
                            </View>
                        ) : null}

                        {details ? (
                            <View style={{ gap: 10 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>
                                    {t('Accounts on this number ({count})', { count: details.accounts.length })}
                                </Text>
                                {details.accounts.length === 0 ? (
                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{t('JamboPay returned no accounts for this number.')}</Text>
                                ) : null}
                                {details.accounts.map((d) => {
                                    const current = d.account_number === account.account_number;
                                    return (
                                        <View
                                            key={d.id || d.account_number}
                                            className="rounded-xl p-3"
                                            style={{ gap: 6, borderWidth: 1, borderColor: current ? theme.primary : tk.cardBorder, backgroundColor: current ? `${theme.primary}0d` : 'transparent' }}
                                        >
                                            <View className="flex-row items-center" style={{ gap: 10 }}>
                                                <View style={{ flex: 1, minWidth: 0 }}>
                                                    <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{d.name || d.description || d.account_number}</Text>
                                                    <Text selectable numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13 }}>
                                                        {[d.account_number, d.account_type, d.currency].filter(Boolean).join(' · ')}
                                                    </Text>
                                                </View>
                                                <View style={{ alignItems: 'flex-end' }}>
                                                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{kes(d.current_balance)}</Text>
                                                    {d.book_balance !== d.current_balance ? (
                                                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{t('Book {amount}', { amount: kes(d.book_balance) })}</Text>
                                                    ) : null}
                                                </View>
                                            </View>
                                            <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                                                {current ? <Tag text={t('This account')} color={theme.primary} /> : null}
                                                <Tag text={d.is_active ? t('Active') : t('Inactive')} color={d.is_active ? C.strong : C.danger} />
                                                {d.is_default ? <Tag text={t('Default')} color={theme.primary} /> : null}
                                                {d.linked_to.map((l, k) => (
                                                    <Tag key={k} text={[l.kind, l.label].filter(Boolean).join(': ')} color={C.strong} />
                                                ))}
                                            </View>
                                            <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 12.5 }}>
                                                {[d.created ? t('Opened {time}', { time: when(d.created) }) : null, d.modified ? t('changed {time}', { time: when(d.modified) }) : null].filter(Boolean).join(' · ')}
                                            </Text>
                                            <LiveBalance accountNumber={d.account_number} />
                                        </View>
                                    );
                                })}
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13 }}>
                                    {t('The ID number is masked and only the year of birth is shown.')}
                                </Text>
                            </View>
                        ) : null}
                    </ScrollView>
                </Pressable>
            </Pressable>
        </Modal>
    );
}

/** "Check balance live": asks JamboPay for one account's balance now (never cached). */
function LiveBalance({ accountNumber }: { accountNumber: string }) {
    const tk = useListTokens();
    const { theme } = tk;
    const [balance, setBalance] = useState<JambopayLiveBalance | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    const check = async () => {
        setLoading(true);
        setError(null);
        try {
            const res: any = await jambopayAccountsApi.checkBalance(accountNumber);
            if (isOk(res)) setBalance(res.data.balance);
            else setError(errorOf(res, t('Could not check the balance.')));
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    };

    const at = balance ? new Date(balance.checked_at) : null;
    const figures: [string, string | null][] = balance
        ? [
              [t('Available'), balance.available],
              [t('Current'), balance.current !== balance.available ? balance.current : null],
              [t('Book balance'), balance.book !== balance.available && balance.book !== balance.current ? balance.book : null],
          ]
        : [];

    return (
        <View className="flex-row items-center flex-wrap" style={{ gap: 8, paddingTop: 2 }}>
            <Pressable
                onPress={() => void check()}
                disabled={loading || !accountNumber}
                accessibilityRole="button"
                accessibilityLabel={t('Check balance live')}
                className="flex-row items-center rounded-full px-3 py-1.5 web:hover:opacity-80"
                style={{ gap: 6, backgroundColor: `${theme.primary}14`, opacity: loading ? 0.6 : 1 }}
            >
                {loading ? <ActivityIndicator size="small" color={theme.primary} /> : <Ionicons name="pulse" size={14} color={theme.primary} />}
                <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 13 }}>
                    {balance ? t('Check again') : t('Check balance live')}
                </Text>
            </Pressable>
            {balance ? (
                <Text style={{ flexShrink: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>
                    {figures
                        .filter(([, v]) => v !== null)
                        .map(([label, v]) => `${label} ${kes(v as string)}`)
                        .join(' · ')}
                    {at && !Number.isNaN(at.getTime()) ? (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.regular }}>
                            {` · ${at.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`}
                        </Text>
                    ) : null}
                </Text>
            ) : null}
            {error ? <Text style={{ flexShrink: 1, color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{error}</Text> : null}
        </View>
    );
}

function Tag({ text, color }: { text: string; color: string }) {
    const { theme } = useListTokens();
    return (
        <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: `${color}1a` }}>
            <Text numberOfLines={1} style={{ color, fontFamily: theme.font.semibold, fontSize: 12.5 }}>{text}</Text>
        </View>
    );
}
