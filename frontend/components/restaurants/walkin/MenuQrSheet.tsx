// components/restaurants/walkin/MenuQrSheet.tsx
//
// The restaurant's menu QR code (GenerateQRCode, purpose RESTAURANT_MENU):
// for the whole restaurant, or for one table — scanning it opens the public
// menu page with that table already picked. Print it, save it or share the link.

import { C } from '@/utils/looks';
import { errorText, isOk } from '@/api/diningApi';
import qrMenuApi, { type MenuQrCode } from '@/api/qrMenuApi';
import { AdminSheet, SheetButton, useListTokens } from '@/components/common/listScreen';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Linking, Platform, Share, Text, View } from 'react-native';
import { publicSiteOrigin } from '@/utils/desktop';
import { useDiningKind } from '../diningKind';
import { t } from '@/utils/i18n';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] as string);

export default function MenuQrSheet({ visible, onClose, table }: { visible: boolean; onClose: () => void; table?: { id: string; title: string } | null }) {
    const { noun } = useDiningKind();
    const { theme, border } = useListTokens();
    const [qr, setQr] = useState<MenuQrCode | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const tableId = table?.id ?? null;

    useEffect(() => {
        if (!visible) return;
        let live = true;
        setQr(null);
        setError(null);
        setCopied(false);
        // On the web the code points at this site, so it works wherever the app is hosted;
        // the desktop app runs on localhost, so its codes point at the public site.
        const base = publicSiteOrigin();
        qrMenuApi
            .qrCode(tableId, base)
            .then((res: any) => {
                if (!live) return;
                if (isOk(res)) setQr(res.data.qr_code);
                else setError(errorText(res, t("The QR code could not be made.")));
            })
            .catch(() => live && setError(t('Could not reach the server.')));
        return () => {
            live = false;
        };
    }, [visible, tableId]);

    const print = () => {
        if (!qr || Platform.OS !== 'web' || typeof window === 'undefined') return;
        const w = window.open('', '_blank', 'width=480,height=680');
        if (!w) return;
        w.document.write(
            `<html><head><title>${esc(qr.label)}</title><style>body{font-family:system-ui,sans-serif;text-align:center;padding:32px}h1{font-size:26px;margin:0 0 4px}p{color:#475569;margin:6px 0}img{width:320px;height:320px}</style></head>` +
                `<body><h1>${esc(qr.label)}</h1><p>Scan to see the menu and order</p><img src="${qr.image}" alt="Menu QR code" onload="window.print()"/><p>Food and drinks · pay with mobile money or to your waiter</p></body></html>`,
        );
        w.document.close();
    };
    const save = () => {
        if (!qr || Platform.OS !== 'web' || typeof document === 'undefined') return;
        const a = document.createElement('a');
        a.href = qr.image;
        a.download = `${qr.label.replace(/[^\w]+/g, '-').toLowerCase()}-menu-qr.png`;
        a.click();
    };
    const share = async () => {
        if (!qr) return;
        if (Platform.OS === 'web') {
            try {
                await navigator.clipboard.writeText(qr.url);
                setCopied(true);
            } catch {
                setError(t('Copy the link shown above.'));
            }
        } else {
            await Share.share({ message: t('{label} — menu: {url}', { label: qr.label, url: qr.url }) }).catch(() => undefined);
        }
    };

    return (
        <AdminSheet visible={visible} onClose={onClose} title={t('Menu QR code')} subtitle={table ? t('For {title}', { title: table.title }) : t('For the whole {noun}', { noun })} icon="qr-code-outline" width={460}>
            <View style={{ gap: 14, alignItems: 'center' }}>
                {!qr && !error ? <ActivityIndicator color={theme.primary} style={{ marginVertical: 60 }} /> : null}
                {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 14, textAlign: 'center' }}>{error}</Text> : null}
                {qr ? (
                    <>
                        <View className="rounded-2xl p-3" style={{ backgroundColor: '#fff', borderWidth: 1, borderColor: border }}>
                            <Image source={{ uri: qr.image }} style={{ width: 240, height: 240 }} accessibilityLabel={t('QR code for {label}', { label: qr.label })} />
                        </View>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16, textAlign: 'center' }}>{qr.label}</Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, textAlign: 'center' }}>
                            {t('Guests scan this with their phone camera to see your food and drinks and order')}{table ? t(' from {title}', { title: table.title }) : ''} {t('— no app or account needed.')}
                        </Text>
                        <Text selectable style={{ color: theme.primary, fontFamily: theme.font.medium, fontSize: 13, textAlign: 'center' }} onPress={() => void Linking.openURL(qr.url).catch(() => undefined)}>
                            {qr.url}
                        </Text>
                        <View style={{ gap: 8, alignSelf: 'stretch' }}>
                            {Platform.OS === 'web' ? <SheetButton label={t('Print')} icon="print-outline" onPress={print} /> : null}
                            {Platform.OS === 'web' ? <SheetButton label={t('Save image')} icon="download-outline" variant="secondary" onPress={save} /> : null}
                            <SheetButton label={Platform.OS === 'web' ? (copied ? t('Link copied') : t('Copy link')) : t('Share link')} icon={Platform.OS === 'web' ? 'copy-outline' : 'share-outline'} variant="secondary" onPress={() => void share()} />
                        </View>
                    </>
                ) : null}
            </View>
        </AdminSheet>
    );
}
