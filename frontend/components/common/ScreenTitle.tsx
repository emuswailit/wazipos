// components/common/ScreenTitle.tsx
//
// Standard screen heading (web + native): optional back button, title, one
// line of meta underneath, and actions on the right. Title size follows the
// screen (see controlSizes) and never wraps under the actions.

import { useAuth } from '@/context/AuthContext';
import React, { ReactNode } from 'react';
import { Text, View } from 'react-native';

import { IconButton } from './Button';
import { useControlSizes } from './controlSizes';
import { t } from '@/utils/i18n';

export function ScreenTitle({
    title, subtitle, onBack, right, uppercase,
}: {
    title: string;
    /** Text or a row of elements shown under the title. */
    subtitle?: ReactNode;
    onBack?: () => void;
    right?: ReactNode;
    uppercase?: boolean;
}) {
    const { theme } = useAuth();
    const s = useControlSizes();
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            {onBack ? <IconButton icon="arrow-back" onPress={onBack} accessibilityLabel={t('Back')} variant="soft" size="sm" /> : null}
            <View style={{ flex: 1, minWidth: 0 }}>
                <Text
                    numberOfLines={1}
                    maxFontSizeMultiplier={1.25}
                    style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: s.title, letterSpacing: -0.3, textTransform: uppercase ? 'uppercase' : 'none' }}
                >
                    {title}
                </Text>
                {subtitle ? (
                    typeof subtitle === 'string' ? (
                        <Text numberOfLines={1} maxFontSizeMultiplier={1.25} style={{ marginTop: 2, color: theme.textDark, fontFamily: theme.font.regular, fontSize: s.subtitle }}>
                            {subtitle}
                        </Text>
                    ) : (
                        <View style={{ marginTop: 2 }}>{subtitle}</View>
                    )
                ) : null}
            </View>
            {right ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexShrink: 0 }}>{right}</View> : null}
        </View>
    );
}

export default ScreenTitle;
