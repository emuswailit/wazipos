// api/taxesApi.ts — tax: what kind of business it is, KRA PIN, VAT, tax invoices, returns.
// Backend: taxes/ (views.py, profiles.py, invoices.py, compliance.py), POST /taxes/ {action, ...}; core/tax.py.
//
// VAT is charged on a business's sales only once WaziPOS has checked its VAT registration (from its
// KRA PIN certificate). Every sale gets a tax invoice once paid; tax codes are KRA eTIMS's:
//   A exempt · B standard 16% · C zero-rated · D seller not VAT-registered · E reduced 8%.

import client from './client';
import multipartClient from './multipartClient';
import { appendToFormData, type PickedImage } from '@/components/common/imagePicker';

export type LegalForm =
    | 'INFORMAL' | 'SOLE_PROPRIETOR' | 'PARTNERSHIP' | 'LIMITED_COMPANY' | 'LLP'
    | 'COOPERATIVE' | 'NGO' | 'SOCIETY' | 'PUBLIC_BODY';
export type VatStatus = 'NOT_REGISTERED' | 'DECLARED' | 'VERIFIED' | 'REJECTED';
export type TaxCode = 'A' | 'B' | 'C' | 'D' | 'E';
export type SaleKind = 'customer' | 'retailer' | 'wholesaler' | 'manufacturer' | 'food' | 'bar' | 'stay' | 'salon' | 'wazipos';

export interface TaxProfile {
    entity: string;
    entity_title: string;
    entity_type: string;
    legal_form: LegalForm | '';
    legal_form_label: string;
    registration_number: string;
    kra_pin: string;
    has_kra_pin_certificate: boolean;
    has_registration_certificate: boolean;
    documents_checked_at: string | null;
    vat_status: VatStatus;
    vat_status_label: string;
    vat_registered_from: string | null;
    vat_declared_at: string | null;
    vat_checked_at: string | null;
    vat_check_note: string;
    /** VAT is charged on its sales right now. */
    charges_vat: boolean;
    status_line: string;
    etims_mode: 'NONE' | 'OSCU' | 'VSCU';
    etims_branch_id: string;
    etims_device_serial: string;
    etims_connected: boolean;
    turnover_notice: '' | 'TOT' | 'VAT';
    /** What is still missing, in words. */
    missing: string[];
    registration_hint: string;
    pin_hint: string;
    /** Signed links (expire after 30 minutes), for the business's admins and WaziPOS admins. */
    kra_pin_certificate_url?: string | null;
    registration_certificate_url?: string | null;
}

export interface LegalFormOption { value: LegalForm; label: string; registration_hint: string; pin_hint: string; individual: boolean }
export interface TaxOptions { legal_forms: LegalFormOption[]; tax_codes: { value: TaxCode; label: string }[] }

export interface CodeTotal { code: TaxCode; label: string; rate: string; net: string; tax: string; gross: string }
export interface TaxLine {
    name: string; item_code: string; unit: string; quantity: string; unit_price: string; discount: string;
    net: string; tax: string; gross: string; tax_code: TaxCode;
}

/** The tax block of a receipt or bill (with the invoice number once the sale is paid and invoiced). */
export interface ReceiptTax {
    id?: string;
    invoice_number: string | null;
    issued_at?: string;
    seller_name: string;
    seller_kra_pin: string;
    vat_registered: boolean;
    status_line: string;
    buyer_name?: string;
    buyer_kra_pin?: string;
    prices_include_vat: boolean;
    net_total: string;
    tax_total: string;
    gross_total: string;
    by_code: CodeTotal[];
    lines: TaxLine[];
    etims_status?: string;
    etims_receipt_number?: string;
    etims_qr?: string;
}

/** The light block embedded in restaurant / bar / hotel / salon bills (prices include VAT). */
export interface BillTax {
    seller_kra_pin: string;
    vat_registered: boolean;
    status_line: string;
    prices_include_vat: boolean;
    tax_code: TaxCode;
    rate: string;
    net_total: string;
    tax_total: string;
    gross_total: string;
}

export interface TaxInvoice extends ReceiptTax {
    id: string;
    kind: 'SALE' | 'CREDIT_NOTE';
    order_kind: SaleKind;
    order_id: string;
    order_reference: string;
    issued_at: string;
    seller: string;
}

