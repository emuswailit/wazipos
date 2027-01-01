// components/common/SelectDropdown.tsx
import { C } from '@/utils/looks';
import { t, tr, t as tx } from '@/utils/i18n';
import { useAuth } from '@/context/AuthContext';
import { useFormikContext } from 'formik';
import ClearInputButton from '@/components/common/ClearInputButton';
import { ChevronDown, Search } from 'lucide-react-native';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    Platform,
    Pressable,
    ScrollView,
    Text,
    TextInput,
    useWindowDimensions,
    View,
    type StyleProp,
    type ViewStyle,
} from 'react-native';

let ReactDOM: any = null;
if (Platform.OS === 'web') {
    try { ReactDOM = require('react-dom'); } catch { ReactDOM = null; }
}

export interface SelectOption {
    value: string;
    label?: string;
    description?: string;
    disabled?: boolean;
}

interface SelectDropdownProps {
    options: SelectOption[];
    name?: string;
    transform?: (v: string) => any;
    value?: string;
    onChange?: (v: string) => void;
    error?: string;
    label?: string;
    placeholder?: string;
    helperText?: string;
    required?: boolean;
    disabled?: boolean;
    maxHeight?: number;
    /** A filter box at the top of the menu. Default: on when there are more than 8 options. */
    searchable?: boolean;
    style?: StyleProp<ViewStyle>;
    testID?: string;
}

