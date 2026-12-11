// components/console/SettingsSheet.tsx — desktop console only
//
// This till's settings: display size and full screen, the USB receipt printer (paper, copies,
// test print), the cash drawer, the barcode scanner (with a live test) and the theme.

import { Check, Monitor, Moon, Printer, RefreshCw, ScanLine, Sun, Wallet } from 'lucide-react-native';
import React, { useCallback, useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';

import { toast } from '@/components/common/Toast';
import { useAuth } from '@/context/AuthContext';
import { desktopBridge, type DesktopPrinter } from '@/utils/desktop';

import { isVirtualPrinter, looksLikeReceiptPrinter, openCashDrawer, printReceipt, testReceipt } from './receipt';
import { useScan } from './scanner';
import { updateConsoleSettings, useConsoleSettings, ZOOM_STEPS } from './settings';
import { BigButton, Label, Segments, Sheet, Tap, Toggle } from './ui';

function Card({ icon: Icon, title, children }: { icon: any; title: string; children: React.ReactNode }) {
    const { theme } = useAuth();
    return (
        <View style={{ backgroundColor: theme.panel, borderRadius: 22, borderWidth: 1, borderColor: theme.border, padding: 20, gap: 12 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: theme.primarySoft, alignItems: 'center', justifyContent: 'center' }}>
                    <Icon size={20} color={theme.primary} />
                </View>
                <Text style={{ fontFamily: theme.font.bold, fontSize: 17, color: theme.text }}>{title}</Text>
            </View>
            {children}
        </View>
    );
}

function PrinterRow({ title, hint, on, onPress, status }: { title: string; hint?: string; on: boolean; onPress: () => void; status?: 'on' | 'off' }) {
    const { theme } = useAuth();
    return (
        <Tap
            onPress={onPress}
            style={{
                minHeight: 60, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12,
                borderWidth: 1.5, borderColor: on ? theme.primary : theme.border, backgroundColor: on ? theme.primarySoft : theme.background,
            }}
        >
            {status ? <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: status === 'on' ? theme.success : theme.textMuted }} /> : null}
            <View style={{ flex: 1 }}>
                <Text style={{ fontFamily: theme.font.semibold, fontSize: 15, color: on ? theme.primary : theme.text }}>{title}</Text>
                {hint ? <Text style={{ fontFamily: theme.font.regular, fontSize: 12.5, color: theme.textMuted, marginTop: 1 }}>{hint}</Text> : null}
            </View>
            {on ? <Check size={20} color={theme.primary} /> : null}
        </Tap>
    );
}

