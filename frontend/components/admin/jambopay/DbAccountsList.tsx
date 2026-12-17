// components/admin/jambopay/DbAccountsList.tsx
//
// System super admin, display only: WaziPOS's own records of JamboPay accounts with their balances
// and a total (backend payments/utils/db_accounts_admin.py, action SuperuserGetDbAccounts).
//   scope ENTITY  business collection wallets, vehicle tills and WaziPOS's own accounts
//   scope USER    people's own WaziPOS wallets
// Balances come from JamboPay's list of every account under our tenant (refreshed at most every
// 5 minutes on the server); "Check live" asks JamboPay for one account now. Tapping a row shows its
// last 20 pay-ins and 20 payouts as WaziPOS recorded them. No payouts, no PINs here.

import jambopayAccountsApi, { errorOf, isOk, type DbAccount, type DbAccountActivity, type DbAccountsReport, type DbActivityItem } from '@/api/jambopayAccountsApi';
import { EmptyState, FilterChips, SearchField, StatChip, useListTokens } from '@/components/common/listScreen';
import { t } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Modal, Pressable, RefreshControl, ScrollView, Text, TextInput, View } from 'react-native';

const kes = (v: string | number | null | undefined) => `KES ${Number(v || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const when = (v: string | null | undefined) => {
    if (!v) return '—';
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? v : d.toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
};

type Filter = 'ALL' | 'WAZIPOS' | 'WITH_MONEY' | 'NOT_AT_JP';
type StatusFilter = 'CURRENT' | 'ALL';

export default function DbAccountsList({ scope }: { scope: 'ENTITY' | 'USER' }) {
    const tk = useListTokens();
    const { theme } = tk;
    const [report, setReport] = useState<DbAccountsReport | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const [q, setQ] = useState('');
    const [filter, setFilter] = useState<Filter>('ALL');
    const [status, setStatus] = useState<StatusFilter>('CURRENT');
    const [live, setLive] = useState<Record<string, { value?: string; error?: string; busy?: boolean }>>({});
    const [open, setOpen] = useState<DbAccount | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await jambopayAccountsApi.getDbAccounts(scope, '', status);
            if (isOk(res)) {
                setReport(res.data.db_accounts);
                setError(null);
            } else setError(errorOf(res, t('Could not get the accounts.')));
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
    }, [scope, status]);

    useEffect(() => {
        void load();
    }, [load]);

    const checkLive = async (a: DbAccount) => {
        if (!a.account_number) return;
        setLive((m) => ({ ...m, [a.id]: { busy: true } }));
        try {
            const res: any = await jambopayAccountsApi.checkBalance(a.account_number);
            if (isOk(res)) {
                const b = res.data.balance;
                setLive((m) => ({ ...m, [a.id]: { value: b.available ?? b.current ?? b.book ?? '0' } }));
            } else setLive((m) => ({ ...m, [a.id]: { error: errorOf(res, t('Not available')) } }));
        } catch (e: any) {
            setLive((m) => ({ ...m, [a.id]: { error: e?.message || t('Could not reach the server.') } }));
        }
    };

    const rows = useMemo(() => {
        const s = q.trim().toLowerCase();
        return (report?.accounts ?? []).filter((a) => {
            if (filter === 'WAZIPOS' && !a.wazipos) return false;
            if (filter === 'WITH_MONEY' && !(a.balance && Number(a.balance.current) > 0)) return false;
            if (filter === 'NOT_AT_JP' && !(a.account_number && !a.balance)) return false;
            if (!s) return true;
            return [a.account_number, a.account_name, a.holder, a.phone, a.entity?.title, a.vehicle, a.kind_label].some((v) => String(v ?? '').toLowerCase().includes(s));
        });
    }, [report, q, filter]);

    // Totals of what is on screen (the server's totals cover the whole list).
    const shownTotal = useMemo(() => rows.reduce((sum, a) => sum + (a.balance ? Number(a.balance.current) || 0 : 0), 0), [rows]);
    const shownBook = useMemo(() => rows.reduce((sum, a) => sum + (a.balance ? Number(a.balance.book) || 0 : 0), 0), [rows]);
    const counts = useMemo(() => {
        const all = report?.accounts ?? [];
        return {
            ALL: all.length,
            WAZIPOS: all.filter((a) => a.wazipos).length,
            WITH_MONEY: all.filter((a) => a.balance && Number(a.balance.current) > 0).length,
            NOT_AT_JP: all.filter((a) => a.account_number && !a.balance).length,
        };
    }, [report]);

    const title = scope === 'ENTITY' ? t('Entity accounts') : t('User accounts');
    const intro =
        scope === 'ENTITY'
            ? t("Business collection wallets, vehicle tills and WaziPOS's own accounts, as recorded in WaziPOS, with their JamboPay balances.")
            : t("People's own WaziPOS wallets, as recorded in WaziPOS, with their JamboPay balances.");

    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 16, gap: 12, paddingBottom: 48 }}
            refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}
        >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{title}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, marginTop: 2 }}>{intro}</Text>
                </View>
                <Pressable onPress={load} disabled={loading} accessibilityLabel={t('Refresh')} style={{ padding: 8, borderRadius: 10, borderWidth: 1, borderColor: tk.border }}>
                    {loading ? <ActivityIndicator size="small" color={theme.primary} /> : <Ionicons name="refresh" size={18} color={theme.primary} />}
                </Pressable>
            </View>

            {/* Total balance */}
            <View style={[{ backgroundColor: theme.panel, borderRadius: 16, borderWidth: 1, borderColor: tk.cardBorder, padding: 16, gap: 8 }, tk.cardShadow]}>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 11, letterSpacing: 0.6 }}>{t('TOTAL BALANCE')}</Text>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 28 }}>{kes(report?.totals.current_balance)}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    <StatChip label="Book" value={kes(report?.totals.book_balance)} />
                    <StatChip label="Accounts" value={String(report?.totals.count ?? 0)} />
                    <StatChip label="With a balance" value={String(report?.totals.with_balance ?? 0)} />
                    <StatChip label="Not listed at JamboPay" value={String(report?.totals.not_at_jambopay ?? 0)} color={report?.totals.not_at_jambopay ? '#f59e0b' : undefined} />
                </View>
                {filter !== 'ALL' || q ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                        {t('Shown: {count} accounts · {total} (book {book})', { count: rows.length, total: kes(shownTotal), book: kes(shownBook) })}
                    </Text>
                ) : null}
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>
                    {t('Balances from JamboPay at {time}. "Check live" asks JamboPay for one account now.', { time: when(report?.balances_at) })}
                </Text>
            </View>

            {scope === 'ENTITY' ? <WaziposAccountsCard accounts={report?.accounts ?? []} onSaved={load} /> : null}

            {error ? <Notice tone="error" text={error} /> : null}
            {(report?.notes ?? []).map((n, i) => (
                <Notice key={i} tone="info" text={n} />
            ))}
            {report?.truncated ? <Notice tone="info" text={t('Only the first 5,000 accounts are shown.')} /> : null}

            <SearchField value={q} onChangeText={setQ} placeholder={scope === 'ENTITY' ? 'Search account, business, holder…' : 'Search account, name, phone…'} variant="mobile" />
            <FilterChips<Filter>
                options={[
                    { key: 'ALL', label: 'All', count: counts.ALL },
                    ...(scope === 'ENTITY' ? [{ key: 'WAZIPOS' as Filter, label: 'WaziPOS', count: counts.WAZIPOS }] : []),
                    { key: 'WITH_MONEY', label: 'With money', count: counts.WITH_MONEY },
                    { key: 'NOT_AT_JP', label: 'Not at JamboPay', count: counts.NOT_AT_JP },
                ]}
                value={filter}
                onChange={setFilter}
            />
            <FilterChips<StatusFilter>
                options={[
                    { key: 'CURRENT', label: 'Current' },
                    { key: 'ALL', label: 'Include disconnected' },
                ]}
                value={status}
                onChange={setStatus}
            />

            {!loading && report && rows.length === 0 ? <EmptyState icon="wallet-outline" title="No accounts" message="Nothing matches." /> : null}
            {!report && loading ? <ActivityIndicator style={{ marginTop: 24 }} color={theme.primary} /> : null}

            {rows.map((a) => (
                <AccountCard key={a.id} a={a} live={live[a.id]} onLive={() => checkLive(a)} onOpen={() => setOpen(a)} />
            ))}

            <ActivityModal account={open} onClose={() => setOpen(null)} />
        </ScrollView>
    );
}

/** Which JamboPay accounts WaziPOS uses: recorded on the WaziPOS business (backend record_platform_account). */
function WaziposAccountsCard({ accounts, onSaved }: { accounts: DbAccount[]; onSaved: () => void }) {
    const tk = useListTokens();
    const { theme } = tk;
    const inUse = (role: string) => accounts.find((a) => a.roles.includes(role))?.account_number ?? '';
    const [collection, setCollection] = useState('');
    const [escrow, setEscrow] = useState('');
    const [busy, setBusy] = useState<'c' | 'e' | null>(null);
    const [msg, setMsg] = useState<{ text: string; ok: boolean } | null>(null);
    const save = async (which: 'c' | 'e') => {
        const number = (which === 'c' ? collection : escrow).trim();
        if (!number) return;
        setBusy(which);
        setMsg(null);
        try {
            const res: any = await jambopayAccountsApi.setWaziposAccount(number, which === 'e');
            if (isOk(res)) {
                setMsg({ text: res?.data?.result?.message || t('Saved.'), ok: true });
                if (which === 'c') setCollection('');
                else setEscrow('');
                onSaved();
            } else setMsg({ text: errorOf(res, t('Not saved.')), ok: false });
        } catch (e: any) {
            setMsg({ text: e?.message || t('Could not reach the server.'), ok: false });
        } finally {
            setBusy(null);
        }
    };
    const row = (which: 'c' | 'e', label: string, current: string, value: string, set: (v: string) => void) => (
        <View style={{ gap: 6 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 11, letterSpacing: 0.6 }}>
                {label} · {t('in use: {number}', { number: current || '—' })}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
                <TextInput
                    value={value}
                    onChangeText={(v) => set(v.replace(/[^0-9]/g, ''))}
                    placeholder={t('JamboPay account number')}
                    placeholderTextColor={theme.textDark}
                    keyboardType="number-pad"
                    style={{ flex: 1, height: 40, borderRadius: 10, borderWidth: 1, borderColor: tk.border, paddingHorizontal: 12, color: theme.text, fontFamily: theme.font.medium, backgroundColor: tk.inputBg }}
                />
                <Pressable
                    onPress={() => save(which)}
                    disabled={!value.trim() || !!busy}
                    style={{ paddingHorizontal: 14, height: 40, borderRadius: 10, justifyContent: 'center', backgroundColor: theme.primary, opacity: !value.trim() || busy ? 0.5 : 1 }}
                >
                    {busy === which ? <ActivityIndicator size="small" color="#fff" /> : <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{t('Use this account')}</Text>}
                </Pressable>
            </View>
        </View>
    );
    return (
        <View style={[{ backgroundColor: theme.panel, borderRadius: 16, borderWidth: 1, borderColor: tk.cardBorder, padding: 16, gap: 12 }, tk.cardShadow]}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{t('WaziPOS accounts')}</Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>
                {t("Record an existing JamboPay account on the WaziPOS business. Collection: WaziPOS's own charges (tokens, subscriptions). Escrow: customers' order money until it is paid out. The account it replaces keeps its money at JamboPay.")}
            </Text>
            {row('c', t('COLLECTION ACCOUNT'), inUse('WaziPOS collection (in use)'), collection, setCollection)}
            {row('e', t('ESCROW ACCOUNT'), inUse('WaziPOS escrow (in use)'), escrow, setEscrow)}
            {msg ? <Notice tone={msg.ok ? 'info' : 'error'} text={msg.text} /> : null}
        </View>
    );
}

function Notice({ text, tone }: { text: string; tone: 'error' | 'info' }) {
    const { theme } = useListTokens();
    const color = tone === 'error' ? '#f43f5e' : '#0ea5e9';
    return (
        <View style={{ backgroundColor: `${color}18`, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 }}>
            <Text style={{ color, fontFamily: theme.font.medium, fontSize: 12.5, lineHeight: 18 }}>{text}</Text>
        </View>
    );
}

function Pill({ text, color }: { text: string; color: string }) {
    const { theme } = useListTokens();
    return (
        <View style={{ backgroundColor: `${color}18`, borderRadius: 999, paddingHorizontal: 8, paddingVertical: 2 }}>
            <Text style={{ color, fontFamily: theme.font.bold, fontSize: 11 }}>{text}</Text>
        </View>
    );
}

function AccountCard({ a, live, onLive, onOpen }: { a: DbAccount; live?: { value?: string; error?: string; busy?: boolean }; onLive: () => void; onOpen: () => void }) {
    const tk = useListTokens();
    const { theme } = tk;
    const who = a.entity?.title || a.vehicle || a.holder || a.account_name || '—';
    const statusColor = a.status === 'ACTIVE' ? '#10b981' : a.status === 'DISCONNECTED' ? '#94a3b8' : '#f59e0b';
    return (
        <Pressable onPress={onOpen} style={[{ backgroundColor: theme.panel, borderRadius: 14, borderWidth: 1, borderColor: tk.cardBorder, padding: 14, gap: 8 }, tk.cardShadow]}>
            <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{who}</Text>
                    <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12, marginTop: 2 }}>
                        {[a.account_number || t('No account number yet'), a.kind_label, a.holder && a.holder !== who ? a.holder : null, a.phone].filter(Boolean).join(' · ')}
                    </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                    {a.balance ? (
                        <>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{kes(a.balance.current)}</Text>
                            {a.balance.book !== a.balance.current ? (
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11 }}>{t('Book {amount}', { amount: kes(a.balance.book) })}</Text>
                            ) : null}
                        </>
                    ) : (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{a.account_number ? t('Not at JamboPay') : '—'}</Text>
                    )}
                </View>
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                <Pill text={a.status_label} color={statusColor} />
                {a.wazipos ? <Pill text="WaziPOS" color="#7c3aed" /> : null}
                {a.roles.map((r) => (
                    <Pill key={r} text={r} color="#2563eb" />
                ))}
                {a.balance && !a.balance.active ? <Pill text={t('Inactive at JamboPay')} color="#f43f5e" /> : null}
            </View>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
                {a.account_number ? (
                    <Pressable onPress={onLive} disabled={live?.busy} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 10, height: 30, borderRadius: 999, backgroundColor: `${theme.primary}12` }}>
                        {live?.busy ? <ActivityIndicator size="small" color={theme.primary} /> : <Ionicons name="pulse-outline" size={14} color={theme.primary} />}
                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 12 }}>{t('Check live')}</Text>
                    </Pressable>
                ) : null}
                {live?.value !== undefined ? <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 12.5 }}>{t('Live: {amount}', { amount: kes(live.value) })}</Text> : null}
                {live?.error ? <Text style={{ color: '#f43f5e', fontFamily: theme.font.medium, fontSize: 12 }}>{live.error}</Text> : null}
                <View style={{ flex: 1 }} />
                <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 12 }}>{t('Pay-ins & payouts')} ›</Text>
            </View>
        </Pressable>
    );
}

function ActivityModal({ account, onClose }: { account: DbAccount | null; onClose: () => void }) {
    const tk = useListTokens();
    const { theme } = tk;
    const [data, setData] = useState<DbAccountActivity | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    useEffect(() => {
        if (!account) return;
        setData(null);
        setError(null);
        setLoading(true);
        jambopayAccountsApi
            .getDbAccountActivity(account.id)
            .then((res: any) => (isOk(res) ? setData(res.data.activity) : setError(errorOf(res, t('Could not get the activity.')))))
            .catch((e: any) => setError(e?.message || t('Could not reach the server.')))
            .finally(() => setLoading(false));
    }, [account]);

    return (
        <Modal visible={!!account} transparent animationType="fade" onRequestClose={onClose}>
            <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', padding: 16 }}>
                <View style={{ backgroundColor: theme.panel, borderRadius: 18, maxHeight: '90%', width: '100%', maxWidth: 640, alignSelf: 'center', overflow: 'hidden' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', padding: 16, borderBottomWidth: 1, borderColor: tk.divider }}>
                        <View style={{ flex: 1 }}>
                            <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }}>
                                {account?.entity?.title || account?.holder || account?.account_name || t('Account')}
                            </Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                                {[account?.account_number, account?.kind_label, account?.balance ? kes(account.balance.current) : null].filter(Boolean).join(' · ')}
                            </Text>
                        </View>
                        <Pressable onPress={onClose} accessibilityLabel={t('Close')} style={{ padding: 8 }}>
                            <Ionicons name="close" size={20} color={theme.text} />
                        </Pressable>
                    </View>
                    <ScrollView contentContainerStyle={{ padding: 16, gap: 14 }}>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                            {t('The last 20 pay-ins and 20 payouts WaziPOS recorded for this account. Display only.')}
                        </Text>
                        {loading ? <ActivityIndicator color={theme.primary} /> : null}
                        {error ? <Notice tone="error" text={error} /> : null}
                        {data?.unread.length ? <Notice tone="info" text={t('Not readable just now: {value}', { value: data.unread.join(', ') })} /> : null}
                        {data ? (
                            <>
                                <ActivitySection title={t('Pay-ins')} icon="arrow-down-circle-outline" color="#10b981" items={data.pay_ins} />
                                <ActivitySection title={t('Payouts')} icon="arrow-up-circle-outline" color="#f43f5e" items={data.payouts} />
                            </>
                        ) : null}
                    </ScrollView>
                </View>
            </View>
        </Modal>
    );
}

function ActivitySection({ title, icon, color, items }: { title: string; icon: keyof typeof Ionicons.glyphMap; color: string; items: DbActivityItem[] }) {
    const tk = useListTokens();
    const { theme } = tk;
    return (
        <View style={{ gap: 6 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name={icon} size={16} color={color} />
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{title}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>({items.length})</Text>
            </View>
            {items.length === 0 ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{t('None recorded.')}</Text> : null}
            {items.map((x) => (
                <View key={x.id} style={{ flexDirection: 'row', gap: 10, paddingVertical: 8, borderBottomWidth: 1, borderColor: tk.rowBorder }}>
                    <View style={{ flex: 1, minWidth: 0 }}>
                        <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>{x.what}</Text>
                        <Text numberOfLines={1} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>
                            {[x.detail, x.reference, when(x.created)].filter(Boolean).join(' · ')}
                        </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{x.amount !== null ? kes(x.amount) : '—'}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11 }}>{x.status}</Text>
                    </View>
                </View>
            ))}
        </View>
    );
}
