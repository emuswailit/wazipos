// components/auth/useSocialSignIn.ts
//
// One flow for every social sign-in: send the provider's answer to /social/<provider>/, then either
//   - sign in with the returned WaziPOS token (same JWT as the password sign-in) and go home, or to
//     /getStarted for a new account, or
//   - (response_code 2) ask for an email, when the provider shares none (some Facebook
//     accounts), and post { ticket, email } to finish creating the account.
import socialAuthApi, { type SocialProvider } from "@/api/socialAuthApi";
import { useAuth } from "@/context/AuthContext";
import { errorText } from "@/utils/apiFeedback";
import { useT } from "@/utils/i18n";
import { useRouter } from "expo-router";
import { useState } from "react";

export type EmailStep = { provider: SocialProvider; ticket: string; name: string };

export default function useSocialSignIn(next?: string) {
    const { login } = useAuth();
    const { t } = useT();
    const router = useRouter();
    const [busy, setBusy] = useState<SocialProvider | null>(null);
    const [error, setError] = useState("");
    const [emailStep, setEmailStep] = useState<EmailStep | null>(null);

    const finish = async (provider: SocialProvider, body: Record<string, string>) => {
        setError("");
        setBusy(provider);
        try {
            const res: any = await socialAuthApi.signIn(provider, body);
            const code = String(res.data?.response_code);
            if (res.ok && code === "2" && res.data?.ticket) {
                setEmailStep({ provider, ticket: res.data.ticket, name: res.data.name || "" });
                return;
            }
            const token = res.data?.tokens?.access;
            if (!res.ok || code !== "0" || !token) {
                setError(t(res.data?.response_message || res.data?.message || errorText(res, "Could not sign in. Please try again.")));
                return;
            }
            try {
                await login(token);
            } catch (e: any) {
                setError(t(e?.message || "Could not sign in on this device."));
                return;
            }
            setEmailStep(null);
            if (res.data?.created) router.replace(`/getStarted${next ? `?next=${encodeURIComponent(next)}` : ""}` as any);
            else router.replace("/(tabs)");
        } catch {
            setError(t("Network error. Please try again later."));
        } finally {
            setBusy(null);
        }
    };

    const submitEmail = (email: string) => {
        if (!emailStep) return;
        return finish(emailStep.provider, { ticket: emailStep.ticket, email: email.trim() });
    };

    return { busy, error, setError, emailStep, setEmailStep, finish, submitEmail };
}
