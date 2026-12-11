// components/network/SuperAgentForm.tsx
//
// Register a super agent (or fix a draft / rejected one). The business name must be exactly the
// name on the certificate; companies also attach a CR12. Location: GPS pin at the premises plus
// county, sub-county, town and road. The owner's identity checks come first (My network).
// Backend network/services.py register_super_agent / update_super_agent.

import networkApi, { errorOf, isOk, type RegisterSuperAgentInput, type SuperAgentProfile } from '@/api/networkApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { pickImage, type PickedImage } from '@/components/common/imagePicker';
import { AdminSheet, ChoiceChips, FormRow, SheetButton } from '@/components/common/listScreen';
import LocationPinPicker from '@/components/common/LocationPinPicker';
import { useEntitiesSync } from '@/context/EntitiesSyncContext';
import React, { useMemo, useState } from 'react';
import { View } from 'react-native';
import { Banner, Body, Muted, OptionPicker, Pill } from './kit';

const KENYA = 'b4d0e91b-1600-4e1d-b147-f3f1c7e2f35f';
const KRA_PIN = /^[AP]\d{9}[A-Z]$/;

export default function SuperAgentForm({ existing, onClose, onSaved }: { existing: SuperAgentProfile | null; onClose: () => void; onSaved: (p: SuperAgentProfile) => void }) {
    const { getCountiesByCountry, getSubCountiesByCounty } = useEntitiesSync() as any;
    const [kind, setKind] = useState<'COMPANY' | 'BUSINESS_NAME'>(existing?.registration_kind ?? 'COMPANY');
    const [title, setTitle] = useState(existing?.title ?? '');
    const [registered, setRegistered] = useState(existing?.registered_name ?? '');
    const [regNo, setRegNo] = useState(existing?.registration_number ?? '');
    const [pin, setPin] = useState(existing?.kra_pin ?? '');
    const [county, setCounty] = useState('');
    const [subCounty, setSubCounty] = useState('');
    const [town, setTown] = useState('');
    const [road, setRoad] = useState('');
    const [building, setBuilding] = useState('');
    const [point, setPoint] = useState<{ latitude: number; longitude: number } | null>(null);
    const [cert, setCert] = useState<PickedImage | null>(null);
    const [cr12, setCr12] = useState<PickedImage | null>(null);
    const [busy, setBusy] = useState(false);
    const [errors, setErrors] = useState<string[]>([]);

    const counties = useMemo(() => getCountiesByCountry?.(KENYA) ?? [], [getCountiesByCountry]);
    const subCounties = useMemo(() => (county ? getSubCountiesByCounty?.(county) ?? [] : []), [county, getSubCountiesByCounty]);

    const save = async () => {
        const errs: string[] = [];
        if (!existing) {
            if (!title.trim()) errs.push('Enter the business name');
            if (!county || !subCounty || !town.trim() || !road.trim()) errs.push('Enter the county, sub-county, town and road');
            if (!point) errs.push('Pick the location on the map, at the premises');
            if (!cert) errs.push('Attach the certificate');
            if (kind === 'COMPANY' && !cr12) errs.push('Attach the CR12');
        }
        if (!registered.trim()) errs.push('Enter the name exactly as on the certificate');
        if (!regNo.trim()) errs.push('Enter the registration number');
        if (!KRA_PIN.test(pin.trim().toUpperCase())) errs.push('Enter the KRA PIN, e.g. P051234567X');
        setErrors(errs);
        if (errs.length) return;
        setBusy(true);
        try {
            const res: any = existing
                ? await networkApi.updateSuperAgent({ registration_kind: kind, registered_name: registered.trim(), registration_number: regNo.trim(), kra_pin: pin.trim().toUpperCase() }, { certificate: cert, cr12 })
                : await networkApi.registerSuperAgent(
                      {
                          title: title.trim(),
                          registered_name: registered.trim(),
                          registration_kind: kind,
                          registration_number: regNo.trim(),
                          kra_pin: pin.trim().toUpperCase(),
                          county,
                          sub_county: subCounty,
                          town: town.trim(),
                          road: road.trim(),
                          building: building.trim(),
                          latitude: point!.latitude,
                          longitude: point!.longitude,
                      } as RegisterSuperAgentInput,
                      { certificate: cert, cr12 },
                  );
            if (isOk(res)) onSaved(res.data.super_agent);
            else setErrors(Array.isArray(res?.data?.errors) && res.data.errors.length ? res.data.errors : [errorOf(res, 'Not saved.')]);
        } finally {
            setBusy(false);
        }
    };

    const pick = async (set: (p: PickedImage | null) => void) => {
        const img = await pickImage();
        if (img) set(img);
    };

    return (
        <AdminSheet
            visible
            onClose={onClose}
            title={existing ? 'Fix the super agent' : 'Register a super agent'}
            subtitle="WaziPOS checks every document before approving it."
            icon="business-outline"
            width={760}
            footer={<SheetButton grow label={existing ? 'Save' : 'Register'} icon="checkmark" loading={busy} onPress={save} />}
        >
            <View style={{ gap: 14 }}>
                <ChoiceChips
                    label="Registered as"
                    required
                    value={kind}
                    onChange={setKind}
                    options={[
                        { value: 'COMPANY', label: 'Limited company' },
                        { value: 'BUSINESS_NAME', label: 'Business name' },
                    ]}
                />
                {!existing ? (
                    <CustomTextField label="Business name" required value={title} onChangeText={setTitle} hint="Exactly as on the certificate" />
                ) : (
                    <Muted>Business: {existing.title}</Muted>
                )}
                <CustomTextField label="Name on the certificate" required value={registered} onChangeText={setRegistered} />
                <FormRow>
                    <CustomTextField label={kind === 'COMPANY' ? 'Company number' : 'Registration number'} required autoCapitalize="characters" value={regNo} onChangeText={setRegNo} />
                    <CustomTextField label="KRA PIN" required autoCapitalize="characters" maxLength={11} value={pin} onChangeText={setPin} />
                </FormRow>
                <Body bold>Documents</Body>
                <Muted>Clear photos or scans (JPG or PNG, 10 MB at most). They are kept private: only WaziPOS admins and your super agent's admins can open them.</Muted>
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <SheetButton variant="secondary" icon="document-attach-outline" label={kind === 'COMPANY' ? 'Certificate of incorporation' : 'Business name certificate'} onPress={() => pick(setCert)} />
                    {cert ? <Pill status="ACTIVE" label="Attached" /> : existing?.has_certificate ? <Pill status="ACTIVE" label="On file" /> : null}
                </View>
                {kind === 'COMPANY' ? (
                    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        <SheetButton variant="secondary" icon="document-attach-outline" label="CR12 (directors)" onPress={() => pick(setCr12)} />
                        {cr12 ? <Pill status="ACTIVE" label="Attached" /> : existing?.has_cr12 ? <Pill status="ACTIVE" label="On file" /> : null}
                    </View>
                ) : null}
                {!existing ? (
                    <>
                        <Body bold>Location</Body>
                        <FormRow>
                            <OptionPicker
                                label="County"
                                required
                                options={counties}
                                value={county}
                                onChange={(v) => {
                                    setCounty(v);
                                    setSubCounty('');
                                }}
                            />
                            <OptionPicker label="Sub-county" required options={subCounties} value={subCounty} onChange={setSubCounty} placeholder={county ? 'Choose' : 'Choose the county first'} />
                        </FormRow>
                        <FormRow>
                            <CustomTextField label="Town" required value={town} onChangeText={setTown} />
                            <CustomTextField label="Road / street" required value={road} onChangeText={setRoad} />
                        </FormRow>
                        <CustomTextField label="Building (optional)" value={building} onChangeText={setBuilding} />
                        <Muted>Drop the pin on your office. Agents' check-ins and support visits are measured from businesses' own pins.</Muted>
                        <LocationPinPicker value={point} onChange={setPoint} />
                    </>
                ) : null}
                {errors.length ? <Banner tone="red">{errors.join('\n')}</Banner> : null}
            </View>
        </AdminSheet>
    );
}
