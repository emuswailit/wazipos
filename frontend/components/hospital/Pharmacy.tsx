// components/hospital/Pharmacy.tsx
//
// Prescriptions and the pharmacy desk (api/hospitalApi.ts):
//   PrescriptionSheet  write a prescription: pharmacy store, then drugs (preparation,
//                      route, frequency, dose, days); used from the patient file and wards.
//                      Or scan a paper one: the AI drafts its drugs (hospitals/rx_scan.py),
//                      and a pharmacist / pharmaceutical technologist edits and verifies
//                      them before anything is dispensed or put on the ward round.
//   PrescriptionCard   a prescription with its items
//   PharmacyDesk       the queue: open the pharmacy order for a prescription, then close
//                      it with the payment method (mobile money number when needed)

import { C } from '@/utils/looks';
import hospitalApi, { errorOf, isOk, rows, type Prescription, type PrescriptionItem, type PrescriptionOrder } from '@/api/hospitalApi';
import { useAlert } from '@/components/common/AlertProvider';
import { PrescriptionCamera, type PrescriptionPage } from '@/components/common/scanner/PrescriptionCamera';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, FormRow, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, dateTime, Empty, KV, Loading, money, Pill, Row, Sheet, Tabs } from '@/components/ui/mobileKit';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { Linking, Text, View } from 'react-native';

import { GenderAge, useLookups, type Lookups } from './hospitalShared';
import { t as tx } from '@/utils/i18n';

/* ------------------------------------------------------------------ writing a prescription */

