// components/haulage/MatatuParts.tsx
//
// What an owner sees under each of their matatus: where fares go, the crew, and the sacco.
// Trips and fares are on the crew desk (/crewDesk). Backend: haulage/services/{matatus,saccos}.py.

import haulageApi, { type Answer, type CrewRole, type HaulVehicle, type MyHaulage } from '@/api/haulageApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, Row, Section, Sheet } from '@/components/ui/mobileKit';
import { t as tx, tr } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Text, View } from 'react-native';

import { SaccoSearch, type Sacco } from './SaccoPicker';

const ROLE: Record<CrewRole, string> = { DRIVER: 'Driver', CONDUCTOR: 'Conductor' };

function Line({ icon, title, text, action }: { icon: keyof typeof Ionicons.glyphMap; title: string; text: string; action?: { label: string; onPress: () => void; disabled?: boolean } }) {
    const { theme, border } = useListTokens();
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingTop: 12, borderTopWidth: 1, borderTopColor: border }}>
            <Ionicons name={icon} size={20} color={theme.primary} />
            <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{title}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>{text}</Text>
            </View>
            {action ? (
                <Pressable onPress={action.onPress} disabled={action.disabled} accessibilityRole="button" hitSlop={8} style={{ minHeight: 40, justifyContent: 'center', opacity: action.disabled ? 0.5 : 1 }}>
                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>{action.label}</Text>
                </Pressable>
            ) : null}
        </View>
    );
}

export function MatatuLines({ v, approved, onChange }: { v: HaulVehicle; approved: boolean; onChange: (s: MyHaulage) => void }) {
    const alert = useAlert();
    const router = useRouter();
    const [sheet, setSheet] = useState<'crew' | 'sacco' | null>(null);
    const [busy, setBusy] = useState(false);
    const run = async (call: () => Promise<Answer<MyHaulage>>, done?: () => void) => {
        setBusy(true);
        const res = await call();
        setBusy(false);
        if (!res.ok) return alert(tx('Not saved'), tr(res.error), undefined, 'danger');
        onChange(res.data);
        done?.();
    };
    const crew = v.crew ?? [];
    const ask = v.sacco_request;
    return (
        <View style={{ gap: 12 }}>
            <Line
                icon="wallet-outline"
                title={v.wallet?.open ? tx('Own wallet {number}', { number: v.wallet.account_number ?? '' }) : tx('Own wallet')}
                text={v.takes_payments ? tx('Fares paid by phone go straight into it.') : v.wallet?.open ? tx('Payments are paused. Cash is fine.') : approved ? tx('It is opening. Take cash until then.') : tx('It opens when WaziPOS approves you. Take cash until then.')}
            />
            {v.sacco ? (
                <Line icon="people-outline" title={v.sacco.title} text={tx('Its admins manage the crew and routes. The wallet is still yours.')} />
            ) : (
                <>
                    <Line
                        icon="person-add-outline"
                        title={tx('Crew')}
                        text={crew.length ? crew.map((c) => `${c.name} (${tr(ROLE[c.role]).toLowerCase()})`).join(', ') : tx('Only you, for now.')}
                        action={{ label: tx('Manage'), onPress: () => setSheet('crew') }}
                    />
                    {ask?.status === 'PENDING' ? (
                        <Line
                            icon="people-outline"
                            title={tx('Asked to join {sacco}', { sacco: ask.sacco })}
                            text={v.status === 'APPROVED' ? tx('Waiting for its admin. You run it on your own until then.') : tx('The sacco sees this once WaziPOS has approved the matatu.')}
                            action={{ label: tx('Cancel'), disabled: busy, onPress: () => void run(() => haulageApi.cancelJoin(v.id)) }}
                        />
                    ) : (
                        <Line
                            icon="people-outline"
                            title={tx('On your own')}
                            text={ask?.status === 'DECLINED' ? tx('{sacco} said no: {reason}', { sacco: ask.sacco, reason: ask.reason ?? '' }) : tx('Licensed under {name}.', { name: v.licensed_operator || '—' })}
                            action={{ label: tx('Join a sacco'), onPress: () => setSheet('sacco') }}
                        />
                    )}
                </>
            )}
            {v.is_active ? <SheetButton label={tx('Trips and fares')} icon="bus-outline" onPress={() => router.push('/crewDesk' as any)} /> : null}
            <CrewSheet v={v} visible={sheet === 'crew'} busy={busy} run={run} onClose={() => setSheet(null)} />
            <JoinSheet v={v} visible={sheet === 'sacco'} busy={busy} run={run} onClose={() => setSheet(null)} />
        </View>
    );
}

