// components/common/CustomMultiselectAutocompletePicker.tsx
//
// Generic multi-select autocomplete picker for any list of
// { id, title } options.
//
// Formik-native: consumes `useField(name)`. Formik value is
// always a `string[]` of selected option ids.
//
// Tag-input layout: pills render inside the input container
// alongside the inline search field. Already-selected options
// are removed from the dropdown.
//
// Options fire on `onPressIn` (touch-down) so selection lands
// before the input blurs and unmounts the dropdown — single
// click to select.
//
// Visual style: delimiters (borders, dividers) are intentionally
// soft. The container and dropdown read as one surface without
// harsh edges.
//
// Scrolling: the dropdown owns its own scroll. Nested scroll is
// enabled so it works when the field lives inside a parent
// ScrollView (e.g. a modal form).
//
// Touch screens (phones, tablets, narrow web): the inline dropdown is replaced by
// a centred picker dialog. Options there toggle on a completed tap (onPress), which
// is cancelled when the finger moves to scroll; taps right after a scroll are
// ignored (momentum flicks); and a clear scroll strip on the right holds no options,
// so scrolling never picks one by accident. Desktop web keeps the inline dropdown.
//
// Placement: the dropdown is absolutely positioned, so it doesn't make
// the parent ScrollView taller — near the bottom of a sheet (above its
// action footer) it would be clipped out of sight. On focus the field
// measures itself and opens the dropdown UPWARD when there isn't room
// below but there is above.

