// components/taxes/TaxIdentityFields.tsx — "What kind of business is it?" when a business is created
// (sign-up wizard, Start selling, agents). All optional: the legal form, registration number and KRA
// PIN go in entity_details.tax (backend taxes/profiles.py apply_creation_details). Certificates and
// VAT registration are added afterwards on the Tax screen (/taxDetails).
//
// Inside a Formik form: spread TAX_INITIAL into initialValues and taxSchema into the Yup schema, render
// <TaxIdentityFields />, and send toTaxDetails(values).

import { KRA_PIN, type LegalForm } from '@/api/taxesApi';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, useListTokens } from '@/components/common/listScreen';
import { TAXES_ACTIVE } from '@/utils/taxes';
import { useFormikContext } from 'formik';
import React from 'react';
import { Text, View } from 'react-native';
import * as Yup from 'yup';
import { t } from '@/utils/i18n';

export const LEGAL_FORMS: { value: LegalForm; label: string; individual: boolean; registration: string }[] = [
    { value: 'INFORMAL', label: 'Informal (not registered)', individual: true, registration: '' },
    { value: 'SOLE_PROPRIETOR', label: 'Sole proprietor (business name)', individual: true, registration: 'e.g. BN-ABC1234' },
    { value: 'PARTNERSHIP', label: 'Partnership', individual: false, registration: 'e.g. BN-ABC1234' },
    { value: 'LIMITED_COMPANY', label: 'Limited company', individual: false, registration: 'e.g. PVT-ABC1234' },
    { value: 'LLP', label: 'LLP', individual: false, registration: 'e.g. LLP-ABC123' },
    { value: 'COOPERATIVE', label: 'Co-operative / sacco', individual: false, registration: 'Registration number' },
    { value: 'NGO', label: 'NGO / charity', individual: false, registration: 'Registration number' },
    { value: 'SOCIETY', label: 'Society / church', individual: false, registration: 'Registration number' },
    { value: 'PUBLIC_BODY', label: 'Public body', individual: false, registration: 'Reference' },
];

export const TAX_INITIAL = { legal_form: '' as LegalForm | '', registration_number: '', kra_pin: '' };

const isIndividual = (form: string) => !!LEGAL_FORMS.find((f) => f.value === form)?.individual;

export const taxSchema = {
    legal_form: Yup.string().optional(),
    registration_number: Yup.string().trim().max(40, 'Too long').optional(),
    kra_pin: Yup.string()
        .trim()
        .optional()
        .test('pin', 'A KRA PIN is a letter (A or P), 9 digits and a letter, e.g. A012345678Z', (v) => !v || KRA_PIN.test(v.toUpperCase()))
        .test('pin-kind', "Sole proprietors and informal traders use the owner's own PIN (starts with A); others their own (starts with P)", function (v) {
            const form = this.parent.legal_form as string;
            if (!v || !form) return true;
            return isIndividual(form) ? v.toUpperCase().startsWith('A') : v.toUpperCase().startsWith('P');
        }),
};

export function toTaxDetails(v: { legal_form?: string; registration_number?: string; kra_pin?: string }) {
    const tax = {
        legal_form: v.legal_form || undefined,
        registration_number: v.legal_form && v.legal_form !== 'INFORMAL' ? (v.registration_number || '').trim().toUpperCase() || undefined : undefined,
        kra_pin: (v.kra_pin || '').replace(/\s+/g, '').toUpperCase() || undefined,
    };
    return tax.legal_form || tax.kra_pin ? tax : undefined;
}

export function taxSummary(v: { legal_form?: string; kra_pin?: string }) {
    const form = LEGAL_FORMS.find((f) => f.value === v.legal_form)?.label;
    if (!TAXES_ACTIVE) return form ?? t('Kind not given');
    return [form ?? 'Kind not given', v.kra_pin ? `PIN ${v.kra_pin.toUpperCase()}` : 'no KRA PIN yet'].join(' · ');
}

export default function TaxIdentityFields() {
    const { theme } = useListTokens();
    const f = useFormikContext<typeof TAX_INITIAL>();
    const form = LEGAL_FORMS.find((x) => x.value === f.values.legal_form);
    return (
        <View style={{ gap: 10 }}>
            <ChoiceChips<string>
                label={t('Registered as (optional)')}
                options={LEGAL_FORMS.map((x) => ({ value: x.value, label: x.label }))}
                value={f.values.legal_form}
                onChange={(v) => f.setFieldValue('legal_form', v === f.values.legal_form ? '' : v)}
            />
            {form && form.value !== 'INFORMAL' ? (
                <CustomTextField name="registration_number" label={t('Registration number (optional)')} placeholder={form.registration} autoCapitalize="characters" />
            ) : null}
            {/* KRA PIN and VAT: not asked while WaziPOS is silent on taxes (utils/taxes.ts). */}
            {TAXES_ACTIVE ? (
                <>
                    <CustomTextField
                        name="kra_pin"
                        label={t('KRA PIN (optional)')}
                        placeholder={form?.individual ? t('The owner\'s PIN, e.g. A012345678Z') : 'e.g. P051234567X'}
                        autoCapitalize="characters"
                        maxLength={11}
                    />
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13, lineHeight: 17 }}>
                        {t('Not registered? Pick "Informal" or leave it. No VAT is charged until you declare VAT registration and WaziPOS checks it (Tax screen, with your KRA PIN certificate).')}
                    </Text>
                </>
            ) : (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13, lineHeight: 17 }}>{t('Not registered? Pick "Informal" or leave it.')}</Text>
            )}
        </View>
    );
}
