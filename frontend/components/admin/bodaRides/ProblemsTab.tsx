// components/admin/bodaRides/ProblemsTab.tsx: reported problems and emergencies, each closed with a written outcome.

import { C } from '@/utils/looks';
import { ridesAdmin } from '@/api/ridesApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SheetButton } from '@/components/common/listScreen';
import RideMap from '@/components/rides/RideMap';
import { callNumber, Muted } from '@/components/rides/rideParts';
import { Banner, Card, dateTime, Empty, KV, Loading, Pill, Row, Sheet, Tabs } from '@/components/ui/mobileKit';
import { t } from '@/utils/i18n';
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Problem, usePages, type Report } from './shared';
import { TripSheet } from './TripsTab';

export default function ProblemsTab({ bump }: { bump: number }) {
    const [show, setShow] = useState<'OPEN_ALL' | 'RESOLVED'>('OPEN_ALL');
    const list = usePages<Report>('Reports', 'reports', { status: show, bump });
    const [open, setOpen] = useState<Report | null>(null);
    const [trip, setTrip] = useState<string | null>(null);
    const [outcome, setOutcome] = useState('');
    const [busy, setBusy] = useState('');
    const [err, setErr] = useState('');
    useEffect(() => {
        setOutcome(open?.outcome ?? '');
        setErr('');
    }, [open]);
    const save = async (status: Report['status']) => {
        setBusy(status);
        setErr('');
        const r = await ridesAdmin('HandleReport', { report: open?.id, status, outcome });
        setBusy('');
        if (!r.ok) return setErr(t(r.error));
        setOpen(null);
        void list.reload();
    };
    return (
        <View style={{ gap: 12 }}>
            <Tabs value={show} onChange={setShow} options={[{ value: 'OPEN_ALL', label: t('Open') }, { value: 'RESOLVED', label: t('Resolved') }]} />
            <Problem text={list.error} retry={() => void list.reload()} />
            {!list.rows ? (
                <Loading />
            ) : list.rows.length ? (
                <Card padded={false}>
                    {list.rows.map((r, i) => (
                        <Row
                            key={r.id}
                            first={!i}
                            icon={r.kind === 'EMERGENCY' ? 'warning' : 'flag-outline'}
                            color={r.kind === 'EMERGENCY' ? C.danger : undefined}
                            title={`${t(r.kind_label)} · ${r.raised_by}`}
                            subtitle={`${dateTime(r.created)} · ${r.details}`}
                            onPress={() => setOpen(r)}
                            right={<Pill label={t(r.status_label)} tone={r.status === 'RESOLVED' ? 'success' : r.kind === 'EMERGENCY' ? 'danger' : 'warning'} />}
                        />
                    ))}
                </Card>
            ) : (
                <Empty icon="checkmark-done-outline" title={show === 'RESOLVED' ? t('Nothing resolved yet') : t('No open problems')} />
            )}
            {list.more}
            <Sheet visible={!!open && !trip} onClose={() => setOpen(null)} title={open ? t(open.kind_label) : ''}>
                {open ? (
                    <>
                        {open.kind === 'EMERGENCY' && open.status !== 'RESOLVED' ? <Banner tone="danger" text={t('Call them now. If you cannot reach them, call the police with the place below.')} /> : null}
                        <Card>
                            <KV label={t('Raised by')} value={open.raised_by} />
                            <KV label={t('Date')} value={dateTime(open.created)} />
                            {open.code ? <KV label={t('Ride')} value={open.code} /> : null}
                        </Card>
                        <Muted>{open.details}</Muted>
                        {open.point ? (
                            <>
                                <View style={{ height: 220, borderRadius: 16, overflow: 'hidden' }}>
                                    <RideMap pins={[{ id: open.id, kind: 'alert', ...open.point }]} fitKey={open.id} />
                                </View>
                                <Muted>{`${open.point.latitude.toFixed(5)}, ${open.point.longitude.toFixed(5)}`}</Muted>
                            </>
                        ) : null}
                        <View className="flex-row flex-wrap" style={{ gap: 10 }}>
                            {open.phone ? <SheetButton grow label={t('Call {number}', { number: open.phone })} icon="call" onPress={() => callNumber(open.phone)} /> : null}
                            {open.ride ? <SheetButton grow label={t('Open the trip')} variant="secondary" icon="bicycle" onPress={() => setTrip(open.ride)} /> : null}
                        </View>
                        <CustomTextField label={t('What was done?')} value={outcome} onChangeText={setOutcome} multiline maxLength={2000} />
                        {err ? <Banner tone="danger" text={err} /> : null}
                        <View className="flex-row" style={{ gap: 10 }}>
                            {open.status === 'OPEN' ? <SheetButton grow label={t("I'm on it")} variant="secondary" loading={busy === 'IN_PROGRESS'} onPress={() => void save('IN_PROGRESS')} /> : null}
                            <SheetButton grow label={open.status === 'RESOLVED' ? t('Save') : t('Resolved')} icon="checkmark" loading={busy === 'RESOLVED'} disabled={!outcome.trim()} onPress={() => void save('RESOLVED')} />
                        </View>
                    </>
                ) : null}
            </Sheet>
            <TripSheet id={trip} onClose={() => setTrip(null)} />
        </View>
    );
}
