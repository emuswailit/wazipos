// components/common/PaginationBar.tsx
//
// Shared pagination footer: range indicator + page-size picker +
// prev/next + page counter.
//
//   Web:    native <select> for the page-size picker
//   Native: custom popup menu
//
// Used by the inventory, stock-outs, and any other paginated list.

import { C } from '@/utils/looks';
import { useAuth } from '@/context/AuthContext';
import React, { useState } from 'react';
import {
    Platform,
    Pressable,
    Text,
    View,
} from 'react-native';
import { t } from '@/utils/i18n';

/* =========================================================
 * Constants
 * ======================================================= */

export const PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;
export type PageSize = (typeof PAGE_SIZE_OPTIONS)[number];

/* =========================================================
 * Props
 * ======================================================= */

interface PaginationBarProps {
    /** Current page, 1-indexed. */
    page: number;
    pageSize: PageSize;
    totalItems: number;
    totalPages: number;
    /** Zero-based start index of the visible slice. */
    pageStart: number;
    /** Exclusive end index of the visible slice. */
    pageEnd: number;
    onPrev: () => void;
    onNext: () => void;
    onPageSizeChange: (size: PageSize) => void;
    /** Page sizes offered in the picker. Defaults to PAGE_SIZE_OPTIONS (10, 25, 50, 100). */
    pageSizeOptions?: readonly PageSize[];
}

/* =========================================================
 * Component
 * ======================================================= */

export function PaginationBar({
    page,
    pageSize,
    totalItems,
    totalPages,
    pageStart,
    pageEnd,
    onPrev = () => { },
    onNext = () => { },
    onPageSizeChange = () => { },
    pageSizeOptions = PAGE_SIZE_OPTIONS,
}: PaginationBarProps) {
    const { theme, isDarkMode } = useAuth();
    const borderColor = isDarkMode ? C.nightLine : C.line;

    const onFirst = page <= 1;
    const onLast = page >= totalPages;

    return (
        <View
            className="mt-4 pt-4 border-t flex-row flex-wrap items-center justify-between gap-3"
            style={{ borderTopColor: borderColor }}
        >
            {/* Left — range + page-size selector */}
            <View className="flex-row flex-wrap items-center gap-3">
                <Text
                    className="uppercase tracking-widest text-[11px]"
                    style={{
                        color: theme.textDark,
                        fontFamily: theme.font.bold,
                    }}
                >
                    {totalItems === 0
                        ? t('No items')
                        : t('Showing {value}–{pageEnd} of {totalItems}', { value: pageStart + 1, pageEnd, totalItems })}
                </Text>

                <PageSizeSelect
                    value={pageSize}
                    options={pageSizeOptions}
                    onPageSizeChange={onPageSizeChange}
                    theme={theme}
                    isDarkMode={isDarkMode}
                />
            </View>

            {/* Right — prev / page indicator / next */}
            <View className="flex-row items-center gap-2">
                <Pressable
                    onPress={onPrev}
                    disabled={onFirst}
                    accessibilityRole="button"
                    accessibilityLabel={t('Previous page')}
                    accessibilityState={{ disabled: onFirst }}
                    className="px-3 py-1.5 rounded-lg border"
                    style={{
                        borderColor,
                        backgroundColor: theme.panel,
                        opacity: onFirst ? 0.4 : 1,
                    }}
                >
                    <Text
                        className="uppercase tracking-wide text-[11px]"
                        style={{
                            color: onFirst
                                ? theme.textDark
                                : theme.text,
                            fontFamily: theme.font.bold,
                        }}
                    >
                        {t('◀ Prev')}
                    </Text>
                </Pressable>

                <View className="px-3 py-1.5">
                    <Text
                        className="uppercase tracking-widest text-[11px]"
                        style={{
                            color: theme.text,
                            fontFamily: theme.font.bold,
                        }}
                    >
                        {t('Page {page} of {totalPages}', { page, totalPages })}
                    </Text>
                </View>

                <Pressable
                    onPress={onNext}
                    disabled={onLast}
                    accessibilityRole="button"
                    accessibilityLabel={t('Next page')}
                    accessibilityState={{ disabled: onLast }}
                    className="px-3 py-1.5 rounded-lg border"
                    style={{
                        borderColor,
                        backgroundColor: theme.panel,
                        opacity: onLast ? 0.4 : 1,
                    }}
                >
                    <Text
                        className="uppercase tracking-wide text-[11px]"
                        style={{
                            color: onLast
                                ? theme.textDark
                                : theme.text,
                            fontFamily: theme.font.bold,
                        }}
                    >
                        {t('Next ▶')}
                    </Text>
                </Pressable>
            </View>
        </View>
    );
}

