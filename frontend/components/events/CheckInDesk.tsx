// components/events/CheckInDesk.tsx
//
// The universal event desk for attendants on hand-held devices (phones, rugged hand-helds with
// a built-in scanner); used only by the organiser's own active employees (the backend refuses
// anyone else). One-handed: big mode switch, a sticky action button at the bottom, results shown
// inline with a vibration (no dialogs to dismiss between people).
//   Check in (the eTIMS SmartPOS hand-held CS30G with its built-in printer): national ID,
//     passport or phone (numeric keypad by default) -> checked in, QR coupon SMSed and printed
//     on the 58 mm slip (auto-print switch, or the Print button; components/events/printCoupon.ts).
//   Check out (any phone): the camera scans the printed QR; also the scan field is always focused, so a built-in (keyboard-wedge) scanner checks
//     people out with no taps; or the camera (stays open for a queue); or type the SMS code, or
//     the person's ID / phone when they have no coupon.
// Pinned venues: this device's GPS is sent and must be at the venue.
// Backend: events/services.py check_in / check_out via api/eventsApi.ts.

import { C } from '@/utils/looks';
import { useListTokens } from '@/components/common/listScreen';
import { BarcodeScanner } from '@/components/common/scanner/BarcodeScanner';
import { Pressable } from '@/components/common/StablePressable';
import { Card, Pill, Row, Screen, Section, dateTime, gradient, type Tone } from '@/components/ui/mobileKit';
import eventsApi, { errorOf, isOk, type DeviceFix, type OrgEvent, type Participant } from '@/api/eventsApi';
import { deviceFix, far, metres } from '@/components/events/deviceFix';
import { autoPrint, directPrinter, printCoupon } from '@/components/events/printCoupon';
import ciontek from '@/modules/ciontek-pos';
import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Image, Platform, ScrollView, Switch, Text, TextInput, Vibration, View } from 'react-native';
import { t } from '@/utils/i18n';

type Mode = 'IN' | 'OUT';
type Flash = { kind: 'ok' | 'warn' | 'bad'; title: string; text?: string; at: number } | null;

const STIPEND_TONE: Record<Participant['stipend_status'], Tone> = {
    NONE: 'neutral',
    REQUESTED: 'info',
    PAID: 'success',
    FAILED: 'danger',
    INSUFFICIENT_FUNDS: 'warning',
    NO_WALLET: 'warning',
    NO_PHONE: 'warning',
};

// A scanned coupon: the code, optionally with the masked phone the QR also carries.
const COUPON = /^EV-[A-Z0-9]{8}(\|[0-9*]+)?$/;
const FLASH = { get ok() { return C.strong; }, get warn() { return C.quiet; }, get bad() { return C.danger; } };

const buzz = (kind: 'ok' | 'warn' | 'bad') => {
    try {
        if (kind === 'ok') Vibration.vibrate(60);
        else Vibration.vibrate(kind === 'bad' ? [0, 90, 70, 90, 70, 90] : [0, 70, 60, 70]);
    } catch {
        /* no vibration motor */
    }
};

