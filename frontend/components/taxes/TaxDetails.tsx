// components/taxes/TaxDetails.tsx — Tax (every business's admins): /taxDetails
//
//   Details    what kind of business it is (informal, sole proprietor, company ...), registration
//              number, KRA PIN, the optional certificates, VAT registration (checked by WaziPOS
//              before any VAT is charged), eTIMS status
//   Invoices   every tax invoice and credit note issued for its sales; CSV for the accountant
//   Returns    a month's VAT on sales by code, VAT paid to suppliers on WaziPOS, the due date
//   Products   products it owns without a VAT class (manufacturers, own products)
// api/taxesApi.ts; backend taxes/.

import taxesApi, {
    CODE_LABEL, errorOf, isOk, KRA_PIN,
    type LegalForm, type TaxCode, type TaxInvoice, type TaxOptions, type TaxProfile, type TaxSummary,
} from '@/api/taxesApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { DateField } from '@/components/common/DateField';
import { pickImage, type PickedImage } from '@/components/common/imagePicker';
import { ChoiceChips, SheetButton } from '@/components/common/listScreen';
import { Banner, Body, Card, Muted, OptionPicker, Page, Pill, Row, Stats, Tabs } from '@/components/network/kit';
import { downloadPostedFile } from '@/components/network/openDocument';
import { pickPdfOrImage } from '@/components/network/SuperAgentForm';
import { useFocusEffect, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useState } from 'react';
import { Linking, View } from 'react-native';
import { t } from '@/utils/i18n';

type Tab = 'details' | 'invoices' | 'returns' | 'products';

