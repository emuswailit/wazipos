// components/haulage/OwnerVehicles.tsx
//
// A pickup or lorry owner's own vehicles: each with WaziPOS's check, edit, off the road, add another.
// Without a business they share WaziPOS's default entity with other owners, so the server answers
// with this person's vehicles only (haulage/services/vehicles.mine).

import haulageApi, { type HaulVehicle, type MyHaulage } from '@/api/haulageApi';
import { useAlert } from '@/components/common/AlertProvider';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { openLogbook } from '@/components/transport/LogbookFields';
import { Banner, Card, Empty, Pill, Sheet } from '@/components/ui/mobileKit';
import { t as tx, tr } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Text, View } from 'react-native';

// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// import { CHECK, makeModel, Plate, tonnes, typeName, VehiclePicture } from './parts';
// import { VehicleForm } from './VehicleForm';
//
// export function OwnerVehicles({ state, onChange }: { state: MyHaulage; onChange: (s: MyHaulage) => void }) {
// END REPLACED
import { MatatuLines } from './MatatuParts';
import { carries, CHECK, makeModel, Plate, VehiclePicture, typeName } from './parts';
import { VehicleForm } from './VehicleForm';

/** `matatu`: only matatus, shuttles and buses; else only vehicles for goods. */
export function OwnerVehicles({ state, matatu = false, onChange }: { state: MyHaulage; matatu?: boolean; onChange: (s: MyHaulage) => void }) {
    const alert = useAlert();
    const [editing, setEditing] = useState<HaulVehicle | 'new' | null>(null);
    const [busy, setBusy] = useState<string | null>(null);
    const locked = state.status === 'PENDING';
    const mine = state.vehicles.filter((v) => v.passenger === matatu);

    const setActive = async (v: HaulVehicle, on: boolean) => {
        setBusy(v.id);
        const res = await haulageApi.setActive(v.id, on);
        setBusy(null);
        if (res.ok) onChange(res.data);
        else alert(tx('Not saved'), tr(res.error), undefined, 'danger');
    };

    return (
        <View style={{ gap: 12 }}>
            {
            // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
            // {!state.vehicles.length ? <Empty icon="car-outline" title="No vehicles yet" text="Add your pickup or lorry with its logbook." /> : null}
            // {state.vehicles.map((v) => (
            //     <VehicleCard key={v.id} v={v}>
            //         {!locked && v.status !== 'PENDING' ? <Act icon="create-outline" label={tx('Edit')} onPress={() => setEditing(v)} /> : null}
            //         {v.logbook ? <Act icon="document-text-outline" label={tx('Logbook')} onPress={() => openLogbook(v.logbook!)} /> : null}
            //         {state.status === 'APPROVED' ? (
            // END REPLACED
            }
            {!mine.length ? <Empty icon={matatu ? 'bus-outline' : 'car-outline'} title={matatu ? 'No matatu yet' : 'No vehicles yet'} text={matatu ? 'Add your matatu with its logbook.' : 'Add your pickup or lorry with its logbook.'} /> : null}
            {mine.map((v) => (
                <VehicleCard key={v.id} v={v} more={v.passenger && state.status !== 'DRAFT' && state.status !== 'REJECTED' ? <MatatuLines v={v} approved={state.status === 'APPROVED' && v.status === 'APPROVED'} onChange={onChange} /> : null}>
                    {!locked && !v.sacco && v.status !== 'PENDING' ? <Act icon="create-outline" label={tx('Edit')} onPress={() => setEditing(v)} /> : null}
                    {v.logbook ? <Act icon="document-text-outline" label={tx('Logbook')} onPress={() => openLogbook(v.logbook!)} /> : null}
                    {state.status === 'APPROVED' && !v.sacco ? (
                        <Act icon={v.is_active ? 'pause-circle-outline' : 'play-circle-outline'} label={v.is_active ? tx('Take off the road') : tx('Back on the road')} disabled={busy === v.id} onPress={() => void setActive(v, !v.is_active)} />
                    ) : null}
                </VehicleCard>
            ))}
            {
            // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
            // {!locked ? <SheetButton label={state.vehicles.length ? tx('Add another vehicle') : tx('Add your vehicle')} icon="add" variant="secondary" onPress={() => setEditing('new')} /> : null}
            }
            {!locked ? <SheetButton label={matatu ? (mine.length ? tx('Add another matatu') : tx('Add your matatu')) : mine.length ? tx('Add another vehicle') : tx('Add your vehicle')} icon="add" variant="secondary" onPress={() => setEditing('new')} /> : null}
            <Sheet
                visible={!!editing}
                onClose={() => setEditing(null)}
                // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
                // title={editing && editing !== 'new' ? tx('Edit {registration}', { registration: editing.registration }) : tx('Add a vehicle')}
                // subtitle={state.status === 'APPROVED' ? 'WaziPOS checks a new or changed vehicle before customers can hire it.' : undefined}
                title={editing && editing !== 'new' ? tx('Edit {registration}', { registration: editing.registration }) : matatu ? tx('Add a matatu') : tx('Add a vehicle')}
                subtitle={state.status !== 'APPROVED' ? undefined : matatu ? 'WaziPOS checks a new matatu before it takes payments by phone.' : 'WaziPOS checks a new or changed vehicle before customers can hire it.'}
            >
                {editing ? (
                    <VehicleForm
                        key={editing === 'new' ? 'new' : editing.id}
                        vehicle={editing === 'new' ? null : editing}
                        matatu={matatu}
                        onSaved={(s) => {
                            setEditing(null);
                            onChange(s);
                        }}
                    />
                ) : null}
            </Sheet>
        </View>
    );
}

// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// function VehicleCard({ v, children }: { v: HaulVehicle; children?: React.ReactNode }) {
function VehicleCard({ v, more, children }: { v: HaulVehicle; more?: React.ReactNode; children?: React.ReactNode }) {
    const { theme } = useListTokens();
    return (
        <Card>
            <View style={{ flexDirection: 'row', gap: 14 }}>
                <VehiclePicture v={v} />
                <View style={{ flex: 1, minWidth: 0, gap: 5 }}>
                    <Plate text={v.registration} />
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>{makeModel(v)}</Text>
                    {
                    // REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
                    // <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{[typeName(v.vehicle_type), tonnes(v.tonnage)].filter(Boolean).join(' · ')}</Text>
                    // <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    //     <Pill label={CHECK[v.status].label} tone={CHECK[v.status].tone} />
                    }
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{[typeName(v.vehicle_type), carries(v)].filter(Boolean).join(' · ')}</Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                        {v.sacco ? <Pill label="In a sacco" tone="success" /> : <Pill label={CHECK[v.status].label} tone={CHECK[v.status].tone} />}
                        {!v.is_active ? <Pill label="Off the road" tone="neutral" /> : null}
                    </View>
                </View>
            </View>
            {v.status === 'REJECTED' && v.reason ? <Banner tone="warning" text={v.reason} /> : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 18 }}>{children}</View>
            {more}
        </Card>
    );
}

function Act({ icon, label, onPress, disabled }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; disabled?: boolean }) {
    const { theme } = useListTokens();
    return (
        <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" hitSlop={6} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 36, opacity: disabled ? 0.5 : 1 }}>
            <Ionicons name={icon} size={17} color={theme.primary} />
            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>{label}</Text>
        </Pressable>
    );
}
