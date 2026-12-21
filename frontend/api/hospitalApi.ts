// api/hospitalApi.ts
//
// Hospital backend (hospitals app) for the mobile-first Hospital screens:
//   /hospitals/staff      outpatient: patients, visits, vitals, consultations, lab /
//                         radiology / physiotherapy orders, prescriptions, pharmacy
//                         orders, service catalogues, departments
//   /hospitals/inpatient  wards: admissions and their charts and notes
//   /hospitals/open       visitor tickets
//   /authentication/dependants   registering a patient (a dependant of an account holder)
//   /logistics/admin      pharmacy sub-stores (prescriptions are filled from one)
// Lists are DRF pages: { count, next, previous, results }.

import { ApiResponse } from 'apisauce';
import { Platform } from 'react-native';

import type { PrescriptionPage } from '@/components/common/scanner/PrescriptionCamera';

import client from './client';

const post = (path: string, action: string, data: Record<string, any> = {}, page?: number): Promise<ApiResponse<any>> =>
    client.post(page && page > 1 ? `${path}?page=${page}` : path, { action, ...data });

const staff = (action: string, data: Record<string, any> = {}, page?: number) => post('/hospitals/staff', action, data, page);
const ward = (action: string, data: Record<string, any> = {}, page?: number) => post('/hospitals/inpatient', action, data, page);
const open = (action: string, data: Record<string, any> = {}, page?: number) => post('/hospitals/open', action, data, page);

export const isOk = (res: any) => !!res?.ok && (res?.data?.response_code === undefined || String(res.data.response_code) === '0');
export const errorOf = (res: any, fallback: string) => {
    const d = res?.data;
    const e = d?.errors;
    if (Array.isArray(e) && e.length) return e.filter(Boolean).join(' ');
    if (Array.isArray(d) && d.length) return String(d[0]);
    return d?.response_message || d?.detail || res?.problem || fallback;
};
/** Results of a DRF page, or []. */
export const rows = <T = any>(res: any): T[] => (Array.isArray(res?.data?.results) ? res.data.results : Array.isArray(res?.data) ? res.data : []);

/* ------------------------------------------------------------------ types */

export type DepartmentType = 'CLINIC' | 'LABORATORY' | 'NUTRITION' | 'PHYSIOTHERAPY' | 'PHARMACY' | 'RADIOLOGY' | 'OUTPATIENT' | 'OTHER' | 'WARD';

export interface Department {
    id: string;
    title: string;
    department_type: DepartmentType | '' | null;
    description?: string | null;
}

export interface Patient {
    id: string;
    user: string;
    first_name: string;
    middle_name?: string | null;
    last_name: string;
    title?: string;
    gender: 'FEMALE' | 'MALE' | 'OTHER' | string;
    date_of_birth: string | null;
    age?: number | string | null;
    marital_status?: string | null;
    relationship?: string | null;
    identifier_type?: string | null;
    identifier_number?: string | null;
    user_title?: string | null;
    user_phone?: string | null;
}

export interface Visit {
    id: string;
    dependant: string;
    dependant_title: string;
    dependant_age: number | null;
    dependant_gender: string | null;
    dependant_phone: string | null;
    checkin_time: string;
    checkout_time: string | null;
    is_active: boolean;
    departmental_visits: { id: string; department: string; department_title: string | null; is_active: boolean }[];
}

export interface DepartmentalVisit {
    id: string;
    department: string;
    department_title: string;
    dependant: string;
    dependant_title: string;
    dependant_age: number | string | null;
    dependant_gender: string | null;
    running_number: number | null;
    checkin_time: string;
    checkout_time: string | null;
    key?: string;
}

export interface Vitals {
    id: string;
    temparature: string;
    pulse: number | null;
    respiration: number | null;
    systolic: number | null;
    diastolic: number | null;
    oxygen_saturation: number | null;
    weight: number | null;
    height: number | null;
    created: string;
}

export interface Consultation {
    id: string;
    dependant_name: string;
    department_name: string;
    doctor_name: string;
    current_complaint: string;
    complaint_duration_length: number | string;
    complaint_duration_unit: string;
    location: string;
    onset: string;
    course: string;
    aggravating_factors: string | null;
    previous_treatment: string | null;
    medication_allergies: string | null;
    food_allergies: string | null;
    environmental_allergies: string | null;
    current_diagnosis: string;
    created: string;
}

export type OrderKind = 'LABORATORY' | 'RADIOLOGY' | 'PHYSIOTHERAPY';

export interface OrderLine {
    id: string;
    examination?: string;
    procedure?: string;
    examination_name?: string;
    procedure_name?: string;
    examination_charge?: string | number;
    procedure_charge?: string | number;
    report?: string | null;
    processed_by?: string | null;
    reported_by?: string | null;
}

