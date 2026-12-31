// app/_layout.tsx

import ContactLinks from '@/components/common/ContactLinks';
import { useNotificationTaps, usePushRegistration } from '@/hooks/usePushRegistration';
import { useLiveAlerts } from '@/hooks/useLiveAlerts';
import { useTokenLink } from '@/hooks/useTokenLink';
import LiveAlertsHost from '@/components/common/LiveAlertsHost';
import { TokenBanner } from '@/components/billing/TokenBanner';
import WaziposCollectionLinkBanner from '@/components/admin/jambopay/WaziposCollectionLinkBanner';
import { AuthProvider, useAuth } from '@/context/AuthContext';
import { ContentWidthProvider } from '@/context/ContentWidthContext';
import { captureCampaignSource } from '@/utils/campaignSource';
import { registerBackgroundSyncTask } from '@/context/backgroundSyncTask';
import { CadresSyncProvider } from '@/context/CadresSyncContext';
import { ClustersSyncProvider } from '@/context/ClustersSyncContext';
import { DepartmentsSyncProvider } from '@/context/DepartmentsSyncContext';
import { DesignationsSyncProvider } from '@/context/DesignationsSyncContext';
import { EmployeesSyncProvider } from '@/context/EmployeesSyncContext';
import { EntitiesSyncProvider } from '@/context/EntitiesSyncContext';
import { ForecastProvider } from '@/context/ForecastContext';
import { FrequenciesSyncProvider } from '@/context/FrequenciesSyncContext';
import { InventorySyncProvider } from '@/context/InventorySyncContext';
import {
  NetworkMonitorProvider,
  useNetworkStatus,
} from '@/context/NetworkMonitorContext';
import { CustomerOrdersSyncProvider } from '@/context/CustomerOrdersSyncContext';
import { PaymentMethodsSyncProvider } from '@/context/PaymentMethodsSyncContext';
import { PreparationsSyncProvider } from '@/context/PreparationsSyncContext';
import { ProductsSyncProvider } from '@/context/ProductsSyncContext';
import { RetailerIndentsSyncProvider } from '@/context/RetailerIndentsSyncContext';
import { RetailerOrdersSyncProvider } from '@/context/RetailerOrdersSyncContext';
import { RetailerOutOfStocksSyncProvider } from '@/context/RetailerOutOfStocksSyncContext';
import { RolesSyncProvider } from '@/context/RolesSyncContext';
import { RoutesSyncProvider } from '@/context/RoutesSyncContext';
import {
  useOfflineOrderSync,
} from '@/hooks/useOfflineOrderSync';

import { AlertProvider } from '@/components/common/AlertProvider';
import { RetailerProductRequestsSyncProvider } from '@/context/RetailerProductRequestsSyncContext';
import { ShopperCartProvider } from '@/context/ShopperCartContext';
import { WholesalerReceiptsSyncProvider } from '@/context/WholesalerReceiptsSyncContext';
import { useTrackClientRoute } from '@/utils/clientContext';
import { clearDoseReminders, MEDICATIONS_ROUTE, onDoseReminderTapped, syncMedicationReminders } from '@/utils/medicationReminders';
import SidebarNavigationList from '@/utils/SidebarNavigationList';
import { CHARITY_MODULE_ENABLED, CHURCH_MODULE_ENABLED } from '@/utils/navigationData';
import WebTopNavbar from '@/utils/WebTopNavbar';
import { useFonts } from 'expo-font';
import { Stack, useGlobalSearchParams, usePathname, useRouter, useSegments } from 'expo-router';
import { canOpen } from '@/utils/routeAccess';
import { loadLocale, t } from '@/utils/i18n';
import * as SplashScreen from 'expo-splash-screen';
import { LogOut, Menu, Moon, ShoppingBag, Store, Sun, User } from 'lucide-react-native';
import WaziposWordmark from '@/components/common/WaziposWordmark';
import React, { useEffect, useState } from 'react';
import {
  Image,
  LogBox,
  Platform,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import 'react-native-gesture-handler';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  configureReanimatedLogger,
  ReanimatedLogLevel,
} from 'react-native-reanimated';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import '../global.css';

