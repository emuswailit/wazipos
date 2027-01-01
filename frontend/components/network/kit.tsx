// components/network/kit.tsx
//
// Small shared pieces for the agent-network screens (super agents, agents, field assistants,
// WaziPOS admins): page shell, cards, checklist, status pills, money stats, earnings tracker,
// a searchable option picker and a "find a person" box. api/networkApi.ts, backend network/.

import { C } from '@/utils/looks';
import { TAXES_ACTIVE } from '@/utils/taxes';
import networkApi, { day, errorOf, isOk, ksh, type Check, type EarningsSummary, type FoundPerson, type NetworkRole, type NetworkTerms, type Statement } from '@/api/networkApi';
import { downloadNetworkCsv } from './openDocument';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

export const TONES = {
    get green() { return C.strong; },
    get amber() { return C.quiet; },
    get red() { return C.danger; },
    get blue() { return C.strong; },
    get violet() { return C.strong; },
    get grey() { return C.subtle; },
};

const STATUS_TONE: Record<string, string> = {
    get ACTIVE() { return TONES.green; },
    get APPROVED() { return TONES.green; },
    get PAID() { return TONES.green; },
    get RETAINED() { return TONES.green; },
    get PENDING() { return TONES.amber; },
    get DRAFT() { return TONES.grey; },
    get HELD() { return TONES.amber; },
    get PAYING() { return TONES.blue; },
    get ONBOARDED() { return TONES.blue; },
    get DUE() { return TONES.blue; },
    get OPEN() { return TONES.blue; },
    get RESOLVED() { return TONES.green; },
    get SUSPENDED() { return TONES.red; },
    get REJECTED() { return TONES.red; },
    get FAILED() { return TONES.red; },
    get LAPSED() { return TONES.grey; },
    get CLAWED_BACK() { return TONES.red; },
    get CANCELLED() { return TONES.grey; },
    get ENDED() { return TONES.grey; },
    get CLOSED() { return TONES.grey; },
    get LOST() { return TONES.grey; },
    get SIGNED() { return TONES.green; },
};

export function Page({ title, subtitle, loading, onRefresh, children }: { title: string; subtitle?: string; loading?: boolean; onRefresh?: () => void; children: React.ReactNode }) {
    const { theme } = useListTokens();
    return (
        <ScrollView
            style={{ flex: 1, backgroundColor: theme.background }}
            contentContainerStyle={{ padding: 16, gap: 16, maxWidth: 980, width: '100%', alignSelf: 'center', paddingBottom: 56 }}
            refreshControl={onRefresh ? <RefreshControl refreshing={!!loading} onRefresh={onRefresh} /> : undefined}
        >
            <View style={{ gap: 4 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 22 }}>{title}</Text>
                {subtitle ? <Text style={{ color: theme.textMuted, fontFamily: theme.font.regular, fontSize: 14, lineHeight: 19 }}>{subtitle}</Text> : null}
            </View>
            {children}
        </ScrollView>
    );
}

export function Card({ title, icon, right, children, tint }: { title?: string; icon?: any; right?: React.ReactNode; children: React.ReactNode; tint?: string }) {
    const t = useListTokens();
    return (
        <View style={[{ backgroundColor: t.theme.surface, borderRadius: 16, borderWidth: 1, borderColor: t.cardBorder, padding: 16, gap: 12 }, t.cardShadow]}>
            {title ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    {icon ? <Ionicons name={icon} size={18} color={tint ?? t.theme.primary} /> : null}
                    <Text style={{ flex: 1, color: t.theme.text, fontFamily: t.theme.font.semibold, fontSize: 15 }}>{title}</Text>
                    {right}
                </View>
            ) : null}
            {children}
        </View>
    );
}

export function Muted({ children }: { children: React.ReactNode }) {
    const { theme } = useListTokens();
    return <Text style={{ color: theme.textMuted, fontFamily: theme.font.regular, fontSize: 13.5, lineHeight: 18 }}>{children}</Text>;
}

