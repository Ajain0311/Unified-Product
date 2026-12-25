import type * as ExpoNotifications from 'expo-notifications';
import Constants, { ExecutionEnvironment } from 'expo-constants';
import { Platform } from 'react-native';
import { apiClient } from './apiClient';
import { storage } from './storage';
import * as SecureStore from 'expo-secure-store';
import { useRoleStore } from '../store/roleStore';

export type NotificationPermissionStatus = 'granted' | 'denied' | 'undetermined';

export type NotificationTargetModule = 'FOOD_ORDER' | 'RIDE' | 'MARKETPLACE' | 'GENERAL';

export interface InAppNotification {
  title: string;
  message: string;
  module: string;
  timestamp: Date;
}

export interface PushNotificationPayload {
  module?: NotificationTargetModule | string;
  title?: string;
  body?: string;
  referenceId?: string;
  orderId?: string;
  orderNumericId?: number;
  rideId?: string;
  rideNumericId?: number;
  listingId?: string;
  [key: string]: any;
}

export interface ScheduleNotificationOptions {
  title: string;
  body: string;
  data?: PushNotificationPayload;
  delaySeconds?: number;
}

/**
 * Detect whether the app is executing inside the standard Expo Go client app.
 * In Expo SDK 53+, remote push notifications were permanently removed from Expo Go on Android.
 * Requiring or importing expo-notifications inside Expo Go on Android crashes on startup.
 */
export function isRunningInExpoGoClient(): boolean {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const expo = require('expo');
    if (typeof expo?.isRunningInExpoGo === 'function') {
      return expo.isRunningInExpoGo();
    }
  } catch {
    // ignore
  }
  return (
    (Constants as any)?.appOwnership === 'expo' ||
    (ExecutionEnvironment && Constants?.executionEnvironment === ExecutionEnvironment.StoreClient)
  );
}

function resolveNotificationsModule(): typeof ExpoNotifications | null {
  // expo-notifications push token listeners are unsupported on web and spam console warnings.
  if (Platform.OS === 'web') {
    return null;
  }
  // Guard against fatal crash in Expo Go on Android (removed in SDK 53+)
  if (Platform.OS === 'android' && isRunningInExpoGoClient()) {
    console.warn(
      '[NotificationService] Expo Go on Android does not support remote push notifications in SDK 53+. ' +
        'Bypassing expo-notifications to prevent runtime crash. Use a development build (expo run:android) for full push notifications.',
    );
    return null;
  }
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-notifications');
  } catch (error) {
    console.warn(
      '[NotificationService] Native expo-notifications unavailable in current runtime:',
      error,
    );
    return null;
  }
}

const Notifications = resolveNotificationsModule();

// Configure foreground presentation behavior for received notifications
if (Notifications?.setNotificationHandler) {
  try {
    Notifications.setNotificationHandler({
      handleNotification: async () =>
        ({
          shouldShowAlert: true,
          shouldPlaySound: true,
          shouldSetBadge: false,
          shouldShowBanner: true,
          shouldShowList: true,
        }) as any,
    });
  } catch {
    // In certain testing/headless environments, setNotificationHandler may be a no-op
  }
}

export class NotificationService {
  private inAppListeners: ((notification: InAppNotification) => void)[] = [];
  private cachedPushToken: string | null = null;

  /**
   * Check current push notification permission status without prompting
   */
  async getPermissionStatus(): Promise<NotificationPermissionStatus> {
    if (!Notifications?.getPermissionsAsync) {
      return 'undetermined';
    }
    try {
      const settings = await Notifications.getPermissionsAsync();
      if (settings.granted || settings.status === 'granted') {
        return 'granted';
      }
      if (settings.status === 'denied') {
        return 'denied';
      }
      return 'undetermined';
    } catch (error) {
      console.warn('[NotificationService] getPermissionStatus error:', error);
      return 'undetermined';
    }
  }

