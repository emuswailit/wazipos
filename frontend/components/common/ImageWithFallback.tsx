// components/common/ImageWithFallback.tsx
//
// Image that renders a placeholder emoji if the URI is missing OR
// the image fails to load. Prevents blank boxes when a server URL
// 404s.

import { C } from '@/utils/looks';
import { useAuth } from '@/context/AuthContext';
import React, { useState } from 'react';
import { Image, Text, View, type DimensionValue } from 'react-native';

interface ImageWithFallbackProps {
    uri: string | null | undefined;
    width: DimensionValue;
    height: DimensionValue;
    fallback?: string;
    fallbackSize?: number;
    resizeMode?: 'cover' | 'contain' | 'stretch';
    borderRadius?: number;
    backgroundColor?: string;
}

export default function ImageWithFallback({
    uri,
    width,
    height,
    fallback = '📦',
    fallbackSize = 18,
    resizeMode = 'cover',
    borderRadius = 0,
    backgroundColor,
}: ImageWithFallbackProps) {
    const { theme } = useAuth();
    const [errored, setErrored] = useState(false);

    if (!uri || errored) {
        return (
            <View
                style={{
                    width,
                    height,
                    borderRadius,
                    backgroundColor:
                        backgroundColor ??
                        (theme.isDarkMode
                            ? C.nightPanel
                            : C.line),
                    alignItems: 'center',
                    justifyContent: 'center',
                }}
            >
                <Text
                    style={{
                        fontSize: fallbackSize,
                        opacity: 0.4,
                    }}
                >
                    {fallback}
                </Text>
            </View>
        );
    }

    return (
        <Image
            source={{ uri }}
            style={{ width, height, borderRadius }}
            resizeMode={resizeMode}
            onError={() => setErrored(true)}
        />
    );
}