// components/console/ConsoleShell.tsx — desktop console only
//
// The signed-in frame of the WaziPOS desktop console, built for touch-screen POS terminals:
//   - a rail of big icon buttons on the left: Home (the launcher), Sell (this business's till),
//     the business's own sections, Settings and Sign out;
//   - a top bar: Back, where you are, connection, clock, who is signed in;
//   - the launcher (components/console/Launcher) as the home screen of a business session;
//   - the USB scanner listener and touch tuning (no tap flashes, no text selection on buttons,
//     big scrollbars, the saved display size).
// The screens are the app's own (same flows as the web), shown in the content area.

import { C } from '@/utils/looks';
import { useGlobalSearchParams, usePathname, useRouter } from 'expo-router';
import { bestMatch } from '@/utils/navActive';
import { useAudioPlayer } from 'expo-audio';
import { ChevronLeft, LayoutGrid, LifeBuoy, LogOut, Maximize2, Minimize2, ScanLine, Settings, Wifi, WifiOff } from 'lucide-react-native';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Image, ScrollView, Text, useWindowDimensions, View } from 'react-native';

import { toast } from '@/components/common/Toast';
import { useAuth } from '@/context/AuthContext';
import { ContentWidthProvider } from '@/context/ContentWidthContext';
import { useNetworkStatus } from '@/context/NetworkMonitorContext';
import { desktopBridge } from '@/utils/desktop';
import { businessTypeOf } from '@/utils/navigationData';

import Launcher from './Launcher';
import { cleanPath, useConsoleMenu } from './menu';
import { startScannerListener, useScannerSeen } from './scanner';
import { applyZoom, getConsoleSettings, useConsoleSettings } from './settings';
import SettingsSheet from './SettingsSheet';
import { Sheet, Tap } from './ui';
import ContactLinks from '@/components/common/ContactLinks';
import { t as tx } from '@/utils/i18n';

export const RAIL_WIDTH = 112;

const BEEP = require('../../assets/sounds/beep.wav');

let beepFn: (() => void) | null = null;
/** Scan beep (when the setting is on). */
export function beep() {
    if (getConsoleSettings().scanBeep) beepFn?.();
}

const TOUCH_CSS = `
html, body { overscroll-behavior: none; }
* { -webkit-tap-highlight-color: transparent; }
body { touch-action: manipulation; }
[role="button"], button, [role="radio"], [role="tab"] { user-select: none; -webkit-user-select: none; }
input, textarea { font-size: max(15px, 1em); }
::-webkit-scrollbar { width: 14px; height: 14px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: rgba(100,116,139,.38); border-radius: 8px; border: 4px solid transparent; background-clip: padding-box; }
::-webkit-scrollbar-thumb:hover { background-color: rgba(100,116,139,.6); }
`;

/** Touch tuning + display size, for every console screen (signed in or not). */
export function useConsoleCss() {
    useEffect(() => {
        if (typeof document === 'undefined') return;
        let el = document.getElementById('wazipos-console-css') as HTMLStyleElement | null;
        if (!el) {
            el = document.createElement('style');
            el.id = 'wazipos-console-css';
            el.textContent = TOUCH_CSS;
            document.head.appendChild(el);
        }
        applyZoom();
    }, []);
}

function useClock() {
    const [now, setNow] = useState(() => new Date());
    useEffect(() => {
        const t = setInterval(() => setNow(new Date()), 15000);
        return () => clearInterval(t);
    }, []);
    return now;
}