import { useField } from "formik";
import {
    useEffect,
    useMemo,
    useRef,
    useState,
} from "react";
import {
    ActivityIndicator,
    Modal,
    Platform,
    ScrollView,
    Text,
    TextInput,
    useWindowDimensions,
    View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { Pressable } from '@/components/common/StablePressable';
import ClearInputButton from '@/components/common/ClearInputButton';
import { t } from '@/utils/i18n';

// Web: the list is drawn in a portal on document.body (position: fixed), so no sheet,
// section or scroll box can clip it or paint over it; it sits under or over the field by
// the room left in the browser window, and follows the field when the page scrolls.
let ReactDOM: any = null;
if (Platform.OS === "web") {
    try { ReactDOM = require("react-dom"); } catch { ReactDOM = null; }
}

/** The DOM element behind a React Native Web view ref (web only). */
function domOf(node: any): HTMLElement | null {
    if (!node) return null;
    if (typeof node.getBoundingClientRect === "function") return node;
    const n = (typeof node.getScrollableNode === "function" ? node.getScrollableNode() : null)
        ?? (typeof node.getNode === "function" ? node.getNode() : null);
    return n && typeof n.getBoundingClientRect === "function" ? n : null;
}

/** Room kept clear at the bottom (sheet action footers) and top (headers) when choosing a side. */
const BOTTOM_RESERVE = 96;
const TOP_RESERVE = 72;

/* =========================================================
 * Types
 * ======================================================= */

interface MultiselectOption {
    id: string;
    title: string;
    meta?: Record<string, any>;
}

interface Props {
    name: string;
    label: string;
    options: MultiselectOption[];
    theme: any;
    isDarkMode: boolean;
    loading?: boolean;
    placeholder?: string;
    loadingPlaceholder?: string;
    emptyText?: string;
    noMatchText?: string;
    allPickedText?: string;
    /**
     * Maximum height of the dropdown list, in pixels.
     * Defaults to ~half a typical small-screen viewport, so a
     * long list scrolls instead of dominating the form.
     */
    dropdownMaxHeight?: number;
    onAfterSelect?: (
        id: string,
        title: string,
        option: MultiselectOption
    ) => void;
    onAfterRemove?: (
        id: string,
        title: string,
        option: MultiselectOption
    ) => void;
    /**
     * Called when the dropdown opens / closes. The dropdown's zIndex only
     * counts inside its own stacking context, so a parent section with a
     * lower zIndex than its siblings should raise itself while open
     * (otherwise an upward-opening list is drawn under those siblings).
     */
    onDropdownOpenChange?: (open: boolean) => void;
}

/* =========================================================
 * Soft delimiter tokens
 * ======================================================= */
const DELIMITER_DARK = "rgba(148,163,184,0.15)";
const DELIMITER_LIGHT = "rgba(15,23,42,0.06)";
const FOCUS_DELIMITER_DARK = "rgba(148,163,184,0.28)";
const FOCUS_DELIMITER_LIGHT = "rgba(15,23,42,0.14)";

/* =========================================================
 * Default dropdown sizing
 *
 * Bumped from 180 → 320 so several rows are visible without
 * scrolling. On very small screens the actual rendered height
 * is clamped below (see dynamicMaxHeight).
 * ======================================================= */
const DEFAULT_DROPDOWN_MAX_HEIGHT = 320;
const MIN_DROPDOWN_HEIGHT = 160;
const APPROX_ROW_HEIGHT = 44;
/** Width of the option-free strip on the right of the touch picker, for scrolling. */
const SCROLL_GUTTER = 44;
/** Taps this soon after a scroll ends are ignored (momentum flicks land on rows). */
const TAP_AFTER_SCROLL_MS = 180;

/** Phones, tablets and narrow / touch web windows use the centred touch picker. */
function useTouchPicker(width: number) {
    if (Platform.OS !== "web") return true;
    const coarse = typeof window !== "undefined" && !!window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    return coarse || width < 768;
}

/* =========================================================
 * Component
 * ======================================================= */

export default function CustomMultiselectAutocompletePicker({
    name,
    label,
    options,
    theme,
    isDarkMode,
    loading = false,
    placeholder = t("Search to add..."),
    loadingPlaceholder = t("Loading options..."),
    emptyText = t("No options available."),
    noMatchText = "No matches.",
    allPickedText = t("All options selected."),
    dropdownMaxHeight = DEFAULT_DROPDOWN_MAX_HEIGHT,
    onAfterSelect,
    onAfterRemove,
    onDropdownOpenChange,
}: Props) {
    const [field, meta, helpers] = useField<string[]>(name);
    const [dropdownOpen, setDropdownOpen] = useState(false);
    const [search, setSearch] = useState("");
    const [isFocused, setIsFocused] = useState(false);
    const inputRef = useRef<TextInput>(null);
    const containerRef = useRef<View>(null);
    const [openUp, setOpenUp] = useState(false);
    // Web portal placement: the field box in window coordinates.
    const boxRef = useRef<View>(null);
    const [anchor, setAnchor] = useState<{ left: number; top: number; bottom: number; width: number } | null>(null);
    // Keyboard: the option Tab / arrows have moved to (-1 = none yet).
    const [highlight, setHighlight] = useState(-1);
    const rowRefs = useRef<Record<string, any>>({});
    const { height: windowHeight, width: windowWidth } = useWindowDimensions();
    const touchPicker = useTouchPicker(windowWidth);
    const [pickerOpen, setPickerOpen] = useState(false);
    const blurTimeout = useRef<any>(null);
    const lastAddedId = useRef<string | null>(null);

    // Tell the parent when the list opens / closes (see onDropdownOpenChange).
    const openChangeRef = useRef(onDropdownOpenChange);
    openChangeRef.current = onDropdownOpenChange;
    useEffect(() => {
        openChangeRef.current?.(dropdownOpen && !touchPicker);
    }, [dropdownOpen, touchPicker]);

    const selectedIds: string[] = Array.isArray(field.value)
        ? field.value
        : [];

    const hasError = !!(meta.touched && meta.error);
    const errorText =
        typeof meta.error === "string" ? meta.error : undefined;

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        const pool = options.filter(
            (o) => !selectedIds.includes(o.id)
        );
        if (!q) return pool;
        return pool.filter((o) =>
            o.title.toLowerCase().includes(q)
        );
    }, [options, search, selectedIds]);

    const selectedChips = useMemo(() => {
        return selectedIds
            .map((id) => options.find((o) => o.id === id))
            .filter(Boolean) as MultiselectOption[];
    }, [selectedIds, options]);

    /* ---------------------------------------------------------
     * Dropdown height
     *
     * Three constraints, take the smallest:
     *   1. Caller's dropdownMaxHeight (default 320).
     *   2. A height that fits `filtered.length` rows without
     *      scrolling — no point forcing a scroll for 3 items.
     *   3. Not smaller than MIN_DROPDOWN_HEIGHT for one or two
     *      rows, so the box doesn't look cramped.
     * ------------------------------------------------------- */
    const dynamicMaxHeight = useMemo(() => {
        const contentHeight =
            filtered.length * APPROX_ROW_HEIGHT + 8;
        const desired = Math.min(dropdownMaxHeight, contentHeight);
        return Math.max(MIN_DROPDOWN_HEIGHT, desired);
    }, [filtered.length, dropdownMaxHeight]);

    /* Delimiter colors */
    const baseDelimiter = isDarkMode
        ? DELIMITER_DARK
        : DELIMITER_LIGHT;
    const focusDelimiter = isDarkMode
        ? FOCUS_DELIMITER_DARK
        : FOCUS_DELIMITER_LIGHT;

    /* ---------------------------------------------------------
     * Selection / removal handlers
     * ------------------------------------------------------- */

    const addOnce = (opt: MultiselectOption) => {
        if (lastAddedId.current === opt.id) return;
        lastAddedId.current = opt.id;
        setTimeout(() => {
            if (lastAddedId.current === opt.id) {
                lastAddedId.current = null;
            }
        }, 250);
        handleAdd(opt);
    };

    const handleAdd = (opt: MultiselectOption) => {
        helpers.setValue([...selectedIds, opt.id]);
        helpers.setTouched(true);
        setSearch("");
        if (blurTimeout.current) {
            clearTimeout(blurTimeout.current);
            blurTimeout.current = null;
        }
        inputRef.current?.focus();
        onAfterSelect?.(opt.id, opt.title, opt);
    };

    const handleRemove = (opt: MultiselectOption) => {
        helpers.setValue(
            selectedIds.filter((x) => x !== opt.id)
        );
        helpers.setTouched(true);
        onAfterRemove?.(opt.id, opt.title, opt);
    };

    const usePortal = Platform.OS === "web" && !!ReactDOM && typeof document !== "undefined";

    /** Web: where the field is now, and which side has room for the list. */
    const measureBox = () => {
        if (!usePortal) return;
        const el = domOf(boxRef.current);
        if (!el) return;
        const r = el.getBoundingClientRect();
        const below = window.innerHeight - r.bottom - 8;
        const above = r.top - 8;
        setOpenUp(below < dynamicMaxHeight && above > below);
        setAnchor({ left: r.left, top: r.top, bottom: r.bottom, width: r.width });
    };

    // Follow the field while the list is open (page or sheet scroll, resize, chips wrapping).
    useEffect(() => {
        if (!usePortal || !dropdownOpen || touchPicker) return;
        measureBox();
        const raf = requestAnimationFrame(measureBox);
        const on = () => measureBox();
        window.addEventListener("scroll", on, true);
        window.addEventListener("resize", on);
        return () => {
            cancelAnimationFrame(raf);
            window.removeEventListener("scroll", on, true);
            window.removeEventListener("resize", on);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [dropdownOpen, touchPicker, selectedIds.length, dynamicMaxHeight]);

    // A new search or list starts the keyboard position again.
    useEffect(() => {
        setHighlight(-1);
    }, [search, dropdownOpen, selectedIds.length]);

    // Keep the keyboard-chosen option in view.
    useEffect(() => {
        if (highlight < 0 || Platform.OS !== "web") return;
        const item = filtered[highlight];
        const el = item ? domOf(rowRefs.current[item.id]) : null;
        el?.scrollIntoView?.({ block: "nearest" });
    }, [highlight, filtered]);

    /**
     * Keyboard on the search box (web): Tab / Shift+Tab and the arrow keys move through the
     * options, Enter adds the one chosen (or the only match), Escape closes the list. Tab past
     * the last option (or Shift+Tab before the first) leaves the field as usual.
     */
    const onKey = (e: any) => {
        const key = e?.nativeEvent?.key;
        const shift = !!e?.nativeEvent?.shiftKey;
        const stop = () => {
            e.preventDefault?.();
            e.stopPropagation?.();
        };
        if (key === "Escape") {
            if (dropdownOpen) {
                stop();
                setDropdownOpen(false);
            }
            return;
        }
        const n = filtered.length;
        if (key === "Tab") {
            if (!dropdownOpen || n === 0) return;
            const next = shift ? highlight - 1 : highlight + 1;
            if (next < 0 || next >= n) {
                setDropdownOpen(false);
                return; // let focus move on
            }
            stop();
            setHighlight(next);
            return;
        }
        if (key === "ArrowDown" || key === "ArrowUp") {
            stop();
            if (!dropdownOpen) {
                setDropdownOpen(true);
                return;
            }
            if (n === 0) return;
            const step = key === "ArrowDown" ? 1 : -1;
            setHighlight((h) => (h < 0 ? (step > 0 ? 0 : n - 1) : (h + step + n) % n));
            return;
        }
        if (key === "Enter") {
            const pick = highlight >= 0 ? filtered[highlight] : n === 1 ? filtered[0] : null;
            if (dropdownOpen && pick) {
                stop();
                handleAdd(pick);
            }
            return;
        }
        if (key === "Backspace" && !search && selectedChips.length) {
            handleRemove(selectedChips[selectedChips.length - 1]);
        }
    };

    const handleBlur = () => {
        setIsFocused(false);
        blurTimeout.current = setTimeout(() => {
            setDropdownOpen(false);
        }, 250);
    };

    const handleFocus = () => {
        setIsFocused(true);
        if (blurTimeout.current) {
            clearTimeout(blurTimeout.current);
            blurTimeout.current = null;
        }
        // Open upward when the list wouldn't fit below (e.g. last field above a sheet footer).
        // Web measures the field box against the browser window (measureBox, in the portal).
        if (usePortal) {
            measureBox();
            setDropdownOpen(true);
            return;
        }
        containerRef.current?.measureInWindow((_x, y, _w, h) => {
            const below = windowHeight - (y + h) - BOTTOM_RESERVE;
            const above = y - TOP_RESERVE;
            setOpenUp(below < dynamicMaxHeight && above > below);
        });
        setDropdownOpen(true);
    };

    const focusInput = () => {
        if (touchPicker) {
            setSearch("");
            setPickerOpen(true);
            return;
        }
        inputRef.current?.focus();
    };

    // The open list (inline dropdown). Web draws it in a portal on document.body; see domOf.
    const list = (
        <View
            style={{
                ...(usePortal
                    ? { width: "100%" }
                    : {
                        position: "absolute",
                        ...(openUp
                            ? { bottom: "100%", marginBottom: 4 }
                            : { top: "100%", marginTop: 4 }),
                        left: 0,
                        right: 0,
                    }),
                backgroundColor: theme.panel,
                borderColor: baseDelimiter,
                borderWidth: 1,
                borderRadius: 10,

                // ✅ Taller dropdown, clamped so it fits on
                // small screens and grows naturally with
                // the list (see dynamicMaxHeight).
                height: dynamicMaxHeight,
                maxHeight: dynamicMaxHeight,

                overflow: "hidden",
                zIndex: 9999,
                // @ts-ignore web-only
                boxShadow: isDarkMode
                    ? "0 8px 24px rgba(0,0,0,0.35)"
                    : "0 8px 24px rgba(15,23,42,0.08)",
            }}
        >
            {/* ✅ Independent scroll.
                 • keyboardShouldPersistTaps="always" keeps the
                   dropdown open when the user taps a row on
                   iOS — otherwise the first tap is consumed
                   by dismissing the keyboard.
                 • nestedScrollEnabled lets the inner scroll
                   win over the outer modal's ScrollView on
                   Android.
                 • On web, React Native Web maps ScrollView to
                   a div with overflow:auto, so it scrolls
                   natively. overscrollBehavior: 'contain'
                   prevents the wheel from bubbling to the
                   outer scroll when the list reaches its end. */}
            <ScrollView
                style={{
                    flex: 1,
                    // @ts-ignore web-only
                    overscrollBehavior: "contain",
                }}
                contentContainerStyle={{
                    paddingVertical: 2,
                }}
                keyboardShouldPersistTaps="always"
                nestedScrollEnabled={true}
                showsVerticalScrollIndicator={true}
                // On iOS, bounce gives a clearer "this list
                // scrolls independently" signal.
                bounces={Platform.OS === 'ios'}
                scrollEventThrottle={16}
            >
                {loading ? (
                    <View className="p-4 items-center">
                        <ActivityIndicator
                            size="small"
                            color={theme.primary}
                        />
                    </View>
                ) : filtered.length === 0 ? (
                    <View className="p-4">
                        <Text
                            style={{
                                color: theme.textDark,
                                fontSize: 12,
                            }}
                            className="font-medium text-center"
                        >
                            {options.length === 0
                                ? emptyText
                                : selectedIds.length ===
                                    options.length
                                    ? allPickedText
                                    : noMatchText}
                        </Text>
                    </View>
                ) : (
                    <View className="flex-col">
                        {filtered.map((item, idx) => (
                            <Pressable
                                key={item.id}
                                ref={(r: any) => { rowRefs.current[item.id] = r; }}
                                accessibilityRole={"option" as any}
                                aria-selected={idx === highlight}
                                onPressIn={() =>
                                    addOnce(item)
                                }
                                style={({ pressed }) => ({
                                    backgroundColor:
                                        pressed
                                            ? isDarkMode
                                                ? "rgba(148,163,184,0.08)"
                                                : "rgba(15,23,42,0.04)"
                                            : idx === highlight
                                                ? `${theme.primary}1f`
                                                : "transparent",
                                    borderBottomColor:
                                        baseDelimiter,
                                    borderBottomWidth: 1,
                                })}
                                className="px-4 py-3"
                            >
                                <Text
                                    style={{
                                        color: theme.text,
                                        fontFamily:
                                            theme.font.medium,
                                        fontSize: 12,
                                    }}
                                >
                                    {item.title}
                                </Text>
                            </Pressable>
                        ))}
                    </View>
                )}
            </ScrollView>
        </View>
    );

    const portal =
        usePortal && dropdownOpen && !touchPicker && anchor
            ? ReactDOM.createPortal(
                <div
                    // Keep focus in the search box when the list (or its scroll bar) is clicked.
                    onMouseDown={(e: any) => e.preventDefault()}
                    style={{
                        position: "fixed",
                        left: anchor.left,
                        width: anchor.width,
                        ...(openUp
                            ? { bottom: window.innerHeight - anchor.top + 4 }
                            : { top: anchor.bottom + 4 }),
                        zIndex: 2147483647,
                        isolation: "isolate",
                    }}
                >
                    {list}
                </div>,
                document.body,
            )
            : null;

    return (
        <View
            ref={containerRef}
            className="items-start w-full"
            style={{
                position: "relative",
                zIndex: dropdownOpen ? 9999 : 0,
            }}
        >
            {label ? (
                <Text
                    style={{
                        color: theme.textDark,
                        fontFamily: theme.font?.bold,
                        fontSize: 10,
                        letterSpacing: 0.6,
                        textTransform: "uppercase",
                        paddingHorizontal: 4,
                        marginBottom: 4,
                    }}
                >
                    {label}
                </Text>
            ) : null}

            {/* ───────── Tag-input container ───────── */}
            <View ref={boxRef} style={{ width: "100%" }}>
            <Pressable
                onPress={focusInput}
                style={{
                    backgroundColor: isDarkMode
                        ? "#0f172a"
                        : theme.surface ?? theme.background,
                    borderColor: hasError
                        ? "#ef4444"
                        : isFocused
                            ? focusDelimiter
                            : baseDelimiter,
                    borderWidth: 1,
                    borderRadius: 10,
                    minHeight: 42,
                    paddingHorizontal: 10,
                    paddingVertical: 6,
                    flexDirection: "row",
                    flexWrap: "wrap",
                    alignItems: "center",
                    gap: 6,
                    width: "100%",
                }}
            >
                {selectedChips.map((chip) => (
                    <View
                        key={chip.id}
                        style={{
                            flexDirection: "row",
                            alignItems: "center",
                            gap: 4,
                            paddingLeft: 8,
                            paddingRight: 4,
                            paddingVertical: 3,
                            borderRadius: 999,
                            backgroundColor: `${theme.primary}15`,
                            borderWidth: 1,
                            borderColor: `${theme.primary}30`,
                            maxWidth: "100%",
                        }}
                    >
                        <Text
                            style={{
                                color: theme.primary,
                                fontFamily: theme.font.bold,
                                fontSize: 11,
                                letterSpacing: 0.3,
                            }}
                            numberOfLines={1}
                        >
                            {chip.title}
                        </Text>
                        <Pressable
                            onPressIn={() => handleRemove(chip)}
                            hitSlop={10}
                            style={{
                                width: 18,
                                height: 18,
                                borderRadius: 9,
                                alignItems: "center",
                                justifyContent: "center",
                                backgroundColor: `${theme.primary}25`,
                            }}
                        >
                            <Text
                                style={{
                                    color: theme.primary,
                                    fontFamily: theme.font.bold,
                                    fontSize: 10,
                                    lineHeight: 12,
                                }}
                            >
                                ✕
                            </Text>
                        </Pressable>
                    </View>
                ))}

                {touchPicker ? (
                    <Text
                        style={{
                            flexGrow: 1,
                            flexShrink: 1,
                            flexBasis: 80,
                            minWidth: 80,
                            paddingHorizontal: 2,
                            color: isDarkMode ? "#64748b" : "#94a3b8",
                            fontFamily: theme.font.medium,
                            fontSize: 13,
                        }}
                        numberOfLines={1}
                    >
                        {selectedChips.length > 0 ? t('Add more…') : loading ? loadingPlaceholder : placeholder}
                    </Text>
                ) : (
                <TextInput
                    ref={inputRef}
                    onFocus={handleFocus}
                    onBlur={handleBlur}
                    onKeyPress={onKey}
                    accessibilityRole={"combobox" as any}
                    aria-expanded={dropdownOpen}
                    onChangeText={(txt) => {
                        setSearch(txt);
                        setDropdownOpen(true);
                    }}
                    value={search}
                    placeholder={
                        selectedChips.length > 0
                            ? ""
                            : loading
                                ? loadingPlaceholder
                                : placeholder
                    }
                    placeholderTextColor={
                        isDarkMode ? "#64748b" : "#94a3b8"
                    }
                    style={{
                        flexGrow: 1,
                        flexShrink: 1,
                        flexBasis: 80,
                        minWidth: 80,
                        height: 28,
                        paddingHorizontal: 2,
                        paddingVertical: 0,
                        color: theme.text,
                        fontFamily: theme.font.medium,
                        fontSize: 13,
                        borderWidth: 0,
                        backgroundColor: "transparent",
                        ...({ outlineStyle: "none" } as any),
                    }}
                />
                )}
                {touchPicker ? (
                    <Ionicons name="chevron-down" size={16} color={theme.textDark} />
                ) : (
                    <ClearInputButton value={search} onClear={() => { setSearch(""); setDropdownOpen(true); }} size={12} />
                )}
            </Pressable>
            </View>

            {touchPicker ? (
                <TouchPicker
                    visible={pickerOpen}
                    onClose={() => setPickerOpen(false)}
                    label={label}
                    options={options}
                    selectedIds={selectedIds}
                    loading={loading}
                    emptyText={emptyText}
                    noMatchText={noMatchText}
                    theme={theme}
                    isDarkMode={isDarkMode}
                    onToggle={(opt) => {
                        if (selectedIds.includes(opt.id)) handleRemove(opt);
                        else {
                            helpers.setValue([...selectedIds, opt.id]);
                            helpers.setTouched(true);
                            onAfterSelect?.(opt.id, opt.title, opt);
                        }
                    }}
                />
            ) : null}

            {hasError && errorText && (
                <Text
                    style={{
                        color: "#ef4444",
                        fontSize: 11,
                        paddingHorizontal: 4,
                        marginTop: 4,
                    }}
                >
                    {errorText}
                </Text>
            )}

            {dropdownOpen && !touchPicker && !usePortal && list}
            {portal}
        </View>
    );
}

/* =========================================================
 * Touch picker: centred dialog for phones / tablets
 * ======================================================= */

function TouchPicker({
    visible,
    onClose,
    label,
    options,
    selectedIds,
    loading,
    emptyText,
    noMatchText,
    theme,
    isDarkMode,
    onToggle,
}: {
    visible: boolean;
    onClose: () => void;
    label: string;
    options: MultiselectOption[];
    selectedIds: string[];
    loading: boolean;
    emptyText: string;
    noMatchText: string;
    theme: any;
    isDarkMode: boolean;
    onToggle: (opt: MultiselectOption) => void;
}) {
    const { height, width } = useWindowDimensions();
    const [q, setQ] = useState("");
    // When the list last scrolled: a tap that lands during / right after a scroll is ignored.
    const lastScroll = useRef(0);
    const scrolling = useRef(false);

    useEffect(() => {
        if (visible) setQ("");
    }, [visible]);

    const list = useMemo(() => {
        const needle = q.trim().toLowerCase();
        return needle ? options.filter((o) => o.title.toLowerCase().includes(needle)) : options;
    }, [options, q]);

    const divider = isDarkMode ? DELIMITER_DARK : DELIMITER_LIGHT;
    const tap = (opt: MultiselectOption) => {
        if (scrolling.current || Date.now() - lastScroll.current < TAP_AFTER_SCROLL_MS) return;
        onToggle(opt);
    };
    const markScroll = () => {
        lastScroll.current = Date.now();
    };

    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
            <View style={{ flex: 1, backgroundColor: "rgba(2,6,23,0.5)", alignItems: "center", justifyContent: "center", padding: 20 }}>
                <Pressable onPress={onClose} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} />
                <View
                    style={{
                        width: "100%",
                        maxWidth: Math.min(480, width - 32),
                        maxHeight: Math.min(height * 0.78, 620),
                        backgroundColor: theme.panel,
                        borderRadius: 20,
                        overflow: "hidden",
                        // @ts-ignore web-only
                        boxShadow: "0 20px 50px rgba(2,6,23,0.35)",
                        elevation: 12,
                    }}
                >
                    {/* Header */}
                    <View style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 10 }}>
                        <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 16 }} numberOfLines={1}>
                            {label || t('Choose')}
                        </Text>
                        <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 11.5, marginTop: 2 }}>{t('{count} selected · tap to select · scroll on the strip at the right', { count: selectedIds.length })}
                        </Text>
                    </View>
                    {/* Search */}
                    <View style={{ paddingHorizontal: 16, paddingBottom: 10 }}>
                        <View
                            style={{
                                flexDirection: "row",
                                alignItems: "center",
                                gap: 8,
                                borderRadius: 12,
                                paddingHorizontal: 12,
                                height: 42,
                                backgroundColor: isDarkMode ? "#0f172a" : "#f1f5f9",
                            }}
                        >
                            <Ionicons name="search" size={16} color={theme.textDark} />
                            <TextInput
                                value={q}
                                onChangeText={setQ}
                                placeholder={t('Search')}
                                placeholderTextColor={isDarkMode ? "#64748b" : "#94a3b8"}
                                style={{ flex: 1, color: theme.text, fontFamily: theme.font.medium, fontSize: 16, ...({ outlineStyle: "none" } as any) }}
                            />
                            <ClearInputButton value={q} onClear={() => setQ("")} size={12} />
                        </View>
                    </View>
                    {/* List: options on the left, an option-free scroll strip on the right */}
                    <View style={{ flexShrink: 1, borderTopWidth: 1, borderBottomWidth: 1, borderColor: divider }}>
                        <ScrollView
                            style={{ flexGrow: 0 }}
                            contentContainerStyle={{ paddingVertical: 4 }}
                            keyboardShouldPersistTaps="handled"
                            nestedScrollEnabled
                            showsVerticalScrollIndicator
                            onScrollBeginDrag={() => {
                                scrolling.current = true;
                                markScroll();
                            }}
                            onScrollEndDrag={() => {
                                scrolling.current = false;
                                markScroll();
                            }}
                            onMomentumScrollBegin={() => {
                                scrolling.current = true;
                                markScroll();
                            }}
                            onMomentumScrollEnd={() => {
                                scrolling.current = false;
                                markScroll();
                            }}
                            onScroll={markScroll}
                            scrollEventThrottle={32}
                        >
                            {loading ? (
                                <View style={{ padding: 20, alignItems: "center" }}>
                                    <ActivityIndicator size="small" color={theme.primary} />
                                </View>
                            ) : list.length === 0 ? (
                                <Text style={{ padding: 20, textAlign: "center", color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>
                                    {options.length === 0 ? emptyText : noMatchText}
                                </Text>
                            ) : (
                                list.map((item) => {
                                    const on = selectedIds.includes(item.id);
                                    return (
                                        <View key={item.id} style={{ flexDirection: "row", alignItems: "stretch" }}>
                                            <Pressable
                                                onPress={() => tap(item)}
                                                style={({ pressed }: { pressed: boolean }) => ({
                                                    flex: 1,
                                                    flexDirection: "row",
                                                    alignItems: "center",
                                                    gap: 12,
                                                    minHeight: 48,
                                                    paddingHorizontal: 14,
                                                    paddingVertical: 10,
                                                    marginLeft: 6,
                                                    marginVertical: 1,
                                                    borderRadius: 12,
                                                    backgroundColor: pressed
                                                        ? isDarkMode
                                                            ? "rgba(148,163,184,0.10)"
                                                            : "rgba(15,23,42,0.05)"
                                                        : on
                                                          ? `${theme.primary}12`
                                                          : "transparent",
                                                })}
                                            >
                                                <View
                                                    style={{
                                                        width: 22,
                                                        height: 22,
                                                        borderRadius: 7,
                                                        borderWidth: 1.5,
                                                        borderColor: on ? theme.primary : isDarkMode ? "#475569" : "#cbd5e1",
                                                        backgroundColor: on ? theme.primary : "transparent",
                                                        alignItems: "center",
                                                        justifyContent: "center",
                                                    }}
                                                >
                                                    {on ? <Ionicons name="checkmark" size={15} color="#fff" /> : null}
                                                </View>
                                                <Text style={{ flex: 1, color: theme.text, fontFamily: on ? theme.font.bold : theme.font.medium, fontSize: 14 }}>
                                                    {item.title}
                                                </Text>
                                            </Pressable>
                                            {/* Scroll strip: nothing to tap here. */}
                                            <View pointerEvents="none" style={{ width: SCROLL_GUTTER, alignItems: "center", justifyContent: "center" }}>
                                                <View style={{ width: 3, height: 18, borderRadius: 2, backgroundColor: divider }} />
                                            </View>
                                        </View>
                                    );
                                })
                            )}
                        </ScrollView>
                    </View>
                    {/* Footer */}
                    <View style={{ padding: 14 }}>
                        <Pressable
                            onPress={onClose}
                            style={{ height: 46, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: theme.primary }}
                        >
                            <Text style={{ color: "#fff", fontFamily: theme.font.bold, fontSize: 14.5 }}>
                                {t('Done{value}', { value: selectedIds.length ? ` (${selectedIds.length})` : "" })}
                            </Text>
                        </Pressable>
                    </View>
                </View>
            </View>
        </Modal>
    );
}
