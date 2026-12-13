// components/payouts/WaziposBankAccountModal.tsx
//
// Add / edit one of WaziPOS's own bank accounts: pick the bank, type the account
// name and number (branch optional). The bank's code is filled in by the server.

import entitiesApi from '@/api/entitiesApi';
import type { PayoutAccount } from '@/api/payoutAccountsApi';
import { AdminFormSheet, FormSection } from '@/components/admin/kit';
import CustomAutocompletePicker from '@/components/common/CustomAutocompletePicker';
import { CustomTextField } from '@/components/common/CustomTextField';
import { useAuth } from '@/context/AuthContext';
import { Formik } from 'formik';
import { useEffect, useMemo, useState } from 'react';
import * as Yup from 'yup';
import { t } from '@/utils/i18n';

export interface WaziposBankDetails {
    account_entity: string;
    bank_branch?: string;
    account_name: string;
    account_number: string;
}

interface BankEntity {
    id: string;
    title: string | null;
    bank_code: string | null;
    branches?: { id: string; title: string | null; branch_code: string | null }[];
}

const schema = Yup.object({
    account_entity: Yup.string().required('Pick the bank'),
    account_name: Yup.string().trim().required('Enter the account name'),
    account_number: Yup.string()
        .trim()
        .matches(/^[0-9A-Za-z-]{5,30}$/, 'Enter the bank account number')
        .required('Enter the bank account number'),
});

export default function WaziposBankAccountModal({
    visible,
    onClose,
    initialData,
    submitting,
    error,
    onSubmit,
}: {
    visible: boolean;
    onClose: () => void;
    initialData: PayoutAccount | null;
    submitting: boolean;
    error?: string | null;
    onSubmit: (details: WaziposBankDetails) => Promise<void>;
}) {
    const { theme, isDarkMode } = useAuth();
    const [banks, setBanks] = useState<BankEntity[]>([]);
    const [banksLoading, setBanksLoading] = useState(false);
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
                if (res?.ok && Array.isArray(list)) setBanks(list);
                else setBanksError(t("Couldn't load banks."));
            })
            .catch((e: any) => alive && setBanksError(t("Couldn't load banks: {value}.", { value: e?.message || 'network error' })))
            .finally(() => alive && setBanksLoading(false));
        return () => {
            alive = false;
        };
    }, [visible, banks.length]);

    const bankOptions = useMemo(
        () => banks.map((b) => ({ id: String(b.id), title: `${b.title || t("Unnamed bank")}${b.bank_code ? ` (${b.bank_code})` : ''}` })),
        [banks],
    );
    const branchOptionsOf = (bankId: string) =>
        (banks.find((b) => String(b.id) === bankId)?.branches ?? []).map((br) => ({
            id: String(br.id),
            title: `${br.title || t("Unnamed branch")}${br.branch_code ? ` (${br.branch_code})` : ''}`,
        }));

    return (
        <Formik
            key={`${visible}-${initialData?.id ?? 'new'}`}
            initialValues={{
                account_entity: String(initialData?.account_entity ?? ''),
                bank_branch: String(initialData?.bank_branch ?? ''),
                account_name: initialData?.account_name ?? '',
                account_number: initialData?.account_number ?? '',
            }}
            validationSchema={schema}
            onSubmit={async (v) => {
                await onSubmit({
                    account_entity: v.account_entity,
                    bank_branch: v.bank_branch || '',
                    account_name: v.account_name.trim(),
                    account_number: v.account_number.trim(),
                });
            }}
        >
            {(f) => (
                <AdminFormSheet
                    visible={visible}
                    onClose={onClose}
                    title={initialData ? t('Edit WaziPOS bank account') : t('New WaziPOS bank account')}
                    subtitle={t('Where WaziPOS\'s money is settled')}
                    icon="business-outline"
                    submitLabel={initialData ? t('Save changes') : t('Add bank account')}
                    submitting={f.isSubmitting || submitting}
                    error={error}
                    onSubmit={() => f.handleSubmit()}
                >
                    <FormSection title={t('Bank')} zIndex={30}>
                        <CustomAutocompletePicker
                            name="account_entity"
                            label={t('Bank')}
                            options={bankOptions}
                            theme={theme}
                            isDarkMode={isDarkMode}
                            loading={banksLoading && bankOptions.length === 0}
                            placeholder={t('Search banks…')}
                            loadingPlaceholder={t('Loading banks…')}
                            emptyText={banksError ?? t('No banks yet. Add the bank as an entity of type Bank with its bank code.')}
                            initialTitle={initialData?.account_entity_title ?? undefined}
                            onAfterSelect={(id) => {
                                if (id !== f.values.account_entity) f.setFieldValue('bank_branch', '');
                            }}
                        />
                        {f.values.account_entity && branchOptionsOf(f.values.account_entity).length > 0 ? (
                            <CustomAutocompletePicker
                                key={`branch-${f.values.account_entity}`}
                                name="bank_branch"
                                label={t('Branch (optional)')}
                                options={branchOptionsOf(f.values.account_entity)}
                                theme={theme}
                                isDarkMode={isDarkMode}
                                placeholder={t('Search branches…')}
                                loadingPlaceholder={t('Loading branches…')}
                                initialTitle={
                                    f.values.account_entity === String(initialData?.account_entity ?? '') ? initialData?.bank_branch_title ?? undefined : undefined
                                }
                            />
                        ) : null}
                    </FormSection>
                    <FormSection title={t('Account')} hint={t('Exactly as the bank has it.')}>
                        <CustomTextField name="account_name" label={t('Account name')} placeholder={t('e.g. WaziPOS Limited')} />
                        <CustomTextField name="account_number" label={t('Account number')} placeholder="e.g. 0123456789" keyboardType="default" />
                    </FormSection>
                </AdminFormSheet>
            )}
        </Formik>
    );
}
