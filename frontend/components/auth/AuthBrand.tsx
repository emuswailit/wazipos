// The WaziPOS logo for the sign-in pages: the app icon + wordmark, as on the welcome page.
import { useAuth } from "@/context/AuthContext";
import { t as tx } from "@/utils/i18n";
import { Image, Text, View } from "react-native";

export default function AuthBrand() {
    const { theme } = useAuth();
    return (
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 }}>
            <Image source={require("@/assets/images/wazipos_icon.png")} style={{ width: 44, height: 44, borderRadius: 12 }} accessibilityLabel="WaziPOS" />
            <Text style={{ color: theme.text, fontFamily: theme.font.bold, fontSize: 28, letterSpacing: -0.8 }}>{tx("WaziPOS")}</Text>
        </View>
    );
}
