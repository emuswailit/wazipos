// components/network/SystemSettingsScreen.tsx
//
// Admin → System settings (system super admin only): the agent-network and stock-take constants
// (payout cycle in days, bounties, usage shares, tiers, budgets, stock-take price bands…).
// Every change needs a code SMSed to the super admin, and is kept in the history.
// api/systemSettingsApi.ts, backend authentication/system_settings.py.

import settingsApi, { errorOf, isOk, type Band, type SettingChange, type SystemSetting, type Tier } from '@/api/systemSettingsApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { AdminSheet, SheetButton, useListTokens } from '@/components/common/listScreen';
import { useAuth } from '@/context/AuthContext';
import { isSuperUser } from '@/utils/platformAdmin';
import { useFocusEffect } from 'expo-router';
import React, { useCallback, useMemo, useState } from 'react';
import { Text, View } from 'react-native';
import { Banner, Body, Card, Muted, Page, Pill, Row } from './kit';
import { t as tx } from '@/utils/i18n';

const dayText = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' });
const show = (s: { type: string }, v: any): string => {
    if (s.type === 'date') return v ? dayText(String(v)) : tx('Off');
    if (v === null || v === undefined) return '—';
    if (s.type === 'money') return `KES ${Number(v).toLocaleString('en-KE')}`;
    if (s.type === 'pct') return `${v}%`;
    if (s.type === 'tiers') return (v as Tier[]).map((t) => `${t.name} ${t.min_active}+ (+${t.bonus_pct}%)`).join(', ');
    if (s.type === 'bands') return (v as Band[]).map((b) => `${b.max_skus === null ? 'more' : `≤${b.max_skus}`} → ${b.tokens}`).join(', ');
    return String(v);
};

export default function SystemSettingsScreen() {
    const { user } = useAuth() as any;
    const alert = useAlert();
    const { border } = useListTokens();
    const [settings, setSettings] = useState<SystemSetting[]>([]);
    const [history, setHistory] = useState<SettingChange[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [editing, setEditing] = useState<SystemSetting | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const res: any = await settingsApi.get();
            if (isOk(res)) {
                setSettings(res.data.data.settings ?? []);
                setHistory(res.data.data.history ?? []);
                setError(null);
            } else setError(errorOf(res, tx("Could not load the settings.")));
        } finally {
            setLoading(false);
        }
    }, []);
    useFocusEffect(useCallback(() => void load(), [load]));

    const groups = useMemo(() => {
        const m = new Map<string, SystemSetting[]>();
        settings.forEach((s) => m.set(s.category, [...(m.get(s.category) ?? []), s]));
        return [...m.entries()];
    }, [settings]);
    const label = (key: string) => settings.find((s) => s.key === key)?.label ?? key;

    if (!isSuperUser(user)) {
        return (
            <Page title={tx('System settings')}>
                <Banner tone="red">{tx('Only the system super admin can see or change system settings.')}</Banner>
            </Page>
        );
    }

    return (
        <Page
            title={tx('System settings')}
            subtitle={tx('Constants for agent earnings, payouts and stock takes. Each change needs a code we SMS to you, and is recorded.')}
            loading={loading}
            onRefresh={load}
        >
            {error ? <Banner tone="red">{error}</Banner> : null}
            {groups.map(([cat, rows]) => (
                <Card key={cat} title={cat} icon="options-outline">
                    {rows.map((s) => s.type === 'date' ? (
                        <ChargeRow key={s.key} s={s} onChange={() => setEditing(s)} />
                    ) : (
                        <Row
                            key={s.key}
                            title={s.label}
                            sub={`${show(s, s.value)}${s.is_default ? ' · default' : ''} — ${s.help}`}
                            right={<SheetButton variant="secondary" label={tx('Change')} onPress={() => setEditing(s)} />}
                        />
                    ))}
                </Card>
            ))}
            <Card title={tx('History')} icon="time-outline">
                {history.length ? (
                    history.map((h, i) => (
                        <Row
                            key={`${h.key}-${h.at}-${i}`}
                            title={label(h.key)}
                            sub={`${JSON.stringify(h.old)} → ${JSON.stringify(h.new)} · ${h.by ?? ''} · ${new Date(h.at).toLocaleString('en-KE')}${h.reason ? ` · ${h.reason}` : ''}`}
                        />
                    ))
                ) : (
                    <Muted>{tx('No changes yet: everything is on its default.')}</Muted>
                )}
            </Card>
            {editing ? (
                <EditSetting
                    setting={editing}
                    border={border}
                    onClose={() => setEditing(null)}
                    onSaved={(msg) => {
                        setEditing(null);
                        alert(tx('Saved'), msg, undefined, 'success');
                        void load();
                    }}
                />
            ) : null}
        </Page>
    );
}

