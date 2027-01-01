// components/retailers/retailerPrescriptions/DigitizePrescriptionModal.tsx
//
// Full-screen workspace for digitizing a prescription, shared by:
//   - admins  (client = adminRxClient): add medicines (preparation and/or
//     product) and mark digitized. Admins have no inventory, so they never quote.
//   - pharmacy staff (client = pharmacyRxClient): add medicines and mark
//     digitized; the backend then quotes every medicine they have stock for
//     (they can still adjust a line and re-send the quotation).
// Only the prescription's owner can send it to a pharmacy — exactly one
// (UserPrescriptionDetailsModal), so there is no forward action here.
// AI drafts (backend retailers/utils/rx_ai.py): the AI reads the photo into medicines marked AI,
// unverified. Only a pharmacist or pharmaceutical technologist (`can_approve`) can verify each
// one (or approve them all) — nothing is quoted before. When the AI couldn't read it, they
// transcribe it by hand with the form, or ask the AI to read it again.
// Wide screens: image + medicines left, add-item form right; phones: segments.

import { C } from '@/utils/looks';
import { pharmacyRxClient, type PrescriptionsClient } from '@/api/retailerPrescriptionsApi';
import { AdminAvatarTile, AdminBadgePill, SegmentedControl, SheetButton, useListTokens, webPointer } from '@/components/common/listScreen';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Image, Modal, Platform, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { AddPrescriptionItemForm } from './AddPrescriptionItemForm';
import { aiReading, allowsPartial, isPaidQuotation, itemTitle, kes, myQuotation, needsTranscribing, quoteLineFor, resolveImage, unverifiedItems, type QuoteLine } from './prescriptionsConfig';
import { QuoteItemSheet } from './QuoteItemSheet';
import { FulfilmentChoiceSheet, type FulfilmentChoice } from './FulfilmentChoiceSheet';
import { StockAdviceCard, useStockAdvice } from './StockAdvice';
import type { PrescriptionNormalized } from './RetailerPrescriptionsList';
import { useDeliveryAvailability } from '@/components/deliveries/useDeliveryAvailability';
import { errorText } from '@/utils/apiFeedback';
import { t as tx } from '@/utils/i18n';

interface Props {
    visible: boolean;
    prescription: PrescriptionNormalized | null;
    onClose: () => void;
    /** Called with the fresh prescription after any change. */
    onPrescriptionUpdated?: (prescription: PrescriptionNormalized) => void;
    client?: PrescriptionsClient;
}

type Tab = 'items' | 'form';

/** Cross-platform yes/no prompt (Alert has no web implementation). */
function confirmAsync(title: string, message: string, confirmLabel: string): Promise<boolean> {
    if (Platform.OS === 'web') return Promise.resolve(window.confirm(`${title}\n\n${message}`));
    return new Promise((resolve) => {
        Alert.alert(title, message, [
            { text: tx('Cancel'), style: 'cancel', onPress: () => resolve(false) },
            { text: confirmLabel, onPress: () => resolve(true) },
        ], { cancelable: true, onDismiss: () => resolve(false) });
    });
}