export function PrescriptionSheet({
    visible,
    onClose,
    dependant,
    patientName,
    admission,
    lookups,
    existing,
    onChanged,
}: {
    visible: boolean;
    onClose: () => void;
    dependant: string;
    patientName: string;
    admission?: string;
    lookups: Lookups;
    existing?: Prescription | null;
    onChanged: (p: Prescription) => void;
}) {
    const { theme } = useListTokens();
    const alert = useAlert();
    const [rx, setRx] = useState<Prescription | null>(existing ?? null);
    const [store, setStore] = useState('');
    const [origin, setOrigin] = useState('');
    const [prep, setPrep] = useState('');
    const [prepQ, setPrepQ] = useState('');
    const [route, setRoute] = useState('');
    const [freq, setFreq] = useState('');
    const [dose, setDose] = useState('');
    const [days, setDays] = useState('');
    const [busy, setBusy] = useState(false);
    const [err, setErr] = useState<string | null>(null);
    const [camera, setCamera] = useState(false);
    const [scanning, setScanning] = useState(false);
    const [verifying, setVerifying] = useState<string | null>(null);
    /** A scanned (AI) drug being corrected with the form below. */
    const [editing, setEditing] = useState<PrescriptionItem | null>(null);

    useEffect(() => {
        if (!visible) return;
        setRx(existing ?? null);
        setErr(null);
        setEditing(null);
        setStore((s) => s || lookups.subStores[0]?.id || '');
        const clinics = lookups.departments.filter((d) => !['PHARMACY', 'LABORATORY', 'RADIOLOGY'].includes(String(d.department_type)));
        setOrigin((o) => o || clinics[0]?.id || '');
    }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

    const start = async () => {
        setBusy(true);
        setErr(null);
        try {
            const res: any = await hospitalApi.createPrescription({ dependant, origin_department: origin, entity_sub_store: store, nature: admission ? 'INPATIENT' : 'OUTPATIENT', ...(admission ? { admission } : {}) });
            if (isOk(res)) {
                setRx(res.data.hospital_prescription);
                onChanged(res.data.hospital_prescription);
            } else setErr(errorOf(res, tx("The prescription could not be started.")));
        } finally {
            setBusy(false);
        }
    };

    const addItem = async () => {
        if (!rx) return;
        setBusy(true);
        setErr(null);
        try {
            const res: any = await hospitalApi.addPrescriptionItem({ hospital_prescription: rx.id, preparation: prep, route, frequency: freq, dose, days });
            if (isOk(res)) {
                setRx(res.data.hospital_prescription);
                onChanged(res.data.hospital_prescription);
                setPrep('');
                setPrepQ('');
                setDose('');
                setDays('');
            } else setErr(errorOf(res, tx("The drug could not be added.")));
        } finally {
            setBusy(false);
        }
    };

    const apply = (p: Prescription) => {
        setRx(p);
        onChanged(p);
    };

    // While the AI reads a scan, refresh every 5 s.
    const reading = !!rx?.ai_reading;
    useEffect(() => {
        if (!visible || !reading || !rx) return;
        const id = rx.id;
        const t = setInterval(async () => {
            const res: any = await hospitalApi.prescriptions(dependant).catch(() => null);
            const fresh = rows<Prescription>(res).find((p) => p.id === id);
            if (fresh) apply(fresh);
        }, 5000);
        return () => clearInterval(t);
    }, [visible, reading, rx?.id, dependant]); // eslint-disable-line react-hooks/exhaustive-deps

    const scan = async (pages: PrescriptionPage[]) => {
        setCamera(false);
        if (!rx || !pages.length) return;
        setScanning(true);
        setErr(null);
        try {
            const res: any = await hospitalApi.scanPrescription(rx.id, pages);
            if (isOk(res)) apply(res.data.hospital_prescription);
            else setErr(errorOf(res, tx("The prescription could not be scanned.")));
        } catch {
            setErr(tx('Network error while uploading the photos.'));
        } finally {
            setScanning(false);
        }
    };

    const verify = async (item?: PrescriptionItem) => {
        if (!rx) return;
        setVerifying(item?.id ?? 'all');
        setErr(null);
        try {
            const res: any = item ? await hospitalApi.verifyPrescriptionItem(item.id) : await hospitalApi.verifyPrescription(rx.id);
            if (isOk(res)) apply(res.data.hospital_prescription);
            else setErr(errorOf(res, tx("Not verified.")));
        } finally {
            setVerifying(null);
        }
    };

    const startEdit = (it: PrescriptionItem) => {
        setEditing(it);
        setPrep(it.preparation || '');
        setPrepQ(it.preparation ? it.title : '');
        setRoute(it.route || '');
        setFreq(it.frequency || '');
        setDose(it.dose != null ? String(it.dose) : '');
        setDays(it.days ? String(it.days) : '');
        setErr(null);
    };

    const cancelEdit = () => {
        setEditing(null);
        setPrep('');
        setPrepQ('');
        setDose('');
        setDays('');
    };

    const saveEdit = async () => {
        if (!editing) return;
        setBusy(true);
        setErr(null);
        try {
            const res: any = await hospitalApi.updatePrescriptionItem({ hospital_prescription_item: editing.id, preparation: prep, route, frequency: freq, dose, days });
            if (isOk(res)) {
                apply(res.data.hospital_prescription);
                cancelEdit();
            } else setErr(errorOf(res, 'Not saved.'));
        } finally {
            setBusy(false);
        }
    };

    const remove = async (item: string) => {
        const res: any = await hospitalApi.removePrescriptionItem(item);
        if (isOk(res)) {
            setRx(res.data.hospital_prescription);
            onChanged(res.data.hospital_prescription);
            if (editing?.id === item) cancelEdit();
        } else alert(tx('Not removed'), errorOf(res, 'Try again.'));
    };

    const pendingCount = rx?.unverified_count ?? rx?.items.filter((i) => i.is_verified === false).length ?? 0;
    const canVerify = !!rx?.can_verify;

    const preps = lookups.preparations.filter((p) => !prepQ.trim() || p.title.toLowerCase().includes(prepQ.trim().toLowerCase())).slice(0, 12);
    const clinics = lookups.departments.filter((d) => !['PHARMACY', 'LABORATORY', 'RADIOLOGY'].includes(String(d.department_type)));

    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={rx ? tx('Prescription') : tx('New prescription')}
            subtitle={tx('For {patientName}{value}', { patientName, value: rx?.entity_sub_store_name ? ` · filled at ${rx.entity_sub_store_name}` : '' })}
            footer={
                rx && editing ? (
                    <View className="flex-row" style={{ gap: 8 }}>
                        <View style={{ flex: 1 }}>
                            <SheetButton label={tx('Cancel')} icon="close-outline" variant="secondary" onPress={cancelEdit} />
                        </View>
                        <View style={{ flex: 2 }}>
                            <SheetButton label={tx('Save & verify')} icon="shield-checkmark-outline" loading={busy} disabled={!prep || !route || !freq || !dose || !days} onPress={saveEdit} />
                        </View>
                    </View>
                ) : rx ? (
                    <SheetButton label={tx('Add drug')} icon="add-circle-outline" loading={busy} disabled={!prep || !route || !freq || !dose || !days} onPress={addItem} />
                ) : (
                    <SheetButton label={tx('Start prescription')} icon="arrow-forward" loading={busy} disabled={!store || !origin} onPress={start} />
                )
            }
        >
            {!rx ? (
                <>
                    {lookups.subStores.length ? (
                        <ChoiceChips<string> label={tx('Filled at (pharmacy store)')} options={lookups.subStores.map((s) => ({ value: s.id, label: s.title }))} value={store} onChange={setStore} />
                    ) : (
                        <Banner text={tx('No pharmacy store (sub-store) set up yet. Add one under Inventory first.')} tone="warning" />
                    )}
                    <ChoiceChips<string> label={tx('Prescribed from')} options={clinics.map((d) => ({ value: d.id, label: d.title }))} value={origin} onChange={setOrigin} />
                </>
            ) : (
                <>
                    {/* Scanned paper prescription */}
                    {scanning ? <Banner text={tx('Uploading the photos…')} tone="info" icon="cloud-upload-outline" /> : null}
                    {reading ? <Banner text={tx('The AI is reading the scanned prescription. Its drugs appear here in a moment, for a Pharmacist or Pharmaceutical Technologist to check.')} tone="info" icon="sparkles" /> : null}
                    {!reading && (rx.ai_status === 'NEEDS_HUMAN' || rx.ai_status === 'FAILED') ? (
                        <Banner
                            text={tx("{value}. Read the photo and add the drugs by hand.", { value: rx.ai_error || 'The AI could not read the photo' })}
                            tone="danger"
                            action={{ label: tx('Scan again'), onPress: () => setCamera(true) }}
                        />
                    ) : null}
                    {!reading && rx.ai_notes ? <Banner text={rx.ai_notes} tone="info" icon="document-text-outline" /> : null}
                    {pendingCount > 0 && !reading ? (
                        <Banner
                            text={
                                canVerify
                                    ? tx('{pendingCount} scanned drug{value} to check against the photo. Edit any that are wrong, then verify. Nothing is dispensed or put on the ward round until then.', { pendingCount, value: pendingCount === 1 ? '' : 's' })
                                    : tx('{pendingCount} scanned drug{value} waiting for a Pharmacist or Pharmaceutical Technologist to verify.', { pendingCount, value: pendingCount === 1 ? '' : 's' })
                            }
                            tone="warning"
                            action={canVerify ? { label: verifying === 'all' ? tx('Verifying…') : tx('Verify all'), onPress: () => void verify() } : undefined}
                        />
                    ) : null}
                    {rx.images?.length ? (
                        <View className="flex-row flex-wrap" style={{ gap: 6 }}>
                            {rx.images.map((url, i) => (
                                <Pressable key={url} onPress={() => void Linking.openURL(url)} className="flex-row items-center rounded-full px-3 py-1.5" style={{ backgroundColor: `${theme.primary}12`, gap: 5 }}>
                                    <Ionicons name="image-outline" size={13} color={theme.primary} />
                                    <Text style={{ color: theme.primary, fontFamily: theme.font.semibold, fontSize: 13 }}>{tx('Photo {value}', { value: i + 1 })}</Text>
                                </Pressable>
                            ))}
                        </View>
                    ) : null}

                    {rx.items.length ? (
                        <Card padded={false}>
                            {rx.items.map((it, i) => {
                                const fromAI = it.source === 'AI';
                                const pending = it.is_verified === false;
                                // Two lines: the dosing, then (scanned drugs) status · what was written · what to check.
                                const sub = [
                                    [it.dose, it.frequency_title, it.route_title, it.days ? `${it.days} days` : null].filter(Boolean).join(' · ') || 'Dose, route, frequency or days missing',
                                    fromAI
                                        ? [
                                              pending ? 'AI draft, not verified' : `Verified${it.verified_by_name ? ` by ${it.verified_by_name}` : ''}`,
                                              it.ai_written ? `written “${it.ai_written}”` : null,
                                              pending && it.ai_note ? `check: ${it.ai_note}` : null,
                                          ].filter(Boolean).join(' · ')
                                        : null,
                                ].filter(Boolean).join('\n');
                                return (
                                    <Row
                                        key={it.id}
                                        first={i === 0}
                                        icon={fromAI ? 'sparkles' : 'medkit-outline'}
                                        color={pending ? C.quiet : C.quiet}
                                        title={it.title || it.product_title || tx('Drug')}
                                        subtitle={sub}
                                        right={
                                            <View className="flex-row items-center" style={{ gap: 12 }}>
                                                {pending && canVerify ? (
                                                    <>
                                                        <Pressable onPress={() => startEdit(it)} hitSlop={8} accessibilityLabel={tx('Edit {title}', { title: it.title })}>
                                                            <Ionicons name="create-outline" size={18} color={editing?.id === it.id ? C.quiet : theme.primary} />
                                                        </Pressable>
                                                        <Pressable onPress={() => void verify(it)} hitSlop={8} disabled={verifying === it.id} accessibilityLabel={tx('Verify {title}', { title: it.title })}>
                                                            <Ionicons name="shield-checkmark-outline" size={18} color={C.strong} />
                                                        </Pressable>
                                                    </>
                                                ) : null}
                                                <Pressable onPress={() => remove(it.id)} hitSlop={8} accessibilityLabel={tx('Remove {title}', { title: it.title })}>
                                                    <Ionicons name="close-circle" size={18} color={C.danger} />
                                                </Pressable>
                                            </View>
                                        }
                                    />
                                );
                            })}
                        </Card>
                    ) : !reading ? (
                        <Banner text={tx('Add the drugs below, or scan a paper prescription.')} tone="info" />
                    ) : null}
                    {!reading && !scanning ? (
                        <SheetButton label={rx.images?.length ? tx('Scan the paper prescription again') : tx('Scan a paper prescription')} icon="scan-outline" variant="secondary" onPress={() => setCamera(true)} />
                    ) : null}
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5, marginTop: 4 }}>
                        {editing ? tx('Editing: {value}', { value: editing.ai_written || editing.title }) : tx('Add a drug')}
                    </Text>
                    <CustomTextField label={tx('Drug (preparation)')} value={prepQ} onChangeText={(v) => { setPrepQ(v); setPrep(''); }} placeholder={tx('Search, e.g. Amoxicillin 500mg')} />
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        {preps.map((p) => (
                            <Pressable key={p.id} onPress={() => { setPrep(p.id); setPrepQ(p.title); }} className="rounded-full px-3 py-1.5" style={{ backgroundColor: prep === p.id ? theme.primary : `${theme.primary}12` }}>
                                <Text style={{ color: prep === p.id ? '#fff' : theme.text, fontFamily: theme.font.semibold, fontSize: 13 }}>{p.title}</Text>
                            </Pressable>
                        ))}
                    </View>
                    <ChoiceChips<string> label={tx('Route')} options={lookups.routes.map((r) => ({ value: r.id, label: r.title }))} value={route} onChange={setRoute} />
                    <ChoiceChips<string> label={tx('Frequency')} options={lookups.frequencies.map((r) => ({ value: r.id, label: r.title }))} value={freq} onChange={setFreq} />
                    <FormRow>
                        <CustomTextField label={tx('Dose')} value={dose} onChangeText={(v) => setDose(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" placeholder="e.g. 1" />
                        <CustomTextField label={tx('Days')} value={days} onChangeText={(v) => setDays(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="e.g. 5" />
                    </FormRow>
                </>
            )}
            {err ? <Banner text={err} tone="danger" /> : null}
            <PrescriptionCamera visible={camera} title={tx('Scan paper prescription')} onDone={(pages) => void scan(pages)} onClose={() => setCamera(false)} />
        </Sheet>
    );
}

export function PrescriptionCard({ rx, onPress }: { rx: Prescription; onPress?: () => void }) {
    const { theme } = useListTokens();
    return (
        <Card onPress={onPress}>
            <View className="flex-row items-center" style={{ gap: 10 }}>
                <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: C.a(C.quiet, 0.09) }}>
                    <Ionicons name="medkit-outline" size={19} color={C.quiet} />
                </View>
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('{count} drug{value} ·', { count: rx.items.length, value: rx.items.length === 1 ? '' : 's' })} {rx.prescriber_name ?? tx('Prescriber')}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                        {dateTime(rx.created)}
                        {rx.entity_sub_store_name ? ` · ${rx.entity_sub_store_name}` : ''}
                    </Text>
                </View>
                <Pill label={rx.is_closed ? tx('Closed') : rx.status || tx('Open')} tone={rx.is_closed ? 'success' : 'warning'} />
            </View>
            <ScanPills rx={rx} />
            {rx.items.slice(0, 4).map((it) => (
                <Text key={it.id} style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                    • {it.title || it.product_title} — {[it.dose, it.frequency_title, it.days ? `${it.days}d` : null].filter(Boolean).join(' ')}
                </Text>
            ))}
        </Card>
    );
}