/* =========================================================
 * Page size selector
 *
 * Web:    a native <select> element
 * Native: a Pressable that opens an absolutely-positioned popup
 *
 * NOTE: the prop is deliberately named `onPageSizeChange`, NOT
 * `onChange`, so there is no ambiguity with the DOM `onChange`
 * attribute on the <select> below.
 * ======================================================= */

function PageSizeSelect({
    value,
    options: pageSizeOptions,
    onPageSizeChange = () => { },
    theme,
    isDarkMode,
}: {
    value: PageSize;
    options: readonly PageSize[];
    onPageSizeChange?: (size: PageSize) => void;
    theme: any;
    isDarkMode: boolean;
}) {
    const [open, setOpen] = useState(false);
    const borderColor = isDarkMode ? C.nightLine : C.line;
    const bg = isDarkMode ? C.nightPanel : C.mist;

    /* ---------- Web ---------- */
    if (Platform.OS === 'web') {
        return (
            <View className="flex-row items-center gap-2">
                <Text
                    className="uppercase tracking-widest text-[11px]"
                    style={{
                        color: theme.textDark,
                        fontFamily: theme.font.bold,
                    }}
                >
                    {t('Rows')}
                </Text>
                <select
                    value={value}
                    onChange={(e) =>
                        onPageSizeChange(
                            Number(e.target.value) as PageSize
                        )
                    }
                    style={{
                        height: 30,
                        paddingLeft: 8,
                        paddingRight: 8,
                        fontFamily: theme.font.medium,
                        fontSize: 14,
                        borderRadius: 8,
                        borderColor,
                        backgroundColor: bg,
                        color: theme.text,
                        borderStyle: 'solid',
                        borderWidth: 1,
                        outline: 'none',
                    }}
                >
                    {pageSizeOptions.map((n) => (
                        <option key={n} value={n}>
                            {n}
                        </option>
                    ))}
                </select>
            </View>
        );
    }

    /* ---------- Native ---------- */
    return (
        <View className="flex-row items-center gap-2">
            <Text
                className="uppercase tracking-widest text-[11px]"
                style={{
                    color: theme.textDark,
                    fontFamily: theme.font.bold,
                }}
            >
                {t('Rows')}
            </Text>

            <View style={{ position: 'relative' }}>
                <Pressable
                    onPress={() => setOpen((v) => !v)}
                    className="px-3 py-1.5 rounded-lg border flex-row items-center gap-2"
                    style={{ borderColor, backgroundColor: bg }}
                >
                    <Text
                        className="text-[12px]"
                        style={{
                            color: theme.text,
                            fontFamily: theme.font.bold,
                        }}
                    >
                        {value}
                    </Text>
                    <Text style={{ color: theme.textDark }}>
                        {open ? '▲' : '▼'}
                    </Text>
                </Pressable>

                {open ? (
                    <View
                        className="absolute rounded-lg border overflow-hidden"
                        style={{
                            top: 38,
                            right: 0,
                            minWidth: 80,
                            borderColor,
                            backgroundColor: theme.panel,
                            zIndex: 500,
                            elevation: 500,
                        }}
                    >
                        {pageSizeOptions.map((n) => {
                            const sel = n === value;
                            return (
                                <Pressable
                                    key={n}
                                    onPress={() => {
                                        onPageSizeChange(n);
                                        setOpen(false);
                                    }}
                                    className="px-3 py-2"
                                    style={{
                                        backgroundColor: sel
                                            ? `${theme.primary}15`
                                            : 'transparent',
                                    }}
                                >
                                    <Text
                                        className="text-[13px]"
                                        style={{
                                            color: sel
                                                ? theme.primary
                                                : theme.text,
                                            fontFamily: sel
                                                ? theme.font.bold
                                                : theme.font.medium,
                                        }}
                                    >
                                        {n}
                                    </Text>
                                </Pressable>
                            );
                        })}
                    </View>
                ) : null}
            </View>
        </View>
    );
}