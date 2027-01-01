// components/admin/payoutAccounts/AdminPayoutAccountEditModal.tsx
//
// Create / edit a payout account for any entity. Fields adapt to the type:
// paybills need the business (paybill) number, banks take a bank/branch code.

import { C } from '@/utils/looks';
import type { PayoutAccount, PayoutAccountDetails, PayoutAccountType } from '@/api/payoutAccountsApi';
import { AdminFormSheet, ChoiceChips, FormSection } from '@/components/admin/kit';
import CustomAutocompletePicker from '@/components/common/CustomAutocompletePicker';
import { CustomTextField } from '@/components/common/CustomTextField';
import { SwitchField } from '@/components/common/SwitchField';
import { useAuth } from '@/context/AuthContext';
import { useEntitiesSync } from '@/context/EntitiesSyncContext';
import entitiesApi from '@/api/entitiesApi';
import { Formik } from 'formik';
import { useEffect, useMemo, useState } from 'react';
import * as Yup from 'yup';

import { ACCOUNT_TYPE_META, ACCOUNT_TYPES, isActiveAccount } from './payoutAccountsConfig';
import { t as tx } from '@/utils/i18n';

interface Props {
    visible: boolean;
    onClose: () => void;
    initialData: PayoutAccount | null;
    submitting: boolean;
    /** Server error to show above the fields. */
    error?: string | null;
    onSubmit: (details: PayoutAccountDetails) => Promise<void>;
    /** Entity admins: the account is always for their own entity. */
    lockedEntity?: { id: string; title: string } | null;
    /** Only platform admins can mark an account verified. */
    canVerify?: boolean;
    /** A person's own account (UserPayoutAccounts): no entity, no verify switch. */
    forUser?: boolean;
}

/** GetBanks row: EntitySerializer fields + active branches. */
interface BankEntity {
    id: string;
    title: string | null;
    bank_code: string | null;
    branches?: { id: string; title: string | null; branch_code: string | null }[];
}

const NUMBER_LABEL: Record<PayoutAccountType, { label: string; placeholder: string }> = {
    BANK: { label: 'Bank account number', placeholder: 'e.g. 0123456789' },
    MOBILE: { label: 'Mobile number', placeholder: 'Safaricom or Airtel, e.g. 0712345678' },
    PAYBILL: { label: 'Account number', placeholder: 'Account at the paybill' },
    TILL: { label: 'Till number', placeholder: 'e.g. 123456' },
    SACCO: { label: 'Sacco account number', placeholder: 'Member / account number' },
    WALLET: { label: 'Wallet account number', placeholder: 'Wallet number' },
};

/** MOBILE accounts: the network, sent as account_code (the server checks it against the number). */
export const MOBILE_NETWORKS = [
    { value: 'MPESA', label: 'Safaricom (M-Pesa)', get color() { return C.strong; } },
    { value: 'AIRTELMONEY', label: 'Airtel Money', get color() { return C.danger; } },
] as const;

/** Guess the network from a Kenyan number (the server has the final say). */
export function networkOfPhone(phone: string): 'MPESA' | 'AIRTELMONEY' | '' {
    const digits = String(phone || '').replace(/\D/g, '');
    const local = digits.startsWith('254') ? digits.slice(3) : digits.startsWith('0') ? digits.slice(1) : digits;
    if (local.length !== 9) return '';
    const p2 = local.slice(0, 2);
    const p3 = local.slice(0, 3);
    if (p2 === '10' || p2 === '73' || p2 === '78' || ['750', '751', '752', '753', '754', '755', '756', '762'].includes(p3)) return 'AIRTELMONEY';
    // 011x, plus Safaricom's 2026 ranges 0140-0143 and 0180-0182.
    if (p2 === '11' || ['140', '141', '142', '143', '180', '181', '182'].includes(p3) || (p2.startsWith('7') && p2 !== '77')) return 'MPESA';
    return '';
}