export interface ServiceOrder {
    id: string;
    admission: string | null;
    dependant_name: string;
    origin_department: string;
    origin_department_title: string;
    destination_department: string;
    destination_department_title: string;
    order_total_price: string | number | null;
    status: string;
    is_paid: boolean;
    is_closed: boolean;
    reference_number: string | null;
    examinations?: OrderLine[];
    procedures?: OrderLine[];
    created: string;
}

export interface EntityService {
    id: string;
    department: string | null;
    department_title: string | null;
    charge: string | number;
    laboratory_service?: string;
    laboratory_service_title?: string;
    radiology_service?: string;
    radiology_service_title?: string;
    physiotherapy_service?: string;
    physiotherapy_service_title?: string;
}

export interface PrescriptionItem {
    id: string;
    title: string;
    product_title: string | null;
    route_title: string | null;
    frequency_title: string | null;
    dose: string | number;
    days: number;
    required_unit_quantity: number | null;
    issued_unit_quantity: number | null;
    balance_unit_quantity: number | null;
    administrations?: any[];
    administration_progresss?: any;
    preparation?: string | null;
    product?: string | null;
    route?: string | null;
    frequency?: string | null;
    instruction?: string | null;
    /** MANUAL, or AI when drafted from a scanned paper prescription. */
    source?: 'MANUAL' | 'AI';
    is_verified?: boolean;
    verified_by_name?: string | null;
    ai_written?: string;
    ai_confidence?: string;
    ai_note?: string;
}

export interface Prescription {
    id: string;
    dependant?: string;
    dependant_name: string;
    dependant_age: number | string | null;
    dependant_gender: string | null;
    admission: string | null;
    nature: string | null;
    status: string;
    prescriber_name: string | null;
    entity_sub_store: string | null;
    entity_sub_store_name: string | null;
    items: PrescriptionItem[];
    prescription_orders: any[];
    is_closed: boolean;
    created: string;
    /** Scanned paper prescription: '' (never), PENDING, PROCESSING, COMPLETED, NEEDS_HUMAN, FAILED. */
    ai_status?: string;
    ai_error?: string;
    ai_notes?: string;
    ai_reading?: boolean;
    /** The signed-in user is a pharmacist / pharmaceutical technologist here. */
    can_verify?: boolean;
    images?: string[];
    unverified_count?: number;
}

export interface PrescriptionOrder {
    id: string;
    dependant_name: string;
    order_total_price: string | number | null;
    is_paid: boolean;
    reference_number: string | null;
    status: string;
    items: any[];
    created: string;
}

export interface Admission {
    id: string;
    dependant: string;
    dependant_name: string;
    dependant_gender: string | null;
    dependant_age: number | string | null;
    origin_department: string;
    origin_department_title: string;
    destination_department: string;
    destination_department_title: string;
    bed_number: string | null;
    inpatient_number: string | null;
    diagnosis: string | null;
    admission_type: 'TRAUMA' | 'MATERNITY' | 'OTHER';
    admission_date: string;
    discharge_date: string | null;
    discharge_time: string | null;
    admission_nursing_cadex: any;
    comprehension_first_cadex: any;
    discharge_summary: any;
    theatre_operation_notes: any;
    blood_pressure_chart: any;
    continous_sheet: any;
}

export interface VisitorTicket {
    id: string;
    visitor_names: string;
    visitor_phone: string;
    identifier_type: string | null;
    identifier_number: string | null;
    status: string;
    arrival_time: string;
    departure_time: string | null;
    country_title: string | null;
}

/* ------------------------------------------------------------------ calls */