export interface TaxSummary {
    year: number;
    month: number;
    label: string;
    rows: CodeTotal[];
    totals: { net: string; tax: string; gross: string };
    invoices: number;
    credit_notes: number;
    due: string;
    note: string;
    purchases: { rows: { invoice_number: string; issued_at: string; supplier: string; supplier_kra_pin: string; net: string; tax: string; gross: string }[]; tax_total: string };
    profile: TaxProfile;
}

export interface UpdateTaxProfileInput {
    entity?: string;
    legal_form?: LegalForm | '';
    registration_number?: string;
    kra_pin?: string;
    vat_registered?: boolean;
    vat_registered_from?: string;
    remove_kra_pin_certificate?: boolean;
    remove_registration_certificate?: boolean;
}

export const CODE_LABEL: Record<TaxCode, string> = {
    A: 'Exempt',
    B: 'VAT 16%',
    C: 'Zero-rated',
    D: 'No VAT (not registered)',
    E: 'VAT 8%',
};

export const KRA_PIN = /^[AP]\d{9}[A-Z]$/;

const post = (action: string, data: Record<string, any> = {}) => client.post('/taxes/', { action, ...data });

const multipart = (action: string, data: Record<string, any>, files: Record<string, PickedImage | null | undefined>) => {
    const fd = new FormData();
    fd.append('action', action);
    Object.entries(data).forEach(([k, v]) => {
        if (v !== undefined && v !== null) fd.append(k, typeof v === 'boolean' ? (v ? 'true' : 'false') : String(v));
    });
    Object.entries(files).forEach(([k, f]) => {
        if (f) appendToFormData(fd, k, f);
    });
    return multipartClient.post('/taxes/', fd);
};

export const isOk = (res: any) => !!res?.ok && String(res?.data?.response_code) === '0';
export const errorOf = (res: any, fallback: string) =>
    (Array.isArray(res?.data?.errors) && res.data.errors.length ? res.data.errors.join(' · ') : null) || res?.data?.response_message || res?.problem || fallback;

export default {
    options: () => post('GetTaxOptions'),
    profile: (entity?: string) => post('GetTaxProfile', entity ? { entity } : {}),
    updateProfile: (input: UpdateTaxProfileInput, files: { kra_pin_certificate?: PickedImage | null; registration_certificate?: PickedImage | null } = {}) =>
        files.kra_pin_certificate || files.registration_certificate ? multipart('UpdateTaxProfile', input, files) : post('UpdateTaxProfile', input),
    /** The tax block for a receipt or bill; issues the tax invoice when the sale is paid. */
    receiptTax: (kind: SaleKind, order: string) => post('GetReceiptTax', { kind, order }),
    invoices: (q: { entity?: string; from?: string; to?: string; page?: number }) => post('GetTaxInvoices', q),
    summary: (q: { entity?: string; year: number; month: number }) => post('GetTaxSummary', q),
    setBuyerPin: (invoice: string, kra_pin: string, buyer_name?: string) => post('SetBuyerPin', { invoice, kra_pin, buyer_name }),
    unclassifiedProducts: (entity?: string) => post('GetUnclassifiedProducts', entity ? { entity } : {}),
    setProductTaxCode: (product: string, tax_code: Exclude<TaxCode, 'D'>, etims_item_class_code?: string) =>
        post('SetProductTaxCode', { product, tax_code, etims_item_class_code }),
    // ---- WaziPOS admins
    reviews: (q: { filter?: string; q?: string } = {}) => post('GetTaxReviews', q),
    review: (entity: string, decision: 'VERIFY_VAT' | 'REJECT_VAT' | 'DOCUMENTS_OK', note?: string, vat_registered_from?: string) =>
        post('ReviewTaxProfile', { entity, decision, note, vat_registered_from }),
    setEtims: (entity: string, input: { mode: 'NONE' | 'OSCU' | 'VSCU'; branch_id?: string; device_serial?: string; connected?: boolean }) =>
        post('SetEtims', { entity, ...input }),
    issueInvoices: (days = 3) => post('IssueTaxInvoices', { days }),
};
