// app/(tabs)/_layout.tsx

import { Tabs } from "expo-router";
import { useT } from "@/utils/i18n";
import { Platform, useWindowDimensions } from "react-native";

export default function TabsLayout() {
  const { width } = useWindowDimensions();
  const { t } = useT();
  const isLargeScreen = width >= 768;

  // On web: completely hide the tab bar.
  // On mobile small screens: the shell (app/_layout.tsx) owns
  // the tab bar — hide this one so there's only one visible.
  const hideBuiltInBar = Platform.OS === "web" || !isLargeScreen;

  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarStyle: hideBuiltInBar ? { display: "none" } : undefined,
      }}
    >
      <Tabs.Screen name="index" options={{ title: t("Shopping") }} />
      <Tabs.Screen name="restaurants" options={{ title: t("Restaurants") }} />
      <Tabs.Screen name="hotels" options={{ title: t("Hotels") }} />
      <Tabs.Screen name="business" options={{ title: t("Business") }} />
      <Tabs.Screen name="profile" options={{ title: t("Profile") }} />
    </Tabs>
  );
}