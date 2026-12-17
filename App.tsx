import React, { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer, DefaultTheme, DarkTheme } from '@react-navigation/native';
import { RootNavigator } from './src/navigation/RootNavigator';
import { navigationRef } from './src/navigation/navigationRef';
import { colors } from './src/theme/colors';
import { notificationService } from './src/services/notificationService';
import { AppEnvironment } from './src/config/environment';
import { mapboxService } from './src/services/mapboxService';
import { configService } from './src/services/configService';
import { polyfillAlert } from './src/utils/alertPolyfill';
import * as SplashScreen from 'expo-splash-screen';

polyfillAlert();
try {
  SplashScreen?.preventAutoHideAsync?.().catch(() => {});
} catch (_) {}
import { useAppUpdateChecker } from './src/hooks/useAppUpdateChecker';
import { useAppTheme, useThemeStore } from './src/theme/themeStore';
import { useLanguageStore } from './src/store/languageStore';
import { useEcosystemModuleStore } from './src/config/businessModules';
import { useSystemSettingsStore } from './src/store/systemSettingsStore';
import { AppAlert } from './src/components/common/AppAlert';
import { GlobalAuthModal } from './src/components/auth/GlobalAuthModal';
import { GlobalMaintenanceOverlay } from './src/components/common/GlobalMaintenanceOverlay';
import { GlobalGuestRestrictionModal } from './src/components/common/GlobalGuestRestrictionModal';

import { apiClient } from './src/services/apiClient';
import { useAuthModalStore } from './src/store/authModalStore';
import { useAuthStore } from './src/store/authStore';

export default function App() {
  const { theme, isDark } = useAppTheme();
  useAppUpdateChecker();
  const sessionToken = useAuthStore(state => state.token);
  useEffect(() => {
    if (Platform.OS === 'web' || !sessionToken) return;
    let inFlight = false;
    const refresh = async () => {
      if (inFlight || useAuthStore.getState().token !== sessionToken) return;
      inFlight = true;
      try { await notificationService.refreshDeviceRegistration(); }
      finally { inFlight = false; }
    };
    void refresh().catch(() => {});
    const appState = AppState.addEventListener('change', state => {
      if (state === 'active') void refresh().catch(() => {});
    });
    const removeTokenListener = notificationService.addPushTokenChangedListener(() => {
      void refresh().catch(() => {});
    });
    return () => { appState.remove(); removeTokenListener(); };
  }, [sessionToken]);
  const pendingNotification = React.useRef<Parameters<typeof notificationService.handleNotificationResponse>[0] | null>(null);
  const handledNotification = React.useRef<string | null>(null);
  const flushNotification = React.useCallback(() => {
    if (!navigationRef.isReady() || navigationRef.getCurrentRoute()?.name === 'Splash') return;
    const response = pendingNotification.current;
    if (!response) return;
    pendingNotification.current = null;
    const id = response.notification.request.identifier;
    if (handledNotification.current === id) return;
    handledNotification.current = id;
    if (useAuthStore.getState().isAuthenticated) {
      notificationService.handleNotificationResponse(response, navigationRef as any);
    } else {
      navigationRef.navigate('Notifications');
    }
  }, []);

  const navigationTheme = React.useMemo(() => {
    const baseNavTheme = isDark ? DarkTheme : DefaultTheme;
    return {
      ...baseNavTheme,
      dark: isDark,
      colors: {
        ...baseNavTheme.colors,
        primary: theme.primary,
        background: theme.background,
        card: theme.surface,
        text: theme.textPrimary,
        border: theme.border,
        notification: theme.primary,
      },
    };
  }, [theme, isDark]);
  useEffect(() => {
    useThemeStore.getState().initTheme();
    useLanguageStore.getState().initLanguage();
    useEcosystemModuleStore.getState().loadCachedModules();
    useSystemSettingsStore.getState().loadCachedSettings();
    configService.fetchConfig(true).then(() => {
      if ((Platform.OS === 'ios' || Platform.OS === 'android') && AppEnvironment.hasMapboxToken) {
        try {
          const Mapbox = require('@rnmapbox/maps').default;
          Mapbox?.setAccessToken?.(mapboxService.getAccessToken());
        } catch (error) {
          console.warn('[Mapbox] Native maps unavailable in this runtime:', error);
        }
      }
    });

    // Wire up global 401 unauthorized interceptor to open in-place AuthOtpModal
    apiClient.registerUnauthorizedHandler(() => {
      if (!useAuthStore.getState().isAuthenticated) return;
      const modalState = useAuthModalStore.getState();
      if (modalState.isOpen) return;
      modalState.openAuthModal({
        title: 'Sign In to Continue',
        subtitle: 'Please verify your phone number to continue seamlessly without losing your progress.',
      });
    });

    // Native push only — web skips expo-notifications (unsupported token listeners).
    if (Platform.OS === 'web') {
      return;
    }

    const removeReceived = notificationService.addNotificationReceivedListener((notification) => {
      console.log('[Notification Received Foreground]', notification.request.content.title);
    });

    let active = true;
    const queueResponse = (response: Parameters<typeof notificationService.handleNotificationResponse>[0]) => {
      if (!active) return;
      pendingNotification.current = response;
      flushNotification();
    };
    const removeResponse = notificationService.addNotificationResponseReceivedListener(queueResponse);
    notificationService.takeInitialNotificationResponse().then(response => {
      if (response) queueResponse(response);
    });

    return () => {
      active = false;
      removeReceived();
      removeResponse();
    };
  }, [flushNotification]);

  return (
    <SafeAreaProvider>
      <NavigationContainer
        ref={navigationRef}
        onReady={flushNotification}
        onStateChange={flushNotification}
        theme={navigationTheme}
        linking={{ enabled: false, prefixes: [] }}
      >
        <StatusBar style={isDark ? 'light' : 'dark'} />
        <RootNavigator />
      </NavigationContainer>
      <AppAlert />
      <GlobalAuthModal />
      <GlobalGuestRestrictionModal />
      <GlobalMaintenanceOverlay />
    </SafeAreaProvider>
  );
}
