// components/common/RecordPaymentModal.tsx

// SHELVED 2026-12-30: original code, kept to restore
// import CreditOffer from '@/components/credit/CreditOffer';
import { C } from '@/utils/looks';
import { useAuth } from '@/context/AuthContext';
import { NoMobileMoneyNote } from '@/components/common/MobileMoneyGate';
import {
    CUSTOMER_ORDER_PAYMENT_CONFIG,
    useRecordPayment,
    type PaymentMethod,
    type RecordPaymentConfig,
} from '@/hooks/useRecordPayment';
import { AlertTriangle, CheckCircle2, Smartphone, X, XCircle } from 'lucide-react-native';
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { t } from '@/utils/i18n';

interface Props {
    isOpen: boolean;
    orderId: string;
    orderRef: string;
    config?: RecordPaymentConfig;
    /** Buyers: the business being paid (no mobile money when it has no business wallet). */
    sellerId?: string | null;
    onClose: () => void;
    onRefreshParentLedger?: () => void;
    onSuccess?: (ctx: { method: PaymentMethod | null }) => void | Promise<void>;
    /** The order as the server returned it after the request (to update the screen at once). */
    onOrderUpdated?: (rawOrder: any) => void;
}

const MOBILE_MONEY_TITLE = 'MOBILE MONEY';

