// components/deliveries/team/DeliveryTeam.tsx
//
// Deliveries -> Delivery team: a seller's own delivery persons and the delivery jobs from
// its pending orders. The entity admin or any staff member assigns each job to a person.
//   Jobs  To assign  orders whose buyer chose delivery, not dispatched yet. Ready ones
//                    (paid, packed / food ready) get Assign -> DispatchOrder; others say
//                    what is still missing.
//         Assigned / Picked up  out with a person; reassign until it's picked up
//                    (AssignShipmentLeg).
//         Done       delivered in the last 3 days.
//   Team  own delivery persons (employees, and riders recruited nearby): checked in, busy, jobs.
//   Find riders  invite verified riders and transporters near the business (FindRiders.tsx).
//   Pay riders   what the business owes them, paid from its wallet to theirs (PayRiders.tsx).
// A business with no active delivery persons takes pickup orders only (core/shop_status.py).
// Backend: logistics/utils/delivery_team.py (GetDeliveryBoard).

import deliveriesApi, {
    apiError,
    isOk,
    type DeliveryAgent,
    type DeliveryBoard,
    type DeliveryJob,
    type DeliveryJobStage,
    type DeliveryTeamMember,
    type ShipmentLeg,
} from '@/api/deliveriesApi';
import { SegmentedControl } from '@/components/admin/kit';
import { formatKES } from '@/components/admin/subscriptionPayments/subscriptionPaymentsConfig';
import { useAlert } from '@/components/common/AlertProvider';
import { SearchField, SheetButton, useListTokens, useTextFilter } from '@/components/common/listScreen';
import { AgentPicker } from '@/components/deliveries/ShipmentTracker';
import { AgentForm } from '@/components/deliveries/settings/DeliverySettings';
import FindRiders from './FindRiders';
import PayRiders from './PayRiders';
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import React, { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { t as tx } from '@/utils/i18n';

type Tab = 'JOBS' | 'TEAM' | 'FIND' | 'PAY';

const STAGES: { key: DeliveryJobStage; label: string; hint: string }[] = [
    { key: 'TO_ASSIGN', label: 'To assign', hint: 'Orders to deliver that have no delivery person yet. Assign each one once it is paid and ready.' },
    { key: 'ASSIGNED', label: 'Assigned', hint: 'Given to a delivery person who has not picked them up yet. You can still reassign them.' },
    { key: 'PICKED_UP', label: 'On the way', hint: 'Picked up and on the way to the buyer.' },
    { key: 'DONE', label: 'Delivered', hint: 'Delivered in the last 3 days.' },
];

const MEMBER_STATE: Record<DeliveryTeamMember['state'], { label: string; color: string }> = {
    ON_DUTY: { label: 'Checked in', color: '#10b981' },
    BUSY: { label: 'On a delivery', color: '#3b82f6' },
    OFF_DUTY: { label: 'Checked out', color: '#94a3b8' },
    INACTIVE: { label: 'Inactive', color: '#64748b' },
};

export default function DeliveryTeam() {
    const { theme } = useListTokens();
    const { width } = useWindowDimensions();
    const [tab, setTab] = useState<Tab>('JOBS');
    const [board, setBoard] = useState<DeliveryBoard | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [refreshing, setRefreshing] = useState(false);

    const load = useCallback(async () => {
        setRefreshing(true);
        try {
            const res: any = await deliveriesApi.getDeliveryBoard();
            if (isOk(res)) {
                setBoard(res.data.board);
                setError(null);
            } else setError(apiError(res, tx('Could not load your delivery team.')));
        } catch (e: any) {
            setError(e?.message || tx('Could not reach the server.'));
        } finally {
            setRefreshing(false);
        }
    }, []);
    useFocusEffect(useCallback(() => { void load(); }, [load]));

    const activeMembers = board?.team.filter((m) => m.is_active).length ?? 0;

    return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
            <View style={{ paddingHorizontal: 16, paddingTop: 16, gap: 10, maxWidth: 1080, width: '100%', alignSelf: 'center' }}>
                <View>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 24 }}>{tx('Delivery team')}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {tx('Assign delivery jobs from your orders to your delivery persons.')}
                    </Text>
                </View>
                <SegmentedControl<Tab>
                    options={[
                        { key: 'JOBS', label: tx('Jobs') + (board ? ` (${board.counts.TO_ASSIGN})` : '') },
                        { key: 'TEAM', label: tx('Team') + (board ? ` (${activeMembers})` : '') },
                        { key: 'FIND', label: tx('Find riders') },
                        { key: 'PAY', label: tx('Pay riders') },
                    ]}
                    value={tab}
                    onChange={setTab}
                    variant={width < 600 ? 'mobile' : 'web'}
                />
            </View>
            {error && !board ? <Text style={{ margin: 16, color: '#f43f5e', fontFamily: theme.font.medium }}>{error}</Text> : null}
            {!board ? (
                error ? null : <ActivityIndicator style={{ marginTop: 24 }} color={theme.primary} />
            ) : tab === 'JOBS' ? (
                <Jobs board={board} refreshing={refreshing} onRefresh={load} goToTeam={() => setTab('FIND')} />
            ) : tab === 'FIND' ? (
                <FindRiders invitations={board.invitations ?? []} onChanged={() => void load()} />
            ) : tab === 'PAY' ? (
                <PayRiders />
            ) : (
                <Team board={board} refreshing={refreshing} onRefresh={load} findRiders={() => setTab('FIND')} />
            )}
        </View>
    );
}

