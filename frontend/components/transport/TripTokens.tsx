// components/transport/TripTokens.tsx
//
// Crew desk: the tokens a matatu's trips take, when WaziPOS has switched them on. The owner sees the
// balance and buys; the crew only sees whether a trip can start, and may use their own tokens instead.
// Backend: transport/utils/trip_tokens.py. Buying and history: components/jobTokens.

import { C } from '@/utils/looks';
import type { DeskVehicle } from '@/api/transportApi';
import { SheetButton, useListTokens } from '@/components/common/listScreen';
import { BuyJobTokens, TokenHistory } from '@/components/jobTokens/JobTokens';
import { t } from '@/utils/i18n';
import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Text, View } from 'react-native';

import { Muted } from './ui';

export type TokensFrom = 'OWNER' | 'ME';
/** Whose tokens the next trip takes: the owner's while they last, else the crew member's own when they have enough. */
export const tokensFrom = (k: DeskVehicle['tokens']): TokensFrom | null => (!k || k.enough ? 'OWNER' : !k.is_mine && k.mine.trips_left > 0 ? 'ME' : null);

export function TripTokens({ vehicle, onChanged }: { vehicle: DeskVehicle; onChanged: () => void }) {
    const { theme } = useListTokens();
    const [open, setOpen] = useState<'' | 'buy' | 'history'>('');
    const k = vehicle.tokens;
    if (!k) return null;
    const { balance, trips_left, free } = k.mine;
    const own = k.is_mine;
    const text = own
        ? free
            ? t('Start a trip to get your {n} free tokens.', { n: free })
            : k.enough
              ? t('You have {balance}: enough for {n} trips.', { balance, n: trips_left })
              : t('You have {balance}. Buy tokens to start the next trip.', { balance })
        : k.enough
          ? t('{owner} pays them. The fares stay whole.', { owner: k.owner })
          : trips_left > 0
            ? t('{owner} has too few. The next trip uses your own: you have {balance}.', { owner: k.owner, balance })
            : t('{owner} has too few. Ask them to buy some, or buy your own.', { owner: k.owner });
    return (
        <View className="rounded-xl p-3" style={{ backgroundColor: k.enough ? `${theme.primary}12` : C.a(C.quiet, 0.1), gap: 8 }}>
            <View className="flex-row items-center" style={{ gap: 8 }}>
                <Ionicons name="flash-outline" size={17} color={k.enough ? theme.primary : C.quiet} />
                <Text style={{ flex: 1, color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t('Each trip takes {n} tokens', { n: k.per_trip })}</Text>
            </View>
            <Muted>{text}</Muted>
            {own || !k.enough ? (
                <View className="flex-row flex-wrap" style={{ gap: 8 }}>
                    <SheetButton label={t('Buy tokens')} icon="flash-outline" variant={k.enough || trips_left > 0 ? 'secondary' : 'primary'} onPress={() => setOpen('buy')} />
                    {own ? <SheetButton label={t('History')} variant="ghost" onPress={() => setOpen('history')} /> : null}
                </View>
            ) : null}
            <BuyJobTokens visible={open === 'buy'} need={k.per_trip * 10} onClose={() => setOpen('')} onBought={onChanged} />
            <TokenHistory visible={open === 'history'} onClose={() => setOpen('')} />
        </View>
    );
}
