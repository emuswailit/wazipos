// components/hospital/Pharmacy.tsx
//
// Prescriptions and the pharmacy desk (api/hospitalApi.ts):
//   PrescriptionSheet  write a prescription: pharmacy store, then drugs (preparation,
//                      route, frequency, dose, days); used from the patient file and wards
//   PrescriptionCard   a prescription with its items
//   PharmacyDesk       the queue: open the pharmacy order for a prescription, then close
//                      it with the payment method (mobile money number when needed)

import hospitalApi, { errorOf, isOk, rows, type Prescription, type PrescriptionOrder } from '@/api/hospitalApi';
import { useAlert } from '@/components/common/AlertProvider';
import { CustomTextField } from '@/components/common/CustomTextField';
import { ChoiceChips, FormRow, SheetButton, useListTokens } from '@/components/common/listScreen';
import { Pressable } from '@/components/common/StablePressable';
import { Banner, Card, dateTime, Empty, KV, Loading, money, Pill, Row, Sheet, Tabs } from '@/components/ui/mobileKit';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, View } from 'react-native';

import { GenderAge, useLookups, type Lookups } from './hospitalShared';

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

    useEffect(() => {
        if (!visible) return;
        setRx(existing ?? null);
        setErr(null);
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
            } else setErr(errorOf(res, 'The prescription could not be started.'));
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
            } else setErr(errorOf(res, 'The drug could not be added.'));
        } finally {
            setBusy(false);
        }
    };

    const remove = async (item: string) => {
        const res: any = await hospitalApi.removePrescriptionItem(item);
        if (isOk(res)) {
            setRx(res.data.hospital_prescription);
            onChanged(res.data.hospital_prescription);
        } else alert('Not removed', errorOf(res, 'Try again.'));
    };

    const preps = lookups.preparations.filter((p) => !prepQ.trim() || p.title.toLowerCase().includes(prepQ.trim().toLowerCase())).slice(0, 12);
    const clinics = lookups.departments.filter((d) => !['PHARMACY', 'LABORATORY', 'RADIOLOGY'].includes(String(d.department_type)));

    return (
        <Sheet
            visible={visible}
            onClose={onClose}
            title={rx ? 'Prescription' : 'New prescription'}
            subtitle={`For ${patientName}${rx?.entity_sub_store_name ? ` · filled at ${rx.entity_sub_store_name}` : ''}`}
            footer={
                rx ? (
                    <SheetButton label="Add drug" icon="add-circle-outline" loading={busy} disabled={!prep || !route || !freq || !dose || !days} onPress={addItem} />
                ) : (
                    <SheetButton label="Start prescription" icon="arrow-forward" loading={busy} disabled={!store || !origin} onPress={start} />
                )
            }
        >
            {!rx ? (
                <>
                    {lookups.subStores.length ? (
                        <ChoiceChips<string> label="Filled at (pharmacy store)" options={lookups.subStores.map((s) => ({ value: s.id, label: s.title }))} value={store} onChange={setStore} />
                    ) : (
                        <Banner text="No pharmacy store (sub-store) set up yet. Add one under Inventory first." tone="warning" />
                    )}
                    <ChoiceChips<string> label="Prescribed from" options={clinics.map((d) => ({ value: d.id, label: d.title }))} value={origin} onChange={setOrigin} />
                </>
            ) : (
                <>
                    {rx.items.length ? (
                        <Card padded={false}>
                            {rx.items.map((it, i) => (
                                <Row
                                    key={it.id}
                                    first={i === 0}
                                    icon="medkit-outline"
                                    color="#f97316"
                                    title={it.title || it.product_title || 'Drug'}
                                    subtitle={[it.dose, it.frequency_title, it.route_title, it.days ? `${it.days} days` : null].filter(Boolean).join(' · ')}
                                    right={
                                        <Pressable onPress={() => remove(it.id)} hitSlop={8}>
                                            <Ionicons name="close-circle" size={18} color="#f43f5e" />
                                        </Pressable>
                                    }
                                />
                            ))}
                        </Card>
                    ) : (
                        <Banner text="Add the drugs below." tone="info" />
                    )}
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 13.5, marginTop: 4 }}>Add a drug</Text>
                    <CustomTextField label="Drug (preparation)" value={prepQ} onChangeText={(v) => { setPrepQ(v); setPrep(''); }} placeholder="Search, e.g. Amoxicillin 500mg" />
                    <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                        {preps.map((p) => (
                            <Pressable key={p.id} onPress={() => { setPrep(p.id); setPrepQ(p.title); }} className="rounded-full px-3 py-1.5" style={{ backgroundColor: prep === p.id ? theme.primary : `${theme.primary}12` }}>
                                <Text style={{ color: prep === p.id ? '#fff' : theme.text, fontFamily: theme.font.semibold, fontSize: 12 }}>{p.title}</Text>
                            </Pressable>
                        ))}
                    </View>
                    <ChoiceChips<string> label="Route" options={lookups.routes.map((r) => ({ value: r.id, label: r.title }))} value={route} onChange={setRoute} />
                    <ChoiceChips<string> label="Frequency" options={lookups.frequencies.map((r) => ({ value: r.id, label: r.title }))} value={freq} onChange={setFreq} />
                    <FormRow>
                        <CustomTextField label="Dose" value={dose} onChangeText={(v) => setDose(v.replace(/[^\d.]/g, ''))} keyboardType="decimal-pad" placeholder="e.g. 1" />
                        <CustomTextField label="Days" value={days} onChangeText={(v) => setDays(v.replace(/[^\d]/g, ''))} keyboardType="number-pad" placeholder="e.g. 5" />
                    </FormRow>
                </>
            )}
            {err ? <Banner text={err} tone="danger" /> : null}
        </Sheet>
    );
}