export function SelectDropdown({
    options, name, transform, value: controlledValue, onChange: controlledOnChange, error: controlledError,
    label, placeholder = 'Select…', helperText, required, disabled, maxHeight = 200, style, testID, searchable,
}: SelectDropdownProps) {
    const { theme, isDarkMode } = useAuth();
    const formik = useFormikContext<any>();
    const isFormik = !!name && !!formik;

    const value: string = isFormik ? ((formik.values?.[name!] as string) ?? '') : controlledValue ?? '';
    const fieldError: string | undefined = isFormik
        ? formik.touched?.[name!] && formik.errors?.[name!] ? String(formik.errors[name!]) : undefined
        : controlledError;

    const selectedOption = useMemo(() => options.find((o) => o.value === value) ?? null, [options, value]);
    const displayLabel = selectedOption?.label ?? selectedOption?.value ?? '';

    const danger = C.danger;
    const dropdownBg = isDarkMode ? C.nightPanel : '#ffffff';
    const dropdownBorder = isDarkMode ? C.nightLine : C.line;
    const hoverBg = isDarkMode ? C.nightLine : C.mist;
    const dividerColor = isDarkMode ? 'rgba(51,65,85,0.6)' : C.line;

    const [open, setOpen] = useState(false);
    // Long lists (regions, parishes, denominations…) get a filter box.
    const withSearch = searchable ?? options.length > 8;
    const [filter, setFilter] = useState('');
    useEffect(() => {
        if (!open) setFilter('');
    }, [open]);
    const shown = useMemo(() => {
        const t = filter.trim().toLowerCase();
        if (!t) return options;
        return options.filter((o) => `${o.label ?? ''} ${o.value} ${o.description ?? ''}`.toLowerCase().includes(t));
    }, [options, filter]);
    const { width: winWidth } = useWindowDimensions();
    // Same filled look as CustomTextField; cobalt ring while the menu is open.
    const borderColor = fieldError ? danger : open ? theme.primary : isDarkMode ? 'rgba(148,163,184,0.16)' : 'rgba(15,23,42,0.08)';
    const inputBg = open ? theme.panel : isDarkMode ? 'rgba(148,163,184,0.08)' : C.mist;
    const fieldFont = Platform.OS === 'web' && winWidth >= 768 ? 14 : 16;
    const [anchor, setAnchor] = useState({ x: 0, y: 0, width: 0 });

    const triggerRef = useRef<any>(null);
    const menuRef = useRef<HTMLDivElement | null>(null);

    const measure = useCallback(() => {
        if (Platform.OS !== 'web') return;
        const node: any = triggerRef.current;
        if (!node) return;
        const el: HTMLElement | null =
            (typeof node.getScrollableNode === 'function' ? node.getScrollableNode() : null) ??
            (typeof node.getNode === 'function' ? node.getNode() : null) ??
            (node instanceof HTMLElement ? node : null);
        if (!el || typeof el.getBoundingClientRect !== 'function') return;
        const r = el.getBoundingClientRect();
        setAnchor({ x: r.left, y: r.bottom, width: r.width });
    }, []);

    const toggle = () => {
        if (disabled) return;
        if (open) {
            setOpen(false);
        } else {
            measure();
            setOpen(true);
            requestAnimationFrame(measure);
        }
    };

    useEffect(() => {
        if (Platform.OS !== 'web' || !open) return;
        const handler = () => measure();
        window.addEventListener('scroll', handler, true);
        window.addEventListener('resize', handler);
        return () => {
            window.removeEventListener('scroll', handler, true);
            window.removeEventListener('resize', handler);
        };
    }, [open, measure]);

    const setValue = (next: string) => {
        const v = transform ? transform(next) : next;
        if (isFormik) {
            formik.setFieldValue(name!, v);
            formik.setFieldTouched(name!, true, false);
        } else {
            controlledOnChange?.(next);
        }
    };

    const select = (opt: SelectOption) => {
        if (opt.disabled) return;
        setValue(opt.value);
        setOpen(false);
    };

    useEffect(() => {
        if (Platform.OS !== 'web' || !open) return;
        if (typeof document === 'undefined') return;
        const onDown = (ev: MouseEvent) => {
            const node: any = triggerRef.current;
            const triggerEl: HTMLElement | null =
                (typeof node?.getScrollableNode === 'function' ? node.getScrollableNode() : null) ??
                (typeof node?.getNode === 'function' ? node.getNode() : null);
            const target = ev.target as Node;
            const insideTrigger = triggerEl?.contains(target);
            const insideMenu = menuRef.current?.contains(target);
            if (!insideTrigger && !insideMenu) setOpen(false);
        };
        document.addEventListener('mousedown', onDown);
        return () => document.removeEventListener('mousedown', onDown);
    }, [open]);

    const MenuContent = (
        <View
            className="rounded-lg border overflow-hidden"
            style={{
                maxHeight: withSearch ? maxHeight + 52 : maxHeight, backgroundColor: dropdownBg, borderColor: dropdownBorder,
                ...(Platform.OS === 'web'
                    ? ({ boxShadow: '0 12px 32px rgba(0,0,0,0.22), 0 2px 6px rgba(0,0,0,0.1)' } as any)
                    : { elevation: 24, shadowColor: '#000', shadowOpacity: 0.25, shadowRadius: 16, shadowOffset: { width: 0, height: 8 } }),
            }}
        >
            {withSearch ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 12, height: 44, borderBottomWidth: 1, borderBottomColor: dividerColor, backgroundColor: dropdownBg }}>
                    <Search size={15} color={theme.textDark} />
                    <TextInput
                        value={filter}
                        onChangeText={setFilter}
                        placeholder={tx('Search…')}
                        placeholderTextColor={C.subtle}
                        autoCorrect={false}
                        autoCapitalize="none"
                        autoFocus={Platform.OS === 'web'}
                        accessibilityLabel={label ? t('Search {label}', { label: t(label) }) : t('Search options')}
                        style={{ flex: 1, height: '100%', color: theme.text, fontFamily: theme.font.medium, fontSize: fieldFont, ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : null) }}
                    />
                    <ClearInputButton value={filter} onClear={() => setFilter('')} size={12} />
                </View>
            ) : null}
            <ScrollView keyboardShouldPersistTaps="handled" style={{ backgroundColor: dropdownBg }}>
                {shown.length === 0 ? (
                    <View className="py-4 px-3 items-center">
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                            {options.length === 0 ? tx('No options available') : tx('Nothing matches "{filter}"', { filter: filter.trim() })}
                        </Text>
                    </View>
                ) : (
                    shown.map((opt) => (
                        <OptionRow
                            key={opt.value}
                            option={opt}
                            active={opt.value === value}
                            disabledRow={!!opt.disabled}
                            hoverBg={hoverBg}
                            dividerColor={dividerColor}
                            opaqueBg={dropdownBg}
                            primary={theme.primary}
                            onPress={() => select(opt)}
                        />
                    ))
                )}
            </ScrollView>
        </View>
    );

    let portal: any = null;
    if (Platform.OS === 'web' && open && !disabled && ReactDOM && typeof document !== 'undefined' && anchor.width > 0) {
        portal = ReactDOM.createPortal(
            <div
                ref={(el: HTMLDivElement | null) => { menuRef.current = el; }}
                style={{ position: 'fixed', top: anchor.y + 4, left: anchor.x, width: anchor.width, zIndex: 2147483647, isolation: 'isolate' }}
            >
                {MenuContent}
            </div>,
            document.body
        );
    }

    return (
        <>
            <View testID={testID} className="w-full relative" style={style}>
                {label ? (
                    <View className="flex-row items-center mb-1">
                        <Text
                            style={{
                                color: theme.textDark,
                                fontFamily: theme.font.bold,
                                fontSize: 12.5,
                                letterSpacing: 0.6,
                                textTransform: 'uppercase',
                                paddingHorizontal: 2
                            }}
                        >
                            {tr(label)}
                        </Text>
                        {required ? (
                            <Text style={{ color: danger, fontFamily: theme.font.bold, fontSize: 12, marginLeft: 4 }}>
                                *
                            </Text>
                        ) : null}
                    </View>
                ) : null}

                <Pressable
                    ref={triggerRef as any}
                    onPress={toggle}
                    className="w-full flex-row justify-between gap-3 items-center"
                    style={{
                        backgroundColor: inputBg,
                        borderColor,
                        borderWidth: 1.5,
                        borderRadius: 12,
                        paddingHorizontal: 14,
                        opacity: disabled ? 0.55 : 1,
                        minHeight: 46,
                        height: 46,
                        ...(Platform.OS === 'web' ? ({ cursor: disabled ? 'not-allowed' : 'pointer', transition: 'border-color 120ms, background-color 120ms' } as any) : null),
                    }}
                >
                    <Text
                        className="flex-1"
                        numberOfLines={1}
                        style={{
                            color: displayLabel ? theme.text : C.subtle,
                            fontFamily: theme.font.medium,
                            fontSize: fieldFont
                        }}
                    >
                        {displayLabel || tr(placeholder)}
                    </Text>
                    <ChevronDown size={18} color={open ? theme.primary : theme.textDark} style={{ marginLeft: 8, transform: [{ rotate: open ? '180deg' : '0deg' }] }} />
                </Pressable>

                {Platform.OS !== 'web' && open && !disabled ? (
                    <View className="absolute left-0 right-0 top-[50px]" style={{ zIndex: 9999 }}>
                        {MenuContent}
                    </View>
                ) : null}

                {fieldError ? (
                    <Text style={{ color: danger, fontFamily: theme.font.medium, fontSize: 13, paddingLeft: 2, marginTop: 4 }}>
                        {tr(fieldError)}
                    </Text>
                ) : helperText ? (
                    <Text style={{ color: theme.textDark, fontFamily: theme.font.regular, fontSize: 13, paddingLeft: 2, marginTop: 4 }}>
                        {tr(helperText)}
                    </Text>
                ) : null}
            </View>
            {portal}
        </>
    );
}

