// components/payouts/EntityPayoutFields.tsx
//
// Optional "Payout account" block for every form that creates an entity (Admin
// Panel, agents, Start selling). Where the business is paid: a mobile number
// (Safaricom or Airtel), a till, a paybill or a bank account. Sent as
// entity_details.payout_account; the backend (authentication/utils/utils.py
// create_local_entity) checks it and saves an unverified PayoutAccounts row.
// Left on "Later", nothing is created; it can be added under Payout accounts.
//
// Entity payout accounts never point at a person's WaziPOS wallet: wallets
// belong to users (Shopping -> My Wallet).
//
// Lives inside a Formik form: spread PAYOUT_INITIAL_VALUES into initialValues,
// add payoutSchema to the schema, and send toPayoutAccount(values).

import { C } from '@/utils/looks';
import entitiesApi from '@/api/entitiesApi';
import { ChoiceChips, FormSection } from '@/components/admin/kit';
import { MOBILE_NETWORKS, networkOfPhone } from '@/components/admin/payoutAccounts/AdminPayoutAccountEditModal';
import CustomAutocompletePicker from '@/components/common/CustomAutocompletePicker';
import { CustomTextField } from '@/components/common/CustomTextField';
import { useAuth } from '@/context/AuthContext';
import { useFormikContext } from 'formik';
import { useEffect, useMemo, useState } from 'react';
import * as Yup from 'yup';
import { t as tx } from '@/utils/i18n';

export type EntityPayoutType = '' | 'MOBILE' | 'TILL' | 'PAYBILL' | 'BANK';

export const PAYOUT_INITIAL_VALUES = {
    payout_type: '' as EntityPayoutType,
    payout_name: '',
    payout_number: '',
    payout_network: '',
    payout_paybill: '',
    payout_bank: '',
    payout_branch: '',
};

const when = (types: EntityPayoutType[], message: string) =>
    Yup.string().trim().when('payout_type', {
        is: (t: EntityPayoutType) => types.includes(t),
        then: (s) => s.required(message),
        otherwise: (s) => s.optional(),
    });

/** Entity types that must give their payout account when created (members pay into it). */
export const PAYOUT_REQUIRED_TYPES = new Set(['Sacco']);

/** Spread into the form's Yup.object({...}). */
export const payoutSchema = {
    payout_type: Yup.string().when('entity_type', {
        is: (t: string) => PAYOUT_REQUIRED_TYPES.has(t),
        then: (s) => s.required(tx("Add the account members pay into")),
        otherwise: (s) => s.optional(),
    }),
    payout_number: Yup.string()
        .trim()
        .when('payout_type', {
            is: 'MOBILE',
            then: (s) => s.required('Enter the mobile number').test('net', 'Enter a Safaricom or Airtel number', (v) => !!networkOfPhone(v || '')),
            otherwise: (s) => s.when('payout_type', { is: (t: string) => !!t, then: (x) => x.required(tx("Enter the number")), otherwise: (x) => x.optional() }),
        }),
    payout_paybill: when(['PAYBILL'], 'Enter the paybill number'),
    payout_bank: when(['BANK'], 'Pick the bank'),
    payout_branch: when(['BANK'], 'Pick the branch'),
};

/** entity_details.payout_account, or undefined when the account is left for later. */
export function toPayoutAccount(v: typeof PAYOUT_INITIAL_VALUES) {
    if (!v.payout_type || !v.payout_number.trim()) return undefined;
    return {
        account_type: v.payout_type,
        account_name: v.payout_name.trim(),
        account_number: v.payout_number.trim(),
        ...(v.payout_type === 'MOBILE' ? { account_code: v.payout_network || networkOfPhone(v.payout_number) } : {}),
        ...(v.payout_type === 'PAYBILL' ? { business_number: v.payout_paybill.trim() } : {}),
        ...(v.payout_type === 'BANK' ? { account_entity: v.payout_bank, bank_branch: v.payout_branch } : {}),
    };
}

const TYPES: { value: EntityPayoutType; label: string; icon: any; color?: string }[] = [
    { value: '', label: 'Later', icon: 'time-outline' },
    { value: 'MOBILE', label: 'Mobile number', icon: 'phone-portrait-outline', get color() { return C.strong; } },
    { value: 'TILL', label: 'Till', icon: 'storefront-outline', get color() { return C.quiet; } },
    { value: 'PAYBILL', label: 'Paybill', icon: 'receipt-outline', get color() { return C.strong; } },
    { value: 'BANK', label: 'Bank', icon: 'business-outline', get color() { return C.strong; } },
];

interface BankEntity {
    id: string;
    title: string | null;
    bank_code: string | null;
    branches?: { id: string; title: string | null; branch_code: string | null }[];
}