function RailButton({ icon: Icon, label, active, onPress, tint, danger }: { icon: any; label: string; active?: boolean; onPress: () => void; tint?: string; danger?: boolean }) {
    const { theme } = useAuth();
    const color = danger ? C.danger : active ? '#fff' : 'rgba(226,232,240,0.78)';
    return (
        <Tap
            onPress={onPress}
            accessibilityLabel={label}
            style={{
                width: RAIL_WIDTH - 20, minHeight: 78, borderRadius: 20, alignItems: 'center', justifyContent: 'center', gap: 6, paddingVertical: 10,
                backgroundColor: active ? 'rgba(255,255,255,0.12)' : 'transparent',
            }}
            pressedStyle={{ backgroundColor: 'rgba(255,255,255,0.16)' }}
        >
            {active ? <View style={{ position: 'absolute', left: -10, top: 18, bottom: 18, width: 4, borderRadius: 2, backgroundColor: tint || theme.primaryLight }} /> : null}
            <Icon size={26} color={active && tint ? tint : color} strokeWidth={2.1} />
            <Text numberOfLines={2} style={{ fontFamily: theme.font.semibold, fontSize: 13, color, textAlign: 'center', lineHeight: 14 }}>{label}</Text>
        </Tap>
    );
}

export default function ConsoleShell({ children, routeBlocked }: { children: React.ReactNode; routeBlocked?: boolean }) {
    const { theme, user, logout } = useAuth() as any;
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useGlobalSearchParams() as Record<string, any>;
    const { width } = useWindowDimensions();
    const { isOnline } = useNetworkStatus();
    const { sections, own, sell } = useConsoleMenu();
    const now = useClock();
    useConsoleCss();
    const settings = useConsoleSettings();
    const scannerSeen = useScannerSeen();

    const [launcher, setLauncher] = useState<{ open: boolean; focus: string | null }>({ open: false, focus: null });
    const [settingsOpen, setSettingsOpen] = useState(false);
    // Help: how to reach WaziPOS (phone, WhatsApp, email, social media).
    const [helpOpen, setHelpOpen] = useState(false);
    const [fullScreen, setFullScreen] = useState(false);
    const bridge = desktopBridge();

    // Scanner beep (expo-audio, the same sound as the camera scanner).
    const player = useAudioPlayer(BEEP);
    useEffect(() => {
        beepFn = () => {
            try {
                void player.seekTo(0);
                player.play();
            } catch {
                // No audio device: scanning still works.
            }
        };
        return () => {
            beepFn = null;
        };
    }, [player]);

    // USB scanners: a scan no screen takes says what it was.
    const sellRef = useRef(sell);
    sellRef.current = sell;
    useEffect(
        () =>
            startScannerListener(
                () => getConsoleSettings().scanner,
                (code) => {
                    beep();
                    toast.info(`Scanned ${code}`, sellRef.current ? `Open ${sellRef.current.title} to sell it.` : undefined);
                },
            ),
        [],
    );

    useEffect(() => {
        bridge?.setFullScreen?.().then(setFullScreen).catch(() => undefined);
    }, []); // eslint-disable-line react-hooks/exhaustive-deps

    // Moving to a screen closes the launcher.
    useEffect(() => {
        setLauncher({ open: false, focus: null });
    }, [pathname]);

    const inBusiness = !!businessTypeOf(user);
    const path = cleanPath(pathname);
    // A business session's home is the launcher (a shopper's is the shopping screen).
    const showLauncher = launcher.open || (inBusiness && path === '/');

    // Where we are: the one menu entry that is this screen (utils/navActive: the longest
    // path it falls under, and query values such as ?tab= must match too).
    const here = useMemo(() => {
        const entries: { title: string; section: string; sectionKey: string; route: string }[] = [];
        for (const s of sections) {
            for (const t of s.tiles.length ? s.tiles : [s]) {
                if (cleanPath(t.route) === '/') continue;
                entries.push({ title: t.title, section: s.title, sectionKey: s.key, route: t.route });
            }
        }
        return bestMatch(entries, (e) => e.route, pathname, searchParams);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sections, pathname, searchParams]);

    const sellActive = !!sell && !showLauncher && path === cleanPath(sell.route);
    const time = now.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' });
    const date = now.toLocaleDateString('en-KE', { weekday: 'short', day: 'numeric', month: 'short' });
    const initials = String(user?.name || 'W').split(' ').map((p: string) => p[0]).join('').slice(0, 2).toUpperCase();

    const goBack = () => {
        if (launcher.open) return setLauncher({ open: false, focus: null });
        if (router.canGoBack()) router.back();
        else router.replace('/(tabs)' as any);
    };

    const toggleFull = async () => {
        const v = await bridge?.setFullScreen?.(!fullScreen).catch(() => fullScreen);
        setFullScreen(!!v);
    };

    const title = showLauncher
        ? launcher.focus
            ? sections.find((s) => s.key === launcher.focus)?.title || tx('Menu')
            : tx('Home')
        : here?.title || (path === '/' ? tx('Shopping') : path.split('/').filter(Boolean)[0]?.replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase()) || 'WaziPOS');

    return (
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: theme.background }}>
            {/* Rail */}
            <View style={{ width: RAIL_WIDTH, backgroundColor: C.ink, alignItems: 'center', paddingTop: 16, paddingBottom: 12 }}>
                <View style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', marginBottom: 14 }}>
                    <Image source={require('@/assets/images/wazipos_icon.png')} resizeMode="contain" style={{ width: 34, height: 34 }} />
                </View>
                <ScrollView style={{ flex: 1, width: '100%' }} contentContainerStyle={{ alignItems: 'center', gap: 6, paddingBottom: 10 }} showsVerticalScrollIndicator={false}>
                    <RailButton icon={LayoutGrid} label={tx('Home')} active={showLauncher && !launcher.focus} onPress={() => setLauncher({ open: true, focus: null })} />
                    {sell ? (
                        <Tap
                            onPress={() => router.push(sell.route as any)}
                            accessibilityLabel={sell.title}
                            style={{
                                width: RAIL_WIDTH - 20, height: 86, borderRadius: 22, alignItems: 'center', justifyContent: 'center', gap: 6, marginVertical: 4,
                                backgroundColor: sellActive ? '#fff' : theme.primary,
                                shadowColor: theme.primary, shadowOpacity: 0.5, shadowRadius: 14, shadowOffset: { width: 0, height: 6 },
                            }}
                        >
                            <sell.icon size={30} color={sellActive ? theme.primary : '#fff'} strokeWidth={2.2} />
                            <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: sellActive ? theme.primary : '#fff' }}>{tx('Sell')}</Text>
                        </Tap>
                    ) : null}
                    {own.slice(0, 7).map((s) => (
                        <RailButton
                            key={s.key}
                            icon={s.icon}
                            label={s.title}
                            tint={s.tint}
                            active={showLauncher ? launcher.focus === s.key : here?.sectionKey === s.key && !sellActive}
                            onPress={() => (s.tiles.length ? setLauncher({ open: true, focus: s.key }) : router.push(s.route as any))}
                        />
                    ))}
                </ScrollView>
                <View style={{ width: RAIL_WIDTH - 32, height: 1, backgroundColor: 'rgba(255,255,255,0.1)', marginVertical: 8 }} />
                <RailButton icon={LifeBuoy} label={tx('Help')} onPress={() => setHelpOpen(true)} />
                <RailButton icon={Settings} label={tx('Settings')} onPress={() => setSettingsOpen(true)} />
                <RailButton icon={LogOut} label={tx('Sign out')} danger onPress={() => void logout()} />
            </View>

            {/* Main */}
            <View style={{ flex: 1, minWidth: 0 }}>
                <View
                    style={{
                        height: 72, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 16,
                        backgroundColor: theme.panel, borderBottomWidth: 1, borderBottomColor: theme.border,
                    }}
                >
                    <Tap
                        onPress={goBack}
                        accessibilityLabel={tx('Back')}
                        disabled={showLauncher && !launcher.open}
                        style={{ width: 54, height: 54, borderRadius: 16, backgroundColor: theme.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}
                    >
                        <ChevronLeft size={28} color={theme.text} strokeWidth={2.4} />
                    </Tap>
                    <View style={{ flex: 1, minWidth: 0 }}>
                        {!showLauncher && here ? (
                            <Text numberOfLines={1} style={{ fontFamily: theme.font.bold, fontSize: 13, color: theme.textMuted, letterSpacing: 1, textTransform: 'uppercase' }}>{here.section}</Text>
                        ) : null}
                        <Text numberOfLines={1} style={{ fontFamily: theme.font.bold, fontSize: 22, color: theme.text, letterSpacing: -0.4 }}>{title}</Text>
                    </View>

                    <View
                        style={{
                            height: 40, paddingHorizontal: 14, borderRadius: 20, flexDirection: 'row', alignItems: 'center', gap: 8,
                            backgroundColor: isOnline ? theme.successSoft : theme.warningSoft,
                        }}
                    >
                        {isOnline ? <Wifi size={17} color={theme.success} /> : <WifiOff size={17} color={theme.warningDark} />}
                        <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: isOnline ? theme.successDark : theme.warningDark }}>{isOnline ? tx('Online') : tx('Offline · cash only')}</Text>
                    </View>

                    {settings.scanner && scannerSeen ? (
                        <View style={{ height: 40, paddingHorizontal: 14, borderRadius: 20, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: theme.primarySoft }}>
                            <ScanLine size={17} color={theme.primary} />
                            <Text style={{ fontFamily: theme.font.bold, fontSize: 14, color: theme.primary }}>{tx('Scanner')}</Text>
                        </View>
                    ) : null}

                    <View style={{ alignItems: 'flex-end' }}>
                        <Text style={{ fontFamily: theme.font.bold, fontSize: 20, color: theme.text, letterSpacing: -0.3 }}>{time}</Text>
                        <Text style={{ fontFamily: theme.font.medium, fontSize: 13, color: theme.textMuted }}>{date}</Text>
                    </View>

                    {bridge?.setFullScreen ? (
                        <Tap onPress={toggleFull} accessibilityLabel={fullScreen ? tx('Leave full screen') : tx('Full screen')} style={{ width: 54, height: 54, borderRadius: 16, backgroundColor: theme.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}>
                            {fullScreen ? <Minimize2 size={22} color={theme.text} /> : <Maximize2 size={22} color={theme.text} />}
                        </Tap>
                    ) : null}

                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingLeft: 6, maxWidth: 260 }}>
                        <View style={{ width: 48, height: 48, borderRadius: 24, backgroundColor: theme.primary, alignItems: 'center', justifyContent: 'center' }}>
                            <Text style={{ fontFamily: theme.font.bold, fontSize: 16, color: '#fff' }}>{initials}</Text>
                        </View>
                        <View style={{ flexShrink: 1 }}>
                            <Text numberOfLines={1} style={{ fontFamily: theme.font.bold, fontSize: 14, color: theme.text }}>{user?.name || tx('Signed in')}</Text>
                            <Text numberOfLines={1} style={{ fontFamily: theme.font.medium, fontSize: 13, color: theme.textMuted }}>{user?.entity_title || tx('WaziPOS')}</Text>
                        </View>
                    </View>
                </View>

                <View style={{ flex: 1, minHeight: 0 }}>
                    <ContentWidthProvider width={Math.max(0, width - RAIL_WIDTH)}>{children}</ContentWidthProvider>
                    {showLauncher ? (
                        <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 }}>
                            <Launcher focus={launcher.focus} onOpen={() => setLauncher({ open: false, focus: null })} />
                        </View>
                    ) : null}
                    {routeBlocked ? <View style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: theme.background }} /> : null}
                </View>
            </View>

            <SettingsSheet visible={settingsOpen} onClose={() => setSettingsOpen(false)} />
            <Sheet visible={helpOpen} onClose={() => setHelpOpen(false)} title={tx('Contact WaziPOS')} subtitle={tx('Questions or help? A real person will answer.')} width={520} side>
                <View style={{ gap: 14 }}>
                    <Text style={{ fontFamily: theme.font.regular, fontSize: 15, lineHeight: 22, color: theme.textMuted }}>
                        {tx('Call or WhatsApp us, send an email, or find us on social media.')}
                    </Text>
                    <ContactLinks />
                </View>
            </Sheet>
        </View>
    );
}
