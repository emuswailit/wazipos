// components/console/AuthFrame.tsx — desktop console only
//
// Signed-out screens on the console (sign in, sign up, password reset): the app's own forms
// on the right, a brand panel with the clock on the left. A till has no use for the
// marketing welcome page, so it opens straight on sign-in.

import { C } from '@/utils/looks';
import { usePathname, useRouter } from 'expo-router';
import { Printer, ScanLine, ShieldCheck, WifiOff } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { Image, Text, useWindowDimensions, View } from 'react-native';

import { useAuth } from '@/context/AuthContext';

import { useConsoleCss } from './ConsoleShell';
import { t as tx, tr } from '@/utils/i18n';

const FEATURES = [
    { icon: ScanLine, text: 'Tap products or scan barcodes' },
    { icon: Printer, text: 'Receipts on your USB printer, drawer opens itself' },
    { icon: WifiOff, text: 'Keeps selling for cash when the internet drops' },
    { icon: ShieldCheck, text: 'One sign-in per person, on one till at a time' },
];

export default function AuthFrame({ children }: { children: React.ReactNode }) {
    const { theme } = useAuth();
    const router = useRouter();
    const pathname = usePathname();
    const { width } = useWindowDimensions();
    const [now, setNow] = useState(() => new Date());
    useConsoleCss();

    useEffect(() => {
        const t = setInterval(() => setNow(new Date()), 15000);
        return () => clearInterval(t);
    }, []);

    useEffect(() => {
        if (pathname === '/welcome' || pathname.startsWith('/welcome/')) router.replace('/login' as any);
    }, [pathname]); // eslint-disable-line react-hooks/exhaustive-deps

    const wide = width >= 1000;

    return (
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: theme.background }}>
            {wide ? (
                <View
                    style={{
                        width: Math.min(560, width * 0.42), padding: 48, justifyContent: 'space-between', backgroundColor: C.ink,
                        backgroundImage: 'radial-gradient(circle at 20% 10%, rgba(42,111,243,.55), transparent 55%), radial-gradient(circle at 90% 90%, rgba(34,184,240,.35), transparent 50%)',
                    } as any}
                >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                        <View style={{ width: 52, height: 52, borderRadius: 16, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center' }}>
                            <Image source={require('@/assets/images/wazipos_icon.png')} resizeMode="contain" style={{ width: 34, height: 34 }} />
                        </View>
                        <View>
                            <Text style={{ fontFamily: theme.font.bold, fontSize: 24, color: '#fff', letterSpacing: -0.4 }}>{tx('wazipos')}</Text>
                            <Text style={{ fontFamily: theme.font.medium, fontSize: 12.5, color: 'rgba(255,255,255,.6)', letterSpacing: 3 }}>{tx('CONSOLE')}</Text>
                        </View>
                    </View>

                    <View>
                        <Text style={{ fontFamily: theme.font.bold, fontSize: 84, color: '#fff', letterSpacing: -3, lineHeight: 88 }}>
                            {now.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })}
                        </Text>
                        <Text style={{ fontFamily: theme.font.medium, fontSize: 20, color: 'rgba(255,255,255,.7)', marginTop: 4 }}>
                            {now.toLocaleDateString('en-KE', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}
                        </Text>
                    </View>

                    <View style={{ gap: 16 }}>
                        {FEATURES.map((f) => (
                            <View key={f.text} style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
                                <View style={{ width: 44, height: 44, borderRadius: 14, backgroundColor: 'rgba(255,255,255,.1)', alignItems: 'center', justifyContent: 'center' }}>
                                    <f.icon size={22} color="#fff" />
                                </View>
                                <Text style={{ flex: 1, fontFamily: theme.font.medium, fontSize: 16, color: 'rgba(255,255,255,.88)' }}>{tr(f.text)}</Text>
                            </View>
                        ))}
                    </View>
                </View>
            ) : null}
            {/* The sign-in screens centre and scroll themselves. */}
            <View style={{ flex: 1, minWidth: 0 }}>
                <View style={{ flex: 1, width: '100%', maxWidth: 900, alignSelf: 'center' }}>{children}</View>
            </View>
        </View>
    );
}