type Run = (call: () => Promise<Answer<MyHaulage>>, done?: () => void) => Promise<void>;

function CrewSheet({ v, visible, busy, run, onClose }: { v: HaulVehicle; visible: boolean; busy: boolean; run: Run; onClose: () => void }) {
    const [phone, setPhone] = useState('');
    const [role, setRole] = useState<CrewRole>('CONDUCTOR');
    const crew = v.crew ?? [];
    return (
        <Sheet visible={visible} onClose={onClose} title={tx('Crew of {registration}', { registration: v.registration })} subtitle={tx('They start trips and take fares. They never see your wallet balance.')}>
            {crew.length ? (
                <Card padded={false}>
                    {crew.map((c, i) => (
                        <Row
                            key={c.id}
                            first={!i}
                            avatar={c.name}
                            title={c.name}
                            subtitle={[tr(ROLE[c.role]), c.phone].filter(Boolean).join(' · ')}
                            right={<SheetButton label={tx('Remove')} variant="ghost" disabled={busy} onPress={() => void run(() => haulageApi.removeCrew(v.id, c.id))} />}
                        />
                    ))}
                </Card>
            ) : null}
            <ChoiceChips<CrewRole> options={[{ value: 'CONDUCTOR', label: tx('Conductor') }, { value: 'DRIVER', label: tx('Driver') }]} value={role} onChange={setRole} />
            <CustomTextField label={tx('Their WaziPOS phone number')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="07XX XXX XXX" maxLength={16} />
            <SheetButton label={tx('Add to the crew')} icon="add" loading={busy} loadingLabel={tx('Saving…')} disabled={phone.replace(/\D/g, '').length < 9} onPress={() => void run(() => haulageApi.addCrew(v.id, phone.trim(), role), () => setPhone(''))} />
            <Banner tone="info" text={tx('They need their own WaziPOS account first. Signing up is free.')} />
        </Sheet>
    );
}

function JoinSheet({ v, visible, busy, run, onClose }: { v: HaulVehicle; visible: boolean; busy: boolean; run: Run; onClose: () => void }) {
    const [sacco, setSacco] = useState<Sacco | null>(null);
    return (
        <Sheet visible={visible} onClose={onClose} title={tx('Join a sacco')} subtitle={tx('{registration} keeps its wallet and its history.', { registration: v.registration })}>
            <SaccoSearch value={sacco} onChange={setSacco} />
            <Banner tone="info" text={tx("The sacco's admin sees your name, phone, crew and logbook, and must accept. From then on it sees the trips and fares, and manages the crew.")} />
            <SheetButton label={tx('Send the request')} icon="paper-plane-outline" loading={busy} loadingLabel={tx('Sending…')} disabled={!sacco} onPress={() => sacco && void run(() => haulageApi.askToJoin(v.id, sacco.id), () => { setSacco(null); onClose(); })} />
        </Sheet>
    );
}

/** Someone another owner added: they may own no matatu at all. */
export function CrewOn({ state, onChange }: { state: MyHaulage; onChange: (s: MyHaulage) => void }) {
    const router = useRouter();
    const alert = useAlert();
    const { theme } = useListTokens();
    if (!state.crew_on?.length) return null;
    const leave = async (vehicle: string) => {
        const res = await haulageApi.leaveCrew(vehicle);
        if (res.ok) onChange(res.data);
        else alert(tx('Not saved'), tr(res.error), undefined, 'danger');
    };
    return (
        <Section title={tx('Matatus you work on')}>
            {state.crew_on.map((c) => (
                <Card key={c.vehicle}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{c.registration}</Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5 }}>{tx('{role} for {owner}', { role: tr(ROLE[c.role]), owner: c.owner })}</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                        <SheetButton label={tx('Open crew desk')} icon="bus-outline" onPress={() => router.push('/crewDesk' as any)} />
                        <SheetButton label={tx('Leave')} variant="ghost" onPress={() => void leave(c.vehicle)} />
                    </View>
                </Card>
            ))}
        </Section>
    );
}
