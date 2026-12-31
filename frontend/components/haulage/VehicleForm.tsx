// components/haulage/VehicleForm.tsx
//
// One pickup or lorry: what it is, how much it carries, its plate and photo, and its logbook.
// Used when an owner registers (OwnerDesk) and later under Transport -> Vehicles (OwnerVehicles).
// Backend: haulage/services/vehicles.py.

// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// import haulageApi, { loadProblem, LOADS, type GoodsType, type HaulVehicle, type MyHaulage } from '@/api/haulageApi';
import haulageApi, { GOODS_TYPES, isGoodsType, loadProblem, LOADS, PASSENGER_TYPES, type HaulVehicle, type MyHaulage, type VehicleKind } from '@/api/haulageApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import type { PickedImage } from '@/components/common/imagePicker';
import { SheetButton } from '@/components/common/listScreen';
import { Shot } from '@/components/staff/RiderForm';
import { LOGBOOK_FILE_NEEDED, LOGBOOK_NAME_NEEDED, LogbookFields } from '@/components/transport/LogbookFields';
import { Banner } from '@/components/ui/mobileKit';
import { t as tx, tr } from '@/utils/i18n';
import React, { useEffect, useState } from 'react';
import { View } from 'react-native';

import { Lead, Plate, Quick, TypeTiles, typeName } from './parts';
import { SaccoPicker } from './SaccoPicker';

const MAKES = ['Toyota', 'Isuzu', 'Mitsubishi', 'Hino', 'Nissan', 'Mazda', 'Mercedes', 'Scania'];
const MATATU_MAKES = ['Toyota', 'Nissan', 'Isuzu', 'Mitsubishi', 'Hino', 'Scania'];
const SEATS = ['14', '25', '33', '51'];

// REPLACED 2026-12-31 (independent matatus and trip tokens): earlier code, kept for reference
// export function VehicleForm({ vehicle, submitLabel, onSaved }: { vehicle?: HaulVehicle | null; submitLabel?: string; onSaved: (state: MyHaulage) => void }) {
//     const [type, setType] = useState<GoodsType | null>(vehicle?.vehicle_type ?? null);
//     const [make, setMake] = useState(vehicle?.vehicle_make ?? '');
//     const [model, setModel] = useState(vehicle?.vehicle_model ?? '');
//     const [load, setLoad] = useState(vehicle?.tonnage ?? '');
//     const [plate, setPlate] = useState('');
//     const [photo, setPhoto] = useState<PickedImage | null>(null);
//     const [logbookName, setLogbookName] = useState(vehicle?.logbook_name ?? '');
//     const [logbook, setLogbook] = useState<PickedImage | null>(null);
//     const [error, setError] = useState<string | null>(null);
//     const [saving, setSaving] = useState(false);
//
//     useEffect(() => setError(null), [type, make, model, load, plate, photo, logbookName, logbook]); // it was about what they just changed
//
//     /** The first thing still missing, top to bottom; null = fine. */
//     const problem = (): string | null => {
//         if (!type) return tx('Pick what kind of vehicle it is.');
//         if (!make.trim() || !model.trim()) return tx('Enter its make and model, for example Isuzu NQR.');
//         const bad = loadProblem(type, load);
//         if (bad === 'number') return tx('Enter how many tonnes it carries, for example 1.5.');
//         if (bad === 'heavy') return tx('That is more than a {type} carries. Enter tonnes, not kilograms.', { type: typeName(type).toLowerCase() });
//         if (!vehicle && plate.replace(/[\s-]/g, '').length < 5) return tx('Enter the number plate, for example KDA 123A.');
//         if (!photo && !vehicle?.photo) return tx('Add a photo of the vehicle with its number plate showing.');
//         if (!logbookName.trim()) return tr(LOGBOOK_NAME_NEEDED);
//         if (!logbook && !vehicle?.has_logbook) return tr(LOGBOOK_FILE_NEEDED);
//         return null;
//     };
//
//     const save = async () => {
//         const p = problem();
//         setError(p);
//         if (p || saving) return;
//         setSaving(true);
//         const res = await haulageApi.saveVehicle(
//             {
//                 ...(vehicle ? { vehicle: vehicle.id } : { registration: plate.trim() }),
//                 vehicle_type: type!, vehicle_make: make.trim(), vehicle_model: model.trim(), tonnage: load.trim(), logbook_name: logbookName.trim(),
//             },
//             { photo, logbook },
//         );
//         setSaving(false);
//         if (res.ok) onSaved(res.data);
//         else setError(tr(res.error));
//     };
//
//     return (
//         <View style={{ gap: 22 }}>
//             <View style={{ gap: 12 }}>
//                 <Lead title={tx('What kind of vehicle?')} />
//                 <TypeTiles value={type} onChange={setType} />
//             </View>
//
//             <View style={{ gap: 12 }}>
//                 <Lead title={tx('Make, model and load')} />
//                 <Quick options={MAKES} value={make} onPick={setMake} />
//                 <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
//                     <View style={{ flexGrow: 1, flexBasis: 150 }}>
//                         <CustomTextField label={tx('Vehicle make')} required value={make} onChangeText={setMake} autoCapitalize="words" maxLength={40} placeholder={tx('e.g. Isuzu')} />
//                     </View>
//                     <View style={{ flexGrow: 1, flexBasis: 150 }}>
//                         <CustomTextField label={tx('Model')} required value={model} onChangeText={setModel} autoCapitalize="words" maxLength={40} placeholder={tx('e.g. NQR')} />
//                     </View>
//                 </View>
//                 <CustomTextField label={tx('How many tonnes it carries')} required value={load} onChangeText={setLoad} keyboardType="decimal-pad" maxLength={6} placeholder={tx('e.g. 1.5')} />
//                 {type ? <Quick options={LOADS[type].usual} value={load} onPick={setLoad} suffix=" t" /> : null}
//             </View>
//
//             <View style={{ gap: 12 }}>
//                 <Lead title={tx('Plate and photo')} text={tx('Stand in front of it so that the whole vehicle and its number plate show. Customers see this photo.')} />
//                 {vehicle ? (
//                     <Plate text={vehicle.registration} />
//                 ) : (
//                     <CustomTextField label={tx('Number plate')} required value={plate} onChangeText={(v) => setPlate(v.toUpperCase())} autoCapitalize="characters" autoCorrect={false} maxLength={12} placeholder="KDA 123A" />
//                 )}
//                 <Shot wide icon="camera-outline" label={tx('The vehicle')} value={photo} existing={vehicle?.photo} onChange={setPhoto} />
//             </View>
//
//             <View style={{ gap: 12 }}>
//                 <Lead title={tx('Logbook')} text={tx('WaziPOS checks it. Customers never see it.')} />
//                 <LogbookFields name={logbookName} onName={setLogbookName} file={logbook} onFile={setLogbook} existing={!!vehicle?.has_logbook} onFileUrl={vehicle?.logbook} />
//             </View>
//
//             {error ? <Banner tone="danger" text={error} /> : null}
//             <SheetButton label={submitLabel ?? tx('Save vehicle')} icon="checkmark" loading={saving} loadingLabel={tx('Saving…')} onPress={() => void save()} />
//         </View>
//     );
// }
// END REPLACED