export default function CheckInDesk() {
    const router = useRouter();
    const params = useLocalSearchParams<{ event?: string }>();
    const { theme } = useListTokens();
    const [mode, setMode] = useState<Mode>('IN');
    const [events, setEvents] = useState<OrgEvent[]>([]);
    const [eventId, setEventId] = useState<string>(typeof params.event === 'string' ? params.event : '');
    const [query, setQuery] = useState('');
    const [numeric, setNumeric] = useState(true);
    const [code, setCode] = useState('');
    const [keyboard, setKeyboard] = useState(false);
    const [busy, setBusy] = useState(false);
    const [flash, setFlash] = useState<Flash>(null);
    const [choices, setChoices] = useState<Participant[]>([]);
    const [coupon, setCoupon] = useState<{ p: Participant; already: boolean } | null>(null);
    const [outs, setOuts] = useState<{ p: Participant; already: boolean; at: number }[]>([]);
    const [ins, setIns] = useState(0);
    const [scanning, setScanning] = useState(false);
    const [organiser, setOrganiser] = useState<string | null>(null);
    const [auto, setAuto] = useState(false);
    const [printing, setPrinting] = useState(false);
    const inRef = useRef<TextInput>(null);
    const outRef = useRef<TextInput>(null);
    const autoTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => {
        void (async () => {
            const res = await eventsApi.list('UPCOMING');
            if (isOk(res)) {
                setEvents(((res.data as any)?.result?.events ?? []).filter((e: OrgEvent) => e.is_active));
                setOrganiser((res.data as any)?.result?.organiser?.title ?? null);
            }
        })();
        // CS30G: its built-in scanner types into the focused field and presses Enter; coupons
        // print straight to its printer, so auto-print is on by default there.
        ciontek.configureScanner();
        void autoPrint.get().then((on) => setAuto(on || directPrinter()));
    }, []);

    const live = events.filter((e) => e.status === 'LIVE');
    const picked = events.find((e) => e.id === eventId);

    const print = useCallback(
        async (p: Participant) => {
            setPrinting(true);
            try {
                await printCoupon(p, organiser);
            } catch (e: any) {
                setFlash({ kind: 'bad', title: t("Coupon not printed"), text: e?.message || t("Check the printer has paper, then tap Print."), at: Date.now() });
                buzz('bad');
            } finally {
                setPrinting(false);
            }
        },
        [organiser],
    );

    const show = useCallback((kind: 'ok' | 'warn' | 'bad', title: string, text?: string) => {
        buzz(kind);
        setFlash({ kind, title, text, at: Date.now() });
    }, []);

    /* ---------------- where this device is (pinned venues refuse check-in / out elsewhere) */

    const [fix, setFix] = useState<DeviceFix | null>(null);
    const [fixMsg, setFixMsg] = useState<string | null>(null);
    const [locating, setLocating] = useState(false);

    const locate = useCallback(async (fresh = false): Promise<DeviceFix | null> => {
        setLocating(true);
        const r = await deviceFix(fresh);
        setLocating(false);
        if (r.ok) {
            setFix(r.fix);
            setFixMsg(null);
            return r.fix;
        }
        setFixMsg(r.message);
        return null;
    }, []);

    useEffect(() => {
        void locate(true);
    }, [locate]);

    // The venues this desk checks against: the picked event, else the events running now.
    const pinned = (picked ? [picked] : live.length ? live : events.filter((e) => e.status !== 'ENDED')).filter((e) => e.has_location && e.latitude != null && e.longitude != null);
    const nearest =
        fix && pinned.length
            ? pinned.map((e) => ({ e, d: metres(fix, { latitude: e.latitude as number, longitude: e.longitude as number }) })).sort((a, b) => a.d - b.d)[0]
            : null;

    /* ---------------- check in */

    const checkIn = useCallback(
        async (participant?: string) => {
            const q = query.trim();
            if (!participant && !q) return show('warn', t("Who is checking in?"), t("Enter their national ID, passport or phone number."));
            setBusy(true);
            setFlash(null);
            const at = await locate();
            const res = await eventsApi.checkIn({ ...(participant ? { participant } : { query: q }), ...(eventId ? { event: eventId } : {}) }, at);
            setBusy(false);
            if (!isOk(res)) {
                setCoupon(null);
                setChoices([]);
                return show('bad', 'Not checked in', errorOf(res, 'Try again.'));
            }
            const r = (res.data as any).result;
            if (r?.choices?.length) {
                setCoupon(null);
                setChoices(r.choices);
                return show('warn', t("More than one match"), t("Tap the right person below."));
            }
            setChoices([]);
            setCoupon({ p: r.participant, already: !!r.already });
            setQuery('');
            if (!r.already) setIns((n) => n + 1);
            show(r.already ? 'warn' : 'ok', r.already ? t("{name} was already in", { name: r.participant.name }) : t("{name} checked in", { name: r.participant.name }), r.already ? t("Same coupon shown below: reprint it if lost.") : auto ? t("Printing the coupon…") : undefined);
            if (auto && !r.already) void print(r.participant);
        },
        [query, eventId, locate, show, auto, print],
    );

    /* ---------------- check out */

    const checkOut = useCallback(
        async (raw: string): Promise<{ ok: boolean; label?: string; message?: string }> => {
            const c = raw.trim();
            if (!c) return { ok: false, message: t('Scan the QR, or enter the code, ID or phone') };
            const res = await eventsApi.checkOut(c, await locate());
            if (!isOk(res)) {
                const message = errorOf(res, t("Not accepted"));
                show('bad', t("Not checked out"), message);
                return { ok: false, message };
            }
            const r = (res.data as any).result;
            const p: Participant = r.participant;
            setOuts((x) => [{ p, already: !!r.already, at: Date.now() }, ...x].slice(0, 50));
            const stipend = p.stipend_status !== 'NONE' ? ` · Stipend: ${p.stipend_label.toLowerCase()}` : '';
            show(r.already ? 'warn' : 'ok', r.already ? t("{name} was already out", { name: p.name }) : t("{name} checked out", { name: p.name }), `${p.event_title}${stipend}`);
            return { ok: true, label: `${p.name}${r.already ? t(" (already out)") : ' checked out'}` };
        },
        [locate, show],
    );

    const submitOut = useCallback(
        async (value?: string) => {
            if (autoTimer.current) clearTimeout(autoTimer.current);
            const v = (value ?? code).trim();
            if (!v || busy) return;
            setBusy(true);
            setCode('');
            await checkOut(v);
            setBusy(false);
            setTimeout(() => outRef.current?.focus(), 50);
        },
        [code, busy, checkOut],
    );

    // Keep the scan field focused for a built-in (keyboard-wedge) scanner.
    useEffect(() => {
        if (mode === 'OUT' && !scanning) setTimeout(() => outRef.current?.focus(), 150);
        if (mode === 'IN') setTimeout(() => inRef.current?.focus(), 150);
    }, [mode, scanning]);

    const nextPerson = () => {
        setCoupon(null);
        setFlash(null);
        setTimeout(() => inRef.current?.focus(), 50);
    };

    const subtitle = picked ? picked.title : live.length ? t('{count} event{value} running now', { count: live.length, value: live.length === 1 ? '' : 's' }) : t('No event running right now');

    return (
        <Screen
            title={t('Check-in desk')}
            subtitle={subtitle}
            onBack={router.canGoBack() ? () => router.back() : undefined}
            right={<Pill label={t('{ins} in · {count} out', { ins, count: outs.filter((o) => !o.already).length })} tone="brand" icon="pulse-outline" />}
            footer={
                mode === 'IN' ? (
                    <BigButton
                        label={coupon ? t('Next participant') : busy ? t('Checking in…') : t('Check in')}
                        icon={coupon ? 'arrow-forward' : 'enter-outline'}
                        colors={[C.primary, C.primary]}
                        busy={busy}
                        onPress={() => (coupon ? nextPerson() : void checkIn())}
                    />
                ) : (
                    <BigButton label={t('Scan with camera')} icon="scan-outline" colors={[C.primary, C.primary]} busy={false} onPress={() => setScanning(true)} />
                )
            }
        >
            {/* Mode switch: big, thumb-sized */}
            <View className="flex-row rounded-2xl p-1" style={{ backgroundColor: `${theme.primary}10`, gap: 4 }}>
                {(['IN', 'OUT'] as Mode[]).map((m) => {
                    const on = mode === m;
                    return (
                        <Pressable
                            key={m}
                            onPress={() => {
                                setMode(m);
                                setFlash(null);
                            }}
                            style={{ flex: 1 }}
                        >
                            <View className="flex-row items-center justify-center rounded-xl" style={[{ gap: 8, paddingVertical: 15 }, on ? gradient(m === 'IN' ? C.primary : C.primary, C.primary) : null]}>
                                <Ionicons name={m === 'IN' ? 'enter-outline' : 'exit-outline'} size={20} color={on ? '#fff' : theme.textDark} />
                                <Text style={{ color: on ? '#fff' : theme.textDark, fontFamily: theme.font.bold, fontSize: 15.5 }}>{m === 'IN' ? t('Check in') : t('Check out')}</Text>
                            </View>
                        </Pressable>
                    );
                })}
            </View>

            <VenueStrip fix={fix} message={fixMsg} locating={locating} nearest={nearest} anyPinned={pinned.length > 0} onRetry={() => void locate(true)} />

            {flash ? <FlashCard flash={flash} onClose={() => setFlash(null)} /> : null}

            {mode === 'IN' ? (
                <>
                    {events.length > 1 ? (
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>
                            <EventChip label={t('Any running event')} on={!eventId} live={false} onPress={() => setEventId('')} />
                            {events.map((e) => (
                                <EventChip key={e.id} label={e.title} on={eventId === e.id} live={e.status === 'LIVE'} onPress={() => setEventId(e.id)} />
                            ))}
                        </ScrollView>
                    ) : null}

                    {!coupon ? (
                        <BigField
                            inputRef={inRef}
                            label={t('National ID, passport or phone')}
                            value={query}
                            onChangeText={setQuery}
                            placeholder={numeric ? '12345678 / 0712345678' : t('Passport, e.g. AK1234567')}
                            keyboardType={numeric ? 'number-pad' : 'default'}
                            onSubmit={() => void checkIn()}
                            toggle={{ icon: numeric ? 'text-outline' : 'keypad-outline', label: numeric ? 'ABC' : '123', onPress: () => setNumeric((n) => !n) }}
                        />
                    ) : null}

                    {choices.length ? (
                        <Section title={t('Which one?')} hint={t('More than one participant matches')}>
                            <Card padded={false}>
                                {choices.map((p, i) => (
                                    <Row key={p.id} first={i === 0} avatar={p.name} title={p.name} subtitle={[p.event_title, p.id_number, p.phone].filter(Boolean).join(' · ')} onPress={() => void checkIn(p.id)} />
                                ))}
                            </Card>
                        </Section>
                    ) : null}

                    {coupon ? <CouponCard p={coupon.p} already={coupon.already} printing={printing} onPrint={() => void print(coupon.p)} /> : null}

                    <View className="flex-row items-center rounded-2xl px-4 py-3" style={{ gap: 12, backgroundColor: `${theme.primary}0b` }}>
                        <Ionicons name="print-outline" size={20} color={theme.primary} />
                        <View style={{ flex: 1 }}>
                            <Text style={{ color: theme.text, fontFamily: theme.font.semibold, fontSize: 14.5 }}>{t('Print coupon after check-in')}</Text>
                            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                {directPrinter() ? t('SmartPOS CS30G printer ready: prints straight away') : t('Opens the print dialog (SmartPOS CS30G: built-in printer)')}
                            </Text>
                        </View>
                        <Switch
                            value={auto}
                            onValueChange={(v) => {
                                setAuto(v);
                                void autoPrint.set(v);
                            }}
                            trackColor={{ true: theme.primary, false: undefined }}
                        />
                    </View>
                </>
            ) : (
                <>
                    <BigField
                        inputRef={outRef}
                        label={keyboard ? t('Coupon code, ID or phone') : t('Ready to scan')}
                        value={code}
                        onChangeText={(v) => {
                            const up = v.toUpperCase();
                            setCode(up);
                            // Built-in scanners that don't press Enter: a full coupon checks out once the
                            // scanner stops typing (the QR carries "|0712***678" after the code).
                            if (autoTimer.current) clearTimeout(autoTimer.current);
                            if (COUPON.test(up.trim())) autoTimer.current = setTimeout(() => void submitOut(up), 350);
                        }}
                        placeholder={keyboard ? t('EV-XXXXXXXX, 12345678 or 0712…') : t('Press the scan button, or use the camera')}
                        keyboardType="default"
                        showKeyboard={keyboard}
                        busy={busy}
                        onSubmit={() => void submitOut()}
                        toggle={{
                            icon: keyboard ? 'barcode-outline' : 'keypad-outline',
                            label: keyboard ? t('Scan') : t('Type'),
                            onPress: () => {
                                setKeyboard((k) => !k);
                                setTimeout(() => outRef.current?.focus(), 80);
                            },
                        }}
                        hint={
                            keyboard
                                ? t('No coupon? Enter the person’s ID or phone.')
                                : t('Any phone: tap “Scan with camera” below and point it at the printed QR. Hand-helds with a scan key: just press it.')
                        }
                    />

                    {outs.length ? (
                        <Section title={t('Checked out on this device')} hint={`${outs.length}`}>
                            <Card padded={false}>
                                {outs.map(({ p, already, at }, i) => (
                                    <Row
                                        key={`${p.id}-${at}`}
                                        first={i === 0}
                                        avatar={p.name}
                                        color={already ? C.quiet : C.strong}
                                        title={p.name}
                                        subtitle={[`Out ${dateTime(p.checked_out_at)}`, p.event_title].filter(Boolean).join(' · ')}
                                        right={p.stipend_status !== 'NONE' ? <Pill label={p.stipend_label} tone={STIPEND_TONE[p.stipend_status]} /> : already ? <Pill label={t('Already out')} /> : <Pill label={t('Out')} tone="info" icon="checkmark" />}
                                    />
                                ))}
                            </Card>
                        </Section>
                    ) : null}

                    <BarcodeScanner
                        visible={scanning}
                        onClose={() => setScanning(false)}
                        onScan={(c) => checkOut(c)}
                        mode="continuous"
                        title={t('Check out')}
                        subtitle={t('Scan each participant\'s QR coupon')}
                        barcodeTypes={['qr']}
                        manualKeyboard="default"
                    />
                </>
            )}
        </Screen>
    );
}