  /**
   * Configure Android notification channels for background and terminated delivery
   */
  async setupNotificationChannels(): Promise<void> {
    if (Platform.OS !== 'android' || !Notifications?.setNotificationChannelAsync) {
      return;
    }
    try {
      // v3 urgent channels use ALARM audio stream + PUBLIC lockscreen visibility
      // so ride/food/hotel alerts ring loudly even when the screen is off or media is low.
      const urgentV3Channels = [
        ['ride-requests-v3', 'New ride requests (Loud Alarm)'],
        ['kitchen-orders-v3', 'New kitchen orders (Loud Alarm)'],
        ['hotel-bookings-v3', 'New hotel bookings (Loud Alarm)'],
      ] as const;
      for (const [id, name] of urgentV3Channels) {
        await Notifications.setNotificationChannelAsync(id, {
          name,
          importance: Notifications.AndroidImportance.MAX,
          sound: 'request_alert.wav',
          audioAttributes: {
            usage: Notifications.AndroidAudioUsage.ALARM,
            contentType: Notifications.AndroidAudioContentType.SONIFICATION,
            flags: {
              enforceAudibility: true,
              requestHardwareAudioVideoSynchronization: false,
            },
          },
          vibrationPattern: [0, 700, 250, 700, 250, 700, 250, 700],
          lightColor: '#FF6B00',
          enableLights: true,
          enableVibrate: true,
          showBadge: true,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        });
      }
      // Keep legacy v2 channels so already-queued alerts still render properly.
      const urgentChannels = [
        ['ride-requests-v2', 'New ride requests'],
        ['kitchen-orders-v2', 'New kitchen orders'],
        ['hotel-bookings-v2', 'New hotel bookings'],
      ] as const;
      for (const [id, name] of urgentChannels) {
        await Notifications.setNotificationChannelAsync(id, {
          name,
          importance: Notifications.AndroidImportance.MAX,
          sound: 'request_alert.wav',
          vibrationPattern: [0, 500, 200, 500, 200, 700],
          lightColor: '#FF6B00',
          enableVibrate: true,
          showBadge: true,
          lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
        });
      }
      await Notifications.setNotificationChannelAsync('default', {
        name: 'General Notifications',
        importance: Notifications.AndroidImportance.DEFAULT,
        sound: 'default',
        enableVibrate: true,
        showBadge: true,
      });
      await Notifications.setNotificationChannelAsync('marketplace-updates-v2', {
        name: 'New Bazaar Listings',
        importance: Notifications.AndroidImportance.HIGH,
        sound: 'default',
        vibrationPattern: [0, 250, 200, 250],
        enableVibrate: true,
        showBadge: true,
      });
      await Notifications.setNotificationChannelAsync('marketplace-updates', {
        name: 'New Bazaar Listings (Legacy)',
        importance: Notifications.AndroidImportance.DEFAULT,
        sound: 'default',
        showBadge: true,
      });
    } catch (error) {
      console.warn('[NotificationService] setupNotificationChannels error:', error);
    }
  }

  /**
   * Request push notification permissions from user
   */
  async requestPermission(): Promise<NotificationPermissionStatus> {
    await this.setupNotificationChannels();
    if (!Notifications?.requestPermissionsAsync) {
      return 'granted';
    }
    try {
      const current = await Notifications.getPermissionsAsync();
      if (current.granted || current.status === 'granted') return 'granted';
      if (current.status === 'denied') return 'denied';
      const settings = await Notifications.requestPermissionsAsync({
        ios: {
          allowAlert: true,
          allowBadge: true,
          allowSound: true,
        },
      });

      if (settings.granted || settings.status === 'granted') {
        return 'granted';
      }
      if (settings.status === 'denied') {
        return 'denied';
      }
      return 'undetermined';
    } catch (error) {
      console.warn('[NotificationService] requestPermission error:', error);
      return 'denied';
    }
  }

