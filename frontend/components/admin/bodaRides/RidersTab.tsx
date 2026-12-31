// components/admin/bodaRides/RidersTab.tsx: boda riders, their papers, approving and suspending.

import { fileUrl, ridesAdmin } from '@/api/ridesApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, SheetButton } from '@/components/common/listScreen';
import { callNumber, Face, Heading, Muted } from '@/components/rides/rideParts';
import { Banner, Card, dateTime, day, Empty, KV, Loading, money, Pill, Row, Section, Sheet, Stat, StatGrid, type Tone } from '@/components/ui/mobileKit';
import { t } from '@/utils/i18n';
import React, { useEffect, useState } from 'react';
import { Image, Linking, View } from 'react-native';
import { PersonTokens } from '@/components/admin/jobTokens/JobTokensAdmin';
import { Pressable } from '@/components/common/StablePressable';

import { PassportCard } from './PassportCard';
import { Problem, useAsk, usePages, type AdminRider, type AdminRiderRow } from './shared';

const TONES: Record<string, Tone> = { DRAFT: 'neutral', PENDING: 'info', APPROVED: 'success', REJECTED: 'warning', SUSPENDED: 'danger' };
const FILTERS = [
    { value: 'PENDING', label: 'To approve' },
    { value: 'ONLINE', label: 'Online now' },
    { value: 'APPROVED', label: 'Approved' },
    { value: 'SUSPENDED', label: 'Suspended' },
    { value: 'REJECTED', label: 'Not approved' },
    { value: 'ALL', label: 'All' },
];
type Decision = 'APPROVED' | 'REJECTED' | 'SUSPENDED';

export default function RidersTab({ bump }: { bump: number }) {
    const [status, setStatus] = useState('PENDING');
    const [search, setSearch] = useState('');
    const [open, setOpen] = useState<string | null>(null);
    const list = usePages<AdminRiderRow>('Riders', 'riders', { search, status: status === 'ALL' ? '' : status, bump });
    return (
        <View style={{ gap: 12 }}>
            <Card>
                <CustomTextField placeholder={t('Phone number or number plate')} value={search} onChangeText={setSearch} />
                <ChoiceChips options={FILTERS.map((f) => ({ ...f, label: t(f.label) }))} value={status} onChange={setStatus} />
            </Card>
            <Problem text={list.error} retry={() => void list.reload()} />
            {!list.rows ? (
                <Loading />
            ) : list.rows.length ? (
                <Card padded={false}>
                    {list.rows.map((r, i) => (
                        <Row
                            key={r.id}
                            first={!i}
                            avatar={r.name}
                            title={r.name}
                            subtitle={[r.check_passport ? t('Passport to check') : '', r.plate, r.sacco, r.rating ? `★ ${r.rating}` : '', r.papers[0] ? t(r.papers[0]) : r.licence_expiry ? t('Licence to {date}', { date: day(r.licence_expiry) }) : ''].filter(Boolean).join(' · ')}
                            onPress={() => setOpen(r.id)}
                            right={
                                <View style={{ alignItems: 'flex-end', gap: 4 }}>
                                    <Pill label={t(r.status_label)} tone={TONES[r.status]} />
                                    {r.online ? <Pill label={t('Online')} tone="success" icon="radio-button-on" /> : null}
                                </View>
                            }
                        />
                    ))}
                </Card>
            ) : (
                <Empty icon="people-outline" title={status === 'PENDING' ? t('Nobody is waiting for approval') : t('No riders found')} />
            )}
            {list.more}
            <RiderSheet id={open} onClose={() => setOpen(null)} onChanged={() => void list.reload()} />
        </View>
    );
}

function Paper({ label, number, expiry, photo }: { label: string; number: string; expiry: string | null; photo: string | null }) {
    const uri = fileUrl(photo);
    const over = !!expiry && expiry < new Date().toISOString().slice(0, 10);
    return (
        <Card>
            <View className="flex-row items-center justify-between">
                <Heading size={14.5}>{label}</Heading>
                {expiry ? <Pill label={over ? t('Expired') : t('To {date}', { date: day(expiry) })} tone={over ? 'danger' : 'success'} /> : <Pill label={t('Missing')} tone="warning" />}
            </View>
            {number ? <KV label={t('Number')} value={number} /> : null}
            {uri ? (
                <Pressable onPress={() => void Linking.openURL(uri).catch(() => undefined)} accessibilityRole="button" accessibilityLabel={t('Open {what}', { what: label })}>
                    <Image source={{ uri }} resizeMode="contain" style={{ width: '100%', height: 190, borderRadius: 12 }} />
                </Pressable>
            ) : null}
        </Card>
    );
}

