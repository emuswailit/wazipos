// components/retailers/customerOrders/CreditReminderPanel.tsx
//
// Shown in the order details (web invoice modal and the mobile bottom sheet) for
// unpaid CREDIT orders: customer, phone, due date (red when overdue), and a
// "Send SMS reminder" button for the business's owner or administrator, before or after
// the due date. Each SMS costs the business 1 token. The server decides who may send,
// writes the text (shown here first) and allows sending it again after 10 minutes.

import { C } from '@/utils/looks';
import retailersApi, { type CreditReminderStatus } from '@/api/retailersApi';
import { DateField } from '@/components/common/DateField';
import { useAuth } from '@/context/AuthContext';
import type { CustomerOrder } from '@/databases/types';
import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Linking, Platform, Pressable, Text, View } from 'react-native';

import { formatDate, toBool } from './CustomerOrdersWebView';
import { storageService } from './storageService';
import { t } from '@/utils/i18n';



/** Local calendar date as YYYY-MM-DD (the backend compares calendar dates too). */
function todayISO(): string {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function daysBetween(fromISO: string, toISO: string): number {
    const a = new Date(`${fromISO}T00:00:00`).getTime();
    const b = new Date(`${toISO}T00:00:00`).getTime();
    return Math.round((b - a) / (1000 * 60 * 60 * 24));
}

/** Must match COOLDOWN in backend retailers/utils/credit_reminders.py. */
const REMINDER_COOLDOWN_MS = 10 * 60 * 1000;

function formatDateTime(d: Date): string {
    return `${d.toLocaleDateString([], { day: '2-digit', month: 'short' })} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The order's id on the server, or '' if it hasn't been uploaded. */
export function serverOrderId(order: CustomerOrder): string {
    const o: any = order;
    for (const candidate of [o.remote_id, o.id]) {
        if (candidate && UUID_RE.test(String(candidate))) return String(candidate);
    }
    return '';
}

/** Must match DUE_DATE_EDITOR_ROLES in backend retailers/views.py. */
const DUE_DATE_EDITOR_ROLES = ['GeneralRetailerSuperAdmin', 'PharmaceuticalRetailerSuperAdmin'];

/**
 * True if the user holds a due-date editor role. This only decides whether to show the
 * button: the order list only contains the user's own business, and the backend
 * enforces that the role belongs to the order's business when saving.
 */
function canEditDueDate(user: any, order: CustomerOrder | null | undefined): boolean {
    const roles: any[] = Array.isArray(user?.roles) ? user.roles : [];
    const allowed = roles.some((r) => DUE_DATE_EDITOR_ROLES.includes(String(r?.value ?? '').trim()));

    if (__DEV__) {
        console.info('[CreditReminderPanel] due date edit', {
            allowed,
            userRoles: roles.map((r) => ({ value: r?.value, entity: r?.entity })),
            userEntityId: user?.entity_id,
            orderEntity: (order as any)?.entity,
            orderServerId: order ? serverOrderId(order) : '',
        });
    }
    return allowed;
}

export function isUnpaidCredit(order: CustomerOrder | null | undefined): boolean {
    if (!order) return false;
    const method = String(order.selected_payment_method_title || '').trim().toUpperCase();
    return method === 'CREDIT' && !toBool(order.is_paid);
}

/** The server's error list or message in words. */
function reasonOf(body: any, fallback: string): string {
    return (Array.isArray(body?.errors) && body.errors.length ? body.errors.join(' · ') : '') || body?.detail || body?.response_message || fallback;
}

type SendState =
    | { kind: 'idle' }
    | { kind: 'sending' }
    | { kind: 'sent'; to: string; at: string }
    | { kind: 'error'; message: string };

export function CreditReminderPanel({
    order,
    onChanged,
}: {
    order: CustomerOrder;
    /** Called after the order was changed here (e.g. a new due date), so lists can refresh. */
    onChanged?: () => void;
}) {
    const { theme, isDarkMode, user } = useAuth();
    const [state, setState] = useState<SendState>({ kind: 'idle' });
    const [reminder, setReminder] = useState<CreditReminderStatus | null>(null);

    // Due date editing: retailer super admins of the order's business. This only decides
    // whether to show the control; the backend checks the same roles itself.
    const isSuperAdmin = canEditDueDate(user, order);
    const [dueOverride, setDueOverride] = useState<string | null>(null);
    const [editingDue, setEditingDue] = useState(false);
    const [draftDue, setDraftDue] = useState('');
    const [savingDue, setSavingDue] = useState(false);
    const [dueError, setDueError] = useState<string | null>(null);

    // May this person remind the customer, and what will the SMS say? Asked again when the due
    // date changes, as the text carries it. Offline there is no answer, so no button.
    const askId = isUnpaidCredit(order) ? serverOrderId(order) : '';
    const askDue = String(dueOverride ?? (order as any)?.due_date ?? '');
    useEffect(() => {
        if (!askId) return;
        let alive = true;
        void (async () => {
            const res = await retailersApi.creditReminderStatus(askId).catch(() => null);
            if (alive && res?.ok && Number(res.data?.response_code) === 0) setReminder(res.data.reminder);
        })();
        return () => {
            alive = false;
        };
    }, [askId, askDue]);

    // Bring the button back by itself when the wait after the last reminder is over.
    const waitFrom = reminder?.last_sent_at || (order as any)?.last_payment_reminder_at || '';
    const [, tick] = useState(0);
    useEffect(() => {
        const left = waitFrom ? new Date(waitFrom).getTime() + REMINDER_COOLDOWN_MS - Date.now() : 0;
        if (!(left > 0)) return;
        const timer = setTimeout(() => {
            setState((s) => (s.kind === 'sent' ? { kind: 'idle' } : s));
            tick((n) => n + 1);
        }, Math.min(left, REMINDER_COOLDOWN_MS) + 500);
        return () => clearTimeout(timer);
    }, [waitFrom]);

    if (!isUnpaidCredit(order)) return null;

    const o: any = order;
    const dueISO: string = String(dueOverride ?? o.due_date ?? '').slice(0, 10);
    const hasDue = /^\d{4}-\d{2}-\d{2}$/.test(dueISO);
    const today = todayISO();
    const daysOverdue = hasDue ? daysBetween(dueISO, today) : 0;
    const overdue = hasDue && daysOverdue > 0;
    const dueToday = hasDue && daysOverdue === 0;

    // The server needs the uploaded order's UUID. Orders created on this device keep it in
    // remote_id; orders that arrived over the WebSocket keep the server row as-is, so it's
    // in id. Drafts saved offline have neither yet.
    const remoteId = serverOrderId(order);
    const phone = String(order.customer_phone || '').trim();

    // Set by the server when a reminder goes out; only present on rows synced after it.
    const lastSentAt = reminder?.last_sent_at || o.last_payment_reminder_at;
    const lastReminder = lastSentAt ? new Date(lastSentAt) : null;
    const lastReminderValid = !!lastReminder && !Number.isNaN(lastReminder.getTime());
    const nextReminderAt = lastReminderValid ? new Date(lastReminder!.getTime() + REMINDER_COOLDOWN_MS) : null;
    const inCooldown = !!nextReminderAt && nextReminderAt.getTime() > Date.now();

    const border = overdue ? C.a(C.danger, 0.35) : isDarkMode ? C.nightLine : C.line;
    const bg = overdue ? (isDarkMode ? C.a(C.danger, 0.1) : C.a(C.danger, 0.05)) : 'transparent';
    const divider = isDarkMode ? 'rgba(148,163,184,0.14)' : 'rgba(15,23,42,0.06)';

    const sendReminder = async () => {
        if (!remoteId || state.kind === 'sending') return;
        setState({ kind: 'sending' });
        try {
            const res = await retailersApi.sendCreditReminder(remoteId);
            const body: any = res.data;
            if (res.ok && body && Number(body.response_code) === 0 && body.reminder) {
                const sentAt = String(body.reminder.sent_at || new Date().toISOString());
                const at = new Date(sentAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
                setState({ kind: 'sent', to: body.reminder.phone_number || phone, at });
                setReminder((r) => (r ? { ...r, last_sent_at: sentAt } : r));
                await storageService.patchOrder(order, { last_payment_reminder_at: sentAt } as any).catch(() => { });
                onChanged?.();
                return;
            }
            // No reply in time: it may have gone out, so don't invite a second one straight away.
            setState({
                kind: 'error',
                message: res.problem === 'TIMEOUT_ERROR'
                    ? t('No reply yet, so the SMS may have been sent. Open the order again to check.')
                    : reasonOf(body, t('The reminder could not be sent.')),
            });
        } catch (err: any) {
            setState({ kind: 'error', message: err?.message || t("Network error. Try again.") });
        }
    };

    // Shown to every retailer super admin; if the order isn't on the server yet the
    // button explains that instead of disappearing.
    const canEditDue = isSuperAdmin;

    const startEditDue = () => {
        if (!remoteId) {
            setDueError(t("This order hasn't uploaded yet. You can set its due date once it syncs."));
            return;
        }
        setDraftDue(hasDue ? dueISO : today);
        setDueError(null);
        setEditingDue(true);
    };

    const saveDue = async () => {
        if (!draftDue || savingDue) return;
        if (draftDue === dueISO) {
            setEditingDue(false);
            return;
        }
        setSavingDue(true);
        setDueError(null);
        try {
            const res = await retailersApi.updateCustomerOrderDueDate(remoteId, draftDue);
            const body: any = res.data;
            if (res.ok && body && Number(body.response_code) === 0) {
                const saved = String(body.customer_order?.due_date || draftDue).slice(0, 10);
                setDueOverride(saved);
                setEditingDue(false);
                setState({ kind: 'idle' }); // overdue status may have changed
                await storageService.patchOrder(order, { due_date: saved }).catch(() => { });
                onChanged?.();
                return;
            }
            setDueError(
                (Array.isArray(body?.errors) && body.errors.length ? body.errors.join(' · ') : '') ||
                body?.detail || // DRF PermissionDenied
                body?.response_message ||
                t("The due date could not be updated.")
            );
        } catch (err: any) {
            setDueError(err?.message || t("Network error. Try again."));
        } finally {
            setSavingDue(false);
        }
    };

    const rows: { icon: keyof typeof Ionicons.glyphMap; label: string; value: string; color?: string; onPress?: () => void; trailing?: React.ReactNode }[] = [
        { icon: 'person-outline', label: t('Customer'), value: order.customer_name || '—' },
        {
            icon: 'call-outline',
            label: t('Phone'),
            value: phone || '—',
            color: phone ? theme.primary : undefined,
            onPress: phone
                ? () => {
                    Linking.openURL(`tel:${phone}`).catch(() => { });
                }
                : undefined,
        },
        {
            icon: overdue ? 'alert-circle' : 'calendar-outline',
            label: t('Due date'),
            value: hasDue
                ? `${formatDate(dueISO)}${overdue ? ` · ${daysOverdue} day${daysOverdue === 1 ? '' : 's'} overdue` : dueToday ? ' · due today' : ''}`
                : 'Not set',
            color: overdue ? C.danger : dueToday ? C.quiet : undefined,
            trailing:
                canEditDue && !editingDue ? (
                    <Pressable
                        onPress={startEditDue}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={hasDue ? t('Edit due date') : t('Set due date')}
                        className="flex-row items-center gap-1 ml-3 px-2.5 h-7 rounded-lg border"
                        style={{
                            borderColor: `${theme.primary}55`,
                            backgroundColor: `${theme.primary}0d`,
                            ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
                        }}
                    >
                        <Ionicons name={hasDue ? 'create-outline' : 'add'} size={14} color={theme.primary} />
                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>
                            {hasDue ? t('Edit') : t('Set')}
                        </Text>
                    </Pressable>
                ) : undefined,
        },
    ];

    return (
        <View className="rounded-2xl border mb-4 overflow-hidden" style={{ borderColor: border, backgroundColor: bg }}>
            {/* Title */}
            <View className="flex-row items-center gap-2 px-4 pt-3 pb-2">
                <Ionicons name="time-outline" size={15} color={overdue ? C.danger : theme.textDark} />
                <Text
                    className="uppercase flex-1"
                    style={{ color: overdue ? C.danger : theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6 }}
                >
                    {overdue ? t('Overdue credit') : t('Credit sale')}
                </Text>
            </View>

            {rows.map((r) => (
                <Pressable
                    key={r.label}
                    onPress={r.onPress}
                    disabled={!r.onPress}
                    className="flex-row items-center px-4 py-2.5"
                    style={{ borderTopWidth: 1, borderTopColor: divider }}
                >
                    <Ionicons name={r.icon} size={16} color={r.color && r.label === t('Due date') ? r.color : theme.textDark} />
                    <Text className="ml-3 flex-1" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14 }}>
                        {r.label}
                    </Text>
                    <Text
                        style={{ color: r.color ?? theme.text, fontFamily: theme.font.bold, fontSize: 14, maxWidth: '65%', textAlign: 'right' }}
                        numberOfLines={1}
                    >
                        {r.value}
                    </Text>
                    {r.trailing}
                </Pressable>
            ))}

            {!editingDue && dueError ? (
                <Text className="px-4 pb-3" style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>
                    {dueError}
                </Text>
            ) : null}

            {/* Super admin: edit due date */}
            {editingDue && (
                <View className="px-4 pb-3 pt-3" style={{ borderTopWidth: 1, borderTopColor: divider }}>
                    <Text className="mb-1.5" style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6 }}>
                        {t('NEW DUE DATE')}
                    </Text>
                    <DateField bare value={draftDue} onChangeText={setDraftDue} placeholder={t('Select due date')} disabled={savingDue} />
                    {dueError ? (
                        <Text className="mt-2" style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {dueError}
                        </Text>
                    ) : null}
                    <View className="flex-row gap-2 mt-3">
                        <Pressable
                            onPress={() => setEditingDue(false)}
                            disabled={savingDue}
                            className="flex-1 h-10 rounded-xl items-center justify-center border"
                            style={{ borderColor: divider, ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}) }}
                        >
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Cancel')}</Text>
                        </Pressable>
                        <Pressable
                            onPress={saveDue}
                            disabled={!draftDue || savingDue}
                            className="flex-1 h-10 rounded-xl flex-row items-center justify-center gap-2"
                            style={{
                                backgroundColor: theme.primary,
                                opacity: !draftDue || savingDue ? 0.55 : 1,
                                ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
                            }}
                        >
                            {savingDue ? <ActivityIndicator size="small" color="#fff" /> : null}
                            <Text className="text-white" style={{ fontFamily: theme.font.bold, fontSize: 14 }}>
                                {savingDue ? t('Saving…') : t('Save')}
                            </Text>
                        </Pressable>
                    </View>
                </View>
            )}

            {/* Reminder: the owner or administrator only */}
            {reminder?.allowed && !editingDue ? (
                <View className="px-4 pb-4 pt-3" style={{ borderTopWidth: 1, borderTopColor: divider, gap: 10 }}>
                    {state.kind === 'sent' || inCooldown ? (
                        <View className="flex-row items-center gap-2 rounded-xl px-3 py-2.5" style={{ backgroundColor: C.a(C.strong, 0.1) }}>
                            <Ionicons name="checkmark-circle" size={18} color={C.strong} />
                            <Text className="flex-1" style={{ color: C.strong, fontFamily: theme.font.bold, fontSize: 14 }}>
                                {state.kind === 'sent'
                                    ? t('Reminder accepted by the SMS service for {to} at {at}. It should arrive shortly.', { to: state.to, at: state.at })
                                    : t('Reminder accepted by the SMS service {lastReminder}. You can send it again after {nextReminderAt}.', { lastReminder: formatDateTime(lastReminder!), nextReminderAt: formatDateTime(nextReminderAt!) })}
                            </Text>
                        </View>
                    ) : (
                        <>
                            <Pressable
                                onPress={sendReminder}
                                disabled={!!reminder.problem || state.kind === 'sending'}
                                accessibilityRole="button"
                                accessibilityLabel={t('Send SMS payment reminder')}
                                className="rounded-xl flex-row items-center justify-center gap-2"
                                style={{
                                    height: 48,
                                    backgroundColor: overdue ? C.dangerFill : C.quietFill,
                                    opacity: reminder.problem || state.kind === 'sending' ? 0.55 : 1,
                                    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
                                }}
                            >
                                {state.kind === 'sending' ? (
                                    <ActivityIndicator size="small" color="#fff" />
                                ) : (
                                    <Ionicons name="chatbubble-ellipses" size={18} color="#fff" />
                                )}
                                <Text className="text-white" style={{ fontFamily: theme.font.bold, fontSize: 15 }}>
                                    {state.kind === 'sending' ? t('Sending…') : lastReminderValid ? t('Send again') : t('Send SMS Reminder')}
                                </Text>
                                {state.kind !== 'sending' && Number(reminder.tokens) > 0 ? (
                                    <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: 'rgba(255,255,255,0.24)' }}>
                                        <Text className="text-white" style={{ fontFamily: theme.font.bold, fontSize: 12.5 }}>
                                            {Number(reminder.tokens) === 1 ? t('1 token') : t('{count} tokens', { count: reminder.tokens })}
                                        </Text>
                                    </View>
                                ) : null}
                            </Pressable>
                            {state.kind === 'error' || reminder.problem ? (
                                <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>
                                    {state.kind === 'error' ? state.message : reminder.problem}
                                </Text>
                            ) : null}
                            {reminder.message ? (
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>
                                    {t('The customer gets: “{message}”', { message: reminder.message })}
                                </Text>
                            ) : null}
                            {lastReminderValid ? (
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                    {t('Last reminder: {lastReminder}.', { lastReminder: formatDateTime(lastReminder!) })}
                                </Text>
                            ) : null}
                        </>
                    )}
                </View>
            ) : null}
        </View>
    );
}