export function Body({ children, bold }: { children: React.ReactNode; bold?: boolean }) {
    const { theme } = useListTokens();
    return <Text style={{ color: theme.text, fontFamily: bold ? theme.font.bold : theme.font.regular, fontSize: 14.5, lineHeight: 20 }}>{children}</Text>;
}

export function Pill({ status, label }: { status: string; label?: string }) {
    const { theme } = useListTokens();
    const c = STATUS_TONE[status] ?? TONES.grey;
    return (
        <View style={{ alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: `${c}22` }}>
            <Text style={{ color: c, fontFamily: theme.font.medium, fontSize: 13 }}>{label ?? status.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (m) => m.toUpperCase())}</Text>
        </View>
    );
}

export function Stats({ items }: { items: { label: string; value: string; color?: string }[] }) {
    const t = useListTokens();
    return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            {items.map((s) => (
                <View key={s.label} style={{ flexGrow: 1, minWidth: 140, padding: 12, borderRadius: 12, backgroundColor: t.chipBg, gap: 2 }}>
                    <Text style={{ color: t.theme.textMuted, fontFamily: t.theme.font.regular, fontSize: 13 }}>{s.label}</Text>
                    <Text style={{ color: s.color ?? t.theme.text, fontFamily: t.theme.font.bold, fontSize: 17 }}>{s.value}</Text>
                </View>
            ))}
        </View>
    );
}

export function Row({ title, sub, right, onPress }: { title: string; sub?: string; right?: React.ReactNode; onPress?: () => void }) {
    const t = useListTokens();
    const inner = (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: t.rowBorder }}>
            <View style={{ flex: 1, gap: 2 }}>
                <Text style={{ color: t.theme.text, fontFamily: t.theme.font.medium, fontSize: 14.5 }}>{title}</Text>
                {sub ? <Text style={{ color: t.theme.textMuted, fontFamily: t.theme.font.regular, fontSize: 13 }}>{sub}</Text> : null}
            </View>
            {right}
            {onPress ? <Ionicons name="chevron-forward" size={16} color={t.theme.textMuted} /> : null}
        </View>
    );
    return onPress ? <Pressable onPress={onPress}>{inner}</Pressable> : inner;
}

export function Checklist({ items, compact }: { items: Check[]; compact?: boolean }) {
    const { theme } = useListTokens();
    return (
        <View style={{ gap: compact ? 4 : 8 }}>
            {items.map((c) => (
                <View key={c.key} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
                    <Ionicons name={c.ok ? 'checkmark-circle' : 'ellipse-outline'} size={17} color={c.ok ? TONES.green : TONES.amber} style={{ marginTop: 1 }} />
                    <View style={{ flex: 1 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 14 }}>{c.label}</Text>
                        {!c.ok && !compact ? <Text style={{ color: theme.textMuted, fontFamily: theme.font.regular, fontSize: 13 }}>{c.hint}</Text> : null}
                    </View>
                </View>
            ))}
        </View>
    );
}

export function Banner({ tone = 'amber', children }: { tone?: keyof typeof TONES; children: React.ReactNode }) {
    const { theme } = useListTokens();
    const c = TONES[tone];
    return (
        <View style={{ flexDirection: 'row', gap: 8, padding: 12, borderRadius: 12, backgroundColor: `${c}18` }}>
            <Ionicons name={tone === 'red' ? 'alert-circle' : tone === 'green' ? 'checkmark-circle' : 'information-circle'} size={17} color={c} />
            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.regular, fontSize: 13.5, lineHeight: 18 }}>{children}</Text>
        </View>
    );
}

