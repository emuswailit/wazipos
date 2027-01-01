// components/transport/ui.tsx
//
// Small shared pieces for the transport screens (console tabs and the crew desk):
// cards, table rows, a loader hook, a date range, a searchable single / multi picker,
// and a time-field helper. Forms are plain controlled state inside AdminFormSheet.

import { C } from '@/utils/looks';
import { DateField } from '@/components/common/DateField';
import { SearchField, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

// REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
// export const today = () => new Date().toISOString().slice(0, 10);
// export const daysAgo = (n: number) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
// export const daysAhead = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
// The phone's own date, not UTC's: before 3 AM in Nairobi those differ, and early trips are on the road then.
const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
export const today = () => localDay(new Date());
export const daysAgo = (n: number) => localDay(new Date(Date.now() - n * 86400000));
export const daysAhead = (n: number) => localDay(new Date(Date.now() + n * 86400000));
export const hhmm = (t: string | null | undefined) => (t ? String(t).slice(0, 5) : '—');
export const when = (iso: string | null | undefined) =>
    iso ? new Date(iso).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
/** "7:30" / "0730" / "07:30" -> "07:30"; "" stays "" (clears); anything else -> null (invalid). */
export function cleanTime(v: string): string | null {
    const s = v.trim();
    if (!s) return '';
    const m = s.match(/^(\d{1,2}):?(\d{2})$/);
    if (!m) return null;
    const h = Number(m[1]);
    const min = Number(m[2]);
    return h < 24 && min < 60 ? `${String(h).padStart(2, '0')}:${m[2]}` : null;
}

/** Load once (and on demand); `error` holds the server's words. */
export function useLoad<T>(fetch: () => Promise<T>, deps: any[] = []) {
    const [data, setData] = useState<T | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);
    const reload = useCallback(async () => {
        setLoading(true);
        try {
            setData(await fetch());
            setError(null);
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setLoading(false);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, deps);
    useEffect(() => {
        void reload();
    }, [reload]);
    return { data, error, loading, reload, setData };
}

export function Card({ title, sub, right, children, tint }: { title?: string; sub?: string; right?: React.ReactNode; children?: React.ReactNode; tint?: string }) {
    const t = useListTokens();
    return (
        <View className="rounded-2xl p-4" style={[{ backgroundColor: t.theme.panel, borderWidth: 1, borderColor: tint ?? t.cardBorder, gap: 10 }, t.cardShadow]}>
            {title || right ? (
                <View className="flex-row items-center" style={{ gap: 8 }}>
                    <View style={{ flex: 1, gap: 2 }}>
                        {title ? <Text style={{ color: t.theme.text, fontFamily: t.theme.font.bold, fontSize: 15 }}>{title}</Text> : null}
                        {sub ? <Text style={{ color: t.theme.textDark, fontFamily: t.theme.font.medium, fontSize: 13 }}>{sub}</Text> : null}
                    </View>
                    {right}
                </View>
            ) : null}
            {children}
        </View>
    );
}

export function Row({ cells, head, onPress, flex }: { cells: (string | React.ReactNode)[]; head?: boolean; onPress?: () => void; flex?: number[] }) {
    const t = useListTokens();
    const body = (
        <View className="flex-row items-center" style={{ gap: 8, paddingVertical: 7, borderBottomWidth: 1, borderBottomColor: t.cardBorder }}>
            {cells.map((c, i) => (
                <View key={i} style={{ flex: flex?.[i] ?? (i === 0 ? 2 : 1), minWidth: 0 }}>
                    {typeof c === 'string' || typeof c === 'number' ? (
                        <Text numberOfLines={2} style={{ color: head ? t.theme.textDark : t.theme.text, fontFamily: head ? t.theme.font.bold : t.theme.font.medium, fontSize: head ? 11 : 12.5 }}>
                            {c}
                        </Text>
                    ) : (
                        c
                    )}
                </View>
            ))}
        </View>
    );
    return onPress ? <Pressable onPress={onPress}>{body}</Pressable> : body;
}

export function Muted({ children }: { children: React.ReactNode }) {
    const { theme } = useListTokens();
    return <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{children}</Text>;
}

export function Status({ error, loading }: { error: string | null; loading?: boolean }) {
    const { theme } = useListTokens();
    if (error) return <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5 }}>{error}</Text>;
    return loading ? <ActivityIndicator color={theme.primary} /> : null;
}

export function Pill({ label, color }: { label: string; color: string }) {
    const { theme } = useListTokens();
    return (
        <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: `${color}1f`, alignSelf: 'flex-start' }}>
            <Text style={{ color, fontFamily: theme.font.bold, fontSize: 12.5 }}>{label}</Text>
        </View>
    );
}

export function IconButton({ icon, label, onPress, color }: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void; color?: string }) {
    const { theme } = useListTokens();
    return (
        <Pressable onPress={onPress} hitSlop={8} accessibilityLabel={label} className="flex-row items-center" style={{ gap: 4 }}>
            <Ionicons name={icon} size={16} color={color ?? theme.primary} />
            <Text style={{ color: color ?? theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>{label}</Text>
        </Pressable>
    );
}

export function DateRange({ from, to, onChange }: { from: string; to: string; onChange: (from: string, to: string) => void }) {
    const { theme } = useListTokens();
    const quick: [string, () => void][] = [
        ['Today', () => onChange(today(), today())],
        ['7 days', () => onChange(daysAgo(6), today())],
        ['30 days', () => onChange(daysAgo(29), today())],
    ];
    return (
        <View className="flex-row flex-wrap items-end" style={{ gap: 8 }}>
            {
            // REPLACED 2026-12-31 (matatu flow): earlier code, kept for reference
            // <View style={{ width: 150 }}>
            //     <DateField label={tx('From')} value={from} onChangeText={(v: string) => v && onChange(v.slice(0, 10), to)} size="sm" />
            // </View>
            // <View style={{ width: 150 }}>
            //     <DateField label={tx('To')} value={to} onChangeText={(v: string) => v && onChange(from, v.slice(0, 10))} size="sm" />
            // END REPLACED
            }
            <View>
                <DateField label={tx('From')} value={from} onChangeText={(v: string) => v && onChange(v.slice(0, 10), to)} size="sm" width={150} />
            </View>
            <View>
                <DateField label={tx('To')} value={to} onChangeText={(v: string) => v && onChange(from, v.slice(0, 10))} size="sm" width={150} />
            </View>
            {quick.map(([label, go]) => (
                <Pressable key={label} onPress={go} className="rounded-full px-3 py-1.5" style={{ borderWidth: 1, borderColor: C.line }}>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 13 }}>{label}</Text>
                </Pressable>
            ))}
        </View>
    );
}