export function DigitizePrescriptionModal({ visible, prescription, onClose, onPrescriptionUpdated, client = pharmacyRxClient }: Props) {
    const { theme, chipBg, divider } = useListTokens();
    const insets = useSafeAreaInsets();
    const { width, height } = useWindowDimensions();
    const isLarge = width >= 900;
    const isAdmin = client.scope === 'admin';

    const [current, setCurrent] = useState<any | null>(prescription);
    const [activeTab, setActiveTab] = useState<Tab>('items');
    const [isImageViewerVisible, setIsImageViewerVisible] = useState(false);
    const [loadingItems, setLoadingItems] = useState(false);
    const [deletingId, setDeletingId] = useState<string | null>(null);
    const [verifyingId, setVerifyingId] = useState<string | null>(null);
    const [rereading, setRereading] = useState(false);
    const [busy, setBusy] = useState<'done' | 'send' | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [quoteTarget, setQuoteTarget] = useState<any | null>(null);
    /** The medicine being corrected in the form (an AI draft or one typed earlier). */
    const [editTarget, setEditTarget] = useState<any | null>(null);
    const [fulfilFor, setFulfilFor] = useState<'done' | 'send' | null>(null);
    const [fulfilError, setFulfilError] = useState<string | null>(null);
    const [approveAll, setApproveAll] = useState(false);
    // Patients are offered delivery only when this pharmacy has delivery persons.
    const delivery = useDeliveryAvailability(visible ? {} : null);

    useEffect(() => {
        setCurrent(prescription);
    }, [prescription]);
    useEffect(() => {
        setNotice(null);
        setError(null);
    }, [prescription?.id]);

    const resolvedId = current?.id || current?.remote_id || current?.key;
    const items: any[] = current?.prescription_items || current?.items || [];
    const quotation = isAdmin ? null : myQuotation(current);
    // Pharmacy: live stock, cost, alternatives and wholesalers for every medicine (rx_stock.py).
    const stock = useStockAdvice(
        resolvedId ? String(resolvedId) : null,
        items.map((i) => `${i.id}:${i.product ?? ''}:${i.preparation ?? ''}:${i.required_unit_quantity ?? ''}`).join(','),
        visible && !isAdmin
    );
    const locked = quotation?.status === 'CHECKOUT' || isPaidQuotation(quotation);

    const applyFresh = useCallback(
        (fresh: any) => {
            setCurrent(fresh);
            onPrescriptionUpdated?.(fresh);
        },
        [onPrescriptionUpdated]
    );

    const refresh = useCallback(async () => {
        if (!resolvedId) return;
        setLoadingItems(true);
        try {
            const res = await client.post({ action: 'GetRetailPrescriptionDetails', prescription_id: String(resolvedId) });
            if (res.ok && res.data?.response_code === 0 && res.data?.prescription) applyFresh(res.data.prescription);
            else setError(errorText(res, tx("Couldn't refresh this prescription.")));
        } catch {
            setError(tx('Couldn\'t refresh. Check your connection.'));
        } finally {
            setLoadingItems(false);
        }
    }, [resolvedId, client, applyFresh]);

    // While the AI is reading, look again every few seconds.
    const reading = !!current && aiReading(current);
    useEffect(() => {
        if (!visible || !reading) return;
        const t = setInterval(() => void refresh(), 5000);
        return () => clearInterval(t);
    }, [visible, reading, refresh]);

    const verifyItem = async (med: any) => {
        setVerifyingId(med.id);
        setError(null);
        try {
            const res = await client.post({ action: 'VerifyPrescriptionItem', prescription_item: String(med.id) });
            if (res.ok && res.data?.response_code === 0 && res.data?.prescription) applyFresh(res.data.prescription);
            else setError(errorText(res, tx("Couldn't verify the medicine.")));
        } catch {
            setError(tx('Network error while verifying.'));
        } finally {
            setVerifyingId(null);
        }
    };

    const readAgain = async () => {
        if (!resolvedId) return;
        setRereading(true);
        setError(null);
        try {
            const res = await client.post({ action: 'ReadPrescriptionWithAI', prescription_id: String(resolvedId) });
            if (res.ok && res.data?.response_code === 0 && res.data?.prescription) {
                applyFresh(res.data.prescription);
                setNotice(res.data.response_message || tx('The AI is reading it.'));
            } else setError(errorText(res, tx("Couldn't send it to the AI.")));
        } catch {
            setError(tx('Network error.'));
        } finally {
            setRereading(false);
        }
    };

    const removeItem = async (med: any) => {
        const ok = await confirmAsync(tx("Remove medicine"), tx("Remove {value} from the prescription?", { value: itemTitle(med) }), 'Remove');
        if (!ok) return;
        setDeletingId(med.id);
        setError(null);
        try {
            const res = await client.post({ action: 'RemoveRetailPrescriptionItem', prescription_item_id: String(med.id) });
            if (res.ok && res.data?.response_code === 0) {
                setEditTarget((t: any) => (t?.id === med.id ? null : t));
                await refresh();
            } else setError(errorText(res, tx("Failed to remove the medicine.")));
        } catch {
            setError(tx('Network error while removing the medicine.'));
        } finally {
            setDeletingId(null);
        }
    };

    /** Returns true on success. `confirm` null = the caller already confirmed (fulfilment sheet). */
    const runAction = async (
        kind: 'done' | 'send',
        action: string,
        confirm: { title: string; message: string; label: string } | null,
        extra: Record<string, any> = {}
    ): Promise<boolean> => {
        if (!resolvedId || busy) return false;
        if (confirm && !(await confirmAsync(confirm.title, confirm.message, confirm.label))) return false;
        setBusy(kind);
        setError(null);
        setFulfilError(null);
        setNotice(null);
        try {
            const res = await client.post({ action, prescription_id: String(resolvedId), ...extra });
            if (res.ok && res.data?.response_code === 0 && res.data?.prescription) {
                applyFresh(res.data.prescription);
                setNotice(res.data.response_message || tx('Done.'));
                return true;
            }
            const msg = errorText(res, tx("That did not work."));
            // Errors show where the person is looking: the fulfilment sheet when it is open.
            if (confirm || !fulfilFor) setError(msg);
            else setFulfilError(msg);
        } catch {
            const msg = "Couldn't reach the server. Check your connection.";
            if (confirm || !fulfilFor) setError(msg);
            else setFulfilError(msg);
        } finally {
            setBusy(null);
        }
        return false;
    };

    // Pharmacy: insist on collection in person, or let the patient choose
    // (and pay shipping for) delivery, before the quotation goes out.
    const confirmFulfilment = async (choice: FulfilmentChoice) => {
        if (!fulfilFor) return;
        const ok = fulfilFor === 'send'
            ? await runAction('send', 'SubmitPrescriptionQuotation', null, { ...choice })
            : await runAction('done', 'MarkPrescriptionDigitized', null, { ...choice, approve_all: approveAll });
        if (ok) setFulfilFor(null);
    };

    if (!current) return null;

    const digitized = current.status === 'DIGITIZED';
    const canApprove = current.can_approve !== false;
    const pendingVerify = unverifiedItems(current).filter((m) => m.product || m.preparation);
    const unmatched = items.filter((m) => !m.product && !m.preparation);
    const transcribe = needsTranscribing(current);
    const heroThumb = resolveImage(current.images?.[0]) ?? null;
    const quotedLines = quotation?.lines ?? [];
    const quotedCount = items.filter((i) => quoteLineFor(quotation, i.id)).length;

    // Pharmacy staff pick collect-in-person vs delivery (the quotation goes out
    // with it); admins have no quotation, so they just confirm.
    const markDone = async () => {
        if (unmatched.length) {
            setError(tx('Choose the preparation or product for {map}: tap Edit on it (or remove it).', { map: unmatched.map((m) => `“${m.ai_written || 'unnamed'}”`).join(', ') }));
            return;
        }
        if (pendingVerify.length) {
            const ok = await confirmAsync(
                tx("Approve the AI draft?"),
                tx("You confirm you have checked {value} against the prescription photo: names, strengths, doses, frequencies, days and quantities.", { value: pendingVerify.length === 1 ? 'the AI-drafted medicine' : `all ${pendingVerify.length} AI-drafted medicines` }),
                tx("I have checked them")
            );
            if (!ok) return;
            setApproveAll(true);
        } else setApproveAll(false);
        if (!isAdmin) {
            setFulfilError(null);
            setFulfilFor('done');
            return;
        }
        void runAction('done', 'MarkPrescriptionDigitized', pendingVerify.length ? null : {
            title: digitized ? tx('Notify the customer again?') : tx('Done digitizing?'),
            message: tx('The customer is told their prescription is digitized. They can then send it to a pharmacy.'),
            label: tx('Notify customer'),
        }, { approve_all: pendingVerify.length > 0 });
    };

    const sendQuote = () => {
        setFulfilError(null);
        setFulfilFor('send');
    };

    const hasOrigin = !!(current.origin_point || current.origin_latitude);
    const canDeliver = hasOrigin && delivery.available;

    const bottomBar = items.length > 0 ? (
        <View style={{ gap: 10, paddingHorizontal: 16, paddingTop: 10, paddingBottom: 10 + (isLarge ? 0 : insets.bottom), borderTopWidth: 1, borderTopColor: divider, backgroundColor: theme.panel }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }} numberOfLines={2}>
                {isAdmin
                    ? tx('{count} medicine{value} · {value2}', { count: items.length, value: items.length === 1 ? '' : 's', value2: digitized ? tx('digitized') : tx('not marked digitized yet') })
                    : tx('{quotedCount} of {count} quoted{value}{value2}{value3}', { quotedCount, count: items.length, value: quotedLines.length ? ` · ${kes(quotation?.order?.total)}` : '', value2: quotation?.status === 'QUOTED' ? (quotation.pickup_required ? tx(' · must collect in person') : tx(' · patient chooses delivery or collection')) : '', value3: locked ? tx(' · customer is paying') : '' })}
            </Text>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
                {!digitized || isAdmin ? (
                    <SheetButton
                        label={digitized ? tx('Notify again') : pendingVerify.length ? tx('Approve & done') : tx('Done digitizing')}
                        icon={digitized ? 'refresh' : 'checkmark-done'}
                        variant={digitized ? 'secondary' : 'primary'}
                        onPress={() => void markDone()}
                        disabled={!canApprove}
                        loading={busy === 'done'}
                        loadingLabel={tx('Saving…')}
                        grow
                    />
                ) : null}
                {!isAdmin && digitized ? (
                    <SheetButton
                        label={quotation?.status === 'QUOTED' ? tx('Re-send quotation') : tx('Send quotation')}
                        icon="paper-plane-outline"
                        onPress={sendQuote}
                        disabled={!quotedLines.length || locked}
                        loading={busy === 'send'}
                        loadingLabel={tx('Sending…')}
                        grow
                    />
                ) : null}
            </View>
        </View>
    ) : null;

    const imageAndItems = (
        <View style={{ flex: 1 }}>
            <ScrollView style={{ flex: 1 }} contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 16 + (isLarge || bottomBar ? 0 : insets.bottom) }} keyboardShouldPersistTaps="handled">
                {notice ? <Banner tone="success" text={notice} /> : null}
                {error ? <Banner tone="danger" text={error} /> : null}
                {locked ? <Banner tone="warning" text={tx('The customer is paying for your quotation, so it can no longer be changed.')} /> : null}
                {!canApprove && !digitized ? (
                    <Banner tone="warning" text={tx('Only a Pharmacist or Pharmaceutical Technologist can digitize or approve prescriptions. Ask your super admin to give you the Pharmacist or Pharmaceutical Technologist role.')} />
                ) : null}
                {reading ? <Banner tone="info" text={tx('The AI is reading the prescription. Its draft will appear here in a minute — you can also start typing the medicines in.')} /> : null}
                {transcribe ? (
                    <View style={{ gap: 8 }}>
                        <Banner
                            tone="danger"
                            text={tx('The AI couldn\'t digitize this one{value}. Read the photo and add the medicines with the form.', { value: current.ai_extraction_error ? `: ${current.ai_extraction_error}` : '' })}
                        />
                        {canApprove && current.images?.length ? (
                            <SheetButton label={tx('Ask the AI to read it again')} icon="sparkles" variant="secondary" onPress={() => void readAgain()} loading={rereading} loadingLabel={tx('Sending…')} />
                        ) : null}
                    </View>
                ) : null}
                {!digitized && pendingVerify.length ? (
                    <Banner
                        tone="warning"
                        text={tx("AI draft: check {value} against the photo. Remove any that are wrong and add the right one; then verify each, or approve them all with “Approve & done”.", { value: pendingVerify.length === 1 ? 'this medicine' : `these ${pendingVerify.length} medicines` })}
                    />
                ) : null}
                {current.ai_notes ? (
                    <View style={{ borderRadius: 14, padding: 12, gap: 4, backgroundColor: chipBg }}>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6, textTransform: 'uppercase' }}>{tx('The AI also read')}</Text>
                        <Text style={{ color: theme.text, fontFamily: theme.font.medium, fontSize: 13.5 }}>{current.ai_notes}</Text>
                    </View>
                ) : null}
                {!isAdmin && stock.data && stock.data.count ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, padding: 12, backgroundColor: chipBg }}>
                        <Ionicons name="cube-outline" size={17} color={theme.primary} />
                        <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.semibold, fontSize: 14 }}>{tx('{in_stock} of {count} in your stock · {total} for what you have', { in_stock: stock.data.in_stock, count: stock.data.count, total: kes(stock.data.total) })}
                        </Text>
                        {stock.loading ? <ActivityIndicator size="small" color={theme.primary} /> : null}
                    </View>
                ) : null}

                <Pressable
                    onPress={() => heroThumb && setIsImageViewerVisible(true)}
                    disabled={!heroThumb}
                    accessibilityRole="imagebutton"
                    accessibilityLabel={tx('Open prescription image')}
                    style={{ height: isLarge ? 300 : 230, borderRadius: 18, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: chipBg, ...(heroThumb ? webPointer : {}) }}
                >
                    {heroThumb ? (
                        <>
                            <Image source={{ uri: heroThumb }} style={{ width: '100%', height: '100%' }} resizeMode="contain" />
                            <View style={{ position: 'absolute', right: 10, bottom: 10, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999, backgroundColor: 'rgba(2,6,23,0.65)' }}>
                                <Ionicons name="expand" size={12} color="#fff" />
                                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 13 }}>{tx('Tap to zoom')}</Text>
                            </View>
                        </>
                    ) : (
                        <>
                            <Ionicons name="document-text-outline" size={36} color={theme.textDark} />
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, marginTop: 6 }}>{tx('No image attached')}</Text>
                        </>
                    )}
                </Pressable>

                <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
                    <Text style={{ flexShrink: 1, color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6, textTransform: 'uppercase', marginLeft: 4 }}>
                        {tx('Medicines ({count})', { count: items.length })}
                    </Text>
                    {loadingItems ? <ActivityIndicator size="small" color={theme.primary} /> : null}
                </View>

                {items.length === 0 && !loadingItems ? (
                    <View style={{ alignItems: 'center', gap: 6, borderRadius: 18, paddingVertical: 28, paddingHorizontal: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: divider }}>
                        <Ionicons name="medkit-outline" size={26} color={theme.textDark} />
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{tx('No medicines yet')}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, textAlign: 'center' }}>
                            {isLarge ? tx('Add them with the form on the right.') : tx('Switch to “Add item” to add medicines.')}
                        </Text>
                    </View>
                ) : (
                    <View style={{ gap: 8 }}>
                        {items.map((med: any, index: number) => (
                            <MedicationRow
                                key={med.id || index}
                                med={med}
                                line={isAdmin ? null : quoteLineFor(quotation, med.id)}
                                showQuote={!isAdmin}
                                quoteDisabled={locked}
                                deleting={deletingId === med.id}
                                verifying={verifyingId === med.id}
                                stock={isAdmin ? null : (
                                    <StockAdviceCard
                                        advice={stock.byItem(med.id)}
                                        loading={stock.loading}
                                        prescriptionItem={String(med.id)}
                                        onOrdered={(m) => setNotice(m)}
                                    />
                                )}
                                canVerify={canApprove && !digitized}
                                onVerify={() => void verifyItem(med)}
                                onQuote={() => setQuoteTarget(med)}
                                onRemove={() => removeItem(med)}
                                canEdit={canApprove}
                                editing={editTarget?.id === med.id}
                                onEdit={() => {
                                    setEditTarget(med);
                                    if (!isLarge) setActiveTab('form');
                                }}
                            />
                        ))}
                    </View>
                )}
            </ScrollView>
            {bottomBar}
        </View>
    );

    const formPanel = (
        <View style={{ flex: 1, backgroundColor: theme.panel }}>
            <AddPrescriptionItemForm
                prescription={current}
                existingItems={items}
                client={client}
                editItem={editTarget}
                onSuccess={() => {
                    setEditTarget(null);
                    void refresh();
                    if (!isLarge) setActiveTab('items');
                }}
                onCancel={
                    editTarget
                        ? () => {
                              setEditTarget(null);
                              if (!isLarge) setActiveTab('items');
                          }
                        : onClose
                }
            />
        </View>
    );

    return (
        <>
            <Modal visible={visible} animationType={isLarge ? 'fade' : 'slide'} transparent={isLarge} statusBarTranslucent onRequestClose={onClose}>
                <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: isLarge ? 'rgba(2,6,23,0.55)' : theme.panel, padding: isLarge ? 24 : 0 }}>
                    <View
                        style={{
                            flex: isLarge ? undefined : 1,
                            width: '100%',
                            maxWidth: isLarge ? 1200 : undefined,
                            height: isLarge ? Math.min(height - 48, 860) : undefined,
                            borderRadius: isLarge ? 24 : 0,
                            overflow: 'hidden',
                            backgroundColor: theme.panel,
                            paddingTop: isLarge ? 0 : insets.top,
                        }}
                    >
                        {/* Header */}
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 16, paddingVertical: 12, borderBottomWidth: 1, borderBottomColor: divider }}>
                            <AdminAvatarTile avatar={{ icon: 'scan-outline', color: theme.primary }} title={tx('Digitize')} size={40} />
                            <View style={{ flex: 1, minWidth: 0 }}>
                                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }} numberOfLines={1}>
                                    {isAdmin ? tx('Digitize prescription') : digitized ? tx('Quote prescription') : tx('Digitize & quote')}
                                </Text>
                                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, marginTop: 1 }} numberOfLines={1}>
                                    {current.patient_name ? tx('Patient: {patient_name}', { patient_name: current.patient_name }) : tx('Unnamed patient')}
                                </Text>
                            </View>
                            {digitized ? <AdminBadgePill badge={{ label: tx('Digitized'), tone: 'success', icon: 'checkmark-done' }} /> : null}
                            <Pressable
                                onPress={onClose}
                                hitSlop={10}
                                accessibilityRole="button"
                                accessibilityLabel={tx('Close')}
                                style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: chipBg, ...webPointer }}
                            >
                                <Ionicons name="close" size={18} color={theme.textDark} />
                            </Pressable>
                        </View>

                        {isLarge ? (
                            <View style={{ flex: 1, flexDirection: 'row' }}>
                                <View style={{ width: '45%', borderRightWidth: 1, borderRightColor: divider, backgroundColor: theme.background }}>{imageAndItems}</View>
                                <View style={{ flex: 1 }}>{formPanel}</View>
                            </View>
                        ) : (
                            <View style={{ flex: 1 }}>
                                <View style={{ paddingHorizontal: 16, paddingVertical: 10 }}>
                                    <SegmentedControl<Tab>
                                        variant="mobile"
                                        options={[
                                            { key: 'items', label: tx('Image & medicines ({count})', { count: items.length }) },
                                            { key: 'form', label: editTarget ? tx('Edit item') : tx('Add item') },
                                        ]}
                                        value={activeTab}
                                        onChange={setActiveTab}
                                    />
                                </View>
                                <View style={{ flex: 1 }}>{activeTab === 'items' ? imageAndItems : formPanel}</View>
                            </View>
                        )}
                    </View>
                </View>
            </Modal>

            {/* Full-screen image viewer */}
            <Modal visible={isImageViewerVisible} transparent animationType="fade" onRequestClose={() => setIsImageViewerVisible(false)}>
                <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.95)' }}>
                    <Pressable
                        onPress={() => setIsImageViewerVisible(false)}
                        accessibilityRole="button"
                        accessibilityLabel={tx('Close image')}
                        style={{ position: 'absolute', zIndex: 2, top: insets.top + 12, right: 16, width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.15)', ...webPointer }}
                    >
                        <Ionicons name="close" size={24} color="#fff" />
                    </Pressable>
                    <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', alignItems: 'center' }} maximumZoomScale={4} minimumZoomScale={1} centerContent>
                        {heroThumb ? <Image source={{ uri: heroThumb }} style={{ width, height: height * 0.85 }} resizeMode="contain" /> : null}
                    </ScrollView>
                </View>
            </Modal>

            {!isAdmin ? (
                <QuoteItemSheet
                    visible={!!quoteTarget}
                    item={quoteTarget}
                    line={quoteTarget ? quoteLineFor(quotation, quoteTarget.id) : null}
                    onClose={() => setQuoteTarget(null)}
                    onSaved={() => void refresh()}
                />
            ) : null}

            {!isAdmin ? (
                <FulfilmentChoiceSheet
                    visible={!!fulfilFor}
                    title={fulfilFor === 'send' ? (quotation?.status === 'QUOTED' ? tx('Re-send quotation') : tx('Send quotation')) : tx('Done digitizing')}
                    submitLabel={fulfilFor === 'send' ? tx('Send quotation') : tx('Notify customer')}
                    initialPickupRequired={quotation?.pickup_required}
                    initialReason={quotation?.pickup_reason}
                    canDeliver={canDeliver}
                    noDeliveryReason={delivery.available ? null : delivery.reason}
                    submitting={!!busy}
                    error={fulfilError}
                    onClose={() => setFulfilFor(null)}
                    onConfirm={confirmFulfilment}
                />
            ) : null}
        </>
    );
}