export function Tabs<K extends string>({ value, options, onChange }: { value: K; options: { key: K; label: string; count?: number }[]; onChange: (k: K) => void }) {
    const t = useListTokens();
    return (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
            {options.map((o) => {
                const on = o.key === value;
                return (
                    <Pressable
                        key={o.key}
                        onPress={() => onChange(o.key)}
                        style={{ paddingHorizontal: 14, paddingVertical: 8, borderRadius: 999, backgroundColor: on ? t.theme.primary : t.chipBg }}
                    >
                        <Text style={{ color: on ? '#fff' : t.theme.text, fontFamily: t.theme.font.medium, fontSize: 14 }}>
                            {o.label}
                            {o.count !== undefined ? ` · ${o.count}` : ''}
                        </Text>
                    </Pressable>
                );
            })}
        </ScrollView>
    );
}

/** Searchable single choice (county, sub-county…). */
export function OptionPicker({ label, options, value, onChange, required, placeholder }: {
    label: string;
    options: { value: string; label: string }[];
    value: string;
    onChange: (v: string) => void;
    required?: boolean;
    placeholder?: string;
}) {
    const t = useListTokens();
    const [open, setOpen] = useState(false);
    const [q, setQ] = useState('');
    const chosen = options.find((o) => o.value === value);
    const shown = useMemo(() => {
        const s = q.trim().toLowerCase();
        return options.filter((o) => !s || o.label.toLowerCase().includes(s)).slice(0, 60);
    }, [options, q]);
    return (
        <View style={{ gap: 6 }}>
            <Text style={{ color: t.theme.text, fontFamily: t.theme.font.medium, fontSize: 14 }}>
                {label}
                {required ? <Text style={{ color: TONES.red }}> *</Text> : null}
            </Text>
            <Pressable
                onPress={() => setOpen((o) => !o)}
                style={{ flexDirection: 'row', alignItems: 'center', minHeight: 46, paddingHorizontal: 14, borderRadius: 12, backgroundColor: t.inputBg }}
            >
                <Text style={{ flex: 1, color: chosen ? t.theme.text : t.theme.textMuted, fontFamily: t.theme.font.regular, fontSize: 14 }}>
                    {chosen?.label ?? placeholder ?? tx('Choose')}
                </Text>
                <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={16} color={t.theme.textMuted} />
            </Pressable>
            {open ? (
                <View style={{ borderRadius: 12, borderWidth: 1, borderColor: t.border, padding: 8, gap: 6 }}>
                    <CustomTextField placeholder={tx('Search')} value={q} onChangeText={setQ} />
                    <ScrollView style={{ maxHeight: 220 }} nestedScrollEnabled>
                        {shown.map((o) => (
                            <Pressable
                                key={o.value}
                                onPress={() => {
                                    onChange(o.value);
                                    setOpen(false);
                                    setQ('');
                                }}
                                style={{ paddingVertical: 9, paddingHorizontal: 6 }}
                            >
                                <Text style={{ color: o.value === value ? t.theme.primary : t.theme.text, fontFamily: t.theme.font.regular, fontSize: 14.5 }}>{o.label}</Text>
                            </Pressable>
                        ))}
                        {!shown.length ? <Muted>{tx('Nothing matches.')}</Muted> : null}
                    </ScrollView>
                </View>
            ) : null}
        </View>
    );
}

const KIND_LABEL: Record<string, string> = {
    ACTIVATION: 'Activation bounty',
    RETENTION: 'Retention bounty',
    USAGE_SHARE: 'Usage share',
    OVERRIDE: 'Network override',
    TIER_BONUS: 'Tier bonus',
    FIELD_WORK: 'Field work',
    SERVICE: 'Stock-take service',
    COMMISSION: 'Commission (older)',
    CLAWBACK: 'Clawback',
    ADJUSTMENT: 'Adjustment',
};