/* ------------------------------------------------------------------ banners */

function Notice({ text, action }: { text: string; action?: { label: string; onPress: () => void } }) {
    const { theme } = useListTokens();
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: '#f59e0b66', backgroundColor: '#f59e0b14' }}>
            <Ionicons name="alert-circle-outline" size={18} color="#f59e0b" />
            <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 12.5 }}>{text}</Text>
            {action ? <SheetButton label={action.label} variant="ghost" onPress={action.onPress} /> : null}
        </View>
    );
}

function Banners({ board, goToTeam }: { board: DeliveryBoard; goToTeam?: () => void }) {
    return (
        <>
            {!board.has_delivery_persons ? (
                <Notice
                    text={tx('You have no delivery persons, so buyers can only pick up their orders. Invite riders near you to start taking delivery orders.')}
                    action={goToTeam ? { label: tx('Find riders'), onPress: goToTeam } : undefined}
                />
            ) : null}
            {board.has_delivery_persons && !board.delivery_enabled ? (
                <Notice text={tx('Deliveries are switched off for your business, so buyers can only pick up. Switch them on in your shop status.')} />
            ) : null}
        </>
    );
}

/* ------------------------------------------------------------------ jobs */

function Jobs({ board, refreshing, onRefresh, goToTeam }: { board: DeliveryBoard; refreshing: boolean; onRefresh: () => void; goToTeam: () => void }) {
    const { theme, border } = useListTokens();
    const [stage, setStage] = useState<DeliveryJobStage>('TO_ASSIGN');
    const [q, setQ] = useState('');
    const inStage = board.jobs.filter((j) => j.stage === stage);
    const shown = useTextFilter(inStage, q, (j) => [j.reference, j.buyer, j.recipient_name, j.destination, j.person?.name, j.tracking_number]);
    const hint = STAGES.find((s) => s.key === stage)?.hint;

    return (
        <ScrollView
            contentContainerStyle={{ padding: 16, gap: 12, maxWidth: 1080, width: '100%', alignSelf: 'center' }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.primary} />}
        >
            <Banners board={board} goToTeam={goToTeam} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {STAGES.map((s) => {
                    const on = s.key === stage;
                    return (
                        <Pressable
                            key={s.key}
                            onPress={() => setStage(s.key)}
                            style={{ paddingHorizontal: 12, paddingVertical: 7, borderRadius: 999, borderWidth: 1, borderColor: on ? theme.primary : border, backgroundColor: on ? theme.primary + '18' : 'transparent' }}
                        >
                            <Text style={{ color: on ? theme.primary : theme.text, fontFamily: theme.font.bold, fontSize: 12.5 }}>
                                {tx(s.label)} · {board.counts[s.key] ?? 0}
                            </Text>
                        </Pressable>
                    );
                })}
            </View>
            {hint ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>{tx(hint)}</Text> : null}
            <SearchField value={q} onChangeText={setQ} placeholder={tx('Search order, buyer, person…')} />
            {shown.length === 0 ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, paddingVertical: 16, textAlign: 'center' }}>
                    {tx('Nothing here right now.')}
                </Text>
            ) : (
                shown.map((j) => <JobCard key={j.shipment} job={j} onChanged={onRefresh} />)
            )}
        </ScrollView>
    );
}

