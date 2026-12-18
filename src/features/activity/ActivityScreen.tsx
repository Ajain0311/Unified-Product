import { OfferHistory } from '../marketplace/OfferHistory';
import { SafeAreaView } from 'react-native-safe-area-context';
import React, { useState, useMemo, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  StatusBar,
  ActivityIndicator,
  RefreshControl,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useNavigation, useRoute, RouteProp, useFocusEffect } from '@react-navigation/native';
import { RootStackParamList } from '../../navigation/types';
import { StatusBadge } from '../../components/common/StatusBadge';
import { useAuthStore } from '../../store/authStore';
import { typography } from '../../theme/typography';
import { spacing } from '../../theme/spacing';
import { useAppTheme, ThemePalette } from '../../theme/themeStore';
import { useLanguageStore } from '../../store/languageStore';
import { apiClient } from '../../services/apiClient';
import { ApiEndpoints } from '../../constants/api';

const TABS = ['Food Orders', 'Rides', 'Marketplace', 'Payments'];
type PaymentRow = {
  id: number;
  module: string;
  amount: number;
  status: string;
  orderId: number;
  transactionId?: string;
  createdAt: string;
};

export const ActivityScreen: React.FC = () => {
  const navigation = useNavigation();
  const { theme, isDark } = useAppTheme();
  const { language } = useLanguageStore();
  const styles = useMemo(() => createStyles(theme, isDark), [theme, isDark]);
  const route = useRoute<RouteProp<RootStackParamList, 'Activity'>>();
  const initialTab = route.params?.initialTab ?? 0;
  const [activeTab, setActiveTab] = useState(initialTab);

  const [foodOrders, setFoodOrders] = useState<any[]>([]);
  const [ridesList, setRidesList] = useState<any[]>([]);
  const [listings, setListings] = useState<any[]>([]);
  const token = useAuthStore((s) => s.token);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [paymentLoading, setPaymentLoading] = useState(false);
  const [paymentError, setPaymentError] = useState('');
  const loadPayments = useCallback(async () => {
    setPaymentLoading(true);
    setPaymentError('');
    try {
      const result = await apiClient.get<any>(ApiEndpoints.common.paymentsMine, {
        headers: { 'Cache-Control': 'no-cache' },
      });
      if (token !== useAuthStore.getState().token) return;
      if (!result.success || !Array.isArray(result.data))
        throw new Error(result.message || 'Could not load payments');
      setPayments(result.data);
    } catch (error: any) {
      if (token === useAuthStore.getState().token)
        setPaymentError(error?.message || 'Could not load payments');
    } finally {
      setPaymentLoading(false);
    }
  }, [token]);
  const [previousResetKey, setPreviousResetKey] = useState(token);
  if (previousResetKey !== token) {
    setPreviousResetKey(token);
    setPayments([]);
  }
  useFocusEffect(
    useCallback(() => {
      if (activeTab === 3) void loadPayments();
    }, [activeTab, loadPayments]),
  );
  const [isLoading, setIsLoading] = useState<boolean>(true);

  const [historyErrors, setHistoryErrors] = useState<Record<number, string>>({});
  useFocusEffect(
    useCallback(() => {
      let active = true;
      setIsLoading(true);
      setHistoryErrors({});
      setFoodOrders([]);
      setRidesList([]);
      setListings([]);
      // Fetch user food orders
      const fetchOrders = apiClient
        .get<any>(ApiEndpoints.food.orders)
        .then((res) => {
          if (!active || token !== useAuthStore.getState().token) return;
          if (!res.success) throw new Error(res.message || 'Unable to load history');
          const data = res.data?.data || res.data;
          if (Array.isArray(data)) {
            const mapped = data.map((o: any) => ({
              id: `#${o.orderNumber || `FO-${o.id}`}`,
              rawId: o.id,
              orderNumber: o.orderNumber,
              restaurant: o.restaurantName || 'Restaurant',
              items:
                o.items?.map((i: any) => `${i.quantity}x ${i.itemName}`).join(', ') ||
                'Items ordered',
              total: `₹${o.grandTotal || 0}`,
              status: String(o.status || 'PENDING').toUpperCase(),
              date: o.createdAt ? new Date(o.createdAt).toLocaleDateString() : 'Recent',
            }));
            setFoodOrders(mapped);
          } else {
            setFoodOrders([]);
          }
        })
        .catch((error: any) => {
          if (active && token === useAuthStore.getState().token)
            setHistoryErrors((old) => ({ ...old, 0: error?.message || 'Unable to load history' }));
        });

      // Fetch user rides history
      const fetchRides = apiClient
        .get<any>(ApiEndpoints.ride.myRides)
        .then((res) => {
          if (!active || token !== useAuthStore.getState().token) return;
          if (!res.success) throw new Error(res.message || 'Unable to load history');
          const data = res.data?.data || res.data;
          if (Array.isArray(data)) {
            const mapped = data.map((r: any) => ({
              id: `#${r.rideNumber || `RD-${r.id}`}`,
              rawId: r.id,
              vehicle: `${r.vehicleType || 'Ride'} (${r.driver?.registrationNumber || 'Standard'})`,
              route: `${r.pickupAddress || 'Pickup'} ➔ ${r.dropoffAddress || 'Dropoff'}`,
              distance: `${r.distanceKm || 0} km`,
              fare: `₹${r.actualFare || r.estimatedFare || 0}`,
              status: String(r.status || 'PENDING').toUpperCase(),
              date: r.createdAt ? new Date(r.createdAt).toLocaleDateString() : 'Recent',
            }));
            setRidesList(mapped);
          } else {
            setRidesList([]);
          }
        })
        .catch((error: any) => {
          if (active && token === useAuthStore.getState().token)
            setHistoryErrors((old) => ({ ...old, 1: error?.message || 'Unable to load history' }));
        });

      // Fetch user marketplace listings
      const fetchListings = apiClient
        .get<any>(ApiEndpoints.marketplace.myListings)
        .then((res) => {
          if (!active || token !== useAuthStore.getState().token) return;
          if (!res.success) throw new Error(res.message || 'Unable to load history');
          const data = res.data?.data || res.data;
          if (Array.isArray(data)) {
            const mapped = data.map((l: any) => ({
              id: String(l.id),
              title: l.title,
              price: `₹${l.price}`,
              views: `${l.viewCount || 0} views`,
              status: String(l.status || 'ACTIVE').toUpperCase(),
              date: l.createdAt ? new Date(l.createdAt).toLocaleDateString() : 'Recent',
            }));
            setListings(mapped);
          } else {
            setListings([]);
          }
        })
        .catch((error: any) => {
          if (active && token === useAuthStore.getState().token)
            setHistoryErrors((old) => ({ ...old, 2: error?.message || 'Unable to load history' }));
        });

      Promise.allSettled([fetchOrders, fetchRides, fetchListings]).finally(() => {
        if (active) setIsLoading(false);
      });
      return () => {
        active = false;
      };
    }, [token]),
  );

  return (
    <SafeAreaView style={styles.safeArea}>
      <StatusBar
        barStyle={isDark ? 'light-content' : 'dark-content'}
        backgroundColor={theme.background}
      />

      {/* Header */}
      <View style={styles.header}>
        <TouchableOpacity style={styles.backButton} onPress={() => navigation.goBack()}>
          <MaterialIcons name="chevron-left" size={28} color={theme.textPrimary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>{language === 'hi' ? 'मेरी गतिविधि' : 'My Activity'}</Text>
        <View style={{ width: 28 }} />
      </View>

      {/* Tab Switcher */}
      <View style={styles.tabBar}>
        {TABS.map((tab, idx) => {
          const isActive = idx === activeTab;
          const tabLabel =
            language === 'hi'
              ? idx === 0
                ? 'फूड ऑर्डर्स'
                : idx === 1
                  ? 'राइड्स'
                  : idx === 2
                    ? 'मार्केटप्लेस'
                    : 'भुगतान'
              : tab;
          return (
            <TouchableOpacity
              key={tab}
              style={[styles.tabButton, isActive && styles.tabButtonActive]}
              onPress={() => setActiveTab(idx)}
              accessibilityRole="tab"
              accessibilityState={{ selected: isActive }}
            >
              <Text style={[styles.tabText, isActive && styles.tabTextActive]}>{tabLabel}</Text>
            </TouchableOpacity>
          );
        })}
      </View>

      {/* Tab Content */}
      <View style={styles.tabContentContainer}>
        {!!historyErrors[activeTab] && activeTab !== 3 && (
          <Text style={[styles.cardSubtitle, { padding: 16 }]}>
            {historyErrors[activeTab]} · Reopen Activity to retry.
          </Text>
        )}
        {isLoading && activeTab !== 3 && (
          <ActivityIndicator color={theme.primary} style={{ padding: 16 }} />
        )}
        {activeTab === 3 && (
          <FlatList
            data={payments}
            keyExtractor={(item) => String(item.id)}
            contentContainerStyle={styles.listContent}
            refreshControl={
              <RefreshControl
                refreshing={paymentLoading}
                onRefresh={loadPayments}
                tintColor={theme.primary}
              />
            }
            ListEmptyComponent={
              paymentLoading ? (
                <ActivityIndicator color={theme.primary} />
              ) : (
                <Text style={styles.cardSubtitle}>
                  {paymentError || 'No gateway payments yet.'}
                </Text>
              )
            }
            ListHeaderComponent={
              paymentError && payments.length > 0 ? (
                <Text style={styles.cardSubtitle}>{paymentError}</Text>
              ) : null
            }
            renderItem={({ item }) => (
              <View style={styles.card}>
                <View style={styles.cardHeader}>
                  <Text style={styles.cardTitle}>
                    {item.module} · #{item.orderId || item.id}
                  </Text>
                  <StatusBadge status={item.status} />
                </View>
                <Text style={styles.cardDate}>
                  {new Date(item.createdAt).toLocaleString('en-IN')}
                </Text>
                {!!item.transactionId && (
                  <Text selectable style={styles.cardSubtitle}>
                    Reference: {item.transactionId}
                  </Text>
                )}
                <Text style={styles.cardAmount}>₹{Number(item.amount).toFixed(2)}</Text>
              </View>
            )}
          />
        )}
        {activeTab === 0 && (
          <FlatList
            data={foodOrders}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              !isLoading && !historyErrors[activeTab] ? (
                <View style={styles.emptyContainer}>
                  <MaterialIcons name="fastfood" size={56} color={theme.textTertiary} />
                  <Text style={styles.emptyTitle}>No Food Orders Yet</Text>
                  <Text style={styles.emptySubtitle}>
                    Explore restaurants and place your order.
                  </Text>
                  <TouchableOpacity
                    style={styles.emptyButton}
                    onPress={() => (navigation as any).navigate('MainTabs', { screen: 'Food' })}
                  >
                    <Text style={styles.emptyButtonText}>Order Food Now</Text>
                  </TouchableOpacity>
                </View>
              ) : null
            }
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.card}
                activeOpacity={0.8}
                onPress={() => {
                  (navigation as any).navigate('FoodOrderTracking', {
                    orderId: item.orderNumber || item.id.replace('#', ''),
                    orderNumericId: item.rawId,
                  });
                }}
              >
                <View style={styles.cardHeader}>
                  <Text style={styles.cardTitle}>{item.restaurant}</Text>
                  <StatusBadge status={item.status} />
                </View>
                <Text style={styles.cardSubtitle}>{item.items}</Text>
                <View style={styles.cardFooter}>
                  <Text style={styles.cardDate}>{item.date}</Text>
                  <Text style={styles.cardAmount}>{item.total}</Text>
                </View>
                <View style={styles.cardActionRow}>
                  <Text style={styles.cardActionText}>Live Tracking & Restaurant Phone →</Text>
                </View>
              </TouchableOpacity>
            )}
          />
        )}

        {activeTab === 1 && (
          <FlatList
            data={ridesList}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              !isLoading && !historyErrors[activeTab] ? (
                <View style={styles.emptyContainer}>
                  <MaterialIcons name="directions-car" size={56} color={theme.textTertiary} />
                  <Text style={styles.emptyTitle}>No Rides Yet</Text>
                  <Text style={styles.emptySubtitle}>Book a bike, auto, or cab.</Text>
                  <TouchableOpacity
                    style={styles.emptyButton}
                    onPress={() => (navigation as any).navigate('MainTabs', { screen: 'Rides' })}
                  >
                    <Text style={styles.emptyButtonText}>Book a Ride</Text>
                  </TouchableOpacity>
                </View>
              ) : null
            }
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.card}
                activeOpacity={0.8}
                onPress={() => {
                  (navigation as any).navigate('ActiveRide', {
                    rideId: item.id.replace('#', ''),
                    rideNumericId: item.rawId,
                  });
                }}
              >
                <View style={styles.cardHeader}>
                  <Text style={styles.cardTitle}>{item.vehicle}</Text>
                  <StatusBadge status={item.status} />
                </View>
                <Text style={styles.cardSubtitle}>{item.route}</Text>
                <Text style={styles.cardDistance}>{item.distance}</Text>
                <View style={styles.cardFooter}>
                  <Text style={styles.cardDate}>{item.date}</Text>
                  <Text style={styles.cardAmount}>{item.fare}</Text>
                </View>
              </TouchableOpacity>
            )}
          />
        )}

        {activeTab === 2 && (
          <FlatList
            ListHeaderComponent={<OfferHistory />}
            data={listings}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              !isLoading && !historyErrors[activeTab] ? (
                <View style={styles.emptyContainer}>
                  <MaterialIcons name="storefront" size={56} color={theme.textTertiary} />
                  <Text style={styles.emptyTitle}>No Listings Yet</Text>
                  <Text style={styles.emptySubtitle}>Browse or create a listing in Bazaar.</Text>
                  <TouchableOpacity
                    style={styles.emptyButton}
                    onPress={() => (navigation as any).navigate('MainTabs', { screen: 'Bazaar' })}
                  >
                    <Text style={styles.emptyButtonText}>Sell in Bazaar</Text>
                  </TouchableOpacity>
                </View>
              ) : null
            }
            renderItem={({ item }) => (
              <TouchableOpacity
                style={styles.card}
                activeOpacity={0.8}
                onPress={() => {
                  (navigation as any).navigate('ListingDetail', {
                    listingId: String(item.id),
                  });
                }}
              >
                <View style={styles.cardHeader}>
                  <Text numberOfLines={1} style={[styles.cardTitle, { flex: 1, marginRight: 8 }]}>
                    {item.title}
                  </Text>
                  <StatusBadge status={item.status} />
                </View>
                <Text style={styles.cardPrice}>{item.price}</Text>
                <View style={styles.cardFooter}>
                  <Text style={styles.cardDate}>{item.date}</Text>
                  <Text style={styles.cardViews}>{item.views}</Text>
                </View>
              </TouchableOpacity>
            )}
          />
        )}
      </View>
    </SafeAreaView>
  );
};

