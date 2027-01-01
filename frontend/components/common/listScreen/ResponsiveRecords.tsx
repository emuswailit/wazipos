// components/common/listScreen/ResponsiveRecords.tsx
//
// Mobile-first records for screens that build their own page (ledgers, registers):
// phones and narrow windows get the screen's own cards; once there is room
// (useIsWide) the same rows become a table styled like AdminListView's.
// It renders rows only, so it sits inside the screen's existing ScrollView.

import React, { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { CellText } from './AdminListView';
import { useIsWide, useListTokens, webPointer } from './tokens';

export interface RecordColumn<T> {
    key: string;
    label: string;
    /** Relative width (default 1). */
    flex?: number;
    align?: 'left' | 'center' | 'right';
    /** A string/number is shown as muted cell text; anything else as is. */
    render: (row: T) => React.ReactNode;
}

interface Props<T> {
    rows: T[];
    keyOf: (row: T) => string | number;
    columns: RecordColumn<T>[];
    /** The card for one row on phones. */
    renderCard: (row: T) => React.ReactElement;
    onPressRow?: (row: T) => void;
    /** Space between cards on phones (default 10). */
    gap?: number;
}

export function ResponsiveRecords<T>({ rows, keyOf, columns, renderCard, onPressRow, gap = 10 }: Props<T>) {
    const wide = useIsWide();
    const { theme, border, headerBg, tableShadow } = useListTokens();

    if (!rows.length) return null;

    if (!wide) {
        return (
            <View style={{ gap }}>
                {rows.map((r) => (
                    <React.Fragment key={keyOf(r)}>{renderCard(r)}</React.Fragment>
                ))}
            </View>
        );
    }

    return (
        <View style={{ borderRadius: 16, borderWidth: 1, borderColor: border, backgroundColor: theme.panel, overflow: 'hidden', ...tableShadow }}>
            <View className="flex-row items-center px-5 py-2.5" style={{ backgroundColor: headerBg }}>
                {columns.map((c) => (
                    <Text
                        key={c.key}
                        style={{ flex: c.flex ?? 1, textAlign: c.align ?? 'left', color: theme.textDark, fontFamily: theme.font.bold, fontSize: 12.5, letterSpacing: 0.4, textTransform: 'uppercase', paddingRight: 12 }}
                        numberOfLines={1}
                    >
                        {c.label}
                    </Text>
                ))}
            </View>
            {rows.map((r, i) => (
                <RecordRow key={keyOf(r)} row={r} columns={columns} first={i === 0} onPress={onPressRow} />
            ))}
        </View>
    );
}

function RecordRow<T>({ row, columns, first, onPress }: { row: T; columns: RecordColumn<T>[]; first: boolean; onPress?: (row: T) => void }) {
    const { rowBorder, hoverBg } = useListTokens();
    const [hovered, setHovered] = useState(false);
    return (
        <Pressable
            disabled={!onPress}
            onPress={() => onPress?.(row)}
            onHoverIn={() => setHovered(true)}
            onHoverOut={() => setHovered(false)}
            className="flex-row items-center px-5 py-3"
            style={{ backgroundColor: hovered ? hoverBg : 'transparent', borderTopWidth: first ? 0 : 1, borderTopColor: rowBorder, ...(onPress ? webPointer : {}) }}
        >
            {columns.map((c) => {
                const content = c.render(row);
                return (
                    <View key={c.key} style={{ flex: c.flex ?? 1, minWidth: 0, paddingRight: 12, alignItems: c.align === 'right' ? 'flex-end' : c.align === 'center' ? 'center' : 'flex-start' }}>
                        {typeof content === 'string' || typeof content === 'number' ? <CellText align={c.align} lines={2}>{content}</CellText> : content}
                    </View>
                );
            })}
        </Pressable>
    );
}
