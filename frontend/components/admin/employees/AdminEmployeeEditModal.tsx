// components/admin/employees/AdminEmployeeEditModal.tsx
//
// Register / edit an employee: link a user account, then set designation,
// department, roles and employment dates.

import usersApi, { SearchUserResult } from '@/api/usersApi';
import { AdminAvatarTile, AdminFormSheet, ChoiceChips, FormRow, FormSection } from '@/components/admin/kit';
import CustomAutocompletePicker from '@/components/common/CustomAutocompletePicker';
import CustomMultiselectAutocompletePicker from '@/components/common/CustomMultiselectAutocompletePicker';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import LiveSearchAutocompletePicker from '@/components/common/LiveSearchAutocompletePicker';
import { useListTokens } from '@/components/common/listScreen/tokens';
import { useAuth } from '@/context/AuthContext';
import { useDepartmentsSync } from '@/context/DepartmentsSyncContext';
import { useDesignationsSync } from '@/context/DesignationsSyncContext';
import { useRolesSync } from '@/context/RolesSyncContext';
import useApi from '@/hooks/useApi';
import { Formik } from 'formik';
import { useCallback, useEffect, useMemo } from 'react';
import { Text, View } from 'react-native';
import * as Yup from 'yup';
import { t } from '@/utils/i18n';

interface Props {
    visible: boolean;
    onClose: () => void;
    isDarkMode?: boolean;
    theme?: any;
    isSubmittingRemote: boolean;
    onSubmitTrigger: (values: any, formikHelpers: any) => Promise<void>;
    initialData?: any;
}

const schema = Yup.object({
    user_id: Yup.string().required('Pick the user account'),
    designation: Yup.string().required('Pick a designation'),
    department: Yup.string().nullable(),
    advert: Yup.string().nullable(),
    hire_date: Yup.string().required('Pick the hire date'),
    terminal_date: Yup.string().nullable(),
    roles: Yup.array().of(Yup.string()).min(1, 'Pick at least one role').required('Pick at least one role'),
    // New employees: where their commission / pay goes (a USER payout account).
    payout_number: Yup.string().nullable(),
    payout_business: Yup.string().when('payout_type', { is: 'PAYBILL', then: (s) => s.required(t("Enter the paybill number")) }),
});

/** Payout account details for CreateEmployee, or undefined when left blank (the server then needs an existing one). */
export function employeePayoutDetails(values: any): Record<string, any> | undefined {
    const number = String(values.payout_number || '').trim();
    if (!number) return undefined;
    return {
        account_type: values.payout_type || 'MOBILE',
        account_name: String(values.payout_name || '').trim(),
        account_number: number,
        ...(values.payout_type === 'PAYBILL' ? { business_number: String(values.payout_business || '').trim() } : {}),
        is_active: 'true',
    };
}

function userName(f: any): string {
    return f?.title || [f?.first_name, f?.last_name].filter(Boolean).join(' ') || '';
}

