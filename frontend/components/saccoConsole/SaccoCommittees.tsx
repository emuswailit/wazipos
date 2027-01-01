// components/saccoConsole/SaccoCommittees.tsx
//
// A sacco's committees, drawn from its members (backend saccos/committees.py; api/saccoLoansApi.ts).
// Members see who sits on each. The sacco's administrator adds and removes people after an election;
// nobody adds themselves. `can_change` and `cannot_change_why` come from the server.

import { C } from '@/utils/looks';
import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Text, View } from 'react-native';

import saccoApi, { errorOf, isOk, type SaccoMember } from '@/api/saccoCommunityApi';
import loansApi, { type Committee, type CommitteeKind, type CommitteeSeat } from '@/api/saccoLoansApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { useLoanData } from '@/components/community/LoanView';
import { today } from '@/components/transport/ui';
import { Banner, Card, day, Loading, Pill, Row, Section, Sheet } from '@/components/ui/mobileKit';
import { t as tx } from '@/utils/i18n';

type Doing = { what: 'add' | 'history'; committee: Committee } | { what: 'remove'; seat: CommitteeSeat } | { what: 'new' } | null;

export function Committees({ sacco, manage = false }: { sacco: string; manage?: boolean }) {
    const { theme } = useListTokens();
    const { data, error, load } = useLoanData<{ committees: Committee[]; can_manage: boolean }>(() => loansApi.committees(sacco), 'result', tx('Could not load the committees.'), [sacco]);
    const [doing, setDoing] = useState<Doing>(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [note, setNote] = useState('');
    const [q, setQ] = useState('');
    const [found, setFound] = useState<SaccoMember[] | null>(null);
    const [member, setMember] = useState<string | null>(null);
    const [since, setSince] = useState(today());
    const [kind, setKind] = useState<CommitteeKind>('SUPERVISORY');
    const [past, setPast] = useState<CommitteeSeat[] | null>(null);

    const start = (d: Doing) => {
        setErr(null);
        setNote('');
        setQ('');
        setFound(null);
        setMember(null);
        setSince(today());
        setPast(null);
        setDoing(d);
        if (d?.what === 'history')
            void loansApi.committeeHistory(sacco, d.committee.id).then((res: any) => (isOk(res) ? setPast(res.data.result) : setErr(errorOf(res, tx('Could not load the history.')))));
    };
    const run = async (fn: () => Promise<any>) => {
        setBusy(true);
        setErr(null);
        const res: any = await fn().catch(() => null);
        setBusy(false);
        if (!isOk(res)) return setErr(errorOf(res, tx('Try again.')));
        setDoing(null);
        void load();
    };
    const search = async () => {
        setErr(null);
        const res: any = await saccoApi.members(sacco, { q: q.trim(), status: 'ACTIVE' }).catch(() => null);
        if (isOk(res)) setFound((res.data.result ?? []).slice(0, 8));
        else setErr(errorOf(res, tx('Try again.')));
    };

    if (error && !data) return <Banner text={error} tone="danger" action={{ label: tx('Try again'), onPress: load }} />;
    if (!data) return <Loading />;
    const rows = manage ? data.committees : data.committees.filter((c) => c.members.length);
    return (
        <>
            {manage && data.can_manage ? <SheetButton label={tx('Add a committee')} icon="add-outline" variant="secondary" onPress={() => start({ what: 'new' })} /> : null}
            {rows.map((c) => (
                <Section
                    key={c.id}
                    title={c.is_active ? c.title : tx('{title} (closed)', { title: c.title })}
                    hint={c.kind === 'LOANS' ? tx('Votes on every loan. More than half of those who can vote must approve.') : undefined}
                    action={manage && c.can_change && c.is_active ? { label: tx('Add'), icon: 'person-add-outline', onPress: () => start({ what: 'add', committee: c }) } : undefined}
                >
                    {manage && c.problem ? <Banner text={c.problem} tone="warning" /> : null}
                    {manage && data.can_manage && !c.can_change && c.cannot_change_why ? <Banner text={c.cannot_change_why} tone="info" /> : null}
                    {c.members.length ? (
                        <Card padded={false}>
                            {c.members.map((m, i) => (
                                <Row
                                    key={m.id}
                                    first={i === 0}
                                    avatar={m.name}
                                    title={m.name}
                                    subtitle={[m.membership_number, tx('since {day}', { day: day(m.started_on) })].filter(Boolean).join(' · ')}
                                    right={
                                        manage && c.can_change ? (
                                            <Pressable hitSlop={10} accessibilityRole="button" accessibilityLabel={tx('Remove {name}', { name: m.name })} onPress={() => start({ what: 'remove', seat: m })}>
                                                <Ionicons name="person-remove-outline" size={18} color={C.danger} />
                                            </Pressable>
                                        ) : undefined
                                    }
                                />
                            ))}
                        </Card>
                    ) : null}
                    {manage ? (
                        <View className="flex-row" style={{ gap: 8 }}>
                            <SheetButton label={tx('History')} icon="time-outline" variant="ghost" onPress={() => start({ what: 'history', committee: c })} />
                            {data.can_manage && c.kind !== 'LOANS' ? (
                                <SheetButton label={c.is_active ? tx('Close it') : tx('Open it again')} variant="ghost" loading={busy} onPress={() => void run(() => loansApi.saveCommittee(sacco, { committee: c.id, is_active: !c.is_active }))} />
                            ) : null}
                        </View>
                    ) : null}
                </Section>
            ))}
            {err && !doing ? <Banner text={err} tone="danger" /> : null}

            <Sheet
                visible={!!doing}
                onClose={() => setDoing(null)}
                title={doing?.what === 'add' ? tx('Add to the {title}', { title: doing.committee.title.toLowerCase() }) : doing?.what === 'remove' ? tx('Remove {name}', { name: doing.seat.name }) : doing?.what === 'new' ? tx('Add a committee') : tx('History')}
                subtitle={doing?.what === 'add' ? tx('After an election. They must be an active member.') : undefined}
                footer={
                    doing?.what === 'add' ? (
                        <SheetButton label={tx('Add member')} icon="person-add-outline" loading={busy} disabled={!member || !note.trim()} onPress={() => void run(() => loansApi.addToCommittee(sacco, doing.committee.id, member!, note.trim(), since))} />
                    ) : doing?.what === 'remove' ? (
                        <SheetButton label={tx('Remove')} variant="danger" loading={busy} disabled={!note.trim()} onPress={() => void run(() => loansApi.removeFromCommittee(sacco, doing.seat.id, note.trim()))} />
                    ) : doing?.what === 'new' ? (
                        <SheetButton label={tx('Save')} loading={busy} disabled={!note.trim()} onPress={() => void run(() => loansApi.saveCommittee(sacco, { title: note.trim(), kind }))} />
                    ) : undefined
                }
            >
                {doing?.what === 'add' ? (
                    <>
                        <CustomTextField label={tx('Name, phone or member number')} value={q} onChangeText={setQ} />
                        <SheetButton label={tx('Search members')} icon="search-outline" variant="secondary" disabled={q.trim().length < 2} onPress={() => void search()} />
                        {found && !found.length ? <Banner text={tx('No active member matches.')} tone="warning" /> : null}
                        {found?.length ? <ChoiceChips<string> options={found.map((m) => ({ value: m.id, label: `${m.name}${m.phone ? ` · ${m.phone}` : ''}` }))} value={member} onChange={setMember} /> : null}
                        <CustomTextField label={tx('Which election or decision?')} value={note} onChangeText={setNote} placeholder={tx('e.g. Elected at the AGM of 14 December 2026')} />
                        <DateField label={tx('Their term began')} value={since} onChangeText={(v: string) => v && setSince(v.slice(0, 10))} />
                    </>
                ) : null}
                {doing?.what === 'remove' ? (
                    <>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>{tx('Their votes stay on record, but no longer count on loans still being decided.')}</Text>
                        <CustomTextField label={tx('Why are they leaving?')} value={note} onChangeText={setNote} placeholder={tx('e.g. End of term')} />
                    </>
                ) : null}
                {doing?.what === 'new' ? (
                    <>
                        <ChoiceChips<CommitteeKind>
                            label={tx('Kind')}
                            options={[
                                { value: 'SUPERVISORY', label: tx('Supervisory') },
                                { value: 'EDUCATION', label: tx('Education') },
                                { value: 'WELFARE', label: tx('Welfare') },
                                { value: 'OTHER', label: tx('Other') },
                            ]}
                            value={kind}
                            onChange={setKind}
                        />
                        <CustomTextField label={tx('Name')} value={note} onChangeText={setNote} placeholder={tx('e.g. Supervisory committee')} />
                    </>
                ) : null}
                {doing?.what === 'history' ? (
                    past ? (
                        past.length ? (
                            past.map((s, i) => (
                                <Row
                                    key={s.id}
                                    first={i === 0}
                                    avatar={s.name}
                                    title={s.name}
                                    subtitle={[`${day(s.started_on)} – ${s.ended_on ? day(s.ended_on) : tx('now')}`, s.note, s.end_reason, s.added_by ? tx('added by {name}', { name: s.added_by }) : null].filter(Boolean).join(' · ')}
                                    right={<Pill label={s.ended_on ? tx('Left') : tx('Sitting')} tone={s.ended_on ? 'neutral' : 'success'} />}
                                />
                            ))
                        ) : (
                            <Banner text={tx('Nobody has sat on it yet.')} />
                        )
                    ) : err ? null : (
                        <Loading />
                    )
                ) : null}
                {err ? <Banner text={err} tone="danger" /> : null}
            </Sheet>
        </>
    );
}