/** Earnings tracker: totals, next payout date, by kind, recent lines and payouts. */
export function EarningsCard({ earnings, payTo }: { earnings: EarningsSummary | null | undefined; payTo: string }) {
    const [all, setAll] = useState(false);
    if (!earnings) return null;
    const { totals, next_payout, by_kind, recent, payouts } = earnings;
    const lines = all ? recent : recent.slice(0, 8);
    return (
        <Card title={tx('Earnings')} icon="cash-outline" tint={TONES.green}>
            <Stats
                items={[
                    { label: tx('Due next payout'), value: ksh(totals.PENDING), color: TONES.green },
                    { label: tx('On hold'), value: ksh(totals.HELD), color: Number(totals.HELD) ? TONES.amber : undefined },
                    { label: tx('Being paid'), value: ksh(totals.PAYING) },
                    { label: tx('Paid'), value: ksh(totals.PAID) },
                ]}
            />
            <Muted>
                {tx('Paid every {cycle_days} days into {payTo}. Next payout: {day} (if at least {min_payout}; smaller amounts roll over).', { cycle_days: next_payout.cycle_days, payTo, day: day(next_payout.date), min_payout: ksh(next_payout.min_payout) })}
            </Muted>
            {Object.keys(by_kind).length ? (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {Object.entries(by_kind).map(([k, v]) => (
                        <Pill key={k} status={Number(v) < 0 ? 'CLAWED_BACK' : 'ACTIVE'} label={`${KIND_LABEL[k] ?? k}: ${ksh(v)}`} />
                    ))}
                </View>
            ) : null}
            {lines.length ? (
                <View>
                    {lines.map((e) => (
                        <Row
                            key={e.id}
                            title={`${e.kind_label} · ${ksh(e.amount)}`}
                            sub={[e.entity, day(e.created), e.status === 'HELD' && e.hold_reason ? `On hold: ${e.hold_reason}` : e.note].filter(Boolean).join(' · ')}
                            right={<Pill status={e.status} label={e.status_label} />}
                        />
                    ))}
                    {recent.length > 8 ? <SheetButton variant="ghost" label={all ? tx('Show fewer') : tx('Show all {count}', { count: recent.length })} onPress={() => setAll((a) => !a)} /> : null}
                </View>
            ) : (
                <Muted>{tx('No earnings yet.')}</Muted>
            )}
            {payouts.length ? (
                <View>
                    <Body bold>{tx('Payouts')}</Body>
                    {payouts.map((p) => (
                        <Row
                            key={p.id}
                            title={ksh(p.amount)}
                            sub={[
                                `Cycle to ${day(p.cycle_end)}`,
                                Number(p.wht_amount) ? `${ksh(p.gross_amount)} less ${p.wht_rate}% withholding tax ${ksh(p.wht_amount)}` : null,
                                Number(p.vat_amount) ? `plus VAT ${ksh(p.vat_amount)}` : null,
                                p.paid_at ? `paid ${day(p.paid_at)}` : null,
                            ]
                                .filter(Boolean)
                                .join(' · ')}
                            right={<Pill status={p.status} />}
                        />
                    ))}
                </View>
            ) : null}
        </Card>
    );
}