/* ------------------------------------------------------------------ pharmacy desk */

export function PharmacyDesk() {
    const { theme } = useListTokens();
    // Drugs and departments too: pharmacists verify scanned prescriptions from the desk.
    const lookups = useLookups(['stores', 'payments', 'drugs', 'departments']);
    const [view, setView] = useState<'QUEUE' | 'ALL'>('QUEUE');
    const [list, setList] = useState<Prescription[] | null>(null);
    const [open, setOpen] = useState<Prescription | null>(null);

    const load = useCallback(async () => {
        setList(null);
        const res: any = await (view === 'QUEUE' ? hospitalApi.prescriptionQueue() : hospitalApi.allPrescriptions()).catch(() => null);
        setList(rows<Prescription>(res));
    }, [view]);
    useEffect(() => {
        void load();
    }, [load]);

    return (
        <>
            <Tabs<'QUEUE' | 'ALL'>
                value={view}
                onChange={setView}
                options={[
                    { value: 'QUEUE', label: tx('Waiting'), icon: 'time-outline', badge: view === 'QUEUE' ? list?.length || undefined : undefined },
                    { value: 'ALL', label: tx('All prescriptions'), icon: 'documents-outline' },
                ]}
            />
            {!list ? <Loading /> : null}
            {list && !list.length ? <Empty icon="medkit-outline" title={tx('Nothing waiting')} text={tx('Prescriptions written in consultations and wards appear here.')} /> : null}
            {list?.map((rx) => (
                <Card key={rx.id} onPress={() => setOpen(rx)}>
                    <View className="flex-row items-center" style={{ gap: 10 }}>
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{rx.dependant_name}</Text>
                        </View>
                        <GenderAge gender={rx.dependant_gender} age={rx.dependant_age} />
                    </View>
                    <ScanPills rx={rx} />
                    <PrescriptionLines rx={rx} />
                </Card>
            ))}
            <DispenseSheet rx={open} lookups={lookups} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void load(); }} />
        </>
    );
}