// 🌟 IMPORT SUBSCRIPTION COMPONENTS
import { SubscriptionSyncProvider } from '@/context/SubscriptionSyncContext';
import { attachApiToasts, toast, ToastHost } from '@/components/common/Toast';
import OfflinePill from '@/components/common/OfflinePill';
import SyncProgressPill from '@/components/common/SyncProgressPill';
import ScreenErrorBoundary from '@/components/common/ScreenErrorBoundary';
import { usePendingJobRedirect } from '@/components/jobs/jobsShared';
// Desktop app only (null elsewhere): the touch console's frames (components/shell/desktopConsole).
import { DesktopConsole } from '@/components/shell/desktopConsole';
import apiClientForToasts from '@/api/client';
import cachedClientForToasts from '@/api/clientWithCache';
import multipartClientForToasts from '@/api/multipartClient';

// Connection / session problems show one app-wide toast (screens report their own errors).
[apiClientForToasts, cachedClientForToasts, multipartClientForToasts].forEach((c: any) => c?.addMonitor && attachApiToasts(c));

LogBox.ignoreLogs([
  'Cannot record touch end without a touch start',
]);

configureReanimatedLogger({
  level: ReanimatedLogLevel.warn,
  strict: false,
});

SplashScreen.preventAutoHideAsync().catch(() => { });

const MOBILE_TAB_BAR_HEIGHT = 56;

// Restaurants and Hotels are off the bottom bar; their screens stay reachable from the menus.
const MOBILE_TABS = [
  { title: 'Shopping', route: '/(tabs)', icon: ShoppingBag },
  { title: 'Business', route: '/(tabs)/business', icon: Store },
  { title: 'Profile', route: '/(tabs)/profile', icon: User },
] as const;

/** Public legal pages (app/privacy.tsx, terms.tsx, data-deletion.tsx). */
const LEGAL_SEGMENTS = ['privacy', 'terms', 'data-deletion'];