  /**
   * Fetch Expo Push Token for device.
   * Handles local dev environments where EAS projectId may not yet be configured.
   */
  async getExpoPushToken(): Promise<string | null> {
    if (this.cachedPushToken) {
      return this.cachedPushToken;
    }

    // Browser push via expo-notifications is incomplete; skip quietly on web.
    if (Platform.OS === 'web') {
      return null;
    }

    if (Platform.OS === 'android' && isRunningInExpoGoClient()) {
      console.warn(
        '[NotificationService] Remote push notifications are disabled in Expo Go on Android (SDK 53+). ' +
          'Please build a development client (npx expo run:android or EAS Build) for live remote push.',
      );
      return null;
    }

    if (!Notifications?.getExpoPushTokenAsync) {
      console.warn(
        '[NotificationService] Expo Notifications native module is not available in this environment.',
      );
      return null;
    }

    const permission = await this.requestPermission();
    if (permission !== 'granted') {
      return null;
    }

    try {
      const identity = await storage.getToken();
      if (!identity) return null;
      // Android uses native FCM when configured. Expo is the gateway fallback
      // (also delivers Android notifications through FCM); iOS uses Expo/APNs.
      let nativeFcm = Platform.OS === 'android';
      if (nativeFcm) {
        try {
          const diagnostics = await apiClient.get<any>('/notifications/diagnostics', {
            suppressAuthPrompt: true,
          });
          nativeFcm = diagnostics?.data?.fcmConfigured !== false;
        } catch {
          /* retain native FCM on transient diagnostic errors */
        }
      }
      if (nativeFcm && Notifications?.getDevicePushTokenAsync) {
        try {
          const deviceTokenResponse = await Notifications.getDevicePushTokenAsync();
          if (deviceTokenResponse?.data) {
            this.cachedPushToken = String(deviceTokenResponse.data);
            return this.cachedPushToken;
          }
        } catch (deviceTokenErr) {
          console.info(
            '[NotificationService] Native device push token lookup falling back to Expo token:',
            deviceTokenErr,
          );
        }
      }

      const projectId =
        Constants?.expoConfig?.extra?.eas?.projectId ?? Constants?.easConfig?.projectId;

      const tokenResponse = await Notifications.getExpoPushTokenAsync(
        projectId ? { projectId } : undefined,
      );

      if (tokenResponse?.data) {
        this.cachedPushToken = tokenResponse.data;
        return this.cachedPushToken;
      }
      return null;
    } catch (error) {
      console.warn(
        '[NotificationService] Could not retrieve remote Expo push token (requires real device or EAS development build):',
        error,
      );
      return null;
    }
  }

  /**
   * Register push token with the ASP.NET Core SuperApp.API backend.
   * Gracefully handles cases where the endpoint is not yet configured on the backend.
   */
  async registerDeviceTokenWithBackend(token: string): Promise<boolean> {
    try {
      const trimmedToken = token?.trim();
      if (!trimmedToken || trimmedToken.startsWith('ExponentPushToken[DEV-')) {
        return false;
      }

      const payload = {
        token: trimmedToken,
        platform: Platform.OS,
        deviceType: Platform.select({ ios: 'iOS', android: 'Android', default: 'Other' }),
        registeredAt: new Date().toISOString(),
      };

      // Attempt to register with backend notifications/device endpoint
      const identity = await storage.getToken();
      if (!identity) return false;
      const previous = await SecureStore.getItemAsync('zupify_registered_push_token').catch(
        () => null,
      );
      // A previous native token may exist on installations updated from earlier builds.
      const native =
        Platform.OS === 'android' && trimmedToken.startsWith('Expo')
          ? await Notifications?.getDevicePushTokenAsync().catch(() => null)
          : null;
      await apiClient.post(
        '/notifications/device-token',
        {
          ...payload,
          previousToken:
            previous && previous !== trimmedToken
              ? previous
              : native?.data && String(native.data) !== trimmedToken
                ? String(native.data)
                : undefined,
        },
        { requestIdentity: identity, suppressAuthPrompt: true },
      );
      await SecureStore.setItemAsync('zupify_registered_push_token', trimmedToken).catch(() => {});
      return true;
    } catch (error: any) {
      if (error?.status === 404 || error?.response?.status === 404) {
        console.info(
          '[NotificationService] Device token registration endpoint not deployed on backend yet (/api/notifications/device-token).',
        );
      } else {
        console.warn('[NotificationService] Failed to register device token with backend:', error);
      }
      return false;
    }
  }

  /**
   * Unregister device push token with backend on logout
   */
  async unregisterDeviceToken(token?: string): Promise<boolean> {
    try {
      const targetToken =
        token ||
        this.cachedPushToken ||
        (Platform.OS !== 'web'
          ? await SecureStore.getItemAsync('zupify_registered_push_token').catch(() => null)
          : null);
      if (!targetToken) {
        return true;
      }
      await apiClient.post('/notifications/unregister-device-token', {
        token: targetToken,
      });
      if (this.cachedPushToken === targetToken) {
        this.cachedPushToken = null;
      }
      await SecureStore.deleteItemAsync('zupify_registered_push_token').catch(() => {});
      return true;
    } catch (error: any) {
      console.warn('[NotificationService] Failed to unregister device token on logout:', error);
      if (this.cachedPushToken === token) {
        this.cachedPushToken = null;
      }
      return false;
    }
  }