const makeSchema = (forUser: boolean) => Yup.object({
    entity: forUser ? Yup.string().optional() : Yup.string().required(tx("Pick the entity being paid")),
    account_type: Yup.string().oneOf(ACCOUNT_TYPES).required(tx("Pick an account type")),
    account_name: Yup.string().trim().when('account_type', {
        is: 'WALLET',
        then: (s) => (forUser ? s.optional() : s.required('Enter the account name')),
        otherwise: (s) => s.required('Enter the account name'),
    }),
    account_number: Yup.string().trim().when('account_type', {
        is: 'WALLET',
        then: (s) => (forUser ? s.optional() : s.required(tx("Enter the account number"))),
        otherwise: (s) => s.required(tx("Enter the account number")),
    }),
    business_number: Yup.string().trim().when('account_type', {
        is: 'PAYBILL',
        then: (s) => s.required(tx("Enter the paybill number")),
        otherwise: (s) => s.optional(),
    }),
    account_code: Yup.string().trim().optional(),
    account_entity: Yup.string().when('account_type', {
        is: 'BANK',
        then: (s) => s.required('Pick the bank'),
        otherwise: (s) => s.optional(),
    }),
    bank_branch: Yup.string().when('account_type', {
        is: 'BANK',
        then: (s) => s.required(tx("Pick the branch")),
        otherwise: (s) => s.optional(),
    }),
    description: Yup.string().trim().max(256, tx("Keep it under 256 characters")).optional(),
});

