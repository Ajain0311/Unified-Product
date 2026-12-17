import { SafeAreaView } from 'react-native-safe-area-context';
import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  StatusBar,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import { useLegacyTheme, LegacyPalette } from '../../theme/themeStore';
import type { typography as Typography } from '../../theme/typography';
import { spacing } from '../../theme/spacing';
import { apiClient } from '../../services/apiClient';
import { ApiEndpoints } from '../../constants/api';
import { notificationService } from '../../services/notificationService';
import { useAuthStore } from '../../store/authStore';
import { useAuthModalStore } from '../../store/authModalStore';

interface NotificationItem {
  id: string;
  title: string;
  body: string;
  time: string;
  icon: keyof typeof MaterialIcons.glyphMap;
  color: string;
  isUnread: boolean;
  type?: string;
  referenceId?: string;
}

export const NotificationsScreen: React.FC = () => {
  const { colors, typography, isDark } = useLegacyTheme();
  const styles = React.useMemo(() => createStyles(colors, typography), [colors, typography]);
  const navigation = useNavigation();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);
  const [pushToken, setPushToken] = useState<string | null>(null);
  const [testStatus, setTestStatus] = useState<string | null>(null);

  const [refreshing, setRefreshing] = useState(false);

  const fetchNotifications = useCallback(async () => {
    if (!useAuthStore.getState().isAuthenticated) {
      setNotifications([]);
      return;
    }
    try {
      const res = await apiClient.get<any>(ApiEndpoints.common.notifications, { suppressAuthPrompt: true });
      const data = res.data?.data || res.data;
      const items = Array.isArray(data?.items) ? data.items : Array.isArray(data) ? data : [];
      if (items.length > 0) {
        const mapped: NotificationItem[] = items.map((n: any) => ({
          id: String(n.id),
          title: n.title,
          body: n.body || n.message || '',
          time: n.createdAt
            ? new Date(n.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
            : 'Just now',
          icon: (n.iconName as any) || (n.type === 'RIDE' ? 'directions-car' : n.type === 'FOOD_ORDER' ? 'restaurant' : n.type === 'SYSTEM' ? 'campaign' : 'notifications'),
          color:
            n.type === 'SYSTEM' || n.category === 'SYSTEM'
              ? '#EC4899'
              : n.category === 'OFFER' || n.type === 'FOOD_ORDER'
              ? colors.primary
              : n.category === 'RIDE' || n.type === 'RIDE'
              ? colors.blue
              : n.type?.startsWith('MARKETPLACE')
              ? '#8B5CF6'
              : colors.secondary,
          isUnread: n.isRead != null ? !n.isRead : !n.IsRead,
          type: n.type,
          referenceId: n.referenceId,
        }));
        setNotifications(mapped);
      } else {
        setNotifications([]);
      }
    } catch {
      setNotifications([]);
    }
  }, []);

  const handleRefresh = async () => {
    setRefreshing(true);
    await fetchNotifications();
    setRefreshing(false);
  };

  useEffect(() => {
    notificationService.getExpoPushToken().then((token) => {
      setPushToken(token);
    });

    if (!isAuthenticated) {
      setNotifications([]);
      return;
    }

    void fetchNotifications();

    // Mark all notifications as read when screen is opened
    apiClient.put(ApiEndpoints.common.markAllNotificationsRead, undefined, { suppressAuthPrompt: true }).catch(() => {});
  }, [fetchNotifications, isAuthenticated]);

  const handleTestOrderNotification = async () => {
    setTestStatus('Firing Food Order notification...');
    await notificationService.scheduleLocalNotification({
      title: 'Biryani Order #FO-1002 Out For Delivery! 🛵',
      body: 'Your driver Rahul is 3 mins away. Tap to open live order tracking.',
      data: {
        module: 'FOOD_ORDER',
        orderId: 'FO-1002',
        orderNumericId: 1002,
      },
    });
    setTestStatus('Sent! Tap the notification banner to test deep link.');
    setTimeout(() => setTestStatus(null), 4000);
  };

  const handleTestRideNotification = async () => {
    setTestStatus('Firing Ride alert...');
    await notificationService.scheduleLocalNotification({
      title: 'Driver Arrived at Pickup! 🚖',
      body: 'Amit Singh (DL 04 AB 9821) is waiting at Connaught Place. Tap to view ride.',
      data: {
        module: 'RIDE',
        rideId: 'RD-5021',
        rideNumericId: 5021,
      },
    });
    setTestStatus('Sent! Tap the notification banner to test deep link.');
    setTimeout(() => setTestStatus(null), 4000);
  };

  const handleTestDelayedNotification = async () => {
    setTestStatus('Scheduled for 3 seconds from now...');
    await notificationService.scheduleLocalNotification({
      title: 'Flash Sale: 50% Off Electronics! ⚡',
      body: 'Check out newly listed gadgets in Bazaar. Tap to explore.',
      data: {
        module: 'MARKETPLACE',
        listingId: '1',
      },
      delaySeconds: 3,
    });
    setTimeout(() => setTestStatus(null), 5000);
  };

  const handleTestZomatoPickupLine = async () => {
    setTestStatus('Firing Zomato Pickup Line alert... 🍕');
    await notificationService.scheduleLocalNotification({
      title: 'Raat ko biwi wo de ya na de... 🍕😋',
      body: 'Par hum khana dene zaroor aayenge! Garma-garam pizza order karo, dil khush ho jayega!',
      data: {
        module: 'FOOD_ORDER',
        orderId: 'FO-ZOMATO-01',
      },
    });
    setNotifications((prev) => [
      {
        id: Date.now().toString(),
        title: 'Raat ko biwi wo de ya na de... 🍕😋',
        body: 'Par hum khana dene zaroor aayenge! Garma-garam pizza order karo, dil khush ho jayega!',
        time: 'Just now',
        icon: 'restaurant',
        color: colors.primary,
        isUnread: true,
      },
      ...prev,
    ]);
    setTestStatus('Sent! Check notification banner on your phone 📱');
    setTimeout(() => setTestStatus(null), 4000);
  };

  const handleTestLateNightCravings = async () => {
    setTestStatus('Firing Midnight Cravings alert... 🌙');
    await notificationService.scheduleLocalNotification({
      title: 'Bhookh lagi hai kya? 🌙🍔',
      body: 'Kitchen band ho chuka hai, par humara dil aur delivery dono 24/7 khule hain!',
      data: {
        module: 'FOOD_ORDER',
        orderId: 'FO-MIDNIGHT-02',
      },
    });
    setNotifications((prev) => [
      {
        id: Date.now().toString(),
        title: 'Bhookh lagi hai kya? 🌙🍔',
        body: 'Kitchen band ho chuka hai, par humara dil aur delivery dono 24/7 khule hain!',
        time: 'Just now',
        icon: 'fastfood',
        color: '#F59E0B',
        isUnread: true,
      },
      ...prev,
    ]);
    setTestStatus('Sent! Check notification banner on your phone 📱');
    setTimeout(() => setTestStatus(null), 4000);
  };

  const handleTestWittyRide = async () => {
    setTestStatus('Firing Witty Ride alert... 🚖');
    await notificationService.scheduleLocalNotification({
      title: 'Ghar baith ke kya karoge? 🚖✨',
      body: 'Chalo ghoomne! Gaadi darwaze pe khadi hai, seatbelt baandho!',
      data: {
        module: 'RIDE',
        rideId: 'RD-CAB-99',
      },
    });
    setNotifications((prev) => [
      {
        id: Date.now().toString(),
        title: 'Ghar baith ke kya karoge? 🚖✨',
        body: 'Chalo ghoomne! Gaadi darwaze pe khadi hai, seatbelt baandho!',
        time: 'Just now',
        icon: 'directions-car',
        color: colors.blue,
        isUnread: true,
      },
      ...prev,
    ]);
    setTestStatus('Sent! Check notification banner on your phone 📱');
    setTimeout(() => setTestStatus(null), 4000);
  };

  const handleTestSellerBazaar = async () => {
    setTestStatus('Firing Bazaar Seller alert... 📦');
    await notificationService.scheduleLocalNotification({
      title: 'Dhamaka! 🎉 Bazaar me naya ad live!',
      body: 'Puraani cheezon ko kaho bye-bye, jeb me aayegi nayi kamai! 💰📦',
      data: {
        module: 'MARKETPLACE',
        listingId: '23',
      },
    });
    setNotifications((prev) => [
      {
        id: Date.now().toString(),
        title: 'Dhamaka! 🎉 Bazaar me naya ad live!',
        body: 'Puraani cheezon ko kaho bye-bye, jeb me aayegi nayi kamai! 💰📦',
        time: 'Just now',
        icon: 'storefront',
        color: '#8B5CF6',
        isUnread: true,
      },
      ...prev,
    ]);
    setTestStatus('Sent! Check notification banner on your phone 📱');
    setTimeout(() => setTestStatus(null), 4000);
  };

  const renderDevTester = () => {
    if (!__DEV__) return null;
    return (
      <View style={styles.devPanel}>
        <View style={styles.devHeader}>
          <MaterialIcons name="developer-mode" size={16} color={colors.primary} />
          <Text style={styles.devTitle}>ZOMATO-STYLE NOTIFICATION TESTER (DEV)</Text>
        </View>

        <Text style={styles.devTokenText} numberOfLines={1}>
          Push Token: {pushToken ? 'Registered' : 'Not Available (Requires Real Device / Dev Build)'}
        </Text>

        {testStatus && <Text style={styles.devStatusText}>{testStatus}</Text>}

        <View style={styles.devButtonsRow}>
          <TouchableOpacity
            style={[styles.devButton, { backgroundColor: '#DC262620' }]}
            onPress={handleTestZomatoPickupLine}
            activeOpacity={0.7}
          >
            <MaterialIcons name="restaurant" size={14} color="#DC2626" />
            <Text style={[styles.devButtonText, { color: '#DC2626' }]}>🍕 Biwi De Na De...</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.devButton, { backgroundColor: '#F59E0B20' }]}
            onPress={handleTestLateNightCravings}
            activeOpacity={0.7}
          >
            <MaterialIcons name="nightlight" size={14} color="#D97706" />
            <Text style={[styles.devButtonText, { color: '#D97706' }]}>🌙 Bhookh Lagi?</Text>
          </TouchableOpacity>
        </View>

        <View style={[styles.devButtonsRow, { marginTop: 8 }]}>
          <TouchableOpacity
            style={[styles.devButton, { backgroundColor: '#2563EB20' }]}
            onPress={handleTestWittyRide}
            activeOpacity={0.7}
          >
            <MaterialIcons name="directions-car" size={14} color="#2563EB" />
            <Text style={[styles.devButtonText, { color: '#2563EB' }]}>🚖 Chalo Ghoomne</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.devButton, { backgroundColor: '#8B5CF620' }]}
            onPress={handleTestSellerBazaar}
            activeOpacity={0.7}
          >
            <MaterialIcons name="storefront" size={14} color="#8B5CF6" />
            <Text style={[styles.devButtonText, { color: '#8B5CF6' }]}>📦 Nayi Kamai Ad</Text>
          </TouchableOpacity>
        </View>
      </View>
    );
  };

  if (!isAuthenticated) {
    return (
      <SafeAreaView style={styles.safeArea}>
        <StatusBar barStyle={isDark ? "light-content" : "dark-content"} backgroundColor={colors.background} />
        <View style={styles.header}>
          <TouchableOpacity style={styles.backButton} onPress={() => navigation.goBack()} accessibilityRole="button" accessibilityLabel="Go back">
            <MaterialIcons name="chevron-left" size={28} color={colors.textPrimary} />
          </TouchableOpacity>
          <Text style={styles.headerTitle}>Notifications</Text>
          <View style={{ width: 28 }} />
        </View>
        <View style={styles.emptyContainer}>
          <MaterialIcons name="notifications-none" size={52} color={colors.textTertiary} />
          <Text style={styles.emptyTitle}>Sign in for notifications</Text>
          <Text style={styles.emptySubtitle}>
            Order updates, ride alerts, and bazaar offers will appear here after you sign in.
          </Text>
          <TouchableOpacity
            style={styles.guestSignInBtn}
            onPress={() =>
              useAuthModalStore.getState().openAuthModal({
                title: 'Sign In to Continue',
                subtitle: 'Sign in to see your notifications.',
                onSuccess: () => {
                  void fetchNotifications();
                },
              })
            }
          >
            <Text style={styles.guestSignInText}>Sign In</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar barStyle={isDark ? "light-content" : "dark-content"} backgroundColor={colors.background} />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backButton} onPress={() => navigation.goBack()} accessibilityRole="button" accessibilityLabel="Go back">
          <MaterialIcons name="chevron-left" size={28} color={colors.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Notifications</Text>
        <View style={{ width: 28 }} />
      </View>

      <FlatList
        data={notifications}
        refreshing={refreshing}
        onRefresh={handleRefresh}
        keyExtractor={(item) => item.id}
        ListHeaderComponent={null}
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <MaterialIcons name="notifications-none" size={52} color={colors.textTertiary} />
            <Text style={styles.emptyTitle}>No Notifications Yet</Text>
            <Text style={styles.emptySubtitle}>
              You're all caught up! Order updates, ride alerts, and bazaar offers will appear here.
            </Text>
          </View>
        }
        contentContainerStyle={styles.listContent}
        renderItem={({ item }) => (
          <TouchableOpacity
            activeOpacity={0.8}
            onPress={() => {
              if (!item.referenceId) return;
              const refId = parseInt(item.referenceId, 10);
              if (isNaN(refId)) return;

              // Chat notifications store conversation id; offer/listing store listing id
              if (item.type === 'MARKETPLACE_CHAT') {
                (navigation as any).navigate('MarketplaceChat', {
                  conversationId: refId,
                  listingId: '0',
                  sellerId: 0,
                  sellerName: 'Chat',
                  listingTitle: 'Marketplace Item',
                  listingPrice: 0,
                });
                return;
              }

              if (
                item.type === 'MARKETPLACE_OFFER' ||
                item.type === 'MARKETPLACE' ||
                item.type?.startsWith('MARKETPLACE')
              ) {
                (navigation as any).navigate('ListingDetail', {
                  listingId: String(refId),
                });
              }
            }}
            style={[
              styles.card,
              item.isUnread && { borderColor: `${item.color}66` },
            ]}
          >
            <View style={[styles.iconContainer, { backgroundColor: `${item.color}26` }]}>
              <MaterialIcons name={item.icon} size={22} color={item.color} />
            </View>

            <View style={styles.textContent}>
              <View style={styles.titleRow}>
                <Text style={styles.title}>{item.title}</Text>
                {item.isUnread && <View style={styles.unreadDot} />}
              </View>
              <Text style={styles.body}>{item.body}</Text>
              <Text style={styles.time}>{item.time}</Text>
            </View>
          </TouchableOpacity>
        )}
      />
    </SafeAreaView>
  );
};