/** Find a person by phone or national ID; shows whether they can join and their identity checks. */
export function FindPerson({ find, actionLabel, onPick }: {
    find: (q: { phone?: string; id_number?: string }) => Promise<any>;
    actionLabel: string;
    onPick: (userId: string) => Promise<void>;
}) {
    const [q, setQ] = useState('');
    const [busy, setBusy] = useState(false);
    const [found, setFound] = useState<FoundPerson | null>(null);
    const [error, setError] = useState<string | null>(null);
    const search = async () => {
        const s = q.trim().replace(/\s+/g, '');
        if (!s) return;
        setBusy(true);
        setError(null);
        try {
            const isId = /^\d{6,10}$/.test(s) && !/^0[17]/.test(s);
            const res: any = await find(isId ? { id_number: s } : { phone: s });
            if (isOk(res)) setFound(res.data.data);
            else setError(errorOf(res, tx("Could not search.")));
        } finally {
            setBusy(false);
        }
    };
    return (
        <View style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
                <View style={{ flex: 1 }}>
                    <CustomTextField label={tx('Phone or national ID number')} placeholder={tx('0712345678 or 12345678')} value={q} onChangeText={setQ} onSubmitEditing={search} />
                </View>
                <SheetButton label={tx('Find')} icon="search" onPress={search} loading={busy} loadingLabel={tx('Finding…')} />
            </View>
            {error ? <Banner tone="red">{error}</Banner> : null}
            {found && !found.found ? (
                <Banner>{tx('No WaziPOS account has this phone or ID. Use “Register new” to sign them up with their ID photos.')}</Banner>
            ) : null}
            {found?.found && found.user ? (
                <View style={{ gap: 8 }}>
                    <Body bold>{found.user.name}</Body>
                    <Muted>{[found.user.phone, found.user.email].filter(Boolean).join(' · ')}</Muted>
                    {found.identity ? <Checklist items={found.identity} compact /> : null}
                    {found.problem ? <Banner tone="red">{found.problem}</Banner> : null}
                    {found.can_join ? (
                        <SheetButton
                            label={actionLabel}
                            icon="person-add-outline"
                            loading={busy}
                            onPress={async () => {
                                setBusy(true);
                                try {
                                    await onPick(found.user!.id);
                                    setFound(null);
                                    setQ('');
                                } catch (e: any) {
                                    setError(e?.message || tx('Not saved.'));
                                } finally {
                                    setBusy(false);
                                }
                            }}
                        />
                    ) : null}
                </View>
            ) : null}
        </View>
    );
}

const isoDay = (d: Date) => d.toISOString().slice(0, 10);

/** An earnings statement for a period: on screen, and as a CSV to keep for tax filings. */
export function StatementCard({ who }: { who: 'me' | 'super_agent' }) {
    const [from, setFrom] = useState(isoDay(new Date(Date.now() - 30 * 86400000)));
    const [to, setTo] = useState(isoDay(new Date()));
    const [st, setSt] = useState<Statement | null>(null);
    const [busy, setBusy] = useState<'view' | 'csv' | 'tax' | null>(null);
    const [error, setError] = useState<string | null>(null);
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(from) && /^\d{4}-\d{2}-\d{2}$/.test(to);
    const year = valid ? to.slice(0, 4) : String(new Date().getFullYear());
    /** The year's withholding tax statement (the year of the "To" date): print it or save it as PDF. */
    const tax = async () => {
        setBusy('tax');
        setError(null);
        try {
            const err = await downloadNetworkCsv('wht_statement', { year, who: who === 'me' ? undefined : 'super_agent' }, `wazipos-withholding-tax-${year}.html`);
            if (err) setError(err);
        } finally {
            setBusy(null);
        }
    };
    const view = async () => {
        if (!valid) return setError(tx('Dates as YYYY-MM-DD'));
        setBusy('view');
        setError(null);
        try {
            const res: any = who === 'me' ? await networkApi.myStatement(from, to) : await networkApi.superAgentStatement(from, to);
            if (isOk(res)) setSt(res.data.data);
            else setError(errorOf(res, tx("Could not load the statement.")));
        } finally {
            setBusy(null);
        }
    };
    const csv = async () => {
        if (!valid) return setError(tx('Dates as YYYY-MM-DD'));
        setBusy('csv');
        setError(null);
        try {
            const err = await downloadNetworkCsv(who === 'me' ? 'my_statement' : 'super_agent_statement', { from, to }, `wazipos-statement-${from}-to-${to}.csv`);
            if (err) setError(err);
        } finally {
            setBusy(null);
        }
    };
    return (
        <Card title={tx('Statement')} icon="document-text-outline">
            <Muted>{tx('Every earning and payout in a period, with withholding tax. Download it for your records and tax filing.')}</Muted>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <View style={{ flex: 1, minWidth: 140 }}>
                    <CustomTextField label={tx('From')} placeholder="YYYY-MM-DD" value={from} onChangeText={setFrom} />
                </View>
                <View style={{ flex: 1, minWidth: 140 }}>
                    <CustomTextField label={tx('To')} placeholder="YYYY-MM-DD" value={to} onChangeText={setTo} />
                </View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                <SheetButton label={tx('View')} icon="eye-outline" onPress={view} loading={busy === 'view'} />
                <SheetButton variant="secondary" label={tx('Download CSV')} icon="download-outline" onPress={csv} loading={busy === 'csv'} />
                {TAXES_ACTIVE ? <SheetButton variant="ghost" label={tx('Tax statement {year}', { year })} icon="receipt-outline" onPress={tax} loading={busy === 'tax'} /> : null}
            </View>
            {error ? <Banner tone="red">{error}</Banner> : null}
            {st ? (
                <View style={{ gap: 10 }}>
                    <Muted>
                        {st.payee.name} · {st.payee.kind}{TAXES_ACTIVE ? tx(' · KRA PIN {value}', { value: st.payee.kra_pin || tx('not given') }) : ''} {tx('· {day} to {day2}', { day: day(st.period.from), day2: day(st.period.to) })}
                    </Muted>
                    <Stats
                        items={[
                            { label: tx('Earned'), value: ksh(st.totals.earned), color: TONES.green },
                            { label: tx('Clawed back'), value: ksh(st.totals.clawed_back), color: Number(st.totals.clawed_back) ? TONES.red : undefined },
                            ...(TAXES_ACTIVE
                                ? [
                                      { label: tx('Paid (gross)'), value: ksh(st.totals.paid_gross) },
                                      { label: tx('Tax withheld'), value: ksh(st.totals.tax_withheld) },
                                      { label: tx('Paid (net)'), value: ksh(st.totals.paid_net) },
                                  ]
                                : [{ label: tx('Paid'), value: ksh(st.totals.paid_net) }]),
                        ]}
                    />
                    {st.lines.slice(0, 50).map((l, i) => (
                        <Row key={`${l.date}-${i}`} title={`${l.kind} · ${ksh(l.amount)}`} sub={[l.date, l.business, l.note].filter(Boolean).join(' · ')} right={<Pill status="DUE" label={l.status} />} />
                    ))}
                    {st.lines.length > 50 ? <Muted>{tx('{value} more lines in the CSV.', { value: st.lines.length - 50 })}</Muted> : null}
                    {!st.lines.length ? <Muted>{tx('No earnings in this period.')}</Muted> : null}
                </View>
            ) : null}
        </Card>
    );
}

