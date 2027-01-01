// components/broadcasts/FollowButton.tsx
//
// "Follow" a business (it also becomes a favourite) and say how it may contact you:
// app notifications, SMS, email. Following is the consent; it can be changed or stopped
// any time here, on the Following screen, from any of its messages, or from the
// "Stop messages" link in its emails (backend broadcasts/services.py).
//
//   <FollowButton entityId={id} entityTitle={name} />            heart button + sheet
//   <FollowSheet visible business={...} onClose onChanged />      the consent sheet alone

import { C } from '@/utils/looks';
import broadcastsApi, { isOk, type FollowState } from '@/api/broadcastsApi';
import { AdminSheet, SheetButton, useListTokens } from '@/components/common/listScreen';
import { SwitchField } from '@/components/common/SwitchField';
import { toast } from '@/components/common/Toast';
import { InlineNotice } from '@/components/ui/pos';
import { useAuth } from '@/context/AuthContext';
import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { t } from '@/utils/i18n';

export function FollowSheet({
    visible,
    entityId,
    entityTitle,
    state,
    onClose,
    onChanged,
    source = 'app',
}: {
    visible: boolean;
    entityId: string;
    entityTitle: string;
    state: FollowState | null;
    onClose: () => void;
    onChanged: (s: FollowState | null) => void;
    source?: string;
}) {
    const { theme } = useListTokens();
    const following = !!state?.following;
    const [push, setPush] = useState(true);
    const [sms, setSms] = useState(false);
    const [email, setEmail] = useState(false);
    const [busy, setBusy] = useState<'save' | 'stop' | null>(null);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        if (!visible) return;
        setError(null);
        setPush(following ? !!state?.allow_push : true);
        setSms(following ? !!state?.allow_sms : false);
        setEmail(following ? !!state?.allow_email : false);
    }, [visible, following, state]);

    const save = async () => {
        setBusy('save');
        setError(null);
        try {
            const res: any = await broadcastsApi.follow(entityId, { allow_push: push, allow_sms: sms, allow_email: email }, source);
            if (isOk(res)) {
                onChanged(res.data.follow);
                toast.success(following ? 'Saved' : t("Following {entityTitle}", { entityTitle }), following ? undefined : t("It is in your favourites now."));
                onClose();
            } else setError((res?.data?.errors || []).join(' ') || t('Could not follow.'));
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
        } finally {
            setBusy(null);
        }
    };
    const stop = async () => {
        setBusy('stop');
        setError(null);
        try {
            const res: any = await broadcastsApi.unfollow(entityId);
            if (isOk(res)) {
                onChanged(res.data.follow);
                toast.success(t("Unfollowed {entityTitle}", { entityTitle }), t("You won't get its messages."));
                onClose();
            } else setError((res?.data?.errors || []).join(' ') || t('Could not unfollow.'));
        } catch (e: any) {
            setError(e?.message || t('Could not reach the server.'));
        } finally {
            setBusy(null);
        }
    };

    return (
        <AdminSheet
            visible={visible}
            onClose={onClose}
            title={following ? t('Following {entityTitle}', { entityTitle }) : t('Follow {entityTitle}', { entityTitle })}
            subtitle={t('Pick how it may contact you')}
            icon={following ? 'heart' : 'heart-outline'}
            width={520}
            dismissible={!busy}
            footer={
                <>
                    {following ? <SheetButton label={t('Unfollow')} variant="danger" loading={busy === 'stop'} loadingLabel={t('Stopping…')} disabled={!!busy} onPress={() => void stop()} grow /> : null}
                    <SheetButton label={following ? t('Save') : t('Follow')} icon="heart" loading={busy === 'save'} loadingLabel={t('Saving…')} disabled={!!busy} onPress={() => void save()} grow />
                </>
            }
        >
            <View style={{ gap: 14 }}>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 14, lineHeight: 19 }}>
                    {t('Following adds {entityTitle} to your favourites and lets it send you news and offers in your WaziPOS inbox. Tick the other ways it may reach you. It never sees your phone number or email.', { entityTitle })}
                </Text>
                {error ? <InlineNotice message={error} /> : null}
                <SwitchField label={t('App notifications')} hint={t('A notification on your phone or screen')} value={push} onChange={setPush} />
                <SwitchField label="SMS" hint={t('Texts to your phone number')} value={sms} onChange={setSms} />
                <SwitchField label={t('Email')} hint={t('Emails to your address')} value={email} onChange={setEmail} />
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, lineHeight: 17 }}>
                    {t('Change or stop this any time: here, in Messages → Following, from any of its messages, or with the "Stop messages" link in its emails.')}
                </Text>
            </View>
        </AdminSheet>
    );
}

/** Heart button: shows whether you follow the business and opens the consent sheet. */
export default function FollowButton({ entityId, entityTitle, source = 'business_page', compact }: { entityId: string; entityTitle: string; source?: string; compact?: boolean }) {
    const { theme, user } = useAuth() as any;
    const [state, setState] = useState<FollowState | null>(null);
    const [loading, setLoading] = useState(true);
    const [open, setOpen] = useState(false);

    const load = useCallback(async () => {
        if (!entityId || !user) return setLoading(false);
        try {
            const res: any = await broadcastsApi.followStatus(entityId);
            if (isOk(res)) setState(res.data.follow);
        } finally {
            setLoading(false);
        }
    }, [entityId, user]);
    useEffect(() => {
        void load();
    }, [load]);

    if (!user || !entityId) return null;
    const following = !!state?.following;
    const color = following ? C.danger : theme.primary;
    return (
        <>
            <Pressable
                onPress={() => setOpen(true)}
                accessibilityRole="button"
                accessibilityLabel={following ? t('Following {entityTitle}', { entityTitle }) : t('Follow {entityTitle}', { entityTitle })}
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 6,
                    paddingHorizontal: compact ? 10 : 14,
                    height: compact ? 32 : 38,
                    borderRadius: 999,
                    borderWidth: 1,
                    borderColor: `${color}55`,
                    backgroundColor: following ? `${color}14` : 'transparent',
                    alignSelf: 'flex-start',
                }}
            >
                {loading ? <ActivityIndicator size="small" color={color} /> : <Ionicons name={following ? 'heart' : 'heart-outline'} size={compact ? 15 : 17} color={color} />}
                <Text style={{ color, fontFamily: theme.font.bold, fontSize: compact ? 12 : 13 }}>{following ? t('Following') : t('Follow')}</Text>
            </Pressable>
            <FollowSheet visible={open} entityId={entityId} entityTitle={entityTitle} state={state} source={source} onClose={() => setOpen(false)} onChanged={setState} />
        </>
    );
}
