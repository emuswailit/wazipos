// components/network/SuperAgentForm.tsx
//
// Register a super agent (or fix a draft / rejected one). The business name must be exactly the
// name on the certificate; companies also attach a CR12. Location: GPS pin at the premises plus
// county, sub-county, town and road (a draft or rejected one can change it). Documents: a photo or a
// PDF. VAT registered: VAT is added to its override payouts. The owner's identity checks come first.
// Backend network/services.py register_super_agent / update_super_agent.

import { TAXES_ACTIVE } from '@/utils/taxes';
import networkApi, { errorOf, isOk, type RegisterSuperAgentInput, type SuperAgentProfile } from '@/api/networkApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { pickImage, type PickedImage } from '@/components/common/imagePicker';
import * as DocumentPicker from 'expo-document-picker';
import { AdminSheet, ChoiceChips, FormRow, SheetButton } from '@/components/common/listScreen';
import LocationPinPicker from '@/components/common/LocationPinPicker';
import { useEntitiesSync } from '@/context/EntitiesSyncContext';
import React, { useMemo, useState } from 'react';
import { Platform, View } from 'react-native';
import { Banner, Body, Muted, OptionPicker, Pill } from './kit';
import { t } from '@/utils/i18n';

const KENYA = 'b4d0e91b-1600-4e1d-b147-f3f1c7e2f35f';
const KRA_PIN = /^[AP]\d{9}[A-Z]$/;