export function PrescriptionCard({ rx, onPress }: { rx: Prescription; onPress?: () => void }) {
    const { theme } = useListTokens();
    return (
        <Card onPress={onPress}>
            <View className="flex-row items-center" style={{ gap: 10 }}>
                <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: '#f9731618' }}>
                    <Ionicons name="medkit-outline" size={19} color="#f97316" />
                </View>
                <View style={{ flex: 1 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>
                        {rx.items.length} drug{rx.items.length === 1 ? '' : 's'} · {rx.prescriber_name ?? 'Prescriber'}
                    </Text>
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 12 }}>
                        {dateTime(rx.created)}
                        {rx.entity_sub_store_name ? ` · ${rx.entity_sub_store_name}` : ''}
                    </Text>
                </View>
                <Pill label={rx.is_closed ? 'Closed' : rx.status || 'Open'} tone={rx.is_closed ? 'success' : 'warning'} />
            </View>
            {rx.items.slice(0, 4).map((it) => (
                <Text key={it.id} style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                    • {it.title || it.product_title} — {[it.dose, it.frequency_title, it.days ? `${it.days}d` : null].filter(Boolean).join(' ')}
                </Text>
            ))}
        </Card>
    );
}

/* ------------------------------------------------------------------ pharmacy desk */

export function PharmacyDesk() {
    const { theme } = useListTokens();
    const lookups = useLookups(['stores', 'payments']);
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
                    { value: 'QUEUE', label: 'Waiting', icon: 'time-outline', badge: view === 'QUEUE' ? list?.length || undefined : undefined },
                    { value: 'ALL', label: 'All prescriptions', icon: 'documents-outline' },
                ]}
            />
            {!list ? <Loading /> : null}
            {list && !list.length ? <Empty icon="medkit-outline" title="Nothing waiting" text="Prescriptions written in consultations and wards appear here." /> : null}
            {list?.map((rx) => (
                <Card key={rx.id} onPress={() => setOpen(rx)}>
                    <View className="flex-row items-center" style={{ gap: 10 }}>
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{rx.dependant_name}</Text>
                        </View>
                        <GenderAge gender={rx.dependant_gender} age={rx.dependant_age} />
                    </View>
                    <PrescriptionLines rx={rx} />
                </Card>
            ))}
            <DispenseSheet rx={open} lookups={lookups} onClose={() => setOpen(null)} onDone={() => { setOpen(null); void load(); }} />
        </>
    );
}

function PrescriptionLines({ rx }: { rx: Prescription }) {
    const { theme } = useListTokens();
    return (
        <View style={{ gap: 3 }}>
            {rx.items.map((it) => (
                <Text key={it.id} style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 12.5 }}>
                    • {it.title || it.product_title} — {[it.dose, it.frequency_title, it.route_title, it.days ? `${it.days} days` : null].filter(Boolean).join(' · ')}
                </Text>
            ))}
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5 }}>
                {rx.prescriber_name ?? ''} · {dateTime(rx.created)}
            </Text>
        </View>
    );
}

function DispenseSheet({ rx, lookups, onClose, onDone }: { rx: Prescription | null; lookups: Lookups; onClose: () => void; onDone: () => void }) {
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

    const openOrder = async () => {
        setBusy('open');
        setErr(null);
        try {
            const res: any = await hospitalApi.openPharmacyOrder(rx.id, store);
            if (isOk(res)) setOrder(res.data.prescription_order);
            else setErr(errorOf(res, 'The pharmacy order could not be opened.'));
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
                alert('Dispensed', needsPhone ? 'Payment request sent to the phone.' : 'Order closed.', undefined, 'success');
                onDone();
            } else setErr(errorOf(res, 'The order could not be closed.'));
        } finally {
            setBusy(null);
        }
    };

    return (
        <Sheet visible={!!rx} onClose={onClose} title={rx.dependant_name} subtitle={`Prescription · ${rx.entity_sub_store_name ?? 'pharmacy'}`}>
            <PrescriptionLines rx={rx} />
            {!order ? (
                <SheetButton label="Open pharmacy order" icon="cart-outline" loading={busy === 'open'} disabled={!store} onPress={openOrder} />
            ) : (
                <>
                    <Card>
                        <KV label="Order" value={order.reference_number ?? order.id.slice(0, 8)} />
                        <KV label="Total" value={money(order.order_total_price)} strong />
                        <KV label="Status" value={order.is_paid ? 'Paid' : order.status} />
                    </Card>
                    <ChoiceChips<string> label="Payment" options={lookups.paymentMethods.map((m) => ({ value: m.id, label: m.title }))} value={method} onChange={setMethod} />
                    {needsPhone ? <CustomTextField label="Mobile money number" value={phone} onChangeText={setPhone} keyboardType="phone-pad" placeholder="0712345678" /> : null}
                    <SheetButton label="Close and take payment" icon="checkmark-done-outline" loading={busy === 'close'} disabled={!method || (needsPhone && !phone.trim())} onPress={close} />
                </>
            )}
            {err ? <Banner text={err} tone="danger" /> : null}
        </Sheet>
    );
}