const createStyles = (colors: LegacyPalette, typography: typeof Typography) => StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: colors.background,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  backButton: {
    padding: spacing.xs,
  },
  headerTitle: {
    ...typography.h2,
    color: colors.textPrimary,
  },
  listContent: {
    padding: spacing.md,
    gap: 10,
  },
  card: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
  },
  iconContainer: {
    width: 42,
    height: 42,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textContent: {
    flex: 1,
    marginLeft: 14,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  title: {
    ...typography.bodyMedium,
    color: colors.textPrimary,
    fontWeight: '700',
    flex: 1,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: colors.primary,
    marginLeft: 6,
  },
  body: {
    ...typography.bodySmall,
    color: colors.textSecondary,
    lineHeight: 18,
    marginTop: 4,
  },
  time: {
    ...typography.caption,
    color: colors.textTertiary,
    marginTop: 6,
  },
  devPanel: {
    backgroundColor: 'rgba(255, 107, 0, 0.08)',
    borderRadius: 16,
    padding: 14,
    borderWidth: 1,
    borderColor: 'rgba(255, 107, 0, 0.3)',
    marginBottom: spacing.md,
  },
  devHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 6,
  },
  devTitle: {
    fontSize: 11,
    fontWeight: '800',
    color: colors.primary,
    letterSpacing: 0.8,
  },
  devTokenText: {
    ...typography.caption,
    color: colors.textSecondary,
    marginBottom: 8,
  },
  devStatusText: {
    fontSize: 11,
    color: colors.secondary,
    fontWeight: '600',
    marginBottom: 8,
  },
  devButtonsRow: {
    flexDirection: 'row',
    gap: 8,
  },
  devButton: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    backgroundColor: colors.surface,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.border,
  },
  devButtonText: {
    fontSize: 11,
    fontWeight: '700',
    color: colors.textPrimary,
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 56,
    paddingHorizontal: 24,
  },
  guestSignInBtn: {
    marginTop: 20,
    backgroundColor: colors.primary,
    borderRadius: 12,
    paddingHorizontal: 28,
    paddingVertical: 12,
  },
  guestSignInText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '800',
  },
  emptyTitle: {
    ...typography.h3,
    color: colors.textPrimary,
    marginTop: 16,
    textAlign: 'center',
  },
  emptySubtitle: {
    ...typography.bodyMedium,
    color: colors.textSecondary,
    marginTop: 8,
    textAlign: 'center',
    lineHeight: 20,
  },
});