export default function RecordPaymentModal({
    isOpen,
    orderId,
    orderRef,
    config = CUSTOMER_ORDER_PAYMENT_CONFIG,
    sellerId,
    onClose,
    onRefreshParentLedger,
    onSuccess,
    onOrderUpdated,
}: Props) {
    const { theme, isDarkMode, token } = useAuth();

    const borderColor = isDarkMode ? C.nightLine : C.line;
    const inputBg = isDarkMode ? C.nightPanel : C.mist;

    const {
        sellerMobileMoney,
        paymentMethods,
        selectedMethod,
        setSelectedMethod,
        mobileNumber,
        setMobileNumber,
        isLoadingMethods,
        methodsError,
        reloadMethods,
        errorMessage,
        clearError,
        submit,
    } = useRecordPayment(orderId, config, sellerId);

    // Nothing to choose from when the dialog opens (first launch with no saved
    // copy, or the start-up fetch failed): fetch the methods again.
    const noMethods = paymentMethods.length === 0;
    useEffect(() => {
        if (isOpen && noMethods && !isLoadingMethods) void reloadMethods();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen]);

    const [loading, setLoading] = useState(false);
    const [waitingForPin, setWaitingForPin] = useState(false);
    const [success, setSuccess] = useState(false);
    const [timedOut, setTimedOut] = useState(false);
    const [failed, setFailed] = useState(false);
    const [paymentDescription, setPaymentDescription] = useState<string | null>(null);
    const [lastWsData, setLastWsData] = useState<any>(null);
    const [countdown, setCountdown] = useState(60);
    const [promptSent, setPromptSent] = useState(false);

    const wsRef = useRef<WebSocket | null>(null);
    const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const countdownRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const waitingForPinRef = useRef(false);
    const timedOutRef = useRef(false);

    useEffect(() => { waitingForPinRef.current = waitingForPin; }, [waitingForPin]);
    useEffect(() => { timedOutRef.current = timedOut; }, [timedOut]);

    useEffect(() => {
        if (!isOpen) {
            wsRef.current?.close();
            if (timeoutRef.current) clearTimeout(timeoutRef.current);
            if (countdownRef.current) clearInterval(countdownRef.current);

            setTimeout(() => {
                setLoading(false);
                setWaitingForPin(false);
                setSuccess(false);
                setTimedOut(false);
                setFailed(false);
                setPaymentDescription(null);
                setLastWsData(null);
                setCountdown(60);
                setPromptSent(false);
                clearError();
            }, 300);
        }
    }, [isOpen]);

    const startTimeout = () => {
        setCountdown(60);
        if (countdownRef.current) clearInterval(countdownRef.current);

        countdownRef.current = setInterval(() => {
            setCountdown((prev) => {
                if (prev <= 1) {
                    if (countdownRef.current) clearInterval(countdownRef.current);
                    return 0;
                }
                return prev - 1;
            });
        }, 1000);

        timeoutRef.current = setTimeout(() => {
            wsRef.current?.close();
            setWaitingForPin(false);
            setTimedOut(true);
        }, 60000);
    };

    const handleSubmit = async () => {
        if (!selectedMethod) return;

        setLoading(true);
        setTimedOut(false);
        setFailed(false);
        setPaymentDescription(null);
        setLastWsData(null);
        clearError();

        try {
            const resData = await submit();
            setLoading(false);

            const returnedOrder = resData?.[config.responseKey ?? 'customer_order'];
            if (returnedOrder && typeof onOrderUpdated === 'function') onOrderUpdated(returnedOrder);

            if (resData?.payment?.status === "SUCCESS") {
                setSuccess(true);
                if (typeof onSuccess === 'function') onSuccess({ method: selectedMethod });
                if (typeof onRefreshParentLedger === 'function') onRefreshParentLedger();
                return;
            }

            if (resData?.payment?.status === "FAILED") {
                setFailed(true);
                setPaymentDescription(resData?.payment?.description || t("The payment was rejected."));
                return;
            }

            const titleUpper = selectedMethod.title.toUpperCase();
            const isMobileMoney = titleUpper.includes('MOBILE') || titleUpper.includes('M-PESA') || titleUpper.includes('MPESA');

            if (isMobileMoney) {
                // Can't follow it live (no status socket for this order type, or
                // the server sent no reference): the prompt is on the phone and
                // the order list shows Paid once the payment is confirmed.
                if (!config.buildPaymentStatusWsUrl || !resData?.extracted_reference_number || !token) {
                    setPromptSent(true);
                    if (typeof onRefreshParentLedger === 'function') onRefreshParentLedger();
                    return;
                }

                const finalRefToPoll = resData.extracted_reference_number;

                setWaitingForPin(true);
                startTimeout();

                const baseWsUrl = config.buildPaymentStatusWsUrl!(encodeURIComponent(String(finalRefToPoll)));
                const wsUrl = `${baseWsUrl}?token=${encodeURIComponent(token)}`;

                wsRef.current = new WebSocket(wsUrl);
                // The server checks every ~5 s and only treats a non-PENDING
                // status as final from its 3rd check: right after the order is
                // created its reference may not be visible yet (NOT_FOUND).
                let notFoundSeen = 0;

                wsRef.current.onmessage = (event) => {
                    try {
                        const data = JSON.parse(event.data);
                        if (data.payment) {
                            const rawStatus = data.payment.status?.toUpperCase();
                            if (rawStatus === "NOT_FOUND" && ++notFoundSeen < 3) return; // still settling
                            setLastWsData(data.payment);
                            const wsStatus = rawStatus;
                            const wsDescription =
                                data.payment.description ||
                                data.payment.jambopay_response?.description ||
                                t("The payment was cancelled or rejected.");

                            setPaymentDescription(wsDescription);

                            if (wsStatus === "SUCCESS") {
                                if (timeoutRef.current) clearTimeout(timeoutRef.current);
                                if (countdownRef.current) clearInterval(countdownRef.current);
                                wsRef.current?.close();
                                setWaitingForPin(false);
                                setSuccess(true);
                                if (typeof onSuccess === 'function') onSuccess({ method: selectedMethod });
                                if (typeof onRefreshParentLedger === 'function') onRefreshParentLedger();
                            } else if (wsStatus && wsStatus !== "PENDING") {
                                if (timeoutRef.current) clearTimeout(timeoutRef.current);
                                if (countdownRef.current) clearInterval(countdownRef.current);
                                wsRef.current?.close();
                                setWaitingForPin(false);
                                setFailed(true);
                            }
                        }
                    } catch (err) {
                        console.warn("[RecordPaymentModal] unreadable status message:", err);
                    }
                };

                wsRef.current.onclose = (event) => {
                    if (waitingForPinRef.current && !timedOutRef.current && !failed) {
                        if (timeoutRef.current) clearTimeout(timeoutRef.current);
                        if (countdownRef.current) clearInterval(countdownRef.current);
                        setWaitingForPin(false);
                        if (event.code !== 1000) {
                            setFailed(true);
                            setPaymentDescription(t("Connection dropped unexpectedly."));
                        }
                    }
                };
            } else {
                setSuccess(true);
                if (typeof onSuccess === 'function') onSuccess({ method: selectedMethod });
                if (typeof onRefreshParentLedger === 'function') onRefreshParentLedger();
            }
        } catch (err: any) {
            console.warn("[RecordPaymentModal] payment not started:", err?.message ?? err);
            setLoading(false);
            // The screen was out of date (paid elsewhere): reload the list.
            if (/already paid/i.test(String(err?.message ?? '')) && typeof onRefreshParentLedger === 'function') {
                onRefreshParentLedger();
            }
        }
    };

    const handleCancelWait = () => {
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        if (countdownRef.current) clearInterval(countdownRef.current);
        wsRef.current?.close();
        onClose();
    };

    const handleRetry = () => {
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        if (countdownRef.current) clearInterval(countdownRef.current);
        wsRef.current?.close();
        setWaitingForPin(false);
        setTimedOut(false);
        setFailed(false);
        setPaymentDescription(null);
        setLastWsData(null);
        setCountdown(60);
        clearError();
    };

    if (!isOpen) return null;

    const isMobileMoney = selectedMethod?.title === MOBILE_MONEY_TITLE;
    const submitDisabled = loading || isLoadingMethods || !selectedMethod || (isMobileMoney && !mobileNumber.trim());

    return (
        <Modal visible={isOpen} transparent animationType="fade" onRequestClose={!loading && !waitingForPin ? onClose : undefined}>
            <KeyboardAvoidingView
                className="flex-1 items-center justify-center bg-black/60"
                behavior={Platform.OS === 'ios' ? 'padding' : undefined}
                style={{ padding: 16 }}
            >
                <View
                    className="w-full sm:max-w-[480px] rounded-2xl border flex-col overflow-hidden"
                    style={{
                        backgroundColor: theme.panel,
                        borderColor,
                        maxHeight: (Platform.OS === 'web' ? '85vh' : '90%') as any
                    }}
                >
                    {/* 🟢 Header (Fixed) */}
                    <View className="flex-row items-center justify-between gap-3 p-4 sm:p-5 border-b flex-shrink-0" style={{ borderBottomColor: borderColor }}>
                        <View className="flex-1 mr-4 min-w-0">
                            <Text className="text-base sm:text-lg font-bold" style={{ fontFamily: theme.font.bold, color: theme.text }}>
                                {t('Record payment')}
                            </Text>
                            <Text className="mt-0.5 uppercase tracking-widest text-[10px]" style={{ fontFamily: theme.font.mono, color: theme.textDark }} numberOfLines={1}>
                                {orderRef}
                            </Text>
                        </View>
                        <Pressable onPress={onClose} disabled={loading || waitingForPin} className="p-1.5 sm:p-2 rounded-full bg-slate-100 dark:bg-slate-800">
                            <X size={18} color={theme.textDark} />
                        </Pressable>
                    </View>

                    {/* 🟢 Body (Scrollable) */}
                    {/* Sized by its content and shrinks only at the card's maxHeight: the card has
                        no fixed height, so flex: 1 here collapses to 0 on Android (empty dialog). */}
                    <ScrollView style={{ flexGrow: 0, flexShrink: 1 }} contentContainerStyle={{ padding: 16 }} keyboardShouldPersistTaps="handled">
                        {success ? (
                            <View className="flex-1 items-center justify-center py-8">
                                <CheckCircle2 size={52} color={C.strong} />
                                <Text className="mt-4 text-lg font-bold" style={{ fontFamily: theme.font.bold, color: theme.text }}>
                                    {t('Payment Successful!')}
                                </Text>
                                <Text className="mt-2 text-center text-[13px]" style={{ fontFamily: theme.font.regular, color: theme.textDark }}>
                                    {t('The order has been paid.')}
                                </Text>
                                <Pressable onPress={onClose} className="mt-8 px-8 py-3 rounded-xl border" style={{ borderColor }}>
                                    <Text className="uppercase tracking-wide text-[12px] font-bold" style={{ color: theme.textDark, fontFamily: theme.font.bold }}>
                                        {t('Close')}
                                    </Text>
                                </Pressable>
                            </View>
                        ) : promptSent ? (
                            <View className="flex-1 items-center justify-center py-8">
                                <Smartphone size={52} color={theme.primary} />
                                <Text className="mt-4 text-lg font-bold" style={{ fontFamily: theme.font.bold, color: theme.text }}>
                                    {t('Check your phone')}
                                </Text>
                                <Text className="mt-2 text-center text-[13px]" style={{ fontFamily: theme.font.regular, color: theme.textDark }}>
                                    {t('Enter your PIN on the payment prompt. The order shows as Paid once the payment is confirmed (this can take a couple of minutes).')}
                                </Text>
                                <Pressable onPress={onClose} className="mt-8 px-8 py-3 rounded-xl border" style={{ borderColor }}>
                                    <Text className="uppercase tracking-wide text-[12px] font-bold" style={{ color: theme.textDark, fontFamily: theme.font.bold }}>
                                        {t('Close')}
                                    </Text>
                                </Pressable>
                            </View>
                        ) : failed ? (
                            <View className="flex-1 items-center justify-center py-4">
                                <XCircle size={52} color={C.danger} />
                                <Text className="mt-4 text-base sm:text-lg font-bold" style={{ fontFamily: theme.font.bold, color: theme.text }}>
                                    {t('Payment Failed')}
                                </Text>
                                <View className="mt-4 p-4 rounded-xl w-full border flex-row justify-between gap-3 items-center" style={{ backgroundColor: inputBg, borderColor: borderColor }}>
                                    <View>
                                        <Text className="text-[10px] font-bold uppercase tracking-widest mb-1" style={{ fontFamily: theme.font.bold, color: theme.textDark }}>
                                            {t('Status')}
                                        </Text>
                                        <Text className="text-sm font-bold uppercase" style={{ fontFamily: theme.font.bold, color: C.danger }}>
                                            {lastWsData?.status || t('FAILED')}
                                        </Text>
                                    </View>
                                    <View className="w-2/3 pl-4 border-l" style={{ borderLeftColor: borderColor }}>
                                        <Text className="text-[10px] font-bold uppercase tracking-widest mb-1" style={{ fontFamily: theme.font.bold, color: theme.textDark }}>
                                            {t('Description')}
                                        </Text>
                                        <Text className="text-sm font-medium" style={{ fontFamily: theme.font.medium, color: theme.text }}>
                                            {lastWsData?.description || paymentDescription || t('No description provided.')}
                                        </Text>
                                    </View>
                                </View>
                                <View className="flex-col sm:flex-row gap-3 w-full mt-8">
                                    <Pressable onPress={handleCancelWait} className="flex-1 py-3 rounded-xl border items-center justify-center" style={{ borderColor }}>
                                        <Text className="uppercase tracking-wide text-[12px] font-bold" style={{ color: theme.textDark, fontFamily: theme.font.bold }}>{t('Close')}</Text>
                                    </Pressable>
                                    <Pressable onPress={handleRetry} className="flex-1 py-3 rounded-xl items-center justify-center" style={{ backgroundColor: theme.primary }}>
                                        <Text className="uppercase tracking-wide text-[12px] font-bold text-white" style={{ fontFamily: theme.font.bold }}>{t('Try Again')}</Text>
                                    </Pressable>
                                </View>
                            </View>
                        ) : timedOut ? (
                            <View className="flex-1 items-center justify-center py-4">
                                <AlertTriangle size={52} color={C.quiet} />
                                <Text className="mt-4 text-base sm:text-lg font-bold" style={{ fontFamily: theme.font.bold, color: theme.text }}>
                                    {t('Request Timed Out')}
                                </Text>
                                <View className="mt-4 p-4 rounded-xl w-full border flex-row justify-between gap-3 items-center" style={{ backgroundColor: inputBg, borderColor: borderColor }}>
                                    <View>
                                        <Text className="text-[10px] font-bold uppercase tracking-widest mb-1" style={{ fontFamily: theme.font.bold, color: theme.textDark }}>
                                            {t('Status')}
                                        </Text>
                                        <Text className="text-sm font-bold uppercase" style={{ fontFamily: theme.font.bold, color: C.quiet }}>
                                            {lastWsData?.status || t('PENDING')}
                                        </Text>
                                    </View>
                                    <View className="w-2/3 pl-4 border-l" style={{ borderLeftColor: borderColor }}>
                                        <Text className="text-[10px] font-bold uppercase tracking-widest mb-1" style={{ fontFamily: theme.font.bold, color: theme.textDark }}>
                                            {t('Description')}
                                        </Text>
                                        <Text className="text-sm font-medium" style={{ fontFamily: theme.font.medium, color: theme.text }}>
                                            {lastWsData?.description || paymentDescription || t('We didn\'t receive a confirmation from your phone.')}
                                        </Text>
                                    </View>
                                </View>
                                <View className="flex-col sm:flex-row gap-3 w-full mt-8">
                                    <Pressable onPress={handleCancelWait} className="flex-1 py-3 rounded-xl border items-center justify-center" style={{ borderColor }}>
                                        <Text className="uppercase tracking-wide text-[12px] font-bold" style={{ color: theme.textDark, fontFamily: theme.font.bold }}>{t('Close')}</Text>
                                    </Pressable>
                                    <Pressable onPress={handleRetry} className="flex-1 py-3 rounded-xl items-center justify-center" style={{ backgroundColor: theme.primary }}>
                                        <Text className="uppercase tracking-wide text-[12px] font-bold text-white" style={{ fontFamily: theme.font.bold }}>{t('Try Again')}</Text>
                                    </Pressable>
                                </View>
                            </View>
                        ) : waitingForPin ? (
                            <View className="flex-1 items-center justify-center py-4">
                                <ActivityIndicator size="large" color={theme.primary} />
                                <Text className="mt-4 text-base sm:text-lg font-bold" style={{ fontFamily: theme.font.bold, color: theme.text }}>
                                    {t('Check your phone')}
                                </Text>
                                <Text className="mt-2 text-center text-[13px] px-4" style={{ fontFamily: theme.font.regular, color: theme.textDark }}>
                                    {t('Please enter your PIN to authorize the')} {lastWsData?.payment_method_title || t('mobile money')} {t('payment.')}
                                </Text>
                                <Text className="mt-4 text-center text-[11px] font-bold" style={{ fontFamily: theme.font.bold, color: C.quiet }}>
                                    {t('Time remaining: {countdown}s', { countdown })}
                                </Text>
                                {paymentDescription && (
                                    <Text className="mt-2 text-center text-xs italic" style={{ fontFamily: theme.font.medium, color: theme.textDark }}>
                                        {t('Status: {paymentDescription}', { paymentDescription })}
                                    </Text>
                                )}
                                <View className="flex-col sm:flex-row gap-3 w-full mt-8">
                                    <Pressable onPress={handleCancelWait} className="flex-1 py-3 rounded-xl border items-center justify-center" style={{ borderColor }}>
                                        <Text className="uppercase tracking-wide text-[12px] font-bold" style={{ color: theme.textDark, fontFamily: theme.font.bold }}>{t('Cancel')}</Text>
                                    </Pressable>
                                    <Pressable onPress={handleRetry} className="flex-1 py-3 rounded-xl items-center justify-center" style={{ backgroundColor: theme.background }}>
                                        <Text className="uppercase tracking-wide text-[12px] font-bold" style={{ color: theme.primary, fontFamily: theme.font.bold }}>{t('Retry')}</Text>
                                    </Pressable>
                                </View>
                            </View>
                        ) : (
                            <>
                                {
                                // SHELVED 2026-12-30: original code, kept to restore
                                // {/* WaziPOS Credit: a lender pays this order now; the buyer repays later. */}
                                // {config.creditKind ? (
                                //     <CreditOffer
                                //         kind={config.creditKind}
                                //         orderId={orderId}
                                //         onPaid={() => {
                                //             onRefreshParentLedger?.();
                                //             void onSuccess?.({ method: null });
                                //         }}
                                //     />
                                // ) : null}
                                // END SHELVED
                                }
                                {sellerMobileMoney === 'no' ? (
                                    <NoMobileMoneyNote />
                                ) : (isLoadingMethods || sellerMobileMoney === 'checking') && noMethods ? (
                                    <View className="py-8 items-center">
                                        <ActivityIndicator color={theme.primary} />
                                    </View>
                                ) : noMethods ? (
                                    <View className="py-6 items-center">
                                        <Text className="text-center" style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: theme.fontSize.sm }}>
                                            {t('No payment methods loaded')}
                                        </Text>
                                        <Text className="text-center mt-1 px-2" style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: theme.fontSize.xs }}>{t('{value}Check your connection and try again.', { value: methodsError ? `${methodsError} ` : '' })}
                                        </Text>
                                        <Pressable onPress={() => void reloadMethods()} className="mt-4 px-5 py-2.5 rounded-xl items-center justify-center" style={{ backgroundColor: theme.primary }}>
                                            <Text className="uppercase tracking-wide text-[12px] font-bold text-white" style={{ fontFamily: theme.font.bold }}>{t('Try again')}</Text>
                                        </Pressable>
                                    </View>
                                ) : (
                                    <>
                                        <Text className="uppercase tracking-widest mb-2" style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12 }}>
                                            {t('Settlement method')}
                                        </Text>
                                        {paymentMethods.map((m) => {
                                            const active = selectedMethod?.id === m.id;
                                            return (
                                                <Pressable
                                                    key={m.id}
                                                    disabled={loading}
                                                    onPress={() => setSelectedMethod(m)}
                                                    className="py-3 px-3 rounded-xl border mb-2 flex-row items-center justify-between gap-3"
                                                    style={{ borderColor: active ? theme.primary : borderColor, backgroundColor: active ? `${theme.primary}10` : 'transparent', opacity: loading ? 0.6 : 1 }}
                                                >
                                                    <Text style={{ color: theme.text, fontFamily: active ? theme.font.bold : theme.font.medium, fontSize: theme.fontSize.sm, flex: 1, minWidth: 0 }} numberOfLines={1}>
                                                        {m.title || t('Payment Method')}
                                                    </Text>
                                                    <View className="w-4 h-4 rounded-full border-2 ml-2" style={{ borderColor: active ? theme.primary : theme.textDark, backgroundColor: active ? theme.primary : 'transparent' }} />
                                                </Pressable>
                                            );
                                        })}

                                        {isMobileMoney ? (
                                            <View className="mt-3">
                                                <Text className="uppercase tracking-widest mb-2" style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12 }}>
                                                    {t('Mobile money phone number')}
                                                </Text>
                                                <View className="flex-row items-center rounded-xl border px-3 h-11" style={{ borderColor, backgroundColor: inputBg }}>
                                                    <Smartphone size={16} color={theme.textDark} />
                                                    <TextInput
                                                        value={mobileNumber}
                                                        onChangeText={setMobileNumber}
                                                        editable={!loading}
                                                        placeholder="07XXXXXXXX"
                                                        placeholderTextColor={C.subtle}
                                                        keyboardType="phone-pad"
                                                        autoCorrect={false}
                                                        className="flex-1 h-full ml-2 text-sm outline-none"
                                                        style={{ color: theme.text, fontFamily: theme.font.medium }}
                                                    />
                                                </View>
                                            </View>
                                        ) : null}

                                        {errorMessage ? (
                                            <View className="rounded-xl px-3 py-2.5 mt-3 border" style={{ backgroundColor: C.a(C.danger, 0.08), borderColor: C.a(C.danger, 0.2) }}>
                                                <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: theme.fontSize.xs }}>{errorMessage}</Text>
                                            </View>
                                        ) : null}
                                    </>
                                )}
                            </>
                        )}
                    </ScrollView>

                    {/* 🟢 Footer (Fixed) */}
                    {!waitingForPin && !success && !promptSent && !timedOut && !failed && (
                        <View className="p-4 sm:p-5 border-t flex-row justify-end gap-3 flex-shrink-0" style={{ borderTopColor: borderColor }}>
                            <Pressable onPress={onClose} disabled={loading} className="px-5 py-2.5 rounded-xl border items-center justify-center" style={{ borderColor }}>
                                <Text className="uppercase tracking-wide text-[12px] font-bold" style={{ color: theme.textDark, fontFamily: theme.font.bold }}>
                                    {t('Cancel')}
                                </Text>
                            </Pressable>
                            <Pressable
                                onPress={handleSubmit}
                                disabled={submitDisabled}
                                className="px-6 py-2.5 rounded-xl flex-row items-center justify-center gap-2"
                                style={{ backgroundColor: theme.primary, opacity: submitDisabled ? 0.7 : 1 }}
                            >
                                {loading ? (
                                    <ActivityIndicator size="small" color="#fff" />
                                ) : (
                                    <Text className="uppercase tracking-wide text-white text-[12px] font-bold" style={{ fontFamily: theme.font.bold }}>
                                        {t('Record Payment')}
                                    </Text>
                                )}
                            </Pressable>
                        </View>
                    )}
                </View>
            </KeyboardAvoidingView>
        </Modal>
    );
}

export { CUSTOMER_ORDER_PAYMENT_CONFIG };