function EditSetting({ setting, onClose, onSaved, border }: { setting: SystemSetting; onClose: () => void; onSaved: (msg: string) => void; border: string }) {
    const [value, setValue] = useState<any>(setting.value);
    const [otp, setOtp] = useState('');
    const [reason, setReason] = useState('');
    const [sent, setSent] = useState(false);
    const [busy, setBusy] = useState<'otp' | 'save' | 'reset' | null>(null);
    const [error, setError] = useState<string | null>(null);

    const sendCode = async () => {
        setBusy('otp');
        setError(null);
        try {
            const res: any = await settingsApi.requestOtp();
            if (isOk(res)) setSent(true);
            else setError(errorOf(res, tx("Could not send the code.")));
        } finally {
            setBusy(null);
        }
    };
    const save = async (reset: boolean) => {
        if (!otp.trim()) return setError(tx('Enter the code we SMSed to you.'));
        setBusy(reset ? 'reset' : 'save');
        setError(null);
        try {
            const v = setting.type === 'tiers' || setting.type === 'bands' ? value : setting.type === 'date' ? value || null : Number(value);
            const res: any = await settingsApi.change(setting.key, v, otp.trim(), reason.trim() || undefined, reset);
            if (isOk(res)) onSaved(res.data.response_message || tx("Setting saved"));
            else setError(errorOf(res, 'Not saved.'));
        } finally {
            setBusy(null);
        }
    };

    return (
        <AdminSheet
            visible
            onClose={onClose}
            title={setting.label}
            subtitle={setting.help}
            icon="options-outline"
            footer={
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                    {!setting.is_default && setting.type !== 'date' ? <SheetButton variant="ghost" label={tx('Back to default')} loading={busy === 'reset'} onPress={() => save(true)} /> : null}
                    <SheetButton grow label={tx('Save')} icon="checkmark" loading={busy === 'save'} onPress={() => save(false)} />
                </View>
            }
        >
            <View style={{ gap: 14 }}>
                {setting.type !== 'date' ? <Muted>{tx('Now: {show} · Default: {show2}', { show: show(setting, setting.value), show2: show(setting, setting.default) })}</Muted> : null}
                {setting.type === 'date' ? (
                    <StartEditor setting={setting} value={value as string | null} onChange={setValue} />
                ) : setting.type === 'tiers' ? (
                    <TiersEditor value={value as Tier[]} onChange={setValue} border={border} />
                ) : setting.type === 'bands' ? (
                    <BandsEditor value={value as Band[]} onChange={setValue} border={border} />
                ) : (
                    <CustomTextField
                        label={setting.type === 'money' ? tx('Amount (KES)') : setting.type === 'pct' ? tx('Percent') : tx('Value')}
                        keyboardType="decimal-pad"
                        value={String(value ?? '')}
                        onChangeText={setValue}
                        hint={setting.min !== null || setting.max !== null ? tx('Between {value} and {value2}', { value: setting.min ?? '…', value2: setting.max ?? '…' }) : undefined}
                    />
                )}
                <CustomTextField label={tx('Why (kept in the history)')} value={reason} onChangeText={setReason} />
                <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end' }}>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Code from SMS')} keyboardType="number-pad" maxLength={6} value={otp} onChangeText={setOtp} />
                    </View>
                    <SheetButton variant="secondary" label={sent ? tx('Send again') : tx('Send code')} loading={busy === 'otp'} loadingLabel={tx('Sending…')} onPress={sendCode} />
                </View>
                {sent ? <Pill status="ACTIVE" label={tx('Code sent to your phone')} /> : null}
                {error ? <Banner tone="red">{error}</Banner> : null}
            </View>
        </AdminSheet>
    );
}

/** A token charge that starts on a day: off, starting, or on, and what it would have brought in. */
function ChargeRow({ s, onChange }: { s: SystemSetting; onChange: () => void }) {
    const { theme, rowBorder } = useListTokens();
    const would = s.would_have;
    return (
        <View style={{ gap: 6, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: rowBorder }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1, gap: 6, alignItems: 'flex-start' }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>{s.label}</Text>
                    <Pill
                        status={s.is_on ? 'ACTIVE' : s.value ? 'PENDING' : 'INACTIVE'}
                        label={s.is_on ? tx('On since {day}', { day: dayText(s.value) }) : s.value ? tx('Starts {day}', { day: dayText(s.value) }) : tx('Off')}
                    />
                </View>
                <SheetButton variant="secondary" label={s.value ? tx('Change') : tx('Set a date')} onPress={onChange} />
            </View>
            <Muted>{s.help}</Muted>
            {would && !s.is_on ? (
                <Muted>
                    {would.businesses
                        ? tx('Last 30 days it would have charged {tokens} tokens. Businesses: {count}.', { tokens: Number(would.tokens).toLocaleString('en-KE'), count: would.businesses })
                        : tx('Nothing to charge in the last 30 days.')}
                </Muted>
            ) : null}
        </View>
    );
}

