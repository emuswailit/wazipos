// components/admin/jambopay/WaziposCollectionLinkBanner.tsx
//
// System super user only, after sign-in: the WaziPOS collection account (WAZIPOS_SYSTEM_TILL) must
// be recorded on the platform business, held by its owner (owner-only rule, 2026-12-11). The backend
// links an owner-held record by itself; when there is none this bar asks the super user to create it
// (one tap, recorded on their name). Shown once per sign-in until done; "Later" hides it for this session.

import jambopayApi, { errorOf, isOk, type WaziposCollectionLink } from '@/api/jambopayAccountsApi';
import { useAuth } from '@/context/AuthContext';
import { isSuperUser } from '@/utils/platformAdmin';
import { AlertTriangle, X } from 'lucide-react-native';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

let dismissedFor: string | null = null;

export default function WaziposCollectionLinkBanner() {
    const { user, theme } = useAuth() as any;
    const userId = String(user?.id || user?.user_id || user?.email || '');
    const [link, setLink] = useState<WaziposCollectionLink | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [hidden, setHidden] = useState(dismissedFor === userId);

    useEffect(() => {
        if (!isSuperUser(user) || hidden) return;
        let alive = true;
        void jambopayApi
            .getCollectionLink()
            .then((res: any) => alive && isOk(res) && setLink(res.data.link))
            .catch(() => null);
        return () => {
            alive = false;
        };
    }, [userId, hidden]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!isSuperUser(user) || hidden || !link || link.status === 'LINKED') return null;

    const create = async () => {
        setBusy(true);
        setError('');
        try {
            const res: any = await jambopayApi.createCollectionAccount();
            if (isOk(res)) setLink(res.data.link);
            else setError(errorOf(res, t("Not created. Please try again.")));
        } finally {
            setBusy(false);
        }
    };
    const later = () => {
        dismissedFor = userId;
        setHidden(true);
    };

    // Plain words per status, translated here (the server's own text is a fallback only).
    const name = link.entity?.title || t('WaziPOS');
    const statusText: Record<string, string> = {
        NO_TILL: t('The WaziPOS collection account number is not set on the server yet. Ask the system administrator to set it.'),
        NO_PLATFORM: t('The WaziPOS business has not been created yet. Ask the system administrator to create it and make you its owner.'),
        NO_OWNER: t('{name} has no owner yet. Ask the system administrator to make you its owner.', { name }),
    };

    const amber = '#b45309';
    return (
        <View style={{ margin: 8, padding: 12, borderRadius: 12, borderWidth: 1, borderColor: `${amber}55`, backgroundColor: `${amber}12`, gap: 8 }}>
            <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 10 }}>
                <AlertTriangle size={18} color={amber} />
                <View style={{ flex: 1, gap: 4 }}>
                    <Text style={{ color: theme?.text, fontFamily: theme?.font?.bold, fontSize: 13 }}>
                        {link.status === 'MISSING' ? t('Create the WaziPOS collection account') : t('WaziPOS collection account not set up')}
                    </Text>
                    <Text style={{ color: theme?.textDark, fontFamily: theme?.font?.medium, fontSize: 12, lineHeight: 17 }}>
                        {link.status === 'MISSING'
                            ? t('{value} has no collection account record for {till} held by its owner. {value2}', { value: link.entity?.title || t('WaziPOS'), till: link.till, value2: link.can_create ? t('Create it now: it is recorded in your name, as the owner.') : link.owner?.name ? t('Only its owner ({owner}) can create it.', { owner: link.owner.name }) : t('Only its owner can create it.') })
                            : statusText[String(link.status)] || link.message}
                    </Text>
                    {error ? <Text style={{ color: '#dc2626', fontFamily: theme?.font?.medium, fontSize: 12 }}>{error}</Text> : null}
                </View>
                <Pressable accessibilityLabel={t('Later')} onPress={later} hitSlop={8}>
                    <X size={16} color={theme?.textDark} />
                </Pressable>
            </View>
            {link.status === 'MISSING' && link.can_create ? (
                <Pressable
                    onPress={() => void create()}
                    disabled={busy}
                    style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, height: 34, borderRadius: 8, backgroundColor: amber, opacity: busy ? 0.6 : 1 }}
                >
                    {busy ? <ActivityIndicator size="small" color="#fff" /> : null}
                    <Text style={{ color: '#fff', fontFamily: theme?.font?.semibold, fontSize: 12.5 }}>{t('Create collection account')}</Text>
                </Pressable>
            ) : null}
        </View>
    );
}