/* ------------------------------------------------------------------ hand-held parts */

function BigButton({ label, icon, colors, busy, onPress }: { label: string; icon: React.ComponentProps<typeof Ionicons>['name']; colors: [string, string]; busy: boolean; onPress: () => void }) {
    const { theme } = useListTokens();
    return (
        <Pressable onPress={busy ? undefined : onPress}>
            <View className="flex-row items-center justify-center rounded-2xl" style={[{ gap: 10, paddingVertical: 17, opacity: busy ? 0.75 : 1 }, gradient(colors[0], colors[1], 90)]}>
                {busy ? <ActivityIndicator color="#fff" /> : <Ionicons name={icon} size={22} color="#fff" />}
                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 17 }}>{label}</Text>
            </View>
        </Pressable>
    );
}

function BigField({
    inputRef,
    label,
    value,
    onChangeText,
    placeholder,
    keyboardType,
    onSubmit,
    toggle,
    hint,
    showKeyboard = true,
    busy,
}: {
    inputRef: React.RefObject<TextInput | null>;
    label: string;
    value: string;
    onChangeText: (v: string) => void;
    placeholder: string;
    keyboardType: 'default' | 'number-pad';
    onSubmit: () => void;
    toggle?: { icon: React.ComponentProps<typeof Ionicons>['name']; label: string; onPress: () => void };
    hint?: string;
    showKeyboard?: boolean;
    busy?: boolean;
}) {
    const { theme, cardBorder, inputBg } = useListTokens() as any;
    return (
        <Card>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <Text style={{ flex: 1, color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.6, textTransform: 'uppercase' }}>{label}</Text>
                {busy ? <ActivityIndicator size="small" color={theme.primary} /> : null}
                {toggle ? (
                    <Pressable onPress={toggle.onPress} hitSlop={8}>
                        <View className="flex-row items-center rounded-full px-3 py-1.5" style={{ gap: 5, backgroundColor: `${theme.primary}14` }}>
                            <Ionicons name={toggle.icon} size={14} color={theme.primary} />
                            <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 13 }}>{toggle.label}</Text>
                        </View>
                    </Pressable>
                ) : null}
            </View>
            <TextInput
                ref={inputRef as any}
                value={value}
                onChangeText={onChangeText}
                placeholder={placeholder}
                placeholderTextColor={`${theme.textDark}99`}
                keyboardType={keyboardType}
                autoCapitalize="characters"
                autoCorrect={false}
                autoComplete="off"
                returnKeyType="go"
                blurOnSubmit={false}
                onSubmitEditing={onSubmit}
                showSoftInputOnFocus={showKeyboard}
                style={[
                    {
                        color: theme.text,
                        fontFamily: theme.font.bold,
                        fontSize: 22,
                        letterSpacing: 1,
                        paddingHorizontal: 14,
                        paddingVertical: 14,
                        borderRadius: 14,
                        borderWidth: 1.5,
                        borderColor: cardBorder,
                        backgroundColor: inputBg ?? `${theme.primary}06`,
                    },
                    Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null,
                ]}
            />
            {hint ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>{hint}</Text> : null}
        </Card>
    );
}

