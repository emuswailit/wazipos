// components/common/MobileMoneyGate.tsx
//
// Wraps a mobile money button or form: shown only when the business being paid has an open
// business wallet. Otherwise a short line tells the buyer to pay the business directly.

import { useAuth } from '@/context/AuthContext';
import { useSellerMobileMoney } from '@/hooks/useStaffPaymentMethods';
import React from 'react';
import { Text } from 'react-native';
import { t } from '@/utils/i18n';

export function NoMobileMoneyNote() {
    const { theme } = useAuth();
    return (
        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>
            {t("This business doesn't take mobile money through WaziPOS yet. Pay them directly.")}
        </Text>
    );
}

/** note={false}: hide without the line (e.g. where other ways to pay are listed). */
export function MobileMoneyGate({ seller, note = true, children }: { seller: string | null | undefined; note?: boolean; children: React.ReactNode }) {
    const can = useSellerMobileMoney(seller);
    if (can === 'yes') return <>{children}</>;
    return can === 'no' && note ? <NoMobileMoneyNote /> : null;
}
