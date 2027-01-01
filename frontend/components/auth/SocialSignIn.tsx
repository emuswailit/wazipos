// components/auth/SocialSignIn.tsx
//
// "Continue with Google / Facebook" for the sign-in and sign-up screens. The provider's
// answer goes to /social/<provider>/ (useSocialSignIn); the server signs the person in, or creates
// their WaziPOS account first, and returns the same JWT as the password sign-in. New accounts carry
// on into the sign-up wizard (/getStarted); existing ones go home.
import { C } from '@/utils/looks';
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/utils/i18n";
import { Text, View } from "react-native";
import FacebookSignInButton from "./FacebookSignInButton";
import GoogleSignInButton from "./GoogleSignInButton";
import SocialEmailStep from "./SocialEmailStep";
import useSocialSignIn from "./useSocialSignIn";

export default function SocialSignIn({ next }: { next?: string }) {
    const { theme } = useAuth();
    const { t } = useT();
    const { busy, error, setError, emailStep, setEmailStep, finish, submitEmail } = useSocialSignIn(next);

    return (
        <View style={{ gap: 10 }}>
            <View className="flex-row items-center" style={{ gap: 10 }}>
                <View style={{ flex: 1, height: 1, backgroundColor: theme.border }} />
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13 }}>{t("or")}</Text>
                <View style={{ flex: 1, height: 1, backgroundColor: theme.border }} />
            </View>
            {emailStep ? (
                <SocialEmailStep step={emailStep} busy={busy !== null} onSubmit={submitEmail} onCancel={() => setEmailStep(null)} />
            ) : (
                <>
                    <GoogleSignInButton
                        onIdToken={(id_token) => finish("google", { id_token })}
                        onError={setError}
                        loading={busy === "google"}
                        disabled={busy !== null}
                    />
                    <FacebookSignInButton
                        onToken={(tok) => finish("facebook", tok as Record<string, string>)}
                        onError={setError}
                        loading={busy === "facebook"}
                        disabled={busy !== null}
                    />
                </>
            )}
            {error ? <Text style={{ color: C.danger, fontFamily: theme.font.medium, fontSize: 13.5, textAlign: "center" }}>{error}</Text> : null}
        </View>
    );
}