const BANNER = {
    success: { get fg() { return C.strong; }, get bg() { return C.a(C.strong, 0.1); }, icon: 'checkmark-circle' as const },
    danger: { get fg() { return C.danger; }, get bg() { return C.a(C.danger, 0.08); }, icon: 'alert-circle' as const },
    warning: { get fg() { return C.quiet; }, get bg() { return C.a(C.quiet, 0.12); }, icon: 'alert-circle-outline' as const },
    info: { get fg() { return C.strong; }, get bg() { return C.a(C.strong, 0.1); }, icon: 'sparkles' as const },
};

function Banner({ tone, text }: { tone: keyof typeof BANNER; text: string }) {
    const { theme } = useListTokens();
    const t = BANNER[tone];
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, padding: 12, backgroundColor: t.bg }}>
            <Ionicons name={t.icon} size={17} color={t.fg} />
            <Text style={{ flex: 1, color: t.fg, fontFamily: theme.font.medium, fontSize: 14 }}>{text}</Text>
        </View>
    );
}

function MedicationRow({
    med,
    line,
    showQuote,
    quoteDisabled,
    deleting,
    verifying,
    stock,
    canVerify,
    onVerify,
    onQuote,
    onRemove,
    canEdit,
    editing,
    onEdit,
}: {
    med: any;
    line: QuoteLine | null;
    showQuote: boolean;
    quoteDisabled: boolean;
    deleting: boolean;
    verifying: boolean;
    stock?: React.ReactNode;
    canVerify: boolean;
    onVerify: () => void;
    onQuote: () => void;
    onRemove: () => void;
    canEdit: boolean;
    editing: boolean;
    onEdit: () => void;
}) {
    const { theme, chipBg } = useListTokens();
    const name = itemTitle(med);
    const required = Number(med.required_unit_quantity) || 0;
    const dosing = [med.dose, med.days ? `${med.days} days` : '', required ? `Qty ${required}` : ''].filter(Boolean).join(' · ');
    const how = [med.frequency_title, med.route_title].filter(Boolean).join(' · ');
    const bought = Number(med.bought_quantity) || 0;
    const fromAI = med.source === 'AI';
    const verified = med.is_verified === 'true' || med.is_verified === true;
    const matched = !!(med.product || med.preparation);
    const unverified = !verified;

    return (
        <View style={{ borderRadius: 16, padding: 12, gap: 8, backgroundColor: chipBg, borderWidth: 1.5, borderColor: editing ? theme.primary : 'transparent' }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <AdminAvatarTile avatar={{ icon: 'medical-outline' }} title={name} size={42} />
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }} numberOfLines={2}>
                        {name}
                    </Text>
                    {dosing ? (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, marginTop: 1 }} numberOfLines={1}>
                            {dosing}
                        </Text>
                    ) : null}
                    {how ? (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, marginTop: 1 }} numberOfLines={1}>
                            {how}
                        </Text>
                    ) : null}
                </View>
                {canEdit ? (
                    <Pressable
                        onPress={onEdit}
                        hitSlop={8}
                        accessibilityRole="button"
                        accessibilityLabel={tx('Edit {name}', { name })}
                        style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: editing ? theme.primary : C.a(C.strong, 0.1), ...webPointer }}
                    >
                        <Ionicons name="create-outline" size={16} color={editing ? '#ffffff' : theme.primary} />
                    </Pressable>
                ) : null}
                <Pressable
                    onPress={onRemove}
                    disabled={deleting}
                    hitSlop={8}
                    accessibilityRole="button"
                    accessibilityLabel={tx('Remove {name}', { name })}
                    style={{ width: 36, height: 36, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: C.a(C.danger, 0.1), ...webPointer }}
                >
                    {deleting ? <ActivityIndicator size="small" color={C.danger} /> : <Ionicons name="trash-outline" size={16} color={C.danger} />}
                </Pressable>
            </View>
            {stock ? <View style={{ paddingLeft: 54 }}>{stock}</View> : null}
            {fromAI && (med.ai_written || med.ai_note) ? (
                <View style={{ gap: 2, paddingLeft: 54 }}>
                    {med.ai_written ? (
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Written: “{ai_written}”', { ai_written: med.ai_written })}</Text>
                    ) : null}
                    {med.ai_note ? <Text style={{ color: C.quiet, fontFamily: theme.font.medium, fontSize: 13 }}>{tx('Check: {ai_note}', { ai_note: med.ai_note })}</Text> : null}
                </View>
            ) : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 }}>
                {fromAI ? (
                    <AdminBadgePill
                        badge={{
                            label: `AI${med.ai_confidence ? ` · ${String(med.ai_confidence).toLowerCase()} confidence` : ''}`,
                            tone: med.ai_confidence === 'LOW' ? 'warning' : 'info',
                            icon: 'sparkles',
                        }}
                    />
                ) : null}
                {verified ? (
                    <AdminBadgePill badge={{ label: med.verified_by_name ? tx('Verified · {verified_by_name}', { verified_by_name: med.verified_by_name }) : tx('Verified'), tone: 'success', icon: 'shield-checkmark' }} />
                ) : !matched ? (
                    <AdminBadgePill badge={{ label: tx('Not in WaziPOS yet — Edit to choose a preparation or product'), tone: 'warning', icon: 'alert-circle' }} />
                ) : (
                    <AdminBadgePill badge={{ label: tx('Not verified'), tone: 'warning', icon: 'alert-circle' }} />
                )}
                {unverified && matched && canVerify ? (
                    <Pressable onPress={onVerify} disabled={verifying} hitSlop={6} style={{ ...webPointer }}>
                        {verifying ? (
                            <ActivityIndicator size="small" color={theme.primary} />
                        ) : (
                            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{tx('Verify')}</Text>
                        )}
                    </Pressable>
                ) : null}
                <AdminBadgePill badge={allowsPartial(med) ? { label: tx('Partial purchase OK'), tone: 'info' } : { label: tx('Full dose only'), tone: 'neutral' }} />
                {bought ? <AdminBadgePill badge={{ label: tx("{bought} bought", { bought }), tone: 'success', icon: 'checkmark' }} /> : null}
                {showQuote ? (
                    line ? (
                        <AdminBadgePill badge={{ label: tx('Quoted {quantity} × {unit_price}', { quantity: line.quantity, unit_price: kes(line.unit_price) }), tone: 'primary', icon: 'pricetag' }} />
                    ) : (
                        <AdminBadgePill badge={{ label: tx('Not quoted'), tone: 'neutral' }} />
                    )
                ) : null}
                {showQuote ? (
                    <Pressable onPress={onQuote} disabled={quoteDisabled || unverified} hitSlop={6} style={{ marginLeft: 'auto', opacity: quoteDisabled || unverified ? 0.4 : 1, ...webPointer }}>
                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13.5 }}>{line ? tx('Edit quote') : tx('Quote')}</Text>
                    </Pressable>
                ) : null}
            </View>
        </View>
    );
}