/** A PDF (or image) from the files app, shaped like a picked image so the upload code is shared. */
export async function pickPdfOrImage(): Promise<PickedImage | null> {
    const res = await DocumentPicker.getDocumentAsync({ type: ['application/pdf', 'image/*'], copyToCacheDirectory: true, multiple: false });
    if (res.canceled || !res.assets?.length) return null;
    const a = res.assets[0];
    const type = a.mimeType || (a.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
    if (Platform.OS === 'web' && a.file) return { kind: 'web', uri: a.uri, file: a.file, name: a.name, type };
    return { kind: 'native', uri: a.uri, file: { uri: a.uri, name: a.name, type }, name: a.name, type };
}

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
    const [vat, setVat] = useState<'yes' | 'no'>(existing?.vat_registered ? 'yes' : 'no');
    /** A draft or rejected super agent may move: the new location replaces the old one. */
    const [moveLocation, setMoveLocation] = useState(false);
    const showLocation = !existing || moveLocation;
    const [busy, setBusy] = useState(false);
    const [errors, setErrors] = useState<string[]>([]);

    const counties = useMemo(() => getCountiesByCountry?.(KENYA) ?? [], [getCountiesByCountry]);
    const subCounties = useMemo(() => (county ? getSubCountiesByCounty?.(county) ?? [] : []), [county, getSubCountiesByCounty]);

    const save = async () => {
        const errs: string[] = [];
        if (showLocation) {
            if (!county || !subCounty || !town.trim() || !road.trim()) errs.push(t("Enter the county, sub-county, town and road"));
            if (!point) errs.push(t("Pick the location on the map, at the premises"));
        }
        if (!existing) {
            if (!title.trim()) errs.push(t("Enter the business name"));
            if (!cert) errs.push(t("Attach the certificate"));
            if (kind === 'COMPANY' && !cr12) errs.push(t("Attach the CR12"));
        }
        if (!registered.trim()) errs.push(t("Enter the name exactly as on the certificate"));
        if (!regNo.trim()) errs.push(t("Enter the registration number"));
        // KRA PIN: optional while WaziPOS is silent on taxes (utils/taxes.ts); checked when given.
        if ((TAXES_ACTIVE || pin.trim()) && !KRA_PIN.test(pin.trim().toUpperCase())) errs.push(t("Enter the KRA PIN, e.g. P051234567X"));
        setErrors(errs);
        if (errs.length) return;
        setBusy(true);
        try {
            const res: any = existing
                ? await networkApi.updateSuperAgent(
                      {
                          registration_kind: kind,
                          registered_name: registered.trim(),
                          registration_number: regNo.trim(),
                          kra_pin: pin.trim().toUpperCase(),
                          vat_registered: vat === 'yes',
                          ...(moveLocation && point
                              ? { county, sub_county: subCounty, town: town.trim(), road: road.trim(), building: building.trim(), latitude: point.latitude, longitude: point.longitude }
                              : {}),
                      },
                      { certificate: cert, cr12 },
                  )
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
                          vat_registered: vat === 'yes',
                      } as RegisterSuperAgentInput,
                      { certificate: cert, cr12 },
                  );
            if (isOk(res)) onSaved(res.data.super_agent);
            else setErrors(Array.isArray(res?.data?.errors) && res.data.errors.length ? res.data.errors : [errorOf(res, 'Not saved.')]);
        } finally {
            setBusy(false);
        }
    };

    const pick = async (set: (p: PickedImage | null) => void, from: 'files' | 'photos') => {
        const f = from === 'files' ? await pickPdfOrImage() : await pickImage();
        if (f) set(f);
    };

    return (
        <AdminSheet
            visible
            onClose={onClose}
            title={existing ? t('Fix the super agent') : t('Register a super agent')}
            subtitle={t('WaziPOS checks every document before approving it.')}
            icon="business-outline"
            width={760}
            footer={<SheetButton grow label={existing ? t('Save') : t('Register')} icon="checkmark" loading={busy} onPress={save} />}
        >
            <View style={{ gap: 14 }}>
                <ChoiceChips
                    label={t('Registered as')}
                    required
                    value={kind}
                    onChange={setKind}
                    options={[
                        { value: 'COMPANY', label: t('Limited company') },
                        { value: 'BUSINESS_NAME', label: t('Business name') },
                    ]}
                />
                {!existing ? (
                    <CustomTextField label={t('Business name')} required value={title} onChangeText={setTitle} hint={t('Exactly as on the certificate')} />
                ) : (
                    <Muted>{t('Business: {title}', { title: existing.title })}</Muted>
                )}
                <CustomTextField label={t('Name on the certificate')} required value={registered} onChangeText={setRegistered} />
                <FormRow>
                    <CustomTextField label={kind === 'COMPANY' ? t('Company number') : t('Registration number')} required autoCapitalize="characters" value={regNo} onChangeText={setRegNo} />
                    <CustomTextField label={TAXES_ACTIVE ? 'KRA PIN' : t('KRA PIN (optional)')} required={TAXES_ACTIVE} autoCapitalize="characters" maxLength={11} value={pin} onChangeText={setPin} />
                </FormRow>
                {TAXES_ACTIVE ? (
                    <ChoiceChips
                        label={t('Registered for VAT?')}
                        value={vat}
                        onChange={setVat}
                        options={[
                            { value: 'no', label: t('No') },
                            { value: 'yes', label: t('Yes: add VAT to our payouts') },
                        ]}
                    />
                ) : null}
                <Body bold>{t('Documents')}</Body>
                <Muted>{t('A PDF, or a clear photo or scan (JPG or PNG), 10 MB at most. They are kept private: only WaziPOS admins and your super agent\'s admins can open them.')}</Muted>
                <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                    <SheetButton
                        variant="secondary"
                        icon="document-attach-outline"
                        label={kind === 'COMPANY' ? t('Certificate of incorporation (PDF)') : t('Business name certificate (PDF)')}
                        onPress={() => pick(setCert, 'files')}
                    />
                    <SheetButton variant="ghost" icon="camera-outline" label={t('Photo')} onPress={() => pick(setCert, 'photos')} />
                    {cert ? <Pill status="ACTIVE" label={t('Attached: {name}', { name: cert.name })} /> : existing?.has_certificate ? <Pill status="ACTIVE" label={t('On file')} /> : null}
                </View>
                {kind === 'COMPANY' ? (
                    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                        <SheetButton variant="secondary" icon="document-attach-outline" label={t('CR12 (PDF)')} onPress={() => pick(setCr12, 'files')} />
                        <SheetButton variant="ghost" icon="camera-outline" label={t('Photo')} onPress={() => pick(setCr12, 'photos')} />
                        {cr12 ? <Pill status="ACTIVE" label={t('Attached: {name}', { name: cr12.name })} /> : existing?.has_cr12 ? <Pill status="ACTIVE" label={t('On file')} /> : null}
                    </View>
                ) : null}
                {existing && !moveLocation ? (
                    <View style={{ gap: 6 }}>
                        <Body bold>{t('Location')}</Body>
                        <Muted>
                            {[existing.road, existing.town, existing.sub_county, existing.county].filter(Boolean).join(', ') || t('No address')}
                            {existing.location ? t(' · pinned on the map') : t(' · no map pin')}
                        </Muted>
                        <SheetButton variant="ghost" icon="location-outline" label={t('Change the location')} onPress={() => setMoveLocation(true)} />
                    </View>
                ) : null}
                {showLocation ? (
                    <>
                        <Body bold>{existing ? t('New location') : t('Location')}</Body>
                        <FormRow>
                            <OptionPicker
                                label={t('County')}
                                required
                                options={counties}
                                value={county}
                                onChange={(v) => {
                                    setCounty(v);
                                    setSubCounty('');
                                }}
                            />
                            <OptionPicker label="Sub-county" required options={subCounties} value={subCounty} onChange={setSubCounty} placeholder={county ? t('Choose') : t('Choose the county first')} />
                        </FormRow>
                        <FormRow>
                            <CustomTextField label={t('Town')} required value={town} onChangeText={setTown} />
                            <CustomTextField label={t('Road / street')} required value={road} onChangeText={setRoad} />
                        </FormRow>
                        <CustomTextField label={t('Building (optional)')} value={building} onChangeText={setBuilding} />
                        <Muted>{t('Drop the pin on your office. Agents\' check-ins and support visits are measured from businesses\' own pins.')}</Muted>
                        <LocationPinPicker value={point} onChange={setPoint} />
                    </>
                ) : null}
                {errors.length ? <Banner tone="red">{errors.join('\n')}</Banner> : null}
            </View>
        </AdminSheet>
    );
}