/** `matatu`: a matatu, shuttle or bus. It has seats and a licensed operator, and may ask to join a sacco. */
export function VehicleForm({ vehicle, matatu = false, submitLabel, onSaved }: { vehicle?: HaulVehicle | null; matatu?: boolean; submitLabel?: string; onSaved: (state: MyHaulage) => void }) {
    const [type, setType] = useState<VehicleKind | null>(vehicle?.vehicle_type ?? null);
    const [seats, setSeats] = useState(vehicle?.seats ? String(vehicle.seats) : '');
    const [operator, setOperator] = useState(vehicle?.licensed_operator ?? '');
    const [sacco, setSacco] = useState<{ id: string; title: string } | null>(null);
    const [make, setMake] = useState(vehicle?.vehicle_make ?? '');
    const [model, setModel] = useState(vehicle?.vehicle_model ?? '');
    const [load, setLoad] = useState(vehicle?.tonnage ?? '');
    const [plate, setPlate] = useState('');
    const [photo, setPhoto] = useState<PickedImage | null>(null);
    const [logbookName, setLogbookName] = useState(vehicle?.logbook_name ?? '');
    const [logbook, setLogbook] = useState<PickedImage | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [saving, setSaving] = useState(false);

    useEffect(() => setError(null), [type, make, model, load, plate, photo, logbookName, logbook]); // it was about what they just changed

    /** The first thing still missing, top to bottom; null = fine. */
    const problem = (): string | null => {
        if (!type) return tx('Pick what kind of vehicle it is.');
        if (!make.trim() || !model.trim()) return matatu ? tx('Enter its make and model, for example Toyota Hiace.') : tx('Enter its make and model, for example Isuzu NQR.');
        if (matatu && !(Number(seats) >= 4 && Number(seats) <= 100)) return tx('Enter the number of passenger seats, 4 to 100.');
        if (matatu && operator.trim().length < 3) return tx('Enter the sacco or company the matatu is licensed under.');
        const bad = isGoodsType(type) ? loadProblem(type, load) : null;
        if (bad === 'number') return tx('Enter how many tonnes it carries, for example 1.5.');
        if (bad === 'heavy') return tx('That is more than a {type} carries. Enter tonnes, not kilograms.', { type: typeName(type).toLowerCase() });
        if (!vehicle && plate.replace(/[\s-]/g, '').length < 5) return tx('Enter the number plate, for example KDA 123A.');
        if (!photo && !vehicle?.photo) return tx('Add a photo of the vehicle with its number plate showing.');
        if (!logbookName.trim()) return tr(LOGBOOK_NAME_NEEDED);
        if (!logbook && !vehicle?.has_logbook) return tr(LOGBOOK_FILE_NEEDED);
        return null;
    };

    const save = async () => {
        const p = problem();
        setError(p);
        if (p || saving) return;
        setSaving(true);
        const res = await haulageApi.saveVehicle(
            {
                ...(vehicle ? { vehicle: vehicle.id } : { registration: plate.trim() }),
                vehicle_type: type!, vehicle_make: make.trim(), vehicle_model: model.trim(), logbook_name: logbookName.trim(),
                ...(matatu ? { seats: seats.trim(), licensed_operator: operator.trim(), ...(sacco && !vehicle ? { sacco: sacco.id } : {}) } : { tonnage: load.trim() }),
            },
            { photo, logbook },
        );
        setSaving(false);
        if (res.ok) onSaved(res.data);
        else setError(tr(res.error));
    };

    return (
        <View style={{ gap: 22 }}>
            <View style={{ gap: 12 }}>
                <Lead title={tx('What kind of vehicle?')} />
                {matatu ? <TypeTiles kinds={PASSENGER_TYPES} value={type as any} onChange={setType} /> : <TypeTiles kinds={GOODS_TYPES} value={type as any} onChange={setType} />}
            </View>

            <View style={{ gap: 12 }}>
                <Lead title={matatu ? tx('Make, model and seats') : tx('Make, model and load')} />
                <Quick options={matatu ? MATATU_MAKES : MAKES} value={make} onPick={setMake} />
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
                    <View style={{ flexGrow: 1, flexBasis: 150 }}>
                        <CustomTextField label={tx('Vehicle make')} required value={make} onChangeText={setMake} autoCapitalize="words" maxLength={40} placeholder={matatu ? tx('e.g. Toyota') : tx('e.g. Isuzu')} />
                    </View>
                    <View style={{ flexGrow: 1, flexBasis: 150 }}>
                        <CustomTextField label={tx('Model')} required value={model} onChangeText={setModel} autoCapitalize="words" maxLength={40} placeholder={matatu ? tx('e.g. Hiace') : tx('e.g. NQR')} />
                    </View>
                </View>
                {matatu ? (
                    <>
                        <CustomTextField label={tx('Passenger seats')} required value={seats} onChangeText={(x: string) => setSeats(x.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={3} placeholder={tx('e.g. 14')} />
                        <Quick options={SEATS} value={seats} onPick={setSeats} />
                    </>
                ) : (
                    <CustomTextField label={tx('How many tonnes it carries')} required value={load} onChangeText={setLoad} keyboardType="decimal-pad" maxLength={6} placeholder={tx('e.g. 1.5')} />
                )}
                {isGoodsType(type) ? <Quick options={LOADS[type].usual} value={load} onPick={setLoad} suffix=" t" /> : null}
            </View>

            <View style={{ gap: 12 }}>
                <Lead title={tx('Plate and photo')} text={matatu ? tx('Stand in front of it so that the whole matatu and its number plate show.') : tx('Stand in front of it so that the whole vehicle and its number plate show. Customers see this photo.')} />
                {vehicle ? (
                    <Plate text={vehicle.registration} />
                ) : (
                    <CustomTextField label={tx('Number plate')} required value={plate} onChangeText={(v) => setPlate(v.toUpperCase())} autoCapitalize="characters" autoCorrect={false} maxLength={12} placeholder="KDA 123A" />
                )}
                {/* In a row, so that the photo box keeps its height on a wide screen and never runs under the logbook. */}
                <View style={{ flexDirection: 'row', maxWidth: 420 }}>
                    <Shot wide icon="camera-outline" label={tx('The vehicle')} value={photo} existing={vehicle?.photo} onChange={setPhoto} />
                </View>
            </View>

            <View style={{ gap: 12 }}>
                <Lead title={tx('Logbook')} text={matatu ? tx('WaziPOS checks it, and a sacco you ask to join. Passengers never see it.') : tx('WaziPOS checks it. Customers never see it.')} />
                <LogbookFields note={matatu ? tx('It stays private.') : tx('Only you and WaziPOS can open it.')} name={logbookName} onName={setLogbookName} file={logbook} onFile={setLogbook} existing={!!vehicle?.has_logbook} onFileUrl={vehicle?.logbook} />
            </View>

            {matatu ? (
                <View style={{ gap: 12 }}>
                    <Lead title={tx('Sacco')} text={tx('The name on its PSV licence. That sacco or company does not need to use WaziPOS.')} />
                    <CustomTextField label={tx('Licensed under (sacco or company)')} required value={operator} onChangeText={setOperator} autoCapitalize="words" maxLength={120} placeholder={tx('e.g. Super Metro')} />
                    {vehicle ? null : <SaccoPicker value={sacco} onChange={setSacco} />}
                </View>
            ) : null}

            {error ? <Banner tone="danger" text={error} /> : null}
            <SheetButton label={submitLabel ?? tx('Save vehicle')} icon="checkmark" loading={saving} loadingLabel={tx('Saving…')} onPress={() => void save()} />
        </View>
    );
}