export default function SettingsSheet({ visible, onClose }: { visible: boolean; onClose: () => void }) {
    const { theme, user, isDarkMode, toggleTheme } = useAuth() as any;
    const s = useConsoleSettings();
    const bridge = desktopBridge();
    const [printers, setPrinters] = useState<DesktopPrinter[]>([]);
    const [loadingPrinters, setLoadingPrinters] = useState(false);
    const [busy, setBusy] = useState<'print' | 'drawer' | null>(null);
    const [fullScreen, setFullScreen] = useState(false);
    const [lastScan, setLastScan] = useState<string | null>(null);
    // What Automatic would use now: a connected receipt printer (USB first).
    const ready = printers.filter((p) => p.online !== false && looksLikeReceiptPrinter(p));
    const detected = ready.find((p) => /^usb/i.test(p.port || '')) ?? ready[0] ?? null;

    const loadPrinters = useCallback(async () => {
        if (!bridge) return;
        setLoadingPrinters(true);
        try {
            setPrinters(await bridge.listPrinters());
        } catch {
            setPrinters([]);
        } finally {
            setLoadingPrinters(false);
        }
    }, [bridge]);

    useEffect(() => {
        if (!visible) return;
        void loadPrinters();
        bridge?.setFullScreen?.().then(setFullScreen).catch(() => undefined);
        setLastScan(null);
    }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

    // While open, scans show here (the scanner test) instead of going to the till.
    useScan((code) => {
        setLastScan(code);
        return true;
    }, visible);

    const testPrint = async () => {
        setBusy('print');
        const res = await printReceipt(testReceipt(user?.entity_title || 'WaziPOS', user?.name || 'Cashier'), true);
        setBusy(null);
        if (res.ok && !res.skipped) toast.success('Sent to the printer', detected?.displayName);
        else toast.error('Could not print', res.error);
    };

    const drawer = async () => {
        setBusy('drawer');
        const res = await openCashDrawer(true);
        setBusy(null);
        if (res.ok) toast.success('Drawer opened');
        else toast.error('Drawer', res.error);
    };

    const toggleFull = async () => {
        const v = await bridge?.setFullScreen?.(!fullScreen).catch(() => fullScreen);
        setFullScreen(!!v);
    };

    return (
        <Sheet visible={visible} onClose={onClose} title="Console settings" subtitle={`This till · WaziPOS desktop ${bridge?.version || ''}`} width={640} side>
            <Card icon={Monitor} title="Display">
                <Label>Display size</Label>
                <Segments options={ZOOM_STEPS} value={ZOOM_STEPS.some((z) => z.value === s.zoom) ? s.zoom : 1} onChange={(zoom) => updateConsoleSettings({ zoom })} />
                <Toggle label="Full screen" hint="Fills the screen, no window frame (F11)." value={fullScreen} onChange={toggleFull} />
                <Tap onPress={toggleTheme} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 }}>
                    {isDarkMode ? <Sun size={20} color={theme.text} /> : <Moon size={20} color={theme.text} />}
                    <Text style={{ fontFamily: theme.font.semibold, fontSize: 15, color: theme.text }}>{isDarkMode ? 'Light theme' : 'Dark theme'}</Text>
                </Tap>
            </Card>

            <Card icon={Printer} title="Receipt printer">
                <Text style={{ fontFamily: theme.font.regular, fontSize: 13, color: theme.textMuted }}>
                    Optional. A USB thermal printer (XPrinter and other ESC/POS printers) works as soon as its Windows driver is installed and it is plugged in; without one, sales go on as usual.
                </Text>
                <View style={{ gap: 8 }}>
                    {[
                        { key: 'auto', title: 'Automatic', hint: detected ? `Using ${detected.displayName} (connected)` : 'No receipt printer connected now: sales go on without one, receipts print once one is plugged in.' },
                        { key: 'none', title: "Don't print receipts", hint: 'Print receipt on a finished sale still opens the print dialog.' },
                        { key: 'ask', title: 'Ask each time', hint: 'The print dialog after every sale.' },
                    ].map((o) => (
                        <PrinterRow key={o.key} title={o.title} hint={o.hint} on={(s.printer || 'auto') === o.key} onPress={() => updateConsoleSettings({ printer: o.key })} />
                    ))}
                    {printers.filter((p) => !isVirtualPrinter(p)).length ? <Label>Or this printer</Label> : null}
                    {printers
                        .filter((p) => !isVirtualPrinter(p))
                        .map((p) => (
                            <PrinterRow
                                key={p.name}
                                title={p.displayName}
                                hint={[p.online === false ? 'Not connected' : 'Connected', looksLikeReceiptPrinter(p) ? 'receipt printer' : null, p.isDefault ? 'Windows default' : null].filter(Boolean).join(' · ')}
                                status={p.online === false ? 'off' : 'on'}
                                on={s.printer === p.name}
                                onPress={() => updateConsoleSettings({ printer: p.name })}
                            />
                        ))}
                    <Tap onPress={loadPrinters} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 8 }}>
                        <RefreshCw size={16} color={theme.primary} />
                        <Text style={{ fontFamily: theme.font.semibold, fontSize: 14, color: theme.primary }}>{loadingPrinters ? 'Looking for printers…' : 'Plugged one in? Look again'}</Text>
                    </Tap>
                </View>
                <Label>Paper roll</Label>
                <Segments options={[{ value: 80, label: '80 mm' }, { value: 58, label: '58 mm' }]} value={s.paperWidthMm} onChange={(paperWidthMm) => updateConsoleSettings({ paperWidthMm })} />
                <Label>Copies</Label>
                <Segments options={[{ value: 1, label: 'One' }, { value: 2, label: 'Two (shop copy)' }]} value={s.copies} onChange={(copies) => updateConsoleSettings({ copies })} />
                <Toggle label="Print the receipt after each sale" value={s.autoPrint} onChange={(autoPrint) => updateConsoleSettings({ autoPrint })} />
                <Toggle
                    label="Fit the page to the receipt"
                    hint="Only if receipts come out on long blank pages: most drivers size the roll themselves."
                    value={s.fitPage}
                    onChange={(fitPage) => updateConsoleSettings({ fitPage })}
                />
                <Label>Receipt footer</Label>
                <TextInput
                    value={s.footer}
                    onChangeText={(footer) => updateConsoleSettings({ footer })}
                    maxLength={80}
                    style={{ height: 52, borderRadius: 14, borderWidth: 1, borderColor: theme.border, paddingHorizontal: 14, fontFamily: theme.font.medium, fontSize: 15, color: theme.text, backgroundColor: theme.background, outlineStyle: 'none' } as any}
                />
                <BigButton label="Test print" icon={Printer} tone="navy" onPress={testPrint} loading={busy === 'print'} height={56} />
            </Card>

            <Card icon={Wallet} title="Cash drawer">
                <Text style={{ fontFamily: theme.font.regular, fontSize: 13, color: theme.textMuted }}>
                    A drawer plugged into the receipt printer (RJ11 "DK" port) opens on a signal from the printer.
                </Text>
                <Toggle label="Open the drawer after cash sales" hint="When the receipt printer it is plugged into is connected." value={s.openDrawerOnCash} onChange={(openDrawerOnCash) => updateConsoleSettings({ openDrawerOnCash })} />
                <BigButton label="Open drawer now" icon={Wallet} tone="neutral" onPress={drawer} loading={busy === 'drawer'} height={56} />
            </Card>

            <Card icon={ScanLine} title="Barcode scanner">
                <Toggle label="Use a barcode scanner when one is plugged in" hint="Optional, nothing to set up: USB and Bluetooth scanners work as soon as they are connected. Scans add the product on the till." value={s.scanner} onChange={(scanner) => updateConsoleSettings({ scanner })} />
                <Toggle label="Beep on scan" value={s.scanBeep} onChange={(scanBeep) => updateConsoleSettings({ scanBeep })} />
                <View style={{ borderRadius: 16, borderWidth: 1.5, borderStyle: 'dashed', borderColor: lastScan ? theme.success : theme.border, padding: 18, alignItems: 'center', gap: 4 }}>
                    <Text style={{ fontFamily: theme.font.medium, fontSize: 13, color: theme.textMuted }}>{s.scanner ? 'Scan any barcode to test' : 'Turn the scanner on to test it'}</Text>
                    <Text style={{ fontFamily: theme.font.bold, fontSize: 22, color: lastScan ? theme.success : theme.textMuted, letterSpacing: 1 }}>{lastScan || '—'}</Text>
                </View>
            </Card>
        </Sheet>
    );
}