export default function AdminEmployeeEditModal({ visible, onClose, isSubmittingRemote, onSubmitTrigger, initialData }: Props) {
    const { theme, isDarkMode } = useAuth();
    const isEdit = !!initialData;
    const searchUsersApi = useApi(usersApi.searchUsers);

    const { rolesList, forceRolesRefresh, isRolesSyncing } = useRolesSync();
    const { designationsList, forceDesignationsRefresh, isDesignationsSyncing } = useDesignationsSync();
    const { departmentsList, forceDepartmentsRefresh, isDepartmentsSyncing } = useDepartmentsSync();

    useEffect(() => {
        if (!visible) return;
        if (rolesList.length === 0) void forceRolesRefresh();
        if (designationsList.length === 0) void forceDesignationsRefresh();
        if (departmentsList.length === 0) void forceDepartmentsRefresh();
    }, [visible, rolesList.length, designationsList.length, departmentsList.length, forceRolesRefresh, forceDesignationsRefresh, forceDepartmentsRefresh]);

    const handleUserSearch = useCallback(
        (query: string) => {
            if (query.trim().length > 0) searchUsersApi.request(query);
        },
        [searchUsersApi]
    );

    const users = Array.isArray(searchUsersApi.data) ? (searchUsersApi.data as SearchUserResult[]) : [];

    const userOptions = useMemo(
        () =>
            users.map((u) => {
                const f: any = u.fields ?? u;
                const name = userName(f) || t("Unknown user");
                const phone = f.phone || 'no phone';
                const identifier = f.identifier_number || f.identifier || f.id_number || '';
                return { id: u.pk || u.id, title: identifier ? `${name} · ${phone} (${identifier})` : `${name} · ${phone}` };
            }),
        // eslint-disable-next-line react-hooks/exhaustive-deps
        [searchUsersApi.data]
    );

    const roleOptions = useMemo(() => (rolesList || []).map((r) => ({ id: r.id, title: r.title })), [rolesList]);
    const designationOptions = useMemo(() => (designationsList || []).map((d) => ({ id: d.id, title: d.title })), [designationsList]);
    const departmentOptions = useMemo(() => (departmentsList || []).map((d) => ({ id: d.id, title: d.title })), [departmentsList]);

    const initialRoleIds = Array.isArray(initialData?.roles) ? initialData.roles.map((r: any) => r.id) : [];
    const pickedUserTitle = initialData?.user_title || userOptions.find((o) => o.id === initialData?.user_id)?.title || '';

    return (
        <Formik
            key={`${visible}-${initialData?.id ?? 'new'}`}
            enableReinitialize
            initialValues={{
                user_id: initialData?.user_id || '',
                designation: initialData?.designation || '',
                department: initialData?.department || '',
                advert: initialData?.advert || '',
                hire_date: initialData?.hire_date || '',
                terminal_date: initialData?.terminal_date || '',
                roles: initialRoleIds,
                payout_type: 'MOBILE',
                payout_name: '',
                payout_number: '',
                payout_business: '',
            }}
            validationSchema={schema}
            onSubmit={(values, helpers) => onSubmitTrigger(values, helpers)}
        >
            {(form) => {
                const selected: any = users.find((u) => (u.pk || u.id) === form.values.user_id);
                const f = selected?.fields ?? selected;
                const confirmName = userName(f) || (form.values.user_id ? pickedUserTitle : '');
                const confirmContact = [f?.phone, f?.email].filter(Boolean).join(' · ');

                return (
                    <AdminFormSheet
                        visible={visible}
                        onClose={onClose}
                        title={isEdit ? t('Edit employee') : t('New employee')}
                        subtitle={isEdit ? initialData?.title || initialData?.user_title : t('Link a user to your entity')}
                        icon="people-outline"
                        submitLabel={isEdit ? t('Save changes') : t('Add employee')}
                        submitting={form.isSubmitting || isSubmittingRemote}
                        onSubmit={() => form.handleSubmit()}
                    >
                        <FormSection title={t('Person')} hint={t('Search by phone, ID number or name.')} zIndex={60}>
                            <LiveSearchAutocompletePicker
                                name="user_id"
                                label={t('User account')}
                                options={userOptions}
                                theme={theme}
                                isDarkMode={isDarkMode}
                                loading={searchUsersApi.loading}
                                placeholder={t('Type phone, ID or name…')}
                                loadingPlaceholder={t('Searching users…')}
                                noMatchText={t('No users found.')}
                                emptyText={t('Start typing to search users.')}
                                onSearch={handleUserSearch}
                                initialTitle={pickedUserTitle}
                            />
                            {confirmName ? <PickedUser name={confirmName} contact={confirmContact} /> : null}
                        </FormSection>

                        <FormSection title={t('Position')} zIndex={50}>
                            <FormRow zIndex={50}>
                                <CustomAutocompletePicker
                                    name="designation"
                                    label={t('Designation')}
                                    options={designationOptions}
                                    theme={theme}
                                    isDarkMode={isDarkMode}
                                    placeholder={t('Select designation…')}
                                    loadingPlaceholder={t('Loading designations…')}
                                    loading={isDesignationsSyncing && designationOptions.length === 0}
                                    initialTitle={initialData?.designation_title}
                                />
                                <CustomAutocompletePicker
                                    name="department"
                                    label={t('Department (optional)')}
                                    options={departmentOptions}
                                    theme={theme}
                                    isDarkMode={isDarkMode}
                                    placeholder={t('Select department…')}
                                    loadingPlaceholder={t('Loading departments…')}
                                    loading={isDepartmentsSyncing && departmentOptions.length === 0}
                                    initialTitle={initialData?.department_title}
                                />
                            </FormRow>
                            <CustomMultiselectAutocompletePicker
                                name="roles"
                                label={t('Roles')}
                                options={roleOptions}
                                theme={theme}
                                isDarkMode={isDarkMode}
                                loading={isRolesSyncing && roleOptions.length === 0}
                                placeholder={t('Select roles…')}
                                loadingPlaceholder={t('Loading roles…')}
                                noMatchText={t('No roles match.')}
                            />
                        </FormSection>

                        <FormSection title={t('Employment')} zIndex={40}>
                            <FormRow zIndex={40}>
                                <DateField name="hire_date" label={t('Hire date')} placeholder={t('Select date')} required bare />
                                <DateField name="terminal_date" label={t('End date (optional)')} placeholder={t('Select date')} bare />
                            </FormRow>
                            <CustomTextField name="advert" label={t('Advert / source (optional)')} placeholder={t('e.g. Referral, job board…')} />
                        </FormSection>

                        {!isEdit ? <PayoutPrefill name={confirmName} phone={f?.phone} form={form} /> : null}
                        {!isEdit ? (
                            <FormSection
                                title={t('Payout account')}
                                hint={t('Where their sales commission and other pay go. Required unless they already have one; they can change it later in My payout accounts.')}
                            >
                                <ChoiceChips<'MOBILE' | 'TILL' | 'PAYBILL'>
                                    options={[
                                        { value: 'MOBILE', label: t('Mobile money') },
                                        { value: 'TILL', label: t('Till') },
                                        { value: 'PAYBILL', label: t('Paybill') },
                                    ]}
                                    value={form.values.payout_type as 'MOBILE' | 'TILL' | 'PAYBILL'}
                                    onChange={(v) => form.setFieldValue('payout_type', v)}
                                />
                                <FormRow>
                                    <CustomTextField
                                        name="payout_name"
                                        label={t('Account name')}
                                        placeholder={confirmName || t('Name on the account')}
                                    />
                                    <CustomTextField
                                        name="payout_number"
                                        label={form.values.payout_type === 'MOBILE' ? t('Mobile money number') : form.values.payout_type === 'TILL' ? t('Till number') : t('Account number')}
                                        placeholder={form.values.payout_type === 'MOBILE' ? (f?.phone || 'e.g. 0712345678') : ''}
                                        keyboardType="phone-pad"
                                    />
                                </FormRow>
                                {form.values.payout_type === 'PAYBILL' ? <CustomTextField name="payout_business" label={t('Paybill number')} keyboardType="number-pad" /> : null}
                            </FormSection>
                        ) : null}
                    </AdminFormSheet>
                );
            }}
        </Formik>
    );
}

/** Fill the payout account's name and mobile number from the picked person (still editable). */
function PayoutPrefill({ name, phone, form }: { name: string; phone?: string; form: any }) {
    useEffect(() => {
        if (name && !form.values.payout_name) form.setFieldValue('payout_name', name);
        if (phone && form.values.payout_type === 'MOBILE' && !form.values.payout_number) form.setFieldValue('payout_number', String(phone));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [name, phone]);
    return null;
}

function PickedUser({ name, contact }: { name: string; contact: string }) {
    const { theme, chipBg } = useListTokens();
    return (
        <View className="flex-row items-center gap-3 rounded-2xl p-3" style={{ backgroundColor: chipBg }}>
            <AdminAvatarTile title={name} size={40} />
            <View className="flex-1 min-w-0">
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5 }} numberOfLines={1}>
                    {name}
                </Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }} numberOfLines={1}>
                    {contact || t('No contact on file')}
                </Text>
            </View>
        </View>
    );
}