function FlashCard({ flash, onClose }: { flash: NonNullable<Flash>; onClose: () => void }) {
    const { theme } = useListTokens();
    const c = FLASH[flash.kind];
    const icon = flash.kind === 'ok' ? 'checkmark-circle' : flash.kind === 'warn' ? 'alert-circle' : 'close-circle';
    return (
        <Pressable onPress={onClose}>
            <View className="flex-row items-center rounded-2xl p-4" style={{ gap: 12, backgroundColor: `${c}16`, borderWidth: 1.5, borderColor: c }}>
                <Ionicons name={icon} size={34} color={c} />
                <View style={{ flex: 1, minWidth: 0 }}>
                    <Text numberOfLines={2} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 17 }}>{flash.title}</Text>
                    {flash.text ? <Text numberOfLines={3} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, marginTop: 2 }}>{flash.text}</Text> : null}
                </View>
            </View>
        </Pressable>
    );
}

function EventChip({ label, on, live, onPress }: { label: string; on: boolean; live: boolean; onPress: () => void }) {
    const { theme, chipBg } = useListTokens();
    return (
        <Pressable onPress={onPress}>
            <View className="flex-row items-center rounded-full px-3.5 py-2" style={{ gap: 6, backgroundColor: on ? theme.primary : chipBg }}>
                {live ? <View className="w-2 h-2 rounded-full" style={{ backgroundColor: on ? '#fff' : C.primary }} /> : null}
                <Text numberOfLines={1} style={{ maxWidth: 200, color: on ? '#fff' : theme.text, fontFamily: theme.font.semibold, fontSize: 13.5 }}>{label}</Text>
            </View>
        </Pressable>
    );
}