const API_ORIGIN = 'https://api.wazipos.co.ke';
const ksh = (v: string | number | null | undefined) => `KES ${Number(v || 0).toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('en-KE', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const SALE_LABEL: Record<string, string> = {
    customer: 'Shop sale', retailer: 'Order from a retailer', wholesaler: 'Order from a wholesaler', manufacturer: 'Purchase order',
    food: 'Food order', bar: 'Bar tab', stay: 'Hotel stay', salon: 'Salon bill', wazipos: 'WaziPOS service',
};

export function openPrivateFile(url?: string | null) {
    if (url) Linking.openURL(url.startsWith('http') ? url : `${API_ORIGIN}${url}`);
}

/** Problems with a KRA PIN for a legal form, as the server checks it (taxes/rules.py). */
export function pinProblem(pin: string, form: string, individual: boolean): string | null {
    if (!pin) return null;
    if (!KRA_PIN.test(pin)) return t('A KRA PIN is a letter (A or P), 9 digits and a letter, e.g. A012345678Z');
    if (form && individual && pin[0] !== 'A') return t('Use the owner\'s personal KRA PIN (it starts with A)');
    if (form && !individual && pin[0] !== 'P') return t('Use the business\'s own KRA PIN (it starts with P)');
    return null;
}

export default function TaxDetails() {
    const params = useLocalSearchParams<{ tab?: string }>();
    const [tab, setTab] = useState<Tab>((['details', 'invoices', 'returns', 'products'].includes(String(params.tab)) ? params.tab : 'details') as Tab);
    const [profile, setProfile] = useState<TaxProfile | null>(null);
    const [options, setOptions] = useState<TaxOptions | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [loading, setLoading] = useState(false);

    const load = useCallback(async () => {
        setLoading(true);
        const [p, o]: any[] = await Promise.all([taxesApi.profile(), options ? Promise.resolve(null) : taxesApi.options()]);
        setLoading(false);
        if (isOk(p)) setProfile(p.data.profile);
        else setError(errorOf(p, t("Could not load the tax details.")));
        if (o && isOk(o)) setOptions(o.data.options);
    }, [options]);
    useFocusEffect(useCallback(() => void load(), [load]));

    const manufacturer = !!profile?.entity_type?.endsWith('Manufacturer') || profile?.entity_type === 'Publisher';
    return (
        <Page
            title={t('Tax')}
            subtitle={t('Your business\'s KRA details, VAT and tax invoices. VAT is only charged on your sales once WaziPOS has checked your VAT registration.')}
            loading={loading}
            onRefresh={load}
        >
            {error ? <Banner tone="red">{error}</Banner> : null}
            <Tabs
                value={tab}
                onChange={setTab}
                options={[
                    { key: 'details', label: t('Details') },
                    { key: 'invoices', label: t('Invoices') },
                    { key: 'returns', label: t('Returns') },
                    ...(manufacturer ? [{ key: 'products' as Tab, label: t('VAT classes') }] : []),
                ]}
            />
            {profile && tab === 'details' ? <DetailsTab profile={profile} options={options} onSaved={setProfile} /> : null}
            {profile && tab === 'invoices' ? <InvoicesTab /> : null}
            {profile && tab === 'returns' ? <ReturnsTab /> : null}
            {profile && tab === 'products' ? <ProductsTab /> : null}
        </Page>
    );
}

// ---------------------------------------------------------------- details

function StatusCard({ profile }: { profile: TaxProfile }) {
    const tone = profile.vat_status === 'VERIFIED' ? 'green' : profile.vat_status === 'REJECTED' ? 'red' : profile.vat_status === 'DECLARED' ? 'blue' : 'amber';
    return (
        <Card title={t('Where you stand')} icon="shield-checkmark-outline" right={<Pill status={profile.vat_status === 'VERIFIED' ? 'ACTIVE' : profile.vat_status === 'REJECTED' ? 'REJECTED' : 'PENDING'} label={profile.vat_status_label} />}>
            <Banner tone={tone as any}>{profile.status_line}</Banner>
            {profile.vat_status === 'DECLARED' ? (
                <Muted>{t('WaziPOS is checking the VAT obligation on your KRA PIN certificate. Until then your receipts show no VAT.')}</Muted>
            ) : null}
            {profile.vat_status === 'REJECTED' && profile.vat_check_note ? <Banner tone="red">{t('Not accepted: {vat_check_note}', { vat_check_note: profile.vat_check_note })}</Banner> : null}
            {profile.missing.length ? (
                <View style={{ gap: 4 }}>
                    <Body bold>{t('Still needed')}</Body>
                    {profile.missing.map((m) => (
                        <Muted key={m}>{`• ${m}`}</Muted>
                    ))}
                    <Muted>{t('You\'ll get a monthly reminder until these are in. Documents are optional, but VAT can only be charged once your KRA PIN certificate is checked.')}</Muted>
                </View>
            ) : (
                <Muted>{t('Everything WaziPOS needs is in.')}</Muted>
            )}
            {profile.turnover_notice === 'VAT' ? (
                <Banner tone="red">{t('Your WaziPOS sales passed the VAT registration threshold in the last 12 months. Register for VAT with KRA, then declare it below.')}</Banner>
            ) : profile.turnover_notice === 'TOT' ? (
                <Banner tone="amber">{t('Your WaziPOS sales may make you liable for Turnover Tax (paid by you on gross sales, never added to customers\' bills). Check with KRA or your accountant.')}</Banner>
            ) : null}
        </Card>
    );
}

function DocumentRow({ label, picked, onFile, onPhoto, onRemove, url, onFileExisting }: {
    label: string; picked: PickedImage | null; onFile: () => void; onPhoto: () => void;
    onRemove?: () => void; url?: string | null; onFileExisting: boolean;
}) {
    return (
        <View style={{ gap: 6 }}>
            <Body bold>{label}</Body>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <SheetButton variant="secondary" icon="document-attach-outline" label={t('PDF or file')} onPress={onFile} />
                <SheetButton variant="ghost" icon="camera-outline" label={t('Photo')} onPress={onPhoto} />
                {picked ? <Pill status="ACTIVE" label={t('Attached: {name}', { name: picked.name })} /> : onFileExisting ? <Pill status="ACTIVE" label={t('On file')} /> : <Pill status="DRAFT" label={t('Not attached')} />}
                {!picked && onFileExisting && url ? <SheetButton variant="ghost" icon="open-outline" label={t('Open')} onPress={() => openPrivateFile(url)} /> : null}
                {!picked && onFileExisting && onRemove ? <SheetButton variant="ghost" icon="trash-outline" label={t('Remove')} onPress={onRemove} /> : null}
            </View>
        </View>
    );
}

function DetailsTab({ profile, options, onSaved }: { profile: TaxProfile; options: TaxOptions | null; onSaved: (p: TaxProfile) => void }) {
    const alert = useAlert();
    const [form, setForm] = useState<LegalForm | ''>(profile.legal_form);
    const [regNo, setRegNo] = useState(profile.registration_number);
    const [pin, setPin] = useState(profile.kra_pin);
    const [vat, setVat] = useState<'no' | 'yes'>(profile.vat_status === 'NOT_REGISTERED' ? 'no' : 'yes');
    const [vatFrom, setVatFrom] = useState(profile.vat_registered_from ?? '');
    const [pinCert, setPinCert] = useState<PickedImage | null>(null);
    const [regCert, setRegCert] = useState<PickedImage | null>(null);
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        setForm(profile.legal_form);
        setRegNo(profile.registration_number);
        setPin(profile.kra_pin);
        setVat(profile.vat_status === 'NOT_REGISTERED' ? 'no' : 'yes');
        setVatFrom(profile.vat_registered_from ?? '');
        setPinCert(null);
        setRegCert(null);
    }, [profile]);

    const chosen = options?.legal_forms.find((f) => f.value === form);
    const individual = !!chosen?.individual;
    const informal = form === 'INFORMAL';
    const pinErr = pinProblem(pin.trim().toUpperCase(), form, individual);

    const pick = async (set: (p: PickedImage | null) => void, from: 'files' | 'photos') => {
        const f = from === 'files' ? await pickPdfOrImage() : await pickImage();
        if (f) set(f);
    };

    const save = async (extra: Record<string, any> = {}) => {
        if (pinErr) return setErr(pinErr);
        if (vat === 'yes' && !pin.trim()) return setErr(t('Add the KRA PIN first: VAT registration is on the PIN.'));
        if (vat === 'yes' && !pinCert && !profile.has_kra_pin_certificate)
            return setErr(t('Attach your KRA PIN certificate: WaziPOS checks the VAT obligation on it before VAT is charged.'));
        setErr(null);
        setBusy(true);
        try {
            const res: any = await taxesApi.updateProfile(
                {
                    legal_form: form,
                    registration_number: informal ? '' : regNo.trim().toUpperCase(),
                    kra_pin: pin.trim().toUpperCase(),
                    vat_registered: vat === 'yes',
                    vat_registered_from: vat === 'yes' ? vatFrom || undefined : undefined,
                    ...extra,
                },
                { kra_pin_certificate: pinCert, registration_certificate: regCert },
            );
            if (isOk(res)) {
                onSaved(res.data.profile);
                alert(t('Saved'), res.data.profile.vat_status === 'DECLARED' ? t("Saved. WaziPOS will check your VAT registration; no VAT is charged until then.") : t('Your tax details are saved.'), undefined, 'success');
            } else setErr(errorOf(res, t("Could not save.")));
        } finally {
            setBusy(false);
        }
    };

    return (
        <View style={{ gap: 16 }}>
            <StatusCard profile={profile} />
            <Card title={t('Your business')} icon="business-outline">
                <OptionPicker
                    label={t('What kind of business is it?')}
                    options={(options?.legal_forms ?? []).map((f) => ({ value: f.value, label: f.label }))}
                    value={form}
                    onChange={(v) => setForm(v as LegalForm)}
                    placeholder={t('Pick one')}
                />
                <Muted>
                    {t('Not registered anywhere? Pick "Informal". A sole proprietor has a business name certificate (BN-...) and trades on the owner\'s own KRA PIN; companies, partnerships and organisations have their own PIN.')}
                </Muted>
                {!informal && form ? (
                    <CustomTextField
                        label={t('Registration number')}
                        value={regNo}
                        onChangeText={setRegNo}
                        autoCapitalize="characters"
                        hint={chosen?.registration_hint || t('As on the certificate')}
                    />
                ) : null}
                <CustomTextField
                    label={t('KRA PIN')}
                    value={pin}
                    onChangeText={(v) => setPin(v.toUpperCase().replace(/\s+/g, ''))}
                    autoCapitalize="characters"
                    maxLength={11}
                    hint={chosen?.pin_hint || t('A for individuals, P for companies and organisations')}
                    error={pin ? pinErr ?? undefined : undefined}
                />
            </Card>

            <Card title={t('Documents (optional)')} icon="document-text-outline">
                <Muted>{t('A PDF, or a clear photo or scan, 5 MB at most. Kept private: only your business\'s admins and WaziPOS admins can open them.')}</Muted>
                <DocumentRow
                    label={t('KRA PIN certificate')}
                    picked={pinCert}
                    onFile={() => pick(setPinCert, 'files')}
                    onPhoto={() => pick(setPinCert, 'photos')}
                    onFileExisting={profile.has_kra_pin_certificate}
                    url={profile.kra_pin_certificate_url}
                    onRemove={profile.vat_status === 'NOT_REGISTERED' ? () => save({ remove_kra_pin_certificate: true }) : undefined}
                />
                {!informal ? (
                    <DocumentRow
                        label={t('Registration certificate')}
                        picked={regCert}
                        onFile={() => pick(setRegCert, 'files')}
                        onPhoto={() => pick(setRegCert, 'photos')}
                        onFileExisting={profile.has_registration_certificate}
                        url={profile.registration_certificate_url}
                        onRemove={() => save({ remove_registration_certificate: true })}
                    />
                ) : null}
                {profile.documents_checked_at ? <Muted>{t('Checked by WaziPOS on {day}.', { day: day(profile.documents_checked_at) })}</Muted> : null}
            </Card>

            <Card title="VAT" icon="receipt-outline">
                <ChoiceChips
                    label={t('Are you registered for VAT with KRA?')}
                    value={vat}
                    onChange={setVat}
                    options={[
                        { value: 'no', label: t('No') },
                        { value: 'yes', label: t('Yes') },
                    ]}
                />
                {vat === 'yes' ? (
                    <View style={{ gap: 8 }}>
                        <DateField label={t('VAT registered from (on your PIN certificate)')} value={vatFrom} onChangeText={setVatFrom} />
                        <Muted>
                            {t('Once WaziPOS checks it, VAT is added to your VAT-able sales (16%, or 8% for fuel), and your receipts and invoices show your KRA PIN and the VAT. Exempt and zero-rated products carry none. Menus, rooms and services include VAT in their price.')}
                        </Muted>
                    </View>
                ) : (
                    <Muted>
                        {t('Not registered: no VAT is charged on your sales, and your receipts say so. You must register once your taxable sales reach KES 5 million in 12 months.')}
                    </Muted>
                )}
            </Card>

            <Card title={t('KRA eTIMS')} icon="cloud-upload-outline">
                <Muted>
                    {profile.etims_connected
                        ? t('Connected ({etims_mode}, branch {etims_branch_id}). Your tax invoices are sent to KRA.', { etims_mode: profile.etims_mode, etims_branch_id: profile.etims_branch_id })
                        : t('Not connected yet. Every sale already gets a numbered tax invoice with KRA tax codes; WaziPOS will connect them to KRA eTIMS in a later phase.')}
                </Muted>
            </Card>

            {err ? <Banner tone="red">{err}</Banner> : null}
            <SheetButton grow label={t('Save tax details')} icon="checkmark" loading={busy} onPress={() => save()} />
        </View>
    );
}

// ---------------------------------------------------------------- invoices

function monthStart() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

function today() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function InvoicesTab() {
    const alert = useAlert();
    const [from, setFrom] = useState(monthStart());
    const [to, setTo] = useState(today());
    const [rows, setRows] = useState<TaxInvoice[]>([]);
    const [page, setPage] = useState(1);
    const [pages, setPages] = useState(1);
    const [count, setCount] = useState(0);
    const [open, setOpen] = useState<string | null>(null);
    const [err, setErr] = useState<string | null>(null);

    const load = useCallback(async (p = 1) => {
        const res: any = await taxesApi.invoices({ from, to, page: p });
        if (!isOk(res)) return setErr(errorOf(res, t("Could not load invoices.")));
        setErr(null);
        setRows((old) => (p === 1 ? res.data.data.invoices : [...old, ...res.data.data.invoices]));
        setPage(res.data.data.page);
        setPages(res.data.data.pages);
        setCount(res.data.data.count);
    }, [from, to]);
    useEffect(() => void load(1), [load]);

    const csv = async () => {
        const e = await downloadPostedFile('/taxes/', { action: 'ExportTaxInvoices', from, to }, `tax-invoices-${from}-${to}.csv`);
        if (e) alert(t('Not downloaded'), e);
    };

    return (
        <Card title={t('Tax invoices ({count})', { count })} icon="documents-outline" right={<SheetButton variant="secondary" icon="download-outline" label="CSV" onPress={csv} />}>
            <View style={{ flexDirection: 'row', gap: 10, flexWrap: 'wrap' }}>
                <View style={{ flexGrow: 1, minWidth: 150 }}>
                    <DateField label={t('From')} value={from} onChangeText={setFrom} />
                </View>
                <View style={{ flexGrow: 1, minWidth: 150 }}>
                    <DateField label={t('To')} value={to} onChangeText={setTo} />
                </View>
            </View>
            {err ? <Banner tone="red">{err}</Banner> : null}
            {rows.map((i) => (
                <View key={i.id}>
                    <Row
                        title={`${i.invoice_number}${i.kind === 'CREDIT_NOTE' ? ' · credit note' : ''} · ${ksh(i.gross_total)}`}
                        sub={t('{day} · {value}{value2} · VAT {tax_total}{value3}', { day: day(i.issued_at), value: SALE_LABEL[i.order_kind] ?? i.order_kind, value2: i.order_reference ? ` ${i.order_reference}` : '', tax_total: ksh(i.tax_total), value3: i.buyer_name ? ` · ${i.buyer_name}` : '' })}
                        onPress={() => setOpen(open === i.id ? null : i.id)}
                    />
                    {open === i.id ? <InvoiceDetail invoice={i} onChanged={(n) => setRows((rs) => rs.map((r) => (r.id === n.id ? { ...r, ...n } : r)))} /> : null}
                </View>
            ))}
            {!rows.length ? <Muted>{t('No tax invoices in these dates. One is issued for every paid sale.')}</Muted> : null}
            {page < pages ? <SheetButton variant="ghost" label={t('Show more')} onPress={() => load(page + 1)} /> : null}
        </Card>
    );
}

export function TaxLines({ tax }: { tax: { lines?: TaxInvoice['lines']; by_code: TaxInvoice['by_code']; net_total: string; tax_total: string; gross_total: string; prices_include_vat: boolean } }) {
    return (
        <View style={{ gap: 4 }}>
            {(tax.lines ?? []).map((l, k) => (
                <Muted key={k}>{t('{name} × {quantity} · {value} · {gross} (VAT {tax})', { name: l.name, quantity: l.quantity, value: CODE_LABEL[l.tax_code], gross: ksh(l.gross), tax: ksh(l.tax) })}</Muted>
            ))}
            {tax.by_code.map((c) => (
                <Body key={c.code}>{t('{code} {label}{value}: {net} + VAT {tax} = {gross}', { code: c.code, label: c.label, value: Number(c.rate) ? ` ${Number(c.rate)}%` : '', net: ksh(c.net), tax: ksh(c.tax), gross: ksh(c.gross) })}</Body>
            ))}
            <Body bold>{t('Total {gross_total} · VAT {tax_total}{value}', { gross_total: ksh(tax.gross_total), tax_total: ksh(tax.tax_total), value: tax.prices_include_vat ? t(' (included in the prices)') : '' })}</Body>
        </View>
    );
}

function InvoiceDetail({ invoice, onChanged }: { invoice: TaxInvoice; onChanged: (i: TaxInvoice) => void }) {
    const [pin, setPin] = useState(invoice.buyer_kra_pin || '');
    const [name, setName] = useState(invoice.buyer_name || '');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const addPin = async () => {
        if (!KRA_PIN.test(pin)) return setErr(t('A KRA PIN is a letter, 9 digits and a letter.'));
        setBusy(true);
        const res: any = await taxesApi.setBuyerPin(invoice.id, pin, name || undefined);
        setBusy(false);
        if (isOk(res)) onChanged(res.data.invoice);
        else setErr(errorOf(res, t("Could not save.")));
    };
    return (
        <View style={{ gap: 8, paddingVertical: 8 }}>
            <TaxLines tax={invoice} />
            <Muted>{t('eTIMS: {value}', { value: invoice.etims_status === 'NOT_CONNECTED' ? t('not connected yet') : invoice.etims_status?.toLowerCase() })}</Muted>
            {invoice.kind === 'SALE' && invoice.etims_status !== 'SENT' ? (
                <View style={{ gap: 6 }}>
                    <Muted>{t('A business customer can claim the VAT with its KRA PIN on the invoice.')}</Muted>
                    <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                        <View style={{ flexGrow: 1, minWidth: 160 }}>
                            <CustomTextField label={t('Buyer\'s KRA PIN')} value={pin} onChangeText={(v) => setPin(v.toUpperCase().replace(/\s+/g, ''))} maxLength={11} />
                        </View>
                        <View style={{ flexGrow: 1, minWidth: 160 }}>
                            <CustomTextField label={t('Buyer\'s name')} value={name} onChangeText={setName} />
                        </View>
                    </View>
                    {err ? <Banner tone="red">{err}</Banner> : null}
                    <SheetButton variant="secondary" label={t('Save buyer\'s PIN')} loading={busy} onPress={addPin} />
                </View>
            ) : null}
        </View>
    );
}

// ---------------------------------------------------------------- returns

function ReturnsTab() {
    const now = new Date();
    const [ym, setYm] = useState<{ y: number; m: number }>(() => (now.getMonth() === 0 ? { y: now.getFullYear() - 1, m: 12 } : { y: now.getFullYear(), m: now.getMonth() }));
    const [s, setS] = useState<TaxSummary | null>(null);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        (async () => {
            const res: any = await taxesApi.summary({ year: ym.y, month: ym.m });
            if (isOk(res)) {
                setS(res.data.summary);
                setErr(null);
            } else setErr(errorOf(res, t("Could not load the summary.")));
        })();
    }, [ym]);

    const move = (d: number) => setYm(({ y, m }) => {
        const n = m + d;
        return n < 1 ? { y: y - 1, m: 12 } : n > 12 ? { y: y + 1, m: 1 } : { y, m: n };
    });
    const registered = s?.profile?.vat_status === 'VERIFIED';

    return (
        <View style={{ gap: 16 }}>
            <Card
                title={s ? s.label : t('Month')}
                icon="calendar-outline"
                right={
                    <View style={{ flexDirection: 'row', gap: 6 }}>
                        <SheetButton variant="ghost" icon="chevron-back" label="" onPress={() => move(-1)} />
                        <SheetButton variant="ghost" icon="chevron-forward" label="" onPress={() => move(1)} />
                    </View>
                }
            >
                {err ? <Banner tone="red">{err}</Banner> : null}
                {s ? (
                    <View style={{ gap: 10 }}>
                        <Stats
                            items={[
                                { label: t('Sales (gross)'), value: ksh(s.totals.gross) },
                                { label: t('VAT on sales'), value: ksh(s.totals.tax) },
                                { label: t('VAT paid to suppliers'), value: ksh(s.purchases.tax_total) },
                            ]}
                        />
                        {s.rows.map((r) => (
                            <Row key={r.code} title={`${r.code} · ${r.label}${Number(r.rate) ? ` ${Number(r.rate)}%` : ''}`} sub={t('Net {net} · VAT {tax}', { net: ksh(r.net), tax: ksh(r.tax) })} right={<Body bold>{ksh(r.gross)}</Body>} />
                        ))}
                        {!s.rows.length ? <Muted>{t('No sales invoiced this month.')}</Muted> : null}
                        <Muted>{t('{invoices} invoices, {credit_notes} credit notes. {value}', { invoices: s.invoices, credit_notes: s.credit_notes, value: registered ? `VAT return due by ${s.due}.` : `Returns for ${s.label} are due by ${s.due}.` })}</Muted>
                        {registered ? (
                            <Banner tone="blue">{t('VAT to pay is roughly VAT on sales less VAT paid to suppliers: {ksh}. Purchases outside WaziPOS count too.', { ksh: ksh(Number(s.totals.tax) - Number(s.purchases.tax_total)) })}</Banner>
                        ) : (
                            <Banner tone="amber">{t('Not VAT-registered: no VAT was charged. If you pay Turnover Tax, it is a share of your gross sales (sales outside WaziPOS count too).')}</Banner>
                        )}
                        <Muted>{s.note}</Muted>
                    </View>
                ) : null}
            </Card>
            {s && s.purchases.rows.length ? (
                <Card title={t('Bought on WaziPOS (input VAT)')} icon="cart-outline">
                    {s.purchases.rows.map((r) => (
                        <Row key={r.invoice_number} title={`${r.supplier} · ${r.invoice_number}`} sub={t('{issued_at} · PIN {value} · VAT {tax}', { issued_at: r.issued_at, value: r.supplier_kra_pin || t('not given'), tax: ksh(r.tax) })} right={<Body>{ksh(r.gross)}</Body>} />
                    ))}
                </Card>
            ) : null}
        </View>
    );
}

// ---------------------------------------------------------------- products (manufacturers)

const PRODUCT_CODES: { value: Exclude<TaxCode, 'D'>; label: string }[] = [
    { value: 'B', label: '16%' },
    { value: 'E', label: '8%' },
    { value: 'C', label: 'Zero-rated' },
    { value: 'A', label: 'Exempt' },
];

function ProductsTab() {
    const [rows, setRows] = useState<{ id: string; title: string; suggested: Exclude<TaxCode, 'D'> }[]>([]);
    const [err, setErr] = useState<string | null>(null);
    const load = useCallback(async () => {
        const res: any = await taxesApi.unclassifiedProducts();
        if (isOk(res)) setRows(res.data.products);
        else setErr(errorOf(res, t("Could not load products.")));
    }, []);
    useEffect(() => void load(), [load]);
    const set = async (id: string, code: Exclude<TaxCode, 'D'>) => {
        const res: any = await taxesApi.setProductTaxCode(id, code);
        if (isOk(res)) setRows((rs) => rs.filter((r) => r.id !== id));
        else setErr(errorOf(res, t("Could not save.")));
    };
    return (
        <Card title={t('Products without a VAT class ({count})', { count: rows.length })} icon="pricetags-outline">
            <Muted>
                {t('Every seller of your products uses the class you set here: standard 16%, reduced 8% (fuel), zero-rated, or exempt (most medicines, unprocessed foods, many farm inputs). Check the VAT Act schedules or ask your accountant.')}
            </Muted>
            {err ? <Banner tone="red">{err}</Banner> : null}
            {rows.map((r) => (
                <View key={r.id} style={{ gap: 6, paddingVertical: 8 }}>
                    <Body bold>{r.title}</Body>
                    <ChoiceChips value={null as any} onChange={(v) => set(r.id, v)} options={PRODUCT_CODES.map((c) => ({ ...c, label: c.value === r.suggested ? t("{label} (now)", { label: c.label }) : c.label }))} />
                </View>
            ))}
            {!rows.length ? <Muted>{t('All your products have a VAT class.')}</Muted> : null}
        </Card>
    );
}