function StartEditor({ setting, value, onChange }: { setting: SystemSetting; value: string | null; onChange: (v: string | null) => void }) {
    const first = setting.first_day ?? '';
    return (
        <View style={{ gap: 10 }}>
            <Muted>{tx('Now: {show}', { show: show(setting, setting.value) })}</Muted>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <SheetButton variant={value === first ? 'primary' : 'secondary'} label={tx('Start {day}', { day: first ? dayText(first) : '' })} onPress={() => onChange(first)} />
                <SheetButton variant={!value ? 'primary' : 'secondary'} label={tx('Off')} onPress={() => onChange(null)} />
            </View>
            <View style={{ marginHorizontal: -8 }}>
                <DateField label={tx('Or pick another day')} value={value ?? ''} onChangeText={(v) => onChange(v ? v.slice(0, 10) : null)} />
            </View>
            <Muted>{tx('Businesses are told by email and in the app, so the earliest day is {day}. Until then nothing changes.', { day: first ? dayText(first) : '' })}</Muted>
        </View>
    );
}

function TiersEditor({ value, onChange, border }: { value: Tier[]; onChange: (v: Tier[]) => void; border: string }) {
    const set = (i: number, patch: Partial<Tier>) => onChange(value.map((t, j) => (j === i ? { ...t, ...patch } : t)));
    return (
        <View style={{ gap: 10 }}>
            <Muted>{tx('Tiers go up by active businesses. Each adds its bonus percent to the agent\'s usage share.')}</Muted>
            {value.map((t, i) => (
                <View key={i} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', borderBottomWidth: 1, borderBottomColor: border, paddingBottom: 8 }}>
                    <View style={{ flex: 2 }}>
                        <CustomTextField label={tx('Name')} value={t.name} onChangeText={(v) => set(i, { name: v })} />
                    </View>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Active from')} keyboardType="number-pad" value={String(t.min_active)} onChangeText={(v) => set(i, { min_active: Number(v) || 0 })} />
                    </View>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Bonus %')} keyboardType="decimal-pad" value={String(t.bonus_pct)} onChangeText={(v) => set(i, { bonus_pct: Number(v) || 0 })} />
                    </View>
                    <SheetButton variant="ghost" icon="trash-outline" label="" onPress={() => onChange(value.filter((_, j) => j !== i))} />
                </View>
            ))}
            <SheetButton variant="secondary" icon="add" label={tx('Add tier')} onPress={() => onChange([...value, { name: '', min_active: (value.at(-1)?.min_active ?? 0) + 10, bonus_pct: 1 }])} />
        </View>
    );
}

function BandsEditor({ value, onChange, border }: { value: Band[]; onChange: (v: Band[]) => void; border: string }) {
    const set = (i: number, patch: Partial<Band>) => onChange(value.map((b, j) => (j === i ? { ...b, ...patch } : b)));
    return (
        <View style={{ gap: 10 }}>
            <Muted>{tx('Stock-take price in tokens by the number of stock lines (SKUs). Leave the last band\'s maximum empty: it covers everything bigger.')}</Muted>
            {value.map((b, i) => (
                <View key={i} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-end', borderBottomWidth: 1, borderBottomColor: border, paddingBottom: 8 }}>
                    <View style={{ flex: 1 }}>
                        <CustomTextField
                            label={tx('Up to (SKUs)')}
                            keyboardType="number-pad"
                            placeholder={tx('no limit')}
                            value={b.max_skus === null ? '' : String(b.max_skus)}
                            onChangeText={(v) => set(i, { max_skus: v.trim() ? Number(v) || 0 : null })}
                        />
                    </View>
                    <View style={{ flex: 1 }}>
                        <CustomTextField label={tx('Tokens')} keyboardType="number-pad" value={String(b.tokens)} onChangeText={(v) => set(i, { tokens: Number(v) || 0 })} />
                    </View>
                    <SheetButton variant="ghost" icon="trash-outline" label="" onPress={() => onChange(value.filter((_, j) => j !== i))} />
                </View>
            ))}
            <SheetButton variant="secondary" icon="add" label={tx('Add band')} onPress={() => onChange([...value, { max_skus: null, tokens: 0 }])} />
            <Body>{' '}</Body>
        </View>
    );
}