function JobCard({ job, onChanged }: { job: DeliveryJob; onChanged: () => void }) {
    const { theme, border, cardShadow } = useListTokens();
    const alert = useAlert();
    const [open, setOpen] = useState(false);
    const dispatching = job.stage === 'TO_ASSIGN';
    const leg = { id: job.leg ?? '', agent: job.person?.id ?? null, provider: null, mode: undefined } as unknown as ShipmentLeg;
    const line = (icon: any, text?: string | null) =>
        text ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                <Ionicons name={icon} size={14} color={theme.textDark} />
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 12.5 }}>{text}</Text>
            </View>
        ) : null;

    return (
        <View style={{ padding: 14, gap: 6, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, ...cardShadow }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Ionicons name={job.method === 'COURIER' ? 'cube-outline' : 'bicycle-outline'} size={18} color={theme.primary} />
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>
                    {tx(job.kind_label)} {job.reference}
                </Text>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13 }}>{formatKES(job.leg_pay)}</Text>
            </View>
            {line('person-outline', [job.buyer, job.recipient_name && job.recipient_name !== job.buyer ? job.recipient_name : null, job.recipient_phone].filter(Boolean).join(' · '))}
            {line(
                'navigate-outline',
                job.method === 'COURIER'
                    ? tx('To the courier, for {destination}', { destination: job.destination ?? tx('the buyer') })
                    : tx('{km} km · {kg} kg', { km: Number(job.distance_km).toLocaleString(), kg: Number(job.weight_kg).toLocaleString() }),
            )}
            {job.person
                ? line(
                      'bicycle-outline',
                      `${job.person.name}${job.person.phone ? ` · ${job.person.phone}` : ''}${job.person.own ? '' : ` · ${job.person.company ?? tx('WaziPOS rider')}`}`,
                  )
                : null}
            {job.tracking_number ? line('barcode-outline', tx('Tracking {number}', { number: job.tracking_number })) : null}
            {job.blocked ? (
                <Text style={{ color: '#f59e0b', fontFamily: theme.font.bold, fontSize: 12 }}>{tx(job.blocked)}</Text>
            ) : null}
            {job.can_assign && job.leg ? (
                <View style={{ flexDirection: 'row', gap: 8, paddingTop: 4 }}>
                    <SheetButton
                        label={open ? tx('Close') : dispatching ? tx('Assign') : tx('Reassign')}
                        icon={open ? 'close-outline' : 'person-add-outline'}
                        variant={open ? 'ghost' : 'primary'}
                        onPress={() => setOpen((v) => !v)}
                    />
                </View>
            ) : null}
            {open && job.leg ? (
                <AgentPicker
                    leg={leg}
                    actionLabel={dispatching ? tx('Assign and dispatch') : tx('Reassign')}
                    onPick={async (choice) => {
                        const res: any = dispatching
                            ? await deliveriesApi.dispatchOrder(job.link, choice.agent, { vehicle: choice.vehicle, dispatch_office: choice.dispatchOffice })
                            : await deliveriesApi.assignShipmentLeg(job.leg!, choice.agent, choice.vehicle);
                        if (!isOk(res)) return apiError(res, dispatching ? tx('Could not assign the delivery.') : tx('Could not reassign.'));
                        setOpen(false);
                        alert(tx('Assigned'), tx('The delivery person and the buyer have been told.'), undefined, 'success');
                        onChanged();
                        return null;
                    }}
                />
            ) : null}
        </View>
    );
}

