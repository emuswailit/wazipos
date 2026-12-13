// components/common/WaziposWordmark.tsx
//
// The WaziPOS name as a wordmark: "Wazi" in the brand colour, "POS" in the text colour.
// A brand name, so it is never translated.

import { useAuth } from '@/context/AuthContext';
import React from 'react';
import { Text } from 'react-native';

export default function WaziposWordmark({ size = 18 }: { size?: number }) {
    const { theme, isDarkMode } = useAuth() as any;
    const pos = isDarkMode ? '#ffffff' : theme.text;
    return (
        <Text
            accessibilityRole="header"
            accessibilityLabel="WaziPOS"
            numberOfLines={1}
            style={{ fontSize: size, letterSpacing: -0.3 }}
        >
            <Text style={{ color: theme.primary, fontFamily: theme.font?.bold }}>Wazi</Text>
            <Text style={{ color: pos, fontFamily: theme.font?.bold }}>POS</Text>
        </Text>
    );
}
