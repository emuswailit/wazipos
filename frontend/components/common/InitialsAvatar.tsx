// components/common/InitialsAvatar.tsx
//
// Round avatar showing a name's initials on a stable tint (same name -> same colour).

import { C } from '@/utils/looks';
import { useAuth } from '@/context/AuthContext';
import React from 'react';
import { Text, View } from 'react-native';

/** Two quiet shades of the look, so a list of people stays calm. */
const tints = () => [C.strong, C.quiet];

function initialsOf(name?: string | null): string {
    const words = String(name || '')
        .replace(/[^A-Za-z\s]/g, ' ')
        .trim()
        .split(/\s+/)
        .filter(Boolean);
    if (words.length === 0) return '#';
    return (words[0][0] + (words[1]?.[0] ?? '')).toUpperCase();
}

function tintOf(seed?: string | null): string {
    const s = String(seed || '');
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
    return tints()[h % 2];
}

export function InitialsAvatar({ name, size = 32 }: { name?: string | null; size?: number }) {
    const { theme } = useAuth();
    const tint = tintOf(name);
    return (
        <View className="items-center justify-center rounded-full" style={{ width: size, height: size, backgroundColor: `${tint}1f` }}>
            <Text style={{ color: tint, fontFamily: theme.font.bold, fontSize: size * 0.36 }}>{initialsOf(name)}</Text>
        </View>
    );
}