export interface PickOption {
    id: string;
    title: string;
    sub?: string;
}

/** Searchable chips: one (value string) or many (value string[]). */
export function PickList({
    label,
    options,
    value,
    onChange,
    multi,
    empty = tx("Nothing to pick yet."),
    allowNone,
}: {
    label: string;
    options: PickOption[];
    value: string | string[] | null;
    onChange: (v: any) => void;
    multi?: boolean;
    empty?: string;
    allowNone?: boolean;
}) {
    const { theme } = useListTokens();
    const [q, setQ] = useState('');
    const chosen = useMemo(() => new Set(Array.isArray(value) ? value : value ? [value] : []), [value]);
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const matches = options.filter((o) => chosen.has(o.id) || words.every((w) => `${o.title} ${o.sub ?? ''}`.toLowerCase().includes(w)));
    const shown = matches.slice(0, 24);
    const toggle = (id: string) => {
        if (multi) {
            const next = new Set(chosen);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            onChange([...next]);
        } else onChange(chosen.has(id) && allowNone ? '' : id);
    };
    return (
        <View style={{ gap: 6 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12, letterSpacing: 0.5, textTransform: 'uppercase', paddingHorizontal: 2 }}>{label}</Text>
            {options.length > 8 ? <SearchField value={q} onChangeText={setQ} placeholder={tx('Search {label}', { label: label.toLowerCase() })} variant="mobile" /> : null}
            {!options.length ? <Muted>{empty}</Muted> : null}
            <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                {shown.map((o) => {
                    const on = chosen.has(o.id);
                    return (
                        <Pressable
                            key={o.id}
                            onPress={() => toggle(o.id)}
                            className="rounded-xl px-3 py-1.5"
                            style={{ borderWidth: 1, borderColor: on ? theme.primary : C.line, backgroundColor: on ? `${theme.primary}18` : 'transparent' }}
                        >
                            <Text style={{ color: on ? theme.primary : theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{o.title}</Text>
                            {o.sub ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{o.sub}</Text> : null}
                        </Pressable>
                    );
                })}
            </View>
            {matches.length > shown.length ? <Muted>{tx('{value} more: search to narrow.', { value: matches.length - shown.length })}</Muted> : null}
        </View>
    );
}

/** Plain form state: bind('field') gives a CustomTextField its value + onChangeText. */
export function useFields<T extends Record<string, any>>(initial: T) {
    const [v, setV] = useState<T>(initial);
    const set = (k: keyof T, x: any) => setV((p) => ({ ...p, [k]: x }));
    const bind = (k: keyof T) => ({ value: v[k] == null ? '' : String(v[k]), onChangeText: (x: string) => set(k, x) });
    return { v, setV, set, bind };
}

/** Saving state for a sheet: run(fn) shows the server's words when it refuses. */
export function useSubmit() {
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const run = async (fn: () => Promise<any>, onDone?: (result: any) => void) => {
        setSaving(true);
        setError(null);
        try {
            const out = await fn();
            onDone?.(out);
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setSaving(false);
        }
    };
    return { saving, error, setError, run };
}

/** Town search (GetTowns): type to find, tap to pick. */
export function TownPicker({ label, value, title, onChange, search }: { label: string; value: string; title?: string | null; onChange: (id: string, title: string) => void; search: (q: string) => Promise<{ id: string; title: string }[]> }) {
    const { theme } = useListTokens();
    const [q, setQ] = useState('');
    const [found, setFound] = useState<{ id: string; title: string }[]>([]);
    useEffect(() => {
        let live = true;
        const h = setTimeout(() => {
            search(q).then((r) => live && setFound(r)).catch(() => live && setFound([]));
        }, 250);
        return () => {
            live = false;
            clearTimeout(h);
        };
    }, [q, search]);
    return (
        <View style={{ gap: 6 }}>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12, letterSpacing: 0.5, textTransform: 'uppercase', paddingHorizontal: 2 }}>
                {label}
                {value ? `: ${title ?? found.find((f) => f.id === value)?.title ?? 'picked'}` : ''}
            </Text>
            <SearchField value={q} onChangeText={setQ} placeholder={tx('Search towns')} variant="mobile" />
            <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                {found.slice(0, 12).map((o) => {
                    const on = o.id === value;
                    return (
                        <Pressable key={o.id} onPress={() => onChange(o.id, o.title)} className="rounded-xl px-3 py-1.5" style={{ borderWidth: 1, borderColor: on ? theme.primary : C.line, backgroundColor: on ? `${theme.primary}18` : 'transparent' }}>
                            <Text style={{ color: on ? theme.primary : theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{o.title}</Text>
                        </Pressable>
                    );
                })}
            </View>
        </View>
    );
}