const ORDER_ACTIONS: Record<OrderKind, { create: string; update: string; list: string; patient: string; admission: string; addLine: string; removeLine: string; key: 'laboratory_order' | 'radiology_order' | 'physiotherapy_order'; lineKey: 'examination' | 'procedure'; lineIdKey: string; services: string; search: string; createService: string; updateService: string; serviceKey: string; entityServiceKey: string; responseKey: string; serviceResponseKey: string }> = {
    LABORATORY: {
        create: 'CreateLaboratoryOrder', update: 'UpdateLaboratoryOrder', list: 'GetLaboratoryOrders', patient: 'GetDependantLaboratoryOrders', admission: 'GetAdmissionLaboratoryOrders',
        addLine: 'CreateLaboratoryExamination', removeLine: 'DeleteLaboratoryExamination', key: 'laboratory_order', lineKey: 'examination', lineIdKey: 'laboratory_examination',
        services: 'GetEntityLaboratoryServices', search: 'SearchLaboratoryServices', createService: 'CreateEntityLaboratoryService', updateService: 'UpdateEntityLaboratoryService',
        serviceKey: 'laboratory_service', entityServiceKey: 'entity_laboratory_service', responseKey: 'laboratory_order', serviceResponseKey: 'entity_laboratory_service',
    },
    RADIOLOGY: {
        create: 'CreateRadiologyOrder', update: 'UpdateRadiologyOrder', list: 'GetRadiologyOrders', patient: 'GetDependantRadiologyOrders', admission: 'GetAdmissionRadiologyOrders',
        addLine: 'CreateRadiologyExamination', removeLine: 'DeleteRadiologyExamination', key: 'radiology_order', lineKey: 'examination', lineIdKey: 'radiology_examination',
        services: 'GetEntityRadiologyServices', search: 'SearchRadiologyServices', createService: 'CreateEntityRadiologyService', updateService: 'UpdateEntityRadiologyService',
        serviceKey: 'radiology_service', entityServiceKey: 'entity_radiology_service', responseKey: 'radiology_order', serviceResponseKey: 'entity_radiology_service',
    },
    PHYSIOTHERAPY: {
        create: 'CreatePhysiotherapyOrder', update: 'UpdatePhysiotherapyOrder', list: 'GetPhysiotherapyOrders', patient: 'GetDependantPhysiotherapyOrders', admission: 'GetAdmissionPhysiotherapyOrders',
        addLine: 'CreatePhysiotherapyProcedure', removeLine: 'DeletePhysiotherapyProcedure', key: 'physiotherapy_order', lineKey: 'procedure', lineIdKey: 'physiotherapy_procedure',
        services: 'GetEntityPhysiotherapyServices', search: 'SearchPhysiotherapyServices', createService: 'CreateEntityPhysiotherapyService', updateService: 'UpdateEntityPhysiotherapyService',
        serviceKey: 'physiotherapy_service', entityServiceKey: 'entity_physiotherapy_service', responseKey: 'physiotherapy_order', serviceResponseKey: 'entity_physiotherapy_service',
    },
};

export const ORDER_META: Record<OrderKind, { label: string; icon: string; color: string; dept: DepartmentType; line: string }> = {
    LABORATORY: { label: 'Laboratory', icon: 'flask-outline', color: '#8b5cf6', dept: 'LABORATORY', line: 'test' },
    RADIOLOGY: { label: 'Radiology', icon: 'scan-outline', color: '#0ea5e9', dept: 'RADIOLOGY', line: 'scan' },
    PHYSIOTHERAPY: { label: 'Physiotherapy', icon: 'body-outline', color: '#10b981', dept: 'PHYSIOTHERAPY', line: 'procedure' },
};

const orders = (kind: OrderKind) => {
    const a = ORDER_ACTIONS[kind];
    return {
        responseKey: a.responseKey,
        list: (page?: number) => staff(a.list, {}, page),
        forPatient: (dependant: string) => staff(a.patient, { dependant }),
        forAdmission: (admission: string) => staff(a.admission, { admission }),
        create: (input: { dependant: string; origin_department: string; destination_department: string; referral_comment?: string; admission?: string }) => staff(a.create, input),
        addLine: (order: string, service: string) => staff(a.addLine, { [a.key]: order, [a.lineKey]: service }),
        removeLine: (line: string) => staff(a.removeLine, { [a.lineIdKey]: line }),
        update: (order: string, changes: { report?: string; processed_by?: string; reported_by?: string; is_closed?: boolean }) => staff(a.update, { [a.key]: order, ...changes }),
        services: (department?: string) => staff(a.services, department ? { department } : {}),
        searchMaster: (q: string) => staff(a.search, { searchQuery: q }),
        addService: (service: string, department: string, charge: string | number) => staff(a.createService, { [a.serviceKey]: service, department, charge }),
        updateService: (entityService: string, charge: string | number) => staff(a.updateService, { [a.entityServiceKey]: entityService, charge }),
        serviceResponseKey: a.serviceResponseKey,
        lineLabel: a.lineKey,
    };
};

