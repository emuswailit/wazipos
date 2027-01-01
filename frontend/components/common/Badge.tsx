import { C } from '@/utils/looks';
import { useAuth } from "@/context/AuthContext";
import { ReactNode } from "react";
import { Text, View } from "react-native";

type Tone = "primary" | "success" | "warning" | "danger" | "neutral";

interface Props {
    children: ReactNode;
    tone?: Tone;
    className?: string;
}

/**
 * Semantic tones aren't carried by ThemeShape — kept here.
 * Swap for theme keys if the theme grows them.
 */
const TONES = {
    light: {
        primary: { get bg() { return C.field; }, get fg() { return C.strong; } },
        success: { get bg() { return C.soft; }, get fg() { return C.strong; } },
        warning: { get bg() { return C.field; }, get fg() { return C.quiet; } },
        danger: { get bg() { return C.a(C.danger, 0.1); }, get fg() { return C.danger; } },
        neutral: { get bg() { return C.field; }, get fg() { return C.quiet; } },
    },
    dark: {
        primary: { get bg() { return C.field; }, get fg() { return C.strong; } },
        success: { get bg() { return C.soft; }, get fg() { return C.strong; } },
        warning: { get bg() { return C.field; }, get fg() { return C.quiet; } },
        danger: { get bg() { return C.a(C.danger, 0.1); }, get fg() { return C.danger; } },
        neutral: { get bg() { return C.field; }, get fg() { return C.quiet; } },
    },
};

export function Badge({ children, tone = "neutral", className = "" }: Props) {
    const { isDarkMode } = useAuth();
    const palette = isDarkMode ? TONES.dark : TONES.light;
    const { bg, fg } = palette[tone];

    return (
        <View
            style={{
                backgroundColor: bg,
                borderRadius: 999,
                paddingHorizontal: 8,
                paddingVertical: 2,
                alignSelf: "flex-start",
            }}
            className={className}
        >
            <Text
                style={{
                    color: fg,
                    fontSize: 12.5,
                    fontWeight: "600",
                    letterSpacing: 0.4,
                    textTransform: "uppercase",
                }}
            >
                {children}
            </Text>
        </View>
    );
}