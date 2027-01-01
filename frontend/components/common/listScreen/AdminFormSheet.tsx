// components/admin/kit/AdminFormSheet.tsx
//
// Create / edit form chrome for admin records, styled like the Out of Stock form:
// AdminSheet + titled sections + Cancel / Save footer. Fields come from the shared
// form kit (CustomTextField, SelectDropdown, SwitchField, pickers) bound to Formik.
//
//   <Formik ...>
//     {(f) => (
//       <AdminFormSheet visible={visible} onClose={onClose} title="New route"
//         submitting={f.isSubmitting} onSubmit={() => f.handleSubmit()}>
//         <FormSection title="Basics"><CustomTextField name="title" label="Name" /></FormSection>
//       </AdminFormSheet>
//     )}
//   </Formik>

import { C } from '@/utils/looks';
import { t, tr } from '@/utils/i18n';
import { useListTokens, webPointer } from '@/components/common/listScreen/tokens';
import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Text, View } from 'react-native';
import { Pressable } from '@/components/common/StablePressable';

import type { IconName } from './AdminListView';
import { AdminSheet, SheetButton, useSheetIsWide } from './AdminSheet';

interface AdminFormSheetProps {
    visible: boolean;
    onClose: () => void;
    title: string;
    subtitle?: string | null;
    icon?: IconName;
    submitLabel?: string;
    submitting?: boolean;
    onSubmit: () => void;
    /** Message shown above the fields (e.g. a server error). */
    error?: string | null;
    width?: number;
    children: React.ReactNode;
    /** Multi-step forms: label / action of the left button (default Cancel → onClose). */
    cancelLabel?: string;
    onCancel?: () => void;
    submitIcon?: React.ComponentProps<typeof SheetButton>['icon'];
    submitDisabled?: boolean;
    /** Shown above the error and fields (e.g. a step indicator). */
    header?: React.ReactNode;
}

export function AdminFormSheet({
    visible,
    onClose,
    title,
    subtitle,
    icon,
    submitLabel = 'Save',
    submitting = false,
    onSubmit,
    error,
    width = 640,
    children,
    cancelLabel = 'Cancel',
    onCancel,
    submitIcon = 'checkmark',
    submitDisabled,
    header,
}: AdminFormSheetProps) {
    const wide = useSheetIsWide();
    return (
        <AdminSheet
            visible={visible}
            onClose={onClose}
            title={title}
            subtitle={subtitle}
            icon={icon}
            width={width}
            dismissible={!submitting}
            footer={
                <>
                    {/* Wide sheets: the error sits beside the buttons, always in view however
                        far the form is scrolled (narrow ones show the banner above the fields). */}
                    {error && wide ? <FooterError message={error} /> : null}
                    <SheetButton label={cancelLabel} variant="ghost" onPress={onCancel ?? onClose} disabled={submitting} grow={!wide} />
                    <SheetButton label={submitLabel} icon={submitIcon} onPress={onSubmit} loading={submitting} disabled={submitDisabled} grow={!wide} />
                </>
            }
        >
            {header}
            {error && !wide ? <FormErrorBanner message={error} /> : null}
            {children}
        </AdminSheet>
    );
}

/** Titled group of fields with an optional hint line. */
export function FormSection({ title, hint, children, zIndex }: { title: string; hint?: string; children: React.ReactNode; zIndex?: number }) {
    const { theme } = useListTokens();
    return (
        <View style={{ gap: 10, zIndex }}>
            <View>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14.5 }}>{tr(title)}</Text>
                {hint ? <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13, marginTop: 2, lineHeight: 16 }}>{tr(hint)}</Text> : null}
            </View>
            <View style={{ gap: 12 }}>{children}</View>
        </View>
    );
}