function OptionRow({ option, active, disabledRow, hoverBg, dividerColor, opaqueBg, primary, onPress }: any) {
    const { theme } = useAuth();
    const [hovered, setHovered] = useState(false);
    const [pressed, setPressed] = useState(false);

    const highlighted = (hovered || pressed) && !disabledRow;
    const rowBg = active ? primary : highlighted ? hoverBg : opaqueBg;

    return (
        <Pressable
            onPress={onPress}
            onPressIn={() => setPressed(true)}
            onPressOut={() => setPressed(false)}
            onHoverIn={Platform.OS === 'web' ? () => setHovered(true) : undefined}
            onHoverOut={Platform.OS === 'web' ? () => setHovered(false) : undefined}
            className="w-full px-3 py-2 border-b flex-row items-center justify-between gap-3"
            style={{ borderBottomColor: dividerColor, backgroundColor: rowBg, opacity: disabledRow ? 0.5 : 1 }}
        >
            <View className="flex-1 min-w-0">
                <Text
                    numberOfLines={1}
                    style={{
                        color: active ? '#ffffff' : theme.text,
                        fontFamily: theme.font.medium, // 🌟 Removed bold
                        fontSize: 13
                    }}
                >
                    {option.label ?? option.value}
                </Text>
                {option.description ? (
                    <Text
                        numberOfLines={1}
                        style={{
                            color: active ? 'rgba(255,255,255,0.85)' : theme.textDark,
                            fontFamily: theme.font.medium,
                            fontSize: 12,
                            marginTop: 1
                        }}
                    >
                        {option.description}
                    </Text>
                ) : null}
            </View>
            {active ? (
                <Text style={{ marginLeft: 8, fontSize: 12, color: '#ffffff' }}>✓</Text>
            ) : null}
        </Pressable>
    );
}