  /** Refresh registration on every authenticated app resume and native token rotation. */
  async refreshDeviceRegistration(): Promise<void> {
    const identity = await storage.getToken();
    if (!identity) return;
    this.cachedPushToken = null;
    const token = await this.getExpoPushToken();
    if (token && identity === (await storage.getToken()))
      await this.registerDeviceTokenWithBackend(token);
  }

  addPushTokenChangedListener(listener: () => void): () => void {
    if (!Notifications?.addPushTokenListener) return () => {};
    const subscription = Notifications.addPushTokenListener(listener);
    return () => subscription.remove();
  }

  /**
   * Schedule a local notification (immediate or delayed)
   */
  async scheduleLocalNotification(options: ScheduleNotificationOptions): Promise<string> {
    if (!Notifications?.scheduleNotificationAsync) {
      this.showAppAlert(options.title, options.body, options.data?.module || 'GENERAL');
      return `local-fallback-${Date.now()}`;
    }

    try {
      const permission = await this.requestPermission();
      if (permission !== 'granted') {
        console.warn(
          '[NotificationService] Notification permission not granted. Local alert skipped.',
        );
        return '';
      }

      const trigger =
        options.delaySeconds && options.delaySeconds > 0
          ? {
              type: Notifications.SchedulableTriggerInputTypes?.TIME_INTERVAL || 'timeInterval',
              seconds: options.delaySeconds,
              repeats: false,
            }
          : null;

      const id = await Notifications.scheduleNotificationAsync({
        content: {
          title: options.title,
          body: options.body,
          data: options.data || {},
          sound: true,
        },
        trigger: trigger as any,
      });

      return id;
    } catch (error) {
      console.warn('[NotificationService] scheduleLocalNotification error:', error);
      return '';
    }
  }

  /**
   * Cancel all pending scheduled notifications
   */
  async cancelAllScheduledNotifications(): Promise<void> {
    if (!Notifications?.cancelAllScheduledNotificationsAsync) {
      return;
    }
    try {
      await Notifications.cancelAllScheduledNotificationsAsync();
    } catch (error) {
      console.warn('[NotificationService] cancelAllScheduledNotifications error:', error);
    }
  }

  /**
   * Listen for incoming notifications while app is in foreground
   */
  addNotificationReceivedListener(
    listener: (notification: ExpoNotifications.Notification) => void,
  ): () => void {
    if (!Notifications?.addNotificationReceivedListener) {
      return () => {};
    }
    const subscription = Notifications.addNotificationReceivedListener(listener);
    return () => {
      subscription.remove();
    };
  }

  /**
   * Listen for user tapping / responding to a notification
   */
  async takeInitialNotificationResponse(): Promise<ExpoNotifications.NotificationResponse | null> {
    if (!Notifications?.getLastNotificationResponseAsync) return null;
    try {
      const response = await Notifications.getLastNotificationResponseAsync();
      if (response) await Notifications.clearLastNotificationResponseAsync?.();
      return response;
    } catch {
      return null;
    }
  }

  addNotificationResponseReceivedListener(
    listener: (response: ExpoNotifications.NotificationResponse) => void,
  ): () => void {
    if (!Notifications?.addNotificationResponseReceivedListener) {
      return () => {};
    }
    const subscription = Notifications.addNotificationResponseReceivedListener(listener);
    return () => {
      subscription.remove();
    };
  }

  /**
   * Deep-link / route user to the relevant screen based on the notification payload
   */
  handleNotificationResponse(
    response: ExpoNotifications.NotificationResponse,
    navigation: { navigate: (screen: string, params?: any) => void },
  ): void {
    if (!navigation || !response?.notification?.request?.content) return;

    this.navigateToNotification(
      response.notification.request.content.data as PushNotificationPayload,
      navigation,
    );
  }