const hospitalApi = {
    // patients
    searchPatients: (q: string) => staff('SearchDependantByNationalIdOrPhone', { search_param: q }),
    /** details: user_id (account holder), first_name, middle_name, last_name, gender, date_of_birth, marital_status, relationship, county, identifier_type?, identifier_number? */
    registerPatient: (details: Record<string, any>) => client.post('/authentication/dependants', { action: 'CreateUserDependant', dependant_details: { middle_name: '', ...details } }),
    searchAccountHolders: (q: string) => client.post('/authentication/users', { action: 'SearchUsers', searchQuery: q }),
    departments: () => staff('GetEntityDepartments'),
    // reception / queue
    visitorsToday: (page?: number) => staff('GetAllVisitors', {}, page),
    vitalsQueue: (page?: number) => staff('GetVitalsQueue', {}, page),
    checkIn: (dependant: string) => staff('CreateVisit', { dependant }),
    sendToDepartment: (dependant: string, department: string) => staff('CreateDepartmentalVisit', { dependant, department }),
    departmentalVisits: (page?: number) => staff('GetAllDepartmentalVisits', {}, page),
    // clinical
    vitals: (dependant: string) => staff('GetDependantVitals', { dependant }),
    recordVitals: (input: Record<string, any>) => staff('CreateVitals', input),
    consultations: (dependant: string) => staff('GetDependantConsultations', { dependant }),
    createConsultation: (input: Record<string, any>) => staff('CreateConsultation', input),
    orders,
    // prescriptions / pharmacy
    prescriptions: (dependant: string) => staff('GetDependantHospitalPrescriptions', { dependant }),
    allPrescriptions: (page?: number) => staff('GetAllHospitalPrescriptions', {}, page),
    prescriptionQueue: (page?: number) => staff('GetQueuingHospitalPrescriptions', {}, page),
    createPrescription: (input: { dependant: string; origin_department: string; entity_sub_store: string; nature?: string; admission?: string }) => staff('CreateHospitalPrescription', input),
    addPrescriptionItem: (input: { hospital_prescription: string; preparation: string; route: string; frequency: string; dose: string | number; days: string | number; product?: string }) => staff('CreateHospitalPrescriptionItem', input),
    /** Photograph a paper prescription into an open prescription; the AI drafts its drugs. */
    scanPrescription: (prescription: string, pages: PrescriptionPage[]) => {
        const form = new FormData();
        form.append('action', 'ScanHospitalPrescription');
        form.append('hospital_prescription', prescription);
        pages.forEach((p, i) => {
            if (Platform.OS === 'web') {
                if ((p as any).file) form.append('images', (p as any).file);
            } else form.append('images', { uri: p.uri, name: p.fileName || `prescription_${i + 1}.jpg`, type: p.mimeType || 'image/jpeg' } as any);
        });
        return client.post('/hospitals/staff', form, { headers: { 'Content-Type': 'multipart/form-data' } });
    },
    verifyPrescriptionItem: (item: string) => staff('VerifyHospitalPrescriptionItem', { hospital_prescription_item: item }),
    verifyPrescription: (prescription: string) => staff('VerifyHospitalPrescription', { hospital_prescription: prescription }),
    updatePrescriptionItem: (input: { hospital_prescription_item: string; preparation?: string; route?: string; frequency?: string; dose?: string; days?: string; instruction?: string }) =>
        staff('UpdateHospitalPrescriptionItem', input),
    removePrescriptionItem: (item: string) => staff('DeleteHospitalPrescriptionItem', { hospital_prescription_item: item }),
    closePrescription: (prescription: string, by: string) => staff('UpdateHospitalPrescription', { hospital_prescription: prescription, reported_by: by, is_closed: true }),
    openPharmacyOrder: (prescription: string, subStore: string) => staff('GetOrCreatePrescriptionOrder', { hospital_prescription: prescription, entity_sub_store: subStore }),
    closePharmacyOrder: (order: string, paymentMethod: string, mobileNumber?: string) => staff('ClosePrescriptionOrder', { prescription_order: order, payment_method: paymentMethod, ...(mobileNumber ? { mobile_money_number: mobileNumber } : {}) }),
    pharmacyOrderPayments: (page?: number) => staff('GetPrescriptionOrderPayments', {}, page),
    admissionMedication: (admission: string) => staff('GetAdmissionPrescriptionItems', { admission }),
    recordAdministration: (administration: string, given: boolean, comment?: string) =>
        staff('UpdateHospitalPrescriptionItemAdministration', { hospital_prescription_item_administration: administration, is_administered: given, comment }),
    subStores: () => client.post('/logistics/admin', { action: 'GetEntitySubStores' }),
    paymentMethods: () => client.post('/payments/methods/filter', { action: 'GetAllowedPaymentMethods' }),
    preparations: () => client.post('/drugs/preparations', { action: 'GetPreparations' }),
    frequencies: () => client.post('/drugs/frequencies', { action: 'GetFrequencies' }),
    routes: () => client.post('/drugs/routes', { action: 'GetRoutes' }),
    // wards
    admissions: (page?: number) => ward('GetAdmissions', {}, page),
    patientAdmission: (dependant: string) => ward('GetDependantAdmission', { dependant }),
    admit: (input: Record<string, any>) => ward('CreateAdmission', input),
    updateAdmission: (admission: string, changes: Record<string, any>) => ward('UpdateAdmission', { admission, ...changes }),
    ward,
    // visitors
    visitorTickets: (page?: number) => open('GetAllVisitorTickets', {}, page),
    createVisitorTicket: (input: Record<string, any>) => open('CreateVisitorTicket', input),
    checkOutVisitor: (ticket: string) => open('UpdateVisitorTicket', { visitor_ticket: ticket, departure_time: new Date().toISOString() }),
};

export default hospitalApi;