function CouponCard({ p, already, printing, onPrint }: { p: Participant; already: boolean; printing: boolean; onPrint: () => void }) {
    const { theme, cardBorder } = useListTokens();
    return (
        <Card padded={false}>
            <View className="items-center p-5" style={[{ gap: 4 }, gradient(already ? C.quietFill : C.primary, C.primary)]}>
                <Ionicons name={already ? 'refresh-circle' : 'checkmark-circle'} size={40} color="#fff" />
                <Text style={{ color: '#fff', fontFamily: theme.font.bold, fontSize: 20, textAlign: 'center' }}>{p.name}</Text>
                <Text style={{ color: 'rgba(255,255,255,0.88)', fontFamily: theme.font.medium, fontSize: 13.5, textAlign: 'center' }}>
                    {already ? t('Already checked in {dateTime} · same coupon', { dateTime: dateTime(p.checked_in_at) }) : t('Checked in {dateTime}', { dateTime: dateTime(p.checked_in_at) })} · {p.event_title}
                </Text>
            </View>
            {/* ticket tear line */}
            <View style={{ borderTopWidth: 1.5, borderStyle: 'dashed', borderColor: cardBorder, marginHorizontal: 16 }} />
            <View className="items-center p-5" style={{ gap: 10 }}>
                {p.qr ? (
                    <View className="rounded-2xl p-3" style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: cardBorder }}>
                        <Image source={{ uri: p.qr }} style={{ width: 200, height: 200 }} resizeMode="contain" />
                    </View>
                ) : null}
                <Text selectable style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 24, letterSpacing: 2 }}>{p.coupon_code}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, textAlign: 'center', lineHeight: 17 }}>
                    {p.phone ? t('The code was sent to their phone by SMS. ') : t('No phone on record: let them photograph this QR. ')}{t('At the exit, any phone scans the printed QR (or enter the code, ID or phone).')}
                </Text>
                <Pressable onPress={printing ? undefined : onPrint}>
                    <View className="flex-row items-center justify-center rounded-xl px-5 py-3" style={{ gap: 8, backgroundColor: `${theme.primary}14`, opacity: printing ? 0.7 : 1 }}>
                        {printing ? <ActivityIndicator size="small" color={theme.primary} /> : <Ionicons name="print-outline" size={18} color={theme.primary} />}
                        <Text style={{ color: theme.primary, fontFamily: theme.font.bold, fontSize: 14 }}>{printing ? t('Printing…') : already ? t('Reprint coupon') : t('Print coupon')}</Text>
                    </View>
                </Pressable>
            </View>
        </Card>
    );
}