  navigateToNotification(
    data: PushNotificationPayload,
    navigation: { navigate: (screen: string, params?: any) => void },
  ): void {
    data = data || {};
    const module = String(data.module || 'GENERAL').toUpperCase();
    const role = useRoleStore.getState().activeRole;
    const positiveId = (value: unknown): number | undefined => {
      const id = Number(value);
      return Number.isSafeInteger(id) && id > 0 ? id : undefined;
    };

    switch (module) {
      case 'FOOD_REQUEST':
        navigation.navigate('KitchenOrders');
        break;
      case 'HOTEL_REQUEST':
        navigation.navigate('HotelOwnerDashboard');
        break;
      case 'HOTEL_BOOKING':
        navigation.navigate('HotelMyBookings');
        break;
      case 'FOOD_ORDER':
      case 'FOOD':
        if (data.orderId || data.referenceId || positiveId(data.orderNumericId)) {
          navigation.navigate('FoodOrderTracking', {
            orderId: String(data.orderId || data.referenceId || data.orderNumericId),
            orderNumericId: positiveId(data.orderNumericId),
          });
        } else navigation.navigate('Notifications');
        break;

      case 'FOOD_DELIVERY_REQUEST': {
        const openDeliveryQueue = () =>
          navigation.navigate('MainTabs', { screen: 'DriverHome' });
        if (role === 'DRIVER') openDeliveryQueue();
        else
          void useRoleStore
            .getState()
            .switchRole('DRIVER')
            .then((switched) => {
              if (switched) requestAnimationFrame(openDeliveryQueue);
              else navigation.navigate('Notifications');
            });
        break;
      }

      case 'RIDE_REQUEST':
        // A driver may have closed the app with the customer role selected.
        const openRide = () =>
          navigation.navigate('MainTabs', {
            screen: 'DriverHome',
            params: {
              focusRideId: positiveId(data.rideNumericId || data.referenceId),
              rideNumber: data.rideId,
            },
          });
        if (role === 'DRIVER') openRide();
        else
          void useRoleStore
            .getState()
            .switchRole('DRIVER')
            .then((switched) => {
              if (switched) requestAnimationFrame(openRide);
              else navigation.navigate('Notifications');
            });
        break;

      case 'RIDE':
      case 'RIDES':
        if (data.rideId || data.referenceId || positiveId(data.rideNumericId)) {
          navigation.navigate('ActiveRide', {
            rideId: String(data.rideId || data.referenceId || data.rideNumericId),
            // Ride pushes carry the ride's id only as referenceId.
            rideNumericId: positiveId(data.rideNumericId || data.referenceId),
          });
        } else navigation.navigate('Notifications');
        break;

      case 'MARKETPLACE_CHAT':
      case 'MARKETPLACE_MESSAGE':
      case 'CHAT':
        if (data.referenceId || data.conversationId) {
          const convId = positiveId(data.conversationId || data.referenceId);
          if (!convId) {
            navigation.navigate('Notifications');
            break;
          }
          navigation.navigate('MarketplaceChat', {
            conversationId: convId,
            listingId: String(data.listingId || '0'),
            sellerId: 0,
            sellerName: 'Chat',
            listingTitle: 'Marketplace Item',
            listingPrice: 0,
          });
        } else {
          navigation.navigate('MainTabs', { screen: 'Bazaar' });
        }
        break;

      case 'MARKETPLACE_NEW_LISTING':
      case 'MARKETPLACE_OFFER':
      case 'MARKETPLACE':
      case 'BAZAAR':
        // Offer + listing notifications store listing id in referenceId / listingId
        if (data.listingId || data.referenceId) {
          navigation.navigate('ListingDetail', {
            listingId: String(data.listingId || data.referenceId),
          });
        } else {
          navigation.navigate('MainTabs', { screen: 'Bazaar' });
        }
        break;

      case 'GENERAL':
      default:
        navigation.navigate('Notifications');
        break;
    }
  }

  // --- Backwards-compatible in-app notification publisher/subscriber ---
  subscribe(listener: (notification: InAppNotification) => void): () => void {
    this.inAppListeners.push(listener);
    return () => {
      this.inAppListeners = this.inAppListeners.filter((l) => l !== listener);
    };
  }

  showAppAlert(title: string, message: string, module = 'GENERAL'): void {
    const item: InAppNotification = {
      title,
      message,
      module,
      timestamp: new Date(),
    };
    this.inAppListeners.forEach((l) => l(item));
  }
}

export const notificationService = new NotificationService();