export default function AdminPayoutAccountEditModal({ visible, onClose, initialData, submitting, error, onSubmit, lockedEntity = null, canVerify = true, forUser = false }: Props) {
    const { theme, isDarkMode } = useAuth();
    const isEdit = !!initialData;
    const { entitiesList, forceEntitiesRefresh, isEntitiesSyncing } = useEntitiesSync();

    useEffect(() => {
        if (visible && !lockedEntity && !forUser && entitiesList.length === 0) void forceEntitiesRefresh();
    }, [visible, lockedEntity, forUser, entitiesList.length, forceEntitiesRefresh]);
    const schema = useMemo(() => makeSchema(forUser), [forUser]);

    // Banks and their branches come from GetBanks (works for every role; the
    // entities list on the device may not include banks).
    const [banks, setBanks] = useState<BankEntity[]>([]);
    const [banksLoading, setBanksLoading] = useState(false);
    // Why the bank list is empty, when it's an error rather than "no banks".
    const [banksError, setBanksError] = useState<string | null>(null);
    useEffect(() => {
        if (!visible || banks.length) return;
        let alive = true;
        setBanksLoading(true);
        setBanksError(null);
        entitiesApi
            .getBanks()
            .then((res: any) => {
                if (!alive) return;
                const list = res?.data?.results ?? (Array.isArray(res?.data) ? res.data : null);
                if (res?.ok && Array.isArray(list)) {
                    setBanks(list);
                    return;
                }
                // e.g. a server without GetBanks answers 400 "Action GetBanks is unknown".
                const d = res?.data;
                const detail = (Array.isArray(d) ? d[0] : d?.detail || d?.response_message || d?.errors?.[0]) || res?.problem;
                setBanksError(tx("Couldn't load banks{value}.", { value: detail ? `: ${detail}` : '' }));
            })
            .catch((e: any) => {
                if (alive) setBanksError(tx("Couldn't load banks: {value}.", { value: e?.message || 'network error' }));
            })
            .finally(() => {
                if (alive) setBanksLoading(false);
            });
        return () => {
            alive = false;
        };
    }, [visible, banks.length]);

    const entityOptions = useMemo(
        () =>
            entitiesList
                .filter((e) => e.remote_id)
                .map((e) => ({ id: String(e.remote_id), title: (e as any).title || tx('Unnamed entity') })),
        [entitiesList],
    );

    // The bank's bank_code becomes the account code (the server sets it too).
    const bankOptions = useMemo(
        () => banks.map((b) => ({ id: String(b.id), title: `${b.title || tx("Unnamed bank")}${b.bank_code ? ` (${b.bank_code})` : ''}` })),
        [banks],
    );
    const bankOf = (id: string) => banks.find((b) => String(b.id) === id);
    const bankCodeOf = (id: string) => bankOf(id)?.bank_code ?? '';
    const branchOptionsOf = (bankId: string) =>
        (bankOf(bankId)?.branches ?? []).map((br) => ({ id: String(br.id), title: `${br.title || tx("Unnamed branch")}${br.branch_code ? ` (${br.branch_code})` : ''}` }));
    const branchCodeOf = (bankId: string, branchId: string) =>
        bankOf(bankId)?.branches?.find((br) => String(br.id) === branchId)?.branch_code ?? '';

    return (
        <Formik
            key={`${visible}-${initialData?.id ?? 'new'}`}
            enableReinitialize
            initialValues={{
                entity: initialData?.entity ?? lockedEntity?.id ?? '',
                account_type: (initialData?.account_type ?? 'PAYBILL') as PayoutAccountType,
                account_name: initialData?.account_name ?? '',
                account_number: initialData?.account_number ?? '',
                business_number: initialData?.business_number ?? '',
                account_code: initialData?.account_code ?? '',
                account_entity: initialData?.account_entity ?? '',
                bank_branch: initialData?.bank_branch ?? '',
                description: initialData?.description ?? '',
                is_active: initialData ? isActiveAccount(initialData) : true,
                is_verified: initialData?.is_verified ?? false,
            }}
            validationSchema={schema}
            onSubmit={async (v) => {
                await onSubmit({
                    entity: v.entity,
                    account_type: v.account_type,
                    account_name: v.account_name.trim(),
                    account_number: v.account_number.trim(),
                    business_number: v.account_type === 'PAYBILL' ? v.business_number.trim() : '',
                    account_code:
                        v.account_type === 'BANK'
                            ? bankCodeOf(v.account_entity)
                            : v.account_type === 'MOBILE'
                              ? v.account_code.trim() || networkOfPhone(v.account_number)
                              : v.account_code.trim(),
                    account_entity: v.account_type === 'BANK' ? v.account_entity : '',
                    bank_branch: v.account_type === 'BANK' ? v.bank_branch : '',
                    description: v.description.trim(),
                    is_active: v.is_active,
                    is_verified: canVerify && !forUser ? v.is_verified : (initialData?.is_verified ?? false),
                });
            }}
        >
            {(f) => {
                const type = f.values.account_type;
                const numberField = NUMBER_LABEL[type] ?? NUMBER_LABEL.BANK;
                const typeError = f.touched.account_type ? (f.errors.account_type as string | undefined) : undefined;
                // A person's WALLET account is their own WaziPOS wallet: the server fills in the number.
                const ownWallet = forUser && type === 'WALLET';
                return (
                    <AdminFormSheet
                        visible={visible}
                        onClose={onClose}
                        title={isEdit ? tx('Edit payout account') : tx('New payout account')}
                        subtitle={forUser ? tx('Where your delivery earnings are paid') : isEdit ? initialData?.entity_title : tx('Where an entity is paid out to')}
                        icon="wallet-outline"
                        submitLabel={isEdit ? tx('Save changes') : tx('Create account')}
                        submitting={f.isSubmitting || submitting}
                        error={error}
                        onSubmit={() => f.handleSubmit()}
                    >
                        {forUser ? null : (
                        <FormSection title={tx('Entity')} zIndex={30}>
                            {lockedEntity ? (
                                <CustomTextField label={tx('Entity being paid')} value={initialData?.entity_title || lockedEntity.title} editable={false} />
                            ) : (
                            <CustomAutocompletePicker
                                name="entity"
                                label={tx('Entity being paid')}
                                options={entityOptions}
                                theme={theme}
                                isDarkMode={isDarkMode}
                                loading={isEntitiesSyncing && entityOptions.length === 0}
                                placeholder={tx('Search entities…')}
                                loadingPlaceholder={tx('Loading entities…')}
                                initialTitle={initialData?.entity_title ?? undefined}
                            />
                            )}
                        </FormSection>
                        )}

                        <FormSection title={tx('Account')} hint={tx('Only one account per entity is active; activating this one switches the others off.')}>
                            <ChoiceChips<PayoutAccountType>
                                label={tx('Account type')}
                                required
                                options={ACCOUNT_TYPES.filter((t) => (forUser ? t !== 'SACCO' : t !== 'WALLET' || type === 'WALLET')).map((t) => ({
                                    value: t,
                                    label: forUser && t === 'WALLET' ? tx('My WaziPOS wallet') : ACCOUNT_TYPE_META[t].label,
                                    icon: ACCOUNT_TYPE_META[t].icon,
                                    color: ACCOUNT_TYPE_META[t].color,
                                }))}
                                value={type}
                                onChange={(t) => {
                                    f.setFieldValue('account_type', t);
                                    if (t === 'MOBILE') f.setFieldValue('account_code', networkOfPhone(f.values.account_number));
                                }}
                                error={typeError}
                            />
                            {ownWallet ? (
                                <CustomTextField
                                    label={tx('Paid into')}
                                    value={tx("Your own WaziPOS wallet")}
                                    editable={false}
                                    hint={tx('Open your wallet first under Shopping → My Wallet. Money paid here lands in it, and you can pay it out from there.')}
                                />
                            ) : (
                            <>
                            <CustomTextField name="account_name" label={tx('Account name')} required placeholder={tx('Name registered on the account')} />
                            {type === 'PAYBILL' ? (
                                <CustomTextField name="business_number" label={tx('Paybill number')} required placeholder="e.g. 247247" keyboardType="number-pad" />
                            ) : null}
                            <CustomTextField
                                name="account_number"
                                label={numberField.label}
                                required
                                placeholder={numberField.placeholder}
                                keyboardType={type === 'MOBILE' || type === 'TILL' ? 'phone-pad' : 'default'}
                            />
                            {type === 'MOBILE' ? (
                                <ChoiceChips<string>
                                    label={tx('Network')}
                                    options={MOBILE_NETWORKS.map((n) => ({ value: n.value, label: n.label, color: n.color }))}
                                    value={f.values.account_code || networkOfPhone(f.values.account_number)}
                                    onChange={(n) => f.setFieldValue('account_code', n)}
                                    hint={tx('Picked from the number.')}
                                />
                            ) : null}
                            {type === 'BANK' ? (
                                <CustomAutocompletePicker
                                    name="account_entity"
                                    label={tx('Bank')}
                                    options={bankOptions}
                                    theme={theme}
                                    isDarkMode={isDarkMode}
                                    loading={banksLoading && bankOptions.length === 0}
                                    placeholder={tx('Search banks…')}
                                    loadingPlaceholder={tx('Loading banks…')}
                                    emptyText={banksError ?? tx('No banks yet. Load banksFixture, or add the bank as an entity of type Bank with its bank code.')}
                                    initialTitle={initialData?.account_entity_title ?? undefined}
                                    onAfterSelect={(id) => {
                                        f.setFieldValue('account_code', bankCodeOf(id));
                                        // A branch of the previous bank no longer applies.
                                        if (id !== f.values.account_entity) f.setFieldValue('bank_branch', '');
                                    }}
                                />
                            ) : null}
                            {type === 'BANK' && f.values.account_entity ? (
                                <CustomAutocompletePicker
                                    key={`branch-${f.values.account_entity}`}
                                    name="bank_branch"
                                    label={tx('Branch')}
                                    options={branchOptionsOf(f.values.account_entity)}
                                    theme={theme}
                                    isDarkMode={isDarkMode}
                                    loading={banksLoading}
                                    placeholder={tx('Search branches…')}
                                    loadingPlaceholder={tx('Loading branches…')}
                                    emptyText={tx('This bank has no active branches yet.')}
                                    initialTitle={f.values.account_entity === initialData?.account_entity ? initialData?.bank_branch_title ?? undefined : undefined}
                                />
                            ) : null}
                            {type === 'BANK' && f.values.account_entity ? (
                                <CustomTextField
                                    label={tx('Bank / branch code')}
                                    value={[
                                        bankCodeOf(f.values.account_entity) || f.values.account_code || 'No bank code set',
                                        branchCodeOf(f.values.account_entity, f.values.bank_branch) ||
                                            (f.values.bank_branch === initialData?.bank_branch ? initialData?.bank_branch_code : '') ||
                                            '—',
                                    ].join(' · ')}
                                    editable={false}
                                    hint={tx('Taken from the bank and branch records.')}
                                />
                            ) : null}
                            {type === 'SACCO' ? <CustomTextField name="account_code" label={tx('Sacco code')} placeholder={tx('Optional')} /> : null}
                            </>
                            )}
                            <CustomTextField name="description" label={tx('Notes')} placeholder={tx('Optional')} multiline />
                        </FormSection>

                        <FormSection title={tx('Status')} hint={canVerify ? undefined : tx("A WaziPOS admin verifies new accounts; changing the number or type of a verified account needs re-verification.")}>
                            <SwitchField name="is_active" label={tx('Active')} hint={tx('Payouts for this entity go to the active account.')} />
                            {canVerify ? (
                                <SwitchField name="is_verified" label={tx('Verified')} hint={tx('Confirm the details were checked against the entity\'s documents.')} />
                            ) : null}
                        </FormSection>
                    </AdminFormSheet>
                );
            }}
        </Formik>
    );
}