function VenueStrip({
    fix,
    message,
    locating,
    nearest,
    anyPinned,
    onRetry,
}: {
    fix: DeviceFix | null;
    message: string | null;
    locating: boolean;
    nearest: { e: OrgEvent; d: number } | null;
    anyPinned: boolean;
    onRetry: () => void;
}) {
    const { theme } = useListTokens();
    let tone = C.quiet;
    let icon: React.ComponentProps<typeof Ionicons>['name'] = 'location-outline';
    let title = t('Venue not pinned');
    let text = t("Check-ins and check-outs are allowed anywhere; this device’s location is recorded.");
    if (!fix && anyPinned) {
        tone = C.quiet;
        icon = 'warning-outline';
        title = locating ? t("Finding this device…") : 'Location needed';
        text = locating ? t("Reading GPS to confirm you are at the venue.") : message || t("Turn on location: check-in and check-out only work at the venue.");
    } else if (nearest) {
        const allowance = Math.min(fix?.accuracy ?? 0, 150);
        const inside = nearest.d - allowance <= nearest.e.geofence_m;
        tone = inside ? C.strong : C.danger;
        icon = inside ? 'location' : 'close-circle-outline';
        title = inside ? t("At the venue · {value} from the pin", { value: far(nearest.d) }) : t("{value} from the venue", { value: far(nearest.d) });
        text = inside
            ? `${nearest.e.title}${nearest.e.venue ? ` · ${nearest.e.venue}` : ''}${fix?.accuracy ? ` · GPS ±${fix.accuracy} m` : ''}`
            : t("Check-in and check-out are refused here: go within {geofence_m} m of {value}.", { geofence_m: nearest.e.geofence_m, value: nearest.e.venue || nearest.e.title });
    }
    return (
        <View className="flex-row items-center rounded-2xl p-3" style={{ gap: 12, backgroundColor: `${tone}12`, borderWidth: 1, borderColor: `${tone}40` }}>
            <View className="w-10 h-10 rounded-xl items-center justify-center" style={{ backgroundColor: tone }}>
                <Ionicons name={icon} size={19} color={theme.isDarkMode ? C.ink : '#fff'} />
            </View>
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text numberOfLines={1} style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{title}</Text>
                <Text numberOfLines={2} style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{text}</Text>
            </View>
            <Pressable onPress={onRetry} hitSlop={8}>
                <View className="w-9 h-9 rounded-full items-center justify-center" style={{ backgroundColor: `${tone}22` }}>
                    <Ionicons name="refresh" size={16} color={tone} />
                </View>
            </Pressable>
        </View>
    );
}
