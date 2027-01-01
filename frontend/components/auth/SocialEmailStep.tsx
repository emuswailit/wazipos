// Asked once, when a new social account came without an email (some Facebook accounts). The email
// is confirmed afterwards by the emailed link, as in a password sign-up.
import { C } from '@/utils/looks';
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/utils/i18n";
import { useState } from "react";
import { ActivityIndicator, Pressable, Text, TextInput, View } from "react-native";
import type { EmailStep } from "./useSocialSignIn";

const LABEL: Record<string, string> = { google: "Google", facebook: "Facebook", apple: "Apple", microsoft: "Microsoft" };

export default function SocialEmailStep({ step, busy, onSubmit, onCancel }: {
    step: EmailStep;
    busy: boolean;
    onSubmit: (email: string) => void;
    onCancel: () => void;
}) {
    const { theme } = useAuth();
    const { t } = useT();
    const [email, setEmail] = useState("");
    return (
        <View style={{ gap: 10, padding: 14, borderRadius: 14, borderWidth: 1, borderColor: theme.border, backgroundColor: theme.surface }}>
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 15 }}>
                {step.name ? t("Welcome, {name}", { name: step.name }) : t("Almost there")}
            </Text>
            <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 18 }}>
                {t("{provider} doesn't share your email. Enter it to finish creating your WaziPOS account; we'll send a link to confirm it.", { provider: LABEL[step.provider] ?? step.provider })}
            </Text>
            <TextInput
                value={email}
                onChangeText={setEmail}
                placeholder="name@example.com"
                placeholderTextColor={C.subtle}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                autoComplete="email"
                returnKeyType="go"
                onSubmitEditing={() => email.trim() && onSubmit(email)}
                style={{ backgroundColor: theme.panel, color: theme.text, borderColor: theme.border, borderWidth: 1, borderRadius: 12, height: 46, paddingHorizontal: 14 }}
            />
            <View className="flex-row" style={{ gap: 10 }}>
                <Pressable onPress={onCancel} disabled={busy} className="flex-1 items-center justify-center rounded-xl h-11" style={{ borderWidth: 1, borderColor: theme.border }}>
                    <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 14 }}>{t("Cancel")}</Text>
                </Pressable>
                <Pressable
                    onPress={() => onSubmit(email)}
                    disabled={busy || !email.trim()}
                    className="flex-1 items-center justify-center rounded-xl h-11"
                    style={{ backgroundColor: theme.primary, opacity: busy || !email.trim() ? 0.6 : 1 }}
                >
                    {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={{ color: "#fff", fontFamily: theme.font.bold, fontSize: 14 }}>{t("Create account")}</Text>}
                </Pressable>
            </View>
        </View>
    );
}
