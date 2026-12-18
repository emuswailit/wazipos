import AuthBrand from "@/components/auth/AuthBrand";
import { useAuth } from "@/context/AuthContext";
import { useT } from "@/utils/i18n";
import { Text, View } from "react-native";

/** Sign-in header: the WaziPOS logo and a short greeting. */
export default function WaziposHeader() {
    const { theme } = useAuth();
    const { t } = useT();

    return (
        <View className="mb-8 items-center" style={{ gap: 14 }}>
            <AuthBrand />
            <View className="items-center" style={{ gap: 4 }}>
                <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 18 }}>{t("Welcome back")}</Text>
                <Text style={{ color: theme.textDark, fontFamily: theme.font.medium, fontSize: 13.5, lineHeight: 20, textAlign: "center" }}>
                    {t("Sign in to sell, shop and get paid.")}
                </Text>
            </View>
        </View>
    );
}