/** required: no "Later" choice (e.g. a sacco, which members pay into). */
export default function EntityPayoutFields({ zIndex = 30, hint, required = false }: { zIndex?: number; hint?: string; required?: boolean }) {
    const { theme, isDarkMode } = useAuth();
    const f = useFormikContext<typeof PAYOUT_INITIAL_VALUES>();
    const type = f.values.payout_type;

    const [banks, setBanks] = useState<BankEntity[]>([]);
    const [banksLoading, setBanksLoading] = useState(false);
    const [banksError, setBanksError] = useState<string | null>(null);
    useEffect(() => {
        if (type !== 'BANK' || banks.length) return;
        let alive = true;
        setBanksLoading(true);
        entitiesApi
            .getBanks()
            .then((res: any) => {
                if (!alive) return;
                const list = res?.data?.results ?? (Array.isArray(res?.data) ? res.data : null);
                if (res?.ok && Array.isArray(list)) setBanks(list);
                else setBanksError(tx("Couldn't load banks."));
            })
            .catch(() => alive && setBanksError(tx("Couldn't load banks.")))
            .finally(() => alive && setBanksLoading(false));
        return () => {
            alive = false;
        };
    }, [type, banks.length]);

    const bankOptions = useMemo(() => banks.map((b) => ({ id: String(b.id), title: `${b.title || tx("Unnamed bank")}${b.bank_code ? ` (${b.bank_code})` : ''}` })), [banks]);
    const branchOptions = useMemo(
        () =>
            (banks.find((b) => String(b.id) === f.values.payout_bank)?.branches ?? []).map((br) => ({
                id: String(br.id),
                title: `${br.title || tx("Unnamed branch")}${br.branch_code ? ` (${br.branch_code})` : ''}`,
            })),
        [banks, f.values.payout_bank],
    );

    const numberLabel =
        type === 'MOBILE' ? tx('Mobile number') : type === 'TILL' ? tx('Till number') : type === 'PAYBILL' ? tx('Account number at the paybill') : tx('Bank account number');

    return (
        <FormSection
            title={tx('Payout account')}
            hint={hint ?? (required ? tx('Required: the account members pay into. A WaziPOS admin verifies it.') : tx('Optional: where this business is paid. You can add or change it later under Payout accounts.'))}
            zIndex={zIndex}
        >
            <ChoiceChips<EntityPayoutType>
                label={tx('Paid to')}
                required={required}
                options={required ? TYPES.filter((t) => t.value) : TYPES}
                error={f.submitCount > 0 ? ((f.errors as any).payout_type as string | undefined) : undefined}
                value={type}
                onChange={(t) => {
                    f.setFieldValue('payout_type', t);
                    if (t === 'MOBILE') f.setFieldValue('payout_network', networkOfPhone(f.values.payout_number));
                }}
            />
            {type ? (
                <>
                    {type === 'PAYBILL' ? <CustomTextField name="payout_paybill" label={tx('Paybill number')} required placeholder="e.g. 247247" keyboardType="number-pad" /> : null}
                    <CustomTextField
                        name="payout_number"
                        label={numberLabel}
                        required
                        placeholder={type === 'MOBILE' ? tx('Safaricom or Airtel, e.g. 0712345678') : type === 'TILL' ? 'e.g. 123456' : undefined}
                        keyboardType={type === 'BANK' || type === 'PAYBILL' ? 'default' : 'phone-pad'}
                    />
                    {type === 'MOBILE' ? (
                        <ChoiceChips<string>
                            label={tx('Network')}
                            options={MOBILE_NETWORKS.map((n) => ({ value: n.value, label: n.label, color: n.color }))}
                            value={f.values.payout_network || networkOfPhone(f.values.payout_number)}
                            onChange={(n) => f.setFieldValue('payout_network', n)}
                            hint={tx('Picked from the number.')}
                        />
                    ) : null}
                    {type === 'BANK' ? (
                        <CustomAutocompletePicker
                            name="payout_bank"
                            label={tx('Bank')}
                            options={bankOptions}
                            theme={theme}
                            isDarkMode={isDarkMode}
                            loading={banksLoading && bankOptions.length === 0}
                            placeholder={tx('Search banks…')}
                            loadingPlaceholder={tx('Loading banks…')}
                            emptyText={banksError ?? tx('No banks yet.')}
                            onAfterSelect={(id) => {
                                if (id !== f.values.payout_bank) f.setFieldValue('payout_branch', '');
                            }}
                        />
                    ) : null}
                    {type === 'BANK' && f.values.payout_bank ? (
                        <CustomAutocompletePicker
                            key={`branch-${f.values.payout_bank}`}
                            name="payout_branch"
                            label={tx('Branch')}
                            options={branchOptions}
                            theme={theme}
                            isDarkMode={isDarkMode}
                            loading={banksLoading}
                            placeholder={tx('Search branches…')}
                            loadingPlaceholder={tx('Loading branches…')}
                            emptyText={tx('This bank has no active branches yet.')}
                        />
                    ) : null}
                    <CustomTextField name="payout_name" label={tx('Account name')} placeholder={tx('Optional: the business name is used if blank')} />
                </>
            ) : null}
        </FormSection>
    );
}
