// components/shopping/prescriptions/CreatePrescriptionModal.tsx
//
// A customer sends their prescription: scan its pages with the shared document camera
// (components/common/scanner/PrescriptionCamera, also used at pharmacy counters) or pick photos,
// optionally choose a pharmacy, and say who it is for. The AI drafts it in the background and a
// pharmacist checks and approves it before any quotation (backend retailers/utils/rx_ai.py).

import { C } from '@/utils/looks';
import retailerPrescriptionsApi, {
    CreateRetailPrescriptionPayload,
    PrescriptionGender,
    PrescriptionNature,
    PrescriptionRelationship,
} from '@/api/retailerPrescriptionsApi';
import ApiErrorModal, { FlatFieldError } from '@/components/common/ApiErrorModal';
import CustomTextField from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { EntityAutocomplete } from '@/components/common/EntityAutocomplete';
import { SelectDropdown } from '@/components/common/SelectDropdown';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import { PrescriptionCamera, type PrescriptionPage } from '@/components/common/scanner/PrescriptionCamera';
import LocationNotice from '@/components/common/LocationNotice';
import { getDeviceLocation, type LocationResult } from '@/utils/deviceLocation';
import { Formik, FormikHelpers } from 'formik';
import React, { useCallback, useEffect, useState } from 'react';
import {
    ActivityIndicator,
    Alert,
    Image,
    KeyboardAvoidingView,
    Modal,
    Platform,
    Pressable,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native';
import * as Yup from 'yup';
import { t } from '@/utils/i18n';

const GENDER_OPTIONS = ['FEMALE', 'MALE', 'OTHER'] as const;
const RELATIONSHIP_OPTIONS = ['SELF', 'CHILD', 'SPOUSE', 'PARENT', 'SIBLING', 'OTHER'] as const;
const NATURE_OPTIONS = ['ACUTE', 'REPEAT'] as const;

const mapOptions = (arr: readonly string[]) =>
    arr.map((v) => ({ value: v, label: v.charAt(0) + v.slice(1).toLowerCase() }));

interface FormValues {
    entity: string;
    entity_title: string;
    patientName: string;
    gender: PrescriptionGender;
    dob: string;
    relationship: PrescriptionRelationship;
    nature: PrescriptionNature;
    images: PrescriptionPage[];
}

const INITIAL_VALUES: FormValues = {
    entity: '',
    entity_title: '',
    patientName: '',
    gender: 'FEMALE',
    dob: '',
    relationship: 'SELF',
    nature: 'ACUTE',
    images: [],
};

const VALIDATION_SCHEMA = Yup.object().shape({
    entity: Yup.string(), // optional: without a pharmacy, WaziPOS digitizes it and the owner then sends it to one pharmacy
    patientName: Yup.string().trim().required('Patient name is required'),
    dob: Yup.string().required('Date of birth is required'),
    images: Yup.array().min(1, 'Scan or choose at least one photo of the prescription'),
});

interface Props {
    visible: boolean;
    onClose: () => void;
    onSuccess: (id: string) => void;
}

export function CreatePrescriptionModal({ visible, onClose, onSuccess }: Props) {
    const { theme } = useAuth();

    const [isErrorModalVisible, setIsErrorModalVisible] = useState(false);
    const [apiErrorMessage, setApiErrorMessage] = useState<string | null>(null);
    const [apiErrors, setApiErrors] = useState<FlatFieldError[]>([]);

    const [nearbyEntities, setNearbyEntities] = useState<any[]>([]);
    const [cameraOpen, setCameraOpen] = useState(false);
    const [loadingEntities, setLoadingEntities] = useState(false);

    // The uploader's location is required: the pharmacy prices delivery
    // (intracity shipping) from it. No location → no upload.
    const [coords, setCoords] = useState<{ latitude: number; longitude: number } | null>(null);
    const [locationProblem, setLocationProblem] = useState<Extract<LocationResult, { ok: false }> | null>(null);

    /** Ask for permission, make sure location services are on, and read the position. */
    const captureLocation = useCallback(async () => {
        setLocationProblem(null);
        // Web, desktops and phones without GPS are told to use a phone with
        // location on; a phone with location off or not yet allowed is asked.
        const result = await getDeviceLocation({ purpose: 'upload a prescription', accuracy: 'balanced' });
        if (!result.ok) {
            setCoords(null);
            setLocationProblem(result);
            return null;
        }
        const next = { latitude: result.coords.latitude, longitude: result.coords.longitude };
        setCoords(next);
        return next;
    }, []);

    const fetchNearbyEntities = useCallback(async () => {
        setLoadingEntities(true);
        try {
            const here = await captureLocation();
            if (!here) return;
            const { latitude, longitude } = here;

            const res = await retailerPrescriptionsApi.getAdjacentPharmaciesAction({
                action: "GetAdjacentPharmacies",
                latitude,
                longitude
            });

            if (res.ok && res.data?.response_code === 0) {
                setNearbyEntities(res.data.pharmacies || []);
            } else {
                Alert.alert(t('Error'), t('Could not retrieve nearby pharmacies.'));
            }

        } catch (error) {
            console.error("Location error:", error);
            Alert.alert(t('Error'), t('Could not retrieve current location.'));
        } finally {
            setLoadingEntities(false);
        }
    }, [captureLocation]);

    useEffect(() => {
        if (visible) {
            fetchNearbyEntities();
        }
    }, [visible, fetchNearbyEntities]);

    const handleSubmit = async (
        values: FormValues,
        { setSubmitting, resetForm }: FormikHelpers<FormValues>
    ) => {
        if (!values.images.length) return;

        // Refresh the position at upload time; refuse to upload without one.
        const here = (await captureLocation()) ?? coords;
        if (!here) {
            setSubmitting(false);
            return;
        }

        const payload: CreateRetailPrescriptionPayload = {
            entity: values.entity,
            origin_latitude: here.latitude,
            origin_longitude: here.longitude,
            images: values.images,
            patient_name: values.patientName.trim(),
            patient_gender: values.gender,
            patient_date_of_birth: values.dob.trim(),
            relationship: values.relationship,
            nature: values.nature,
        };

        try {
            const res = await retailerPrescriptionsApi.createRetailPrescriptionAction(payload);

            if (!res.ok) {
                throw new Error(res.data?.response_message || t('Network request failed'));
            }

            if (res.data?.response_code === 0 && res.data.prescription) {
                resetForm();
                onSuccess(res.data.prescription.id);
            } else {
                const backendErrors = res.data?.errors || [];
                const formattedErrors: FlatFieldError[] = backendErrors.map(err => {
                    const parts = err.split(":");
                    if (parts.length > 1) {
                        return { field: parts[0].trim(), message: parts.slice(1).join(":").trim() };
                    }
                    return { field: "", message: err };
                });

                setApiErrorMessage(res.data?.response_message || t("Failed to create prescription."));
                setApiErrors(formattedErrors);
                setIsErrorModalVisible(true);
            }
        } catch (e: any) {
            setApiErrorMessage(e?.message || "An unexpected error occurred.");
            setApiErrors([]);
            setIsErrorModalVisible(true);
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <>
            <Modal visible={visible} animationType="fade" transparent onRequestClose={onClose}>
                <KeyboardAvoidingView
                    style={styles.backdrop}
                    behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                    keyboardVerticalOffset={Platform.OS === 'ios' ? 40 : 0}
                >
                    <Pressable style={StyleSheet.absoluteFill} onPress={onClose} />

                    <View className="w-full max-w-[600px] max-h-[90%] rounded-2xl border overflow-hidden" style={{ backgroundColor: theme.panel, borderColor: theme.border }}>
                        {/* Header */}
                        <View className="flex-row items-center justify-between gap-3 p-4 border-b" style={{ borderBottomColor: theme.border }}>
                            <View className="flex-1">
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: theme.fontSize.lg }}>{t('New Prescription')}</Text>
                                <Text className="mt-0.5" style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: theme.fontSize.xs }}>{t('Scan it and a Pharmacist or Pharmaceutical Technologist will check what the AI reads.')}</Text>
                            </View>
                            <Pressable onPress={onClose} hitSlop={10} className="p-1.5">
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: theme.fontSize.base }}>✕</Text>
                            </Pressable>
                        </View>

                        <Formik
                            initialValues={INITIAL_VALUES}
                            validationSchema={VALIDATION_SCHEMA}
                            onSubmit={handleSubmit}
                            validateOnMount={true} // <--- FIX: Force validation on mount
                        >
                            {(formik) => (
                                <>
                                    {/* Body */}
                                    <ScrollView contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">

                                        {/* Prescription pages: the shared document camera */}
                                        <View className="mb-4">
                                            <Text className="uppercase tracking-widest mb-1.5" style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12 }}>
                                                {t('Prescription *')}{formik.values.images.length ? t(' · {count} page{value}', { count: formik.values.images.length, value: formik.values.images.length === 1 ? '' : 's' }) : ''}
                                            </Text>
                                            {formik.values.images.length ? (
                                                <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10 }}>
                                                    {formik.values.images.map((p, i) => (
                                                        <Pressable key={`${p.uri.slice(-24)}${i}`} onPress={() => setCameraOpen(true)}>
                                                            <Image source={{ uri: p.uri }} style={{ width: 90, height: 120, borderRadius: 12, borderWidth: 1, borderColor: theme.border }} />
                                                        </Pressable>
                                                    ))}
                                                    <Pressable
                                                        onPress={() => setCameraOpen(true)}
                                                        className="items-center justify-center border-2 border-dashed rounded-xl"
                                                        style={{ width: 90, height: 120, borderColor: theme.primary, backgroundColor: theme.primarySoft }}
                                                    >
                                                        <Ionicons name="camera-outline" size={24} color={theme.primary} />
                                                        <Text className="text-[10px] uppercase mt-1" style={{ color: theme.primary, fontFamily: theme.font.bold }}>{t('Rescan')}</Text>
                                                    </Pressable>
                                                </ScrollView>
                                            ) : (
                                                <Pressable
                                                    onPress={() => setCameraOpen(true)}
                                                    className="rounded-2xl items-center justify-center border-2 border-dashed"
                                                    style={{ height: 150, borderColor: theme.primary, backgroundColor: theme.primarySoft, gap: 6 }}
                                                >
                                                    <Ionicons name="scan-outline" size={34} color={theme.primary} />
                                                    <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 15 }}>{t('Tap to scan')}</Text>
                                                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12.5 }}>{t('Camera, gallery or files · up to 5 pages')}</Text>
                                                </Pressable>
                                            )}
                                            {formik.touched.images && formik.errors.images ? (
                                                <Text className="mt-1.5" style={{ color: theme.danger, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                                                    {String(formik.errors.images)}
                                                </Text>
                                            ) : null}
                                            <PrescriptionCamera
                                                visible={cameraOpen}
                                                pages={formik.values.images}
                                                title={t('Scan your prescription')}
                                                onClose={() => setCameraOpen(false)}
                                                onDone={(pages) => {
                                                    formik.setFieldValue('images', pages);
                                                    formik.setFieldTouched('images', true);
                                                    setCameraOpen(false);
                                                }}
                                            />
                                        </View>

                                        {/* Pharmacy Entity Selector */}
                                        <View className="mb-4" style={{ zIndex: 20 }}>
                                            <EntityAutocomplete
                                                name="entity"
                                                fieldMap={{ id: 'entity', title: 'entity_title' }}
                                                entities={nearbyEntities}
                                                entityTypes={['PharmaceuticalRetailer']}
                                                label={t('Pharmacy (optional)')}
                                                helperText={t('Skip this and we\'ll digitize it for you; you then choose one pharmacy to send it to.')}
                                                placeholder={t('Search nearby pharmacies...')}
                                                disabled={formik.isSubmitting}
                                                loading={loadingEntities}
                                            />
                                        </View>

                                        {/* Patient Name */}
                                        <View className="mb-4">
                                            <CustomTextField
                                                name="patientName"
                                                label={t('Patient Name *')}
                                                placeholder={t('e.g. Jane Doe')}
                                                editable={!formik.isSubmitting}
                                                style={{ minHeight: 44, paddingVertical: 12 }}
                                            />
                                        </View>

                                        {/* Date of Birth */}
                                        <View className="mb-4" style={{ zIndex: 10, position: 'relative' }}>
                                            <DateField
                                                name="dob"
                                                label={t('Date of Birth')}
                                                required
                                                disabled={formik.isSubmitting}
                                                placeholder={t('Select a date')}
                                            />
                                        </View>

                                        {/* Gender Dropdown */}
                                        <View className="mb-4">
                                            <SelectDropdown
                                                name="gender"
                                                label={t('Gender')}
                                                options={mapOptions(GENDER_OPTIONS)}
                                                placeholder={t('Select gender')}
                                                disabled={formik.isSubmitting}
                                            />
                                        </View>

                                        {/* Relationship Dropdown */}
                                        <View className="mb-4">
                                            <SelectDropdown
                                                name="relationship"
                                                label={t('Relationship to Patient')}
                                                options={mapOptions(RELATIONSHIP_OPTIONS)}
                                                placeholder={t('Select relationship')}
                                                disabled={formik.isSubmitting}
                                            />
                                        </View>

                                        {/* Nature Dropdown */}
                                        <View className="mb-4">
                                            <SelectDropdown
                                                name="nature"
                                                label={t('Prescription Nature')}
                                                options={mapOptions(NATURE_OPTIONS)}
                                                placeholder={t('Select nature')}
                                                disabled={formik.isSubmitting}
                                            />
                                        </View>
                                    </ScrollView>

                                    {/* Location: required to upload (prices delivery) */}
                                    {!coords && locationProblem ? (
                                        <View className="mx-4 mt-3">
                                            <LocationNotice compact failure={locationProblem} onRetry={() => void fetchNearbyEntities()} />
                                        </View>
                                    ) : (
                                        <View
                                            className="flex-row items-center gap-2 mx-4 mt-3 p-3 rounded-xl"
                                            style={{ backgroundColor: coords ? C.a(C.strong, 0.1) : C.a(C.danger, 0.08) }}
                                        >
                                            <Ionicons name={coords ? 'location' : 'location-outline'} size={16} color={coords ? C.strong : theme.danger} />
                                            <Text className="flex-1" style={{ color: coords ? C.strong : theme.danger, fontFamily: theme.font.medium, fontSize: 13 }}>
                                                {coords ? t('Your location is attached so the pharmacy can price delivery.') : t('Getting your location…')}
                                            </Text>
                                        </View>
                                    )}

                                    {/* Footer */}
                                    <View className="flex-row justify-end gap-2 p-4 border-t" style={{ borderTopColor: theme.border }}>
                                        <Pressable onPress={onClose} disabled={formik.isSubmitting} className="px-4 py-2.5 rounded-xl border" style={{ borderColor: theme.border, opacity: formik.isSubmitting ? 0.4 : 1 }}>
                                            <Text className="uppercase tracking-wide" style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 13 }}>{t('Cancel')}</Text>
                                        </Pressable>

                                        <Pressable
                                            onPress={() => formik.handleSubmit()}
                                            // FIX: Removed !formik.dirty from the disabled check
                                            disabled={!formik.isValid || formik.isSubmitting || !coords}
                                            className="px-4 py-2.5 rounded-xl flex-row items-center gap-2"
                                            style={{
                                                backgroundColor: theme.primary,
                                                opacity: (!formik.isValid || formik.isSubmitting || !coords) ? 0.5 : 1
                                            }}
                                        >
                                            {formik.isSubmitting ? (
                                                <ActivityIndicator size="small" color={theme.textInverse} />
                                            ) : (
                                                <Ionicons name="sparkles" size={16} color={theme.textInverse} />
                                            )}
                                            <Text className="uppercase tracking-wide" style={{ color: theme.textInverse, fontFamily: theme.font.bold, fontSize: 13 }}>
                                                {formik.isSubmitting ? t('Extracting…') : t('Create & Extract')}
                                            </Text>
                                        </Pressable>
                                    </View>
                                </>
                            )}
                        </Formik>
                    </View>
                </KeyboardAvoidingView>
            </Modal>

            <ApiErrorModal
                visible={isErrorModalVisible}
                message={apiErrorMessage}
                errors={apiErrors}
                onClose={() => setIsErrorModalVisible(false)}
            />
        </>
    );
}

const styles = StyleSheet.create({
    backdrop: {
        flex: 1,
        backgroundColor: 'rgba(15,23,42,0.55)',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
    },
});