/** Lays children side by side on wide sheets, stacked on phones. */
export function FormRow({ children, zIndex }: { children: React.ReactNode; zIndex?: number }) {
    const wide = useSheetIsWide();
    const kids = React.Children.toArray(children).filter(Boolean);
    return (
        <View style={{ flexDirection: wide ? 'row' : 'column', gap: 12, zIndex }}>
            {kids.map((child, i) => (
                <View key={i} style={{ flex: wide ? 1 : undefined, zIndex: kids.length - i }}>
                    {child}
                </View>
            ))}
        </View>
    );
}

/** The save error beside the footer buttons (wide sheets). */
function FooterError({ message }: { message: string }) {
    const { theme } = useListTokens();
    return (
        <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'flex-start', gap: 8, marginRight: 8, paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12, backgroundColor: C.a(C.danger, 0.1) }}>
            <Ionicons name="alert-circle" size={16} color={C.danger} style={{ marginTop: 1 }} />
            <Text style={{ flex: 1, color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }} numberOfLines={4}>{tr(message)}</Text>
        </View>
    );
}

export function FormErrorBanner({ message }: { message: string }) {
    const { theme } = useListTokens();
    return (
        <View accessibilityRole="alert" className="flex-row items-start gap-2 rounded-2xl px-3.5 py-3" style={{ backgroundColor: C.a(C.danger, 0.1) }}>
            <Ionicons name="alert-circle" size={16} color={C.danger} style={{ marginTop: 1 }} />
            <Text style={{ flex: 1, color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>{tr(message)}</Text>
        </View>
    );
}

export interface ChoiceOption<V extends string> {
    value: V;
    label: string;
    icon?: IconName;
    /** Accent when selected (defaults to theme primary). */
    color?: string;
}

/** Single-choice pill selector with a field label and error (form-kit styled). */
export function ChoiceChips<V extends string>({
    label,
    required,
    options,
    value,
    onChange,
    error,
    hint,
    disabled,
}: {
    label?: string;
    required?: boolean;
    options: ChoiceOption<V>[];
    value: V | null | undefined;
    onChange: (v: V) => void;
    error?: string;
    hint?: string;
    disabled?: boolean;
}) {
    const { theme, border } = useListTokens();
    return (
        <View style={{ gap: 6 }}>
            {label ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.bold, fontSize: 14, paddingHorizontal: 2 }}>
                    {tr(label)}
                    {required ? <Text style={{ color: C.danger }}> *</Text> : null}
                </Text>
            ) : null}
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                {options.map((o) => {
                    const active = o.value === value;
                    const color = theme.isDarkMode ? theme.primaryLight : theme.primary;
                    return (
                        <Pressable
                            key={o.value}
                            onPress={() => onChange(o.value)}
                            disabled={disabled}
                            accessibilityRole="radio"
                            accessibilityState={{ selected: active, disabled }}
                            style={({ pressed }) => ({
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 6,
                                height: 44,
                                paddingHorizontal: 14,
                                borderRadius: 22,
                                borderWidth: 1,
                                borderColor: active ? color : border,
                                backgroundColor: active ? `${color}14` : 'transparent',
                                opacity: disabled ? 0.5 : pressed ? 0.8 : 1,
                                ...webPointer,
                            })}
                        >
                            {o.icon ? <Ionicons name={o.icon} size={17} color={active ? color : theme.textDark} /> : null}
                            <Text style={{ color: active ? color : theme.text, fontFamily: theme.font.semibold, fontSize: 15 }}>{tr(o.label)}</Text>
                        </Pressable>
                    );
                })}
            </View>
            {error ? (
                <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13 }}>{tr(error)}</Text>
            ) : hint ? (
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{tr(hint)}</Text>
            ) : null}
        </View>
    );
}

/** Soft tinted panel, e.g. around a switch. */
export function FormPanel({ children, tint }: { children: React.ReactNode; tint?: string }) {
    const { chipBg } = useListTokens();
    return (
        <View className="rounded-2xl px-3.5 py-3" style={{ backgroundColor: tint ? `${tint}14` : chipBg }}>
            {children}
        </View>
    );
}