export function RiderSheet({ id, onClose, onChanged }: { id: string | null; onClose: () => void; onChanged?: () => void }) {
    const { value: r, setValue, error, reload } = useAsk<AdminRider>(id ? 'Rider' : null, { rider: id });
    const [doing, setDoing] = useState<Decision | ''>('');
    const [reason, setReason] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState('');
    useEffect(() => {
        setDoing('');
        setReason('');
        setErr('');
        if (!id) setValue(null);
    }, [id, setValue]);
    const decide = async (status: Decision) => {
        setBusy(true);
        setErr('');
        const x = await ridesAdmin<AdminRider>('SetRiderStatus', { rider: id, status, reason });
        setBusy(false);
        if (!x.ok) return setErr(t(x.error));
        setValue(x.data);
        setDoing('');
        setReason('');
        onChanged?.();
    };
    return (
        <Sheet visible={!!id} onClose={onClose} title={r?.name ?? t('Rider')}>
            <Problem text={error} retry={() => void reload()} />
            {!r && !error ? <Loading /> : null}
            {r ? (
                <>
                    <Card>
                        <View className="flex-row items-center" style={{ gap: 12 }}>
                            <Face name={r.name} photo={r.photo} size={72} />
                            <View style={{ flex: 1, gap: 5, alignItems: 'flex-start' }}>
                                <Pill label={t(r.status_label)} tone={TONES[r.status]} />
                                <Muted>{[r.plate, r.sacco].filter(Boolean).join(' · ')}</Muted>
                                <Muted>{r.phone}</Muted>
                            </View>
                            <SheetButton label={t('Call')} variant="secondary" icon="call" onPress={() => callNumber(r.phone)} />
                        </View>
                        {r.status_reason ? <Banner tone="warning" text={r.status_reason} /> : null}
                        {r.reviewed_by ? <Muted>{t('Last decided by {who}, {when}', { who: r.reviewed_by, when: dateTime(r.reviewed_at) })}</Muted> : null}
                    </Card>
                    {r.missing.length ? <Banner tone="warning" text={r.missing.map((m) => t(m)).join('. ')} /> : null}
                    <StatGrid>
                        <Stat label={t('Rating')} value={r.rating ? `★ ${r.rating}` : '–'} hint={t('{n} ratings', { n: r.rating_count })} icon="star-outline" tone="warning" />
                        <Stat label={t('Trips')} value={String(r.trips)} icon="bicycle-outline" />
                        <Stat label={t('Rides accepted (30 days)')} value={r.acceptance === null ? '–' : `${r.acceptance}%`} hint={t('{n} given up after accepting', { n: r.left_30 })} icon="checkmark-circle-outline" />
                        <Stat label={t('Earned (30 days)')} value={money(r.earned_30)} icon="cash-outline" tone="success" />
                    </StatGrid>
                    <PassportCard key={r.id} rider={r} onChanged={(x) => { setValue(x); onChanged?.(); }} />
                    <Paper label={t('Riding licence')} number={r.licence_number} expiry={r.licence_expiry} photo={r.licence_photo} />
                    <Paper label={t('Insurance')} number={r.insurance_number} expiry={r.insurance_expiry} photo={r.insurance_photo} />
                    <PersonTokens user={r.user} />
                    {r.comments.some((c) => c.comment) ? (
                        <Section title={t('What passengers said')}>
                            <Card>
                                {r.comments.filter((c) => c.comment).map((c, i) => (
                                    <KV key={i} label={`★ ${c.stars} · ${day(c.at)}`} value={c.comment} />
                                ))}
                            </Card>
                        </Section>
                    ) : null}
                    {err ? <Banner tone="danger" text={err} /> : null}
                    {doing ? (
                        <Card>
                            <Heading size={15}>{doing === 'SUSPENDED' ? t('Suspend this rider') : t('Do not approve')}</Heading>
                            <CustomTextField label={t('Reason (the rider sees this)')} value={reason} onChangeText={setReason} maxLength={300} />
                            <View className="flex-row" style={{ gap: 10 }}>
                                <SheetButton grow label={t('Back')} variant="secondary" onPress={() => setDoing('')} />
                                <SheetButton grow label={t('Confirm')} variant="danger" loading={busy} disabled={!reason.trim()} onPress={() => void decide(doing)} />
                            </View>
                        </Card>
                    ) : (
                        <View className="flex-row flex-wrap" style={{ gap: 10 }}>
                            {r.status !== 'APPROVED' ? <SheetButton grow label={r.status === 'SUSPENDED' ? t('Restore') : t('Approve')} icon="checkmark" loading={busy} disabled={!!r.missing.length} onPress={() => void decide('APPROVED')} /> : null}
                            {r.status === 'PENDING' ? <SheetButton grow label={t('Do not approve')} variant="secondary" onPress={() => setDoing('REJECTED')} /> : null}
                            {r.status === 'APPROVED' ? <SheetButton grow label={t('Suspend')} variant="danger" icon="ban" onPress={() => setDoing('SUSPENDED')} /> : null}
                        </View>
                    )}
                </>
            ) : null}
        </Sheet>
    );
}