const createStyles = (theme: ThemePalette, isDark: boolean) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: theme.background,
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
      color: theme.textPrimary,
    },
    tabBar: {
      flexDirection: 'row',
      borderBottomWidth: 1,
      borderBottomColor: theme.cardBorder,
      paddingHorizontal: spacing.md,
    },
    tabButton: {
      flex: 1,
      paddingVertical: 12,
      alignItems: 'center',
      borderBottomWidth: 3,
      borderBottomColor: 'transparent',
    },
    tabButtonActive: {
      borderBottomColor: theme.primary,
    },
    tabText: {
      fontSize: 13,
      fontWeight: '700',
      color: theme.textTertiary,
    },
    tabTextActive: {
      color: theme.primary,
    },
    tabContentContainer: {
      flex: 1,
    },
    listContent: {
      padding: spacing.md,
      gap: 12,
    },
    card: {
      backgroundColor: theme.card,
      borderRadius: 16,
      padding: 16,
      borderWidth: 1,
      borderColor: theme.cardBorder,
    },
    cardHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    cardTitle: {
      ...typography.bodyMedium,
      color: theme.textPrimary,
      fontWeight: '700',
    },
    cardSubtitle: {
      ...typography.bodySmall,
      color: theme.textSecondary,
      marginTop: 6,
    },
    cardDistance: {
      fontSize: 12,
      color: theme.textTertiary,
      marginTop: 4,
    },
    cardPrice: {
      fontSize: 17,
      fontWeight: '800',
      color: theme.primary,
      marginTop: 8,
    },
    cardFooter: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginTop: 12,
    },
    cardDate: {
      fontSize: 12,
      color: theme.textTertiary,
    },
    cardAmount: {
      fontSize: 16,
      fontWeight: '800',
      color: theme.textPrimary,
    },
    cardViews: {
      fontSize: 12,
      color: theme.textSecondary,
    },
    cardActionRow: {
      marginTop: 10,
      paddingTop: 8,
      borderTopWidth: 1,
      borderTopColor: theme.cardBorder,
    },
    cardActionText: {
      fontSize: 12,
      fontWeight: '700',
      color: theme.primary,
    },
    emptyContainer: {
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 48,
      paddingHorizontal: 24,
    },
    emptyTitle: {
      ...typography.h3,
      color: theme.textPrimary,
      marginTop: 16,
      textAlign: 'center',
    },
    emptySubtitle: {
      ...typography.bodyMedium,
      color: theme.textSecondary,
      marginTop: 8,
      textAlign: 'center',
      lineHeight: 20,
    },
    emptyButton: {
      marginTop: 20,
      backgroundColor: theme.primary,
      paddingHorizontal: 24,
      paddingVertical: 12,
      borderRadius: 12,
    },
    emptyButtonText: {
      color: '#FFFFFF',
      fontWeight: '700',
      fontSize: 14,
    },
  });