function GlobalAppShellLayout() {
  const { forceManualSyncTrigger } = useOfflineOrderSync();
  useTokenLink(forceManualSyncTrigger); // tokens bought: this device sends what it kept, at once
  // Web: remember the marketing link (utm_* / ref) of the first visit, before any redirect.
  useEffect(() => {
    void captureCampaignSource();
  }, []);
  useTrackClientRoute(); // the screen each API request is sent from (admin access log)

  const {
    user,
    logout,
    isDarkMode,
    toggleTheme,
    theme,
  } = useAuth();
  usePushRegistration(user as any); // order / payment / payout notices on this device
  useLiveAlerts(); // the same notices live over the websocket while the app is connected
  useNotificationTaps(); // tapping a notice opens its screen
  usePendingJobRedirect(user); // opened a shared job link, then signed up / in → that job
  const { isOnline } = useNetworkStatus();
  // Typed routes infer an empty tuple at the root layout; segments are plain strings.
  const segments = useSegments() as string[];
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();

  const isLargeScreen = width >= 768;

  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);
  // Docked open on wide screens; on phones it's a drawer that starts closed.
  const [sidebarOpen, setSidebarOpen] = useState(isLargeScreen);
  useEffect(() => {
    setSidebarOpen(isLargeScreen);
  }, [isLargeScreen]);

  useEffect(() => {
    if (Platform.OS !== 'web') {
      registerBackgroundSyncTask();
    }
  }, []);

  // Medication reminders: keep the phone's dose reminders (60 and 30 minutes
  // before each dose) and refill calendar events in step with what this user
  // has bought, open the schedule when a reminder is tapped, and drop the
  // dose reminders on logout. Never prompts for permissions from here.
  const userId = user ? String((user as any).id ?? (user as any).email ?? 'user') : null;
  useEffect(() => {
    if (Platform.OS === 'web') return;
    if (!userId) {
      void clearDoseReminders();
      return;
    }
    const timer = setTimeout(() => void syncMedicationReminders({ ask: false }).catch(() => undefined), 4000);
    const unsubscribe = onDoseReminderTapped(() => router.push(MEDICATIONS_ROUTE as any));
    return () => {
      clearTimeout(timer);
      unsubscribe();
    };
  }, [userId, router]);

  React.useEffect(() => {
    const inAuthGroup = segments.includes('(auth)');
    const inWelcome = segments.includes('welcome');
    // A restaurant's QR menu (/menu/<restaurant>) and the email confirmation link
    // (/verify-email) are open to everyone, signed in or not.
    // A shared job link (/job/<code>) too: a public teaser that invites sign-up.
    // And a shared church link (/church/<code>): public notices and programme.
    // Church management is switched off (utils/navigationData CHURCH_MODULE_ENABLED): its
    // screens and the shared church links send people home instead.
    if (!CHURCH_MODULE_ENABLED && (segments as string[]).some((seg) => CHURCH_SEGMENTS.includes(seg))) {
      router.replace(user ? '/(tabs)' : '/welcome');
      return;
    }
    // Charities are kept silent too (CHARITY_MODULE_ENABLED): the console and the admin desk send people home.
    if (!CHARITY_MODULE_ENABLED && (segments as string[]).some((seg) => CHARITY_SEGMENTS.includes(seg))) {
      router.replace(user ? '/(tabs)' : '/welcome');
      return;
    }
    if (segments[0] === 'menu' || segments[0] === 'verify-email' || segments[0] === 'job' || segments[0] === 'church') return;
    if ((segments[0] as string) === 'trip') return; // a shared boda trip (/trip/<token>), signed in or not
    // Privacy, terms and data deletion: public, for everyone (Facebook / Google / stores link here).
    if (LEGAL_SEGMENTS.includes(segments[0])) return;

    if (!user && !inAuthGroup && !inWelcome) {
      router.replace('/welcome');
    } else if (user && inAuthGroup) {
      router.replace('/(tabs)');
    } else if (user && inWelcome) {
      router.replace('/(tabs)');
    }
  }, [user, segments, router]);

  // Screens open strictly by role (the menu's allowedRoles, utils/routeAccess): a link,
  // tile, notification or typed URL to a screen the session's roles don't include goes home.
  const pathname = usePathname();
  // ?tab= too: a link to a restricted tab of a screen needs that tab's roles.
  const { tab: tabParam } = useGlobalSearchParams<{ tab?: string }>();
  const routeBlocked = !!user && !canOpen(pathname, user, Array.isArray(tabParam) ? tabParam[0] : tabParam);
  useEffect(() => {
    if (!routeBlocked) return;
    toast.warning(t('Not available'), t("That screen isn't part of your role in {business}.", { business: (user as any)?.entity_title || t('this business') }));
    router.replace('/(tabs)' as any);
  }, [routeBlocked, pathname, tabParam]); // eslint-disable-line react-hooks/exhaustive-deps

  const inAuthGroup = segments.includes('(auth)');
  const inWelcome = segments.includes('welcome');
  const inPublicMenu = segments[0] === 'menu';
  const inPublicJob = segments[0] === 'job';
  const inPublicTrip = (segments[0] as string) === 'trip';
  const inPublicChurch = CHURCH_MODULE_ENABLED && segments[0] === 'church';
  const inVerifyEmail = segments[0] === 'verify-email';
  const inLegal = LEGAL_SEGMENTS.includes(segments[0]);

  if (inAuthGroup || inWelcome || inPublicMenu || inVerifyEmail || inPublicJob || inPublicTrip || inPublicChurch || inLegal) {
    if (DesktopConsole && (inAuthGroup || inWelcome)) {
      // Desktop console: sign-in / sign-up beside the console's brand panel.
      return (
        <View style={{ flex: 1, backgroundColor: theme.background }}>
          <DesktopConsole.Auth>
            <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: 'transparent' } }}>
              {inAuthGroup && <Stack.Screen name="(auth)" />}
              {inWelcome && <Stack.Screen name="welcome" />}
            </Stack>
          </DesktopConsole.Auth>
          <ToastHost />
        </View>
      );
    }
    // Login / register / password reset / welcome: keep content clear of the status bar
    // and the system navigation bar (Android draws edge-to-edge).
    return (
      <View
        style={{
          flex: 1,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
          paddingLeft: insets.left,
          paddingRight: insets.right,
          backgroundColor: theme.background,
        }}
      >
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: 'transparent' },
          }}
        >
          {inAuthGroup && <Stack.Screen name="(auth)" />}
          {inWelcome && <Stack.Screen name="welcome" />}
          {inPublicMenu && <Stack.Screen name="menu/[entity]" />}
          {inPublicJob && <Stack.Screen name="job/[code]" />}
          {inPublicTrip && <Stack.Screen name="trip/[token]" />}
          {inPublicChurch && <Stack.Screen name="church/[code]" />}
          {inVerifyEmail && <Stack.Screen name="verify-email/index" />}
          {inLegal && <Stack.Screen name={segments[0]} />}
        </Stack>
      </View>
    );
  }

  const userFullName = user?.name || t("Anonymous User");
  const userUsername = user?.email
    ? user.email.split('@')[0]
    : 'guest_user';
  const userEmail = user?.email || 'no-email@wazipos.com';

  const structuralBorderColor = isDarkMode
    ? '#334155'
    : theme.border;

  const accentBorderColor = isDarkMode
    ? '#334155'
    : theme.primary;

  const customTextColor = isDarkMode
    ? '#ffffff'
    : theme.primary;

  const inTabsGroup = segments[0] === '(tabs)';
  const tabSegment = inTabsGroup ? (segments[1] as string | undefined) : undefined;

  let activeTabTitle: string | null = null;
  if (inTabsGroup) {
    if (!tabSegment || tabSegment === 'index') {
      activeTabTitle = 'Shopping';
    } else if (tabSegment === 'restaurants') {
      activeTabTitle = 'Restaurants';
    } else if (tabSegment === 'hotels') {
      activeTabTitle = 'Hotels';
    } else if (tabSegment === 'business') {
      activeTabTitle = 'Business';
    } else if (tabSegment === 'profile') {
      activeTabTitle = 'Profile';
    }
  }

  const tabBarBg = isDarkMode ? '#0f172a' : '#ffffff';
  const tabBarBorder = isDarkMode ? '#1e293b' : '#e2e8f0';
  const tabInactive = isDarkMode ? '#94a3b8' : theme.textDark;

  // No TouchableWithoutFeedback around the whole shell: on Android it competes with
  // ScrollViews for the touch and stops screens (e.g. the dashboard) from scrolling.
  // The web profile dropdown is closed by a backdrop that exists only while it's open.
  // Safe area: this shell is the single place the insets are applied for signed-in
  // screens. Top always; bottom is handled by the mobile tab bar / offline banner, so it's
  // only added here on native tablets (no tab bar) while online. Left/right cover
  // landscape notches. Screens must not add their own top inset.
  // Shared by the docked sidebar (wide screens) and the phone drawer (Modal).
  const sidebarBody = (
    <>
              <View className="flex-1 min-h-0">
                {isLargeScreen && (
                  <View className="mb-6 px-1 flex-row items-center gap-x-3 h-10">
                    <Image
                      source={require('@/assets/images/wazipos_icon.png')}
                      resizeMode="contain"
                      className="w-5 h-5"
                      style={{
                        width: 22,
                        height: 22,
                        tintColor: theme.primary,
                      }}
                    />
                    <View className="flex-1 items-start justify-center">
                      <Text
                        style={{
                          color: customTextColor,
                          fontFamily: theme.font.bold,
                        }}
                        className="text-base tracking-tight leading-none"
                      >
                        {t('wazipos')}
                      </Text>
                      <Text
                        style={{
                          color: isDarkMode
                            ? '#ffffff'
                            : theme.textDark,
                          fontFamily: theme.font.medium,
                        }}
                        className="text-[9px] tracking-widest uppercase mt-1"
                      >
                        {t('Unified System')}
                      </Text>
                    </View>
                  </View>
                )}

                <View className="flex-1 min-h-0">
                  <SidebarNavigationList
                    onCloseSidebarTrigger={() =>
                      setSidebarOpen(false)
                    }
                  />
                </View>
              </View>

              {/* How to reach WaziPOS: phone, WhatsApp, email and social media (components/common/ContactLinks). */}
              <View
                style={{ borderTopColor: structuralBorderColor }}
                className="pt-3 pb-2 border-t w-full px-1"
              >
                <Text style={{ color: customTextColor, opacity: 0.75, fontFamily: theme.font.semibold, fontSize: 11, letterSpacing: 0.4, marginBottom: 8 }}>
                  {t('Contact WaziPOS')}
                </Text>
                <ContactLinks variant="icons" />
              </View>

              <View
                style={{ borderTopColor: structuralBorderColor }}
                className="pt-3 pb-3 border-t w-full flex-row items-center gap-2"
              >
                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={toggleTheme}
                  accessibilityRole="switch"
                  accessibilityState={{ checked: isDarkMode }}
                  accessibilityLabel={t('Dark Mode')}
                  className="flex-1 flex-row items-center gap-2.5 h-10 px-3 rounded-xl web:hover:opacity-70"
                >
                  {isDarkMode ? <Sun size={17} color={customTextColor} strokeWidth={2} /> : <Moon size={17} color={customTextColor} strokeWidth={2} />}
                  <Text
                    numberOfLines={1}
                    style={{ flexShrink: 1, color: customTextColor, fontFamily: theme.font.medium, fontSize: 13 }}
                  >
                    {isDarkMode ? t('Light Mode') : t('Dark Mode')}
                  </Text>
                </TouchableOpacity>

                <TouchableOpacity
                  activeOpacity={0.7}
                  onPress={logout}
                  accessibilityRole="button"
                  accessibilityLabel={t('Sign Out')}
                  {...(Platform.OS === 'web' ? ({ title: t('Sign Out') } as any) : {})}
                  style={{ backgroundColor: isDarkMode ? 'rgba(244,63,94,0.15)' : 'rgba(244,63,94,0.08)' }}
                  className="w-10 h-10 rounded-xl items-center justify-center web:hover:opacity-80"
                >
                  <LogOut size={17} color="#f43f5e" strokeWidth={2.2} />
                </TouchableOpacity>
              </View>
    </>
  );

  const needsBottomInset = Platform.OS !== 'web' && isLargeScreen && isOnline;

  if (DesktopConsole) {
    // Desktop console: touch rail + top bar + launcher around the same screens.
    return (
      <>
        <DesktopConsole.SignedIn routeBlocked={routeBlocked}>
          {user && <TokenBanner />}
          {user && <WaziposCollectionLinkBanner />}
          <Stack
            screenOptions={{
              headerShown: false,
              contentStyle: { backgroundColor: 'transparent' },
            }}
          >
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="client/orders" />
          </Stack>
        </DesktopConsole.SignedIn>
        <LiveAlertsHost />
        <OfflinePill />
        <SyncProgressPill />
        <ToastHost />
      </>
    );
  }

  return (
    <>
      {/* Phone/tablet-portrait drawer. A Modal is used because an absolutely positioned
          panel sits *under* the native Stack on Android and can't be seen or tapped. */}
      {!isLargeScreen && (
        <Modal
          visible={sidebarOpen}
          transparent
          animationType="fade"
          statusBarTranslucent
          onRequestClose={() => setSidebarOpen(false)}
        >
          <View style={{ flex: 1, flexDirection: 'row' }}>
            <View
              style={{
                width: 272,
                maxWidth: '85%',
                backgroundColor: theme.panel,
                paddingTop: insets.top + 16,
                paddingBottom: insets.bottom,
                paddingLeft: insets.left,
                elevation: 24,
                shadowColor: '#000',
                shadowOpacity: 0.25,
                shadowRadius: 16,
                shadowOffset: { width: 4, height: 0 },
              }}
              className="flex flex-col px-5 pb-0 justify-between"
            >
              {sidebarBody}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={t('Close menu')}
              onPress={() => setSidebarOpen(false)}
              style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)' }}
            />
          </View>
        </Modal>
      )}
      <View
        style={{
          paddingTop: insets.top,
          paddingBottom: needsBottomInset ? insets.bottom : 0,
          paddingLeft: insets.left,
          paddingRight: insets.right,
          backgroundColor: theme.background,
        }}
        className="flex-1 flex-col w-full overflow-hidden"
      >
        {/* WaziPOS Tokens status (approval, welcome tokens, low balance) — only when there is something to know. */}
        {user && <TokenBanner />}
        {/* System super user: record the WaziPOS collection account on the platform business. */}
        {user && <WaziposCollectionLinkBanner />}

        {profileDropdownOpen && (
          <Pressable
            accessibilityLabel={t('Close menu')}
            onPress={() => setProfileDropdownOpen(false)}
            style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, zIndex: 40 }}
          />
        )}
        <View className="w-full z-50">
          {Platform.OS === 'web' ? (
            <WebTopNavbar
              isDarkMode={isDarkMode}
              dropdownOpen={profileDropdownOpen}
              setDropdownOpen={setProfileDropdownOpen}
              sidebarOpen={sidebarOpen}
              setSidebarOpen={setSidebarOpen}
              userFullName={userFullName}
              userUsername={userUsername}
              userEmail={userEmail}
              userCompany={t("Independent Workspace")}
              themePrimaryColor={theme.primary}
              onLogoutTrigger={logout}
            />
          ) : (
            <View
              style={{
                backgroundColor: theme.panel,
                borderBottomColor: theme.background,
              }}
              className="h-14 w-full border-b px-4 flex-row justify-between gap-3 items-center shadow-xs"
            >
              <TouchableOpacity
                onPress={() => setSidebarOpen((open) => !open)}
                hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                accessibilityRole="button"
                accessibilityLabel={t('Toggle menu')}
                style={{ backgroundColor: theme.background }}
                className="w-10 h-10 rounded-xl items-center justify-center"
              >
                <Menu size={20} color={customTextColor} strokeWidth={2.2} />
              </TouchableOpacity>
              <WaziposWordmark size={19} />
              <View
                style={{ backgroundColor: theme.background }}
                className="w-10 h-10 rounded-full items-center justify-center"
              >
                <Text
                  style={{ color: theme.primary }}
                  className="font-bold text-sm uppercase"
                >
                  {user?.name?.charAt(0) || 'W'}
                </Text>
              </View>
            </View>
          )}
        </View>

        <View className="flex-1 flex-row w-full relative overflow-hidden">
          {sidebarOpen && isLargeScreen && (
            <View
              style={{ backgroundColor: theme.panel }}
              className="flex flex-col px-5 pt-5 pb-0 justify-between w-64 min-w-[256px] max-w-[256px] self-stretch"
            >
              {sidebarBody}
            </View>
          )}

          <View
            style={{ backgroundColor: theme.background }}
            className="flex-1 overflow-hidden"
          >
            <ContentWidthProvider width={sidebarOpen && isLargeScreen ? Math.max(0, width - 256) : width}>
              <Stack
                screenOptions={{
                  headerShown: false,
                  contentStyle: { backgroundColor: 'transparent' },
                }}
              >
                <Stack.Screen name="(tabs)" />
                <Stack.Screen name="client/orders" />
              </Stack>
            </ContentWidthProvider>
            {/* A screen this session's roles don't allow: covered while we go home (utils/routeAccess). */}
            {routeBlocked ? <View style={[StyleSheet.absoluteFill, { backgroundColor: theme.background }]} /> : null}
          </View>
        </View>

        {!isLargeScreen && Platform.OS !== 'web' && (
          <View
            style={{
              backgroundColor: tabBarBg,
              borderTopWidth: 1,
              borderTopColor: tabBarBorder,
              paddingBottom: insets.bottom,
              height: MOBILE_TAB_BAR_HEIGHT + insets.bottom,
              flexDirection: 'row',
              zIndex: 60,
            }}
          >
            {MOBILE_TABS.map((tab) => {
              const isActive = activeTabTitle === tab.title;
              const Icon = tab.icon;
              const color = isActive ? theme.primary : tabInactive;

              return (
                <TouchableOpacity
                  key={tab.title}
                  activeOpacity={0.7}
                  onPress={() => {
                    if (sidebarOpen && !isLargeScreen) {
                      setSidebarOpen(false);
                    }
                    router.push(tab.route as any);
                  }}
                  style={{
                    flex: 1,
                    alignItems: 'center',
                    justifyContent: 'center',
                    paddingTop: 6,
                    gap: 2,
                  }}
                >
                  <Icon size={18} color={color} strokeWidth={2.2} />
                  <Text
                    style={{
                      color,
                      fontFamily: theme.font.bold,
                      fontSize: 10,
                      letterSpacing: 0.3,
                    }}
                  >
                    {t(tab.title)}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>
        )}

        {/* Offline: one floating pill from NetworkMonitorProvider (no second banner here). */}
      </View>
      {/* Web: live order / payment / payout alerts (phones get local notifications). */}
      <LiveAlertsHost />
      <OfflinePill />
      <SyncProgressPill />
      <ToastHost />
    </>
  );
}

// A screen that fails (crash, or on web its on-demand bundle can't be downloaded:
// "NetworkError when attempting to fetch resource") shows ScreenErrorBoundary with
// Try again / Reload instead of taking the whole app down. Screens and nested
// layouts inherit it; the navigator (sidebar, tabs) stays mounted.
export const unstable_settings = { screenErrorBoundary: ScreenErrorBoundary };
export { ScreenErrorBoundary as ErrorBoundary };

/** Remounts everything below it on each sign-in / business switch (native; web does a full page load). */
function SessionScope({ children }: { children: React.ReactNode }) {
  const { sessionKey } = useAuth();
  return <React.Fragment key={sessionKey}>{children}</React.Fragment>;
}


/** Route segments of the (switched-off) church module: groups, the public link, the admin desk. */
const CHARITY_SEGMENTS = ['(charityConsole)', 'charityConsole', 'charityDesk'];
const CHURCH_SEGMENTS = ['(church)', '(churchAdmin)', '(denomination)', 'church', 'churches', 'churchFind', 'churchFamily', 'denominationsDesk'];
export default function RootLayout() {
  const [fontsLoaded, fontError] = useFonts({
    'Inter-Light': require('@/assets/fonts/Inter-Light.ttf'),
    'Inter-Regular': require('@/assets/fonts/Inter-Regular.ttf'),
    'Inter-Medium': require('@/assets/fonts/Inter-Medium.ttf'),
    'Inter-SemiBold': require('@/assets/fonts/Inter-SemiBold.ttf'),
    'Inter-Bold': require('@/assets/fonts/Inter-Bold.ttf'),
    'Inter-Italic': require('@/assets/fonts/Inter-Italic.ttf'),
    'JetBrainsMono': require('@/assets/fonts/JetBrainsMono-Regular.ttf'),
    'SpaceMono': require('@/assets/fonts/SpaceMono-Regular.ttf'),
  });

  // The saved language and country (phones; the web reads them before the first paint).
  useEffect(() => {
    void loadLocale();
  }, []);

  useEffect(() => {
    if (fontsLoaded || fontError) {
      SplashScreen.hideAsync().catch(() => { });
    }
  }, [fontsLoaded, fontError]);

  useEffect(() => {
    if (fontError) {
      console.error('[RootLayout] Font loading failed:', fontError);
    }
  }, [fontError]);

  if (Platform.OS !== 'web' && !fontsLoaded && !fontError) {
    return null;
  }

  return (
    <GestureHandlerRootView className="flex-1">
      <AuthProvider>
        <SessionScope>
        <NetworkMonitorProvider>
          <RetailerIndentsSyncProvider>
            <EntitiesSyncProvider>

              {/* 🟢 ALL ADMIN CONTEXTS ARE NESTED HERE */}
              <EmployeesSyncProvider>
                <RolesSyncProvider>
                  <DesignationsSyncProvider>
                    <ClustersSyncProvider>
                      <CadresSyncProvider>
                        <DepartmentsSyncProvider>

                          {/* Remaining app providers */}
                          <WholesalerReceiptsSyncProvider>
                            <InventorySyncProvider>
                              <PaymentMethodsSyncProvider>
                                <RoutesSyncProvider>
                                  <FrequenciesSyncProvider>
                                    <PreparationsSyncProvider>
                                      <ProductsSyncProvider>
                                        <CustomerOrdersSyncProvider>
                                          <RetailerOutOfStocksSyncProvider>
                                            <RetailerProductRequestsSyncProvider>
                                              <RetailerOrdersSyncProvider>
                                                <ForecastProvider>
                                                  <ShopperCartProvider>
                                                    <SafeAreaProvider>
                                                      <AlertProvider>
                                                        <SubscriptionSyncProvider>
                                                          <GlobalAppShellLayout />
                                                        </SubscriptionSyncProvider>
                                                      </AlertProvider>
                                                    </SafeAreaProvider>
                                                  </ShopperCartProvider>
                                                </ForecastProvider>
                                              </RetailerOrdersSyncProvider>
                                            </RetailerProductRequestsSyncProvider>
                                          </RetailerOutOfStocksSyncProvider>
                                        </CustomerOrdersSyncProvider>
                                      </ProductsSyncProvider>
                                    </PreparationsSyncProvider>
                                  </FrequenciesSyncProvider>
                                </RoutesSyncProvider>
                              </PaymentMethodsSyncProvider>
                            </InventorySyncProvider>
                          </WholesalerReceiptsSyncProvider>

                        </DepartmentsSyncProvider>
                      </CadresSyncProvider>
                    </ClustersSyncProvider>
                  </DesignationsSyncProvider>
                </RolesSyncProvider>
              </EmployeesSyncProvider>

            </EntitiesSyncProvider>
          </RetailerIndentsSyncProvider>
        </NetworkMonitorProvider>
        </SessionScope>
      </AuthProvider>
    </GestureHandlerRootView>
  );
}