/* ------------------------------------------------------------------ team */

function Team({ board, refreshing, onRefresh, findRiders }: { board: DeliveryBoard; refreshing: boolean; onRefresh: () => void; findRiders: () => void }) {
    const { theme, border, cardShadow } = useListTokens();
    const alert = useAlert();
    const [editing, setEditing] = useState<DeliveryAgent | null>(null);
    const [formOpen, setFormOpen] = useState(false);
    const [saving, setSaving] = useState(false);
    const [formError, setFormError] = useState<string | null>(null);

    const openForm = (m: DeliveryTeamMember | null) => {
        setEditing(m ? ({ ...m } as unknown as DeliveryAgent) : null);
        setFormError(null);
        setFormOpen(true);
    };
    const save = async (details: Record<string, any>) => {
        setSaving(true);
        setFormError(null);
        try {
            const res: any = await deliveriesApi.saveDeliveryAgent(editing ? { ...details, id: editing.id } : details);
            if (isOk(res)) {
                setFormOpen(false);
                setEditing(null);
                alert(tx('Saved'), tx('Delivery team updated.'), undefined, 'success');
                onRefresh();
            } else setFormError(apiError(res, tx('Could not save.')));
        } catch (e: any) {
            setFormError(e?.message || tx('Could not reach the server.'));
        } finally {
            setSaving(false);
        }
    };

    return (
        <ScrollView
            contentContainerStyle={{ padding: 16, gap: 12, maxWidth: 1080, width: '100%', alignSelf: 'center' }}
            refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.primary} />}
        >
            <Banners board={board} />
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <SheetButton label={tx('Find riders')} icon="search-outline" onPress={findRiders} />
                <SheetButton label={tx('Add an employee')} icon="person-add-outline" variant="secondary" onPress={() => openForm(null)} />
                <SheetButton label={tx('Rates & settings')} icon="options-outline" variant="secondary" onPress={() => router.push('/deliverySettings?tab=deliverySettings' as any)} />
            </View>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                {tx('Your team is your own employees and the riders who accepted your invitation. They check in from My deliveries each day and see the jobs you assign them there.')}
            </Text>
            {board.team.length === 0 ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, paddingVertical: 16, textAlign: 'center' }}>
                    {tx('No delivery persons yet.')}
                </Text>
            ) : (
                board.team.map((m) => {
                    const st = MEMBER_STATE[m.state] ?? MEMBER_STATE.OFF_DUTY;
                    return (
                        <Pressable
                            key={m.id}
                            onPress={() => openForm(m)}
                            style={{ padding: 14, gap: 4, borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, opacity: m.is_active ? 1 : 0.6, ...cardShadow }}
                        >
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                                <View style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: st.color }} />
                                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{m.name}</Text>
                                <Text style={{ color: st.color, fontFamily: theme.font.bold, fontSize: 12 }}>{tx(st.label)}</Text>
                            </View>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                                {[m.recruited ? tx('Recruited rider') : tx('Employee'), tx(m.mode_label), m.vehicle_registration, m.phone, m.max_weight_kg ? tx('up to {kg} kg', { kg: Number(m.max_weight_kg).toLocaleString() }) : null]
                                    .filter(Boolean)
                                    .join(' · ')}
                            </Text>
                            <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                                {m.open_jobs === 1 ? tx('1 open job') : tx('{count} open jobs', { count: m.open_jobs })}
                            </Text>
                        </Pressable>
                    );
                })
            )}
            <AgentForm visible={formOpen} onClose={() => !saving && setFormOpen(false)} initial={editing} saving={saving} error={formError} onSave={save} />
        </ScrollView>
    );
}