/** Scanned prescriptions: being read, or drugs waiting for a pharmacist. */
function ScanPills({ rx }: { rx: Prescription }) {
    const pending = rx.unverified_count ?? 0;
    if (!rx.ai_reading && !pending && rx.ai_status !== 'NEEDS_HUMAN' && rx.ai_status !== 'FAILED') return null;
    return (
        <View className="flex-row flex-wrap" style={{ gap: 6 }}>
            {rx.ai_reading ? <Pill label={tx('AI reading scan')} tone="info" icon="sparkles" /> : null}
            {pending ? <Pill label={tx('{pending} to verify', { pending })} tone="warning" icon="shield-outline" /> : null}
            {!rx.ai_reading && (rx.ai_status === 'NEEDS_HUMAN' || rx.ai_status === 'FAILED') ? <Pill label={tx('Enter scan by hand')} tone="danger" icon="create-outline" /> : null}
        </View>
    );
}

function PrescriptionLines({ rx }: { rx: Prescription }) {
    const { theme } = useListTokens();
    return (
        <View style={{ gap: 3 }}>
            {rx.items.map((it) => (
                <Text key={it.id} style={{ color: it.is_verified === false ? C.quiet : theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>
                    • {it.title || it.product_title} — {[it.dose, it.frequency_title, it.route_title, it.days ? `${it.days} days` : null].filter(Boolean).join(' · ')}
                    {it.is_verified === false ? tx(' (scanned, not verified)') : ''}
                </Text>
            ))}
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                {rx.prescriber_name ?? ''} · {dateTime(rx.created)}
            </Text>
        </View>
    );
}

function DispenseSheet({ rx: given, lookups, onClose, onDone }: { rx: Prescription | null; lookups: Lookups; onClose: () => void; onDone: () => void }) {
    const [fresh, setFresh] = useState<Prescription | null>(null);
    const [reviewing, setReviewing] = useState(false);
    useEffect(() => {
        setFresh(null);
        setReviewing(false);
    }, [given?.id]);
    const rx = fresh && fresh.id === given?.id ? fresh : given;
    const alert = useAlert();
    const { user } = useAuth() as any;
    const [order, setOrder] = useState<PrescriptionOrder | null>(null);
    const [method, setMethod] = useState('');
    const [phone, setPhone] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [err, setErr] = useState<string | null>(null);

    useEffect(() => {
        setOrder(null);
        setErr(null);
        setMethod(lookups.paymentMethods[0]?.id ?? '');
    }, [rx?.id]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!rx) return null;
    const store = rx.entity_sub_store || lookups.subStores[0]?.id || '';
    const methodTitle = lookups.paymentMethods.find((m) => m.id === method)?.title ?? '';
    const needsPhone = /m-?pesa|mobile|airtel/i.test(methodTitle);
    const blocked = !!rx.ai_reading || (rx.unverified_count ?? 0) > 0;

    const openOrder = async () => {
        setBusy('open');
        setErr(null);
        try {
            const res: any = await hospitalApi.openPharmacyOrder(rx.id, store);
            if (isOk(res)) setOrder(res.data.prescription_order);
            else setErr(errorOf(res, tx("The pharmacy order could not be opened.")));
        } finally {
            setBusy(null);
        }
    };
    const close = async () => {
        if (!order) return;
        setBusy('close');
        setErr(null);
        try {
            const res: any = await hospitalApi.closePharmacyOrder(order.id, method, needsPhone ? phone.replace(/\s+/g, '') : undefined);
            if (isOk(res)) {
                await hospitalApi.closePrescription(rx.id, user?.id).catch(() => null);
                alert(tx('Dispensed'), needsPhone ? tx('Payment request sent to the phone.') : tx('Order closed.'), undefined, 'success');
                onDone();
            } else setErr(errorOf(res, tx("The order could not be closed.")));
        } finally {
            setBusy(null);
        }
    };

    return (
        <Sheet visible={!!rx} onClose={onClose} title={rx.dependant_name} subtitle={tx('Prescription · {value}', { value: rx.entity_sub_store_name ?? tx('pharmacy') })}>
            <PrescriptionLines rx={rx} />
            {blocked ? (
                <Banner
                    tone="warning"
                    icon="shield-outline"
                    text={
                        rx.ai_reading
                            ? tx('The AI is still reading the scanned prescription.')
                            : tx('{unverified_count} scanned drug{value} must be verified by a Pharmacist or Pharmaceutical Technologist before dispensing.', { unverified_count: rx.unverified_count, value: rx.unverified_count === 1 ? '' : 's' })
                    }
                    action={rx.dependant ? { label: rx.can_verify ? tx('Check & verify') : tx('Open prescription'), onPress: () => setReviewing(true) } : undefined}
                />
            ) : null}
            {rx.dependant ? (
                <PrescriptionSheet
                    visible={reviewing}
                    onClose={() => setReviewing(false)}
                    dependant={rx.dependant}
                    patientName={rx.dependant_name}
                    admission={rx.admission ?? undefined}
                    lookups={lookups}
                    existing={rx}
                    onChanged={setFresh}
                />
            ) : null}
            {!order ? (
                <SheetButton label={tx('Open pharmacy order')} icon="cart-outline" loading={busy === 'open'} disabled={!store || blocked} onPress={openOrder} />
            ) : (
                <>
                    <Card>
                        <KV label={tx('Order')} value={order.reference_number ?? order.id.slice(0, 8)} />
                        <KV label={tx('Total')} value={money(order.order_total_price)} strong />
                        <KV label={tx('Status')} value={order.is_paid ? 'Paid' : order.status} />
                    </Card>
                    <ChoiceChips<string> label={tx('Payment')} options={lookups.paymentMethods.map((m) => ({ value: m.id, label: m.title }))} value={method} onChange={setMethod} />
                    {needsPhone ? <CustomTextField label={tx('Mobile money number')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712345678" /> : null}
                    <SheetButton label={tx('Close and take payment')} icon="checkmark-done-outline" loading={busy === 'close'} disabled={!method || (needsPhone && !phone.trim())} onPress={close} />
                </>
            )}
            {err ? <Banner text={err} tone="danger" /> : null}
        </Sheet>
    );
}