/** The network terms for a role, with an accept button (omit onAccept to only read them). */
export function TermsView({ role, onAccept, acceptLabel = tx("I accept these terms") }: { role: NetworkRole; onAccept?: (version: string) => Promise<void>; acceptLabel?: string }) {
    const [terms, setTerms] = useState<NetworkTerms | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    useEffect(() => {
        let live = true;
        networkApi.terms(role).then((res: any) => {
            if (!live) return;
            if (isOk(res)) setTerms(res.data.terms);
            else setError(errorOf(res, tx("Could not load the terms.")));
        });
        return () => {
            live = false;
        };
    }, [role]);
    if (error) return <Banner tone="red">{error}</Banner>;
    if (!terms) return <Muted>{tx('Loading the terms…')}</Muted>;
    return (
        <View style={{ gap: 10 }}>
            <Body bold>{terms.title}</Body>
            <Muted>{tx('Version {version}', { version: terms.version })}</Muted>
            {terms.sections.map((sct) => (
                <View key={sct.heading} style={{ gap: 2 }}>
                    <Body bold>{sct.heading}</Body>
                    <Body>{sct.text}</Body>
                </View>
            ))}
            {onAccept ? (
                <SheetButton
                    label={acceptLabel}
                    icon="checkmark-done-outline"
                    loading={busy}
                    onPress={async () => {
                        setBusy(true);
                        setError(null);
                        try {
                            await onAccept(terms.version);
                        } catch (e: any) {
                            setError(e?.message || tx('Not saved.'));
                        } finally {
                            setBusy(false);
                        }
                    }}
                />
            ) : null}
        </View>
    );
}

export { networkApi };
