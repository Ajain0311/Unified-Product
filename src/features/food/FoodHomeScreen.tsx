import { SafeAreaView } from 'react-native-safe-area-context';
import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Image,
  ActivityIndicator,
  StatusBar,
  RefreshControl,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { AppRadius, AppSpacing, AppShadows } from '../../theme/spacing';
import { AppSearchBar } from '../../components/common/AppSearchBar';
import { RatingBadge } from '../../components/common/RatingBadge';
import { apiClient } from '../../services/apiClient';
import { ApiEndpoints } from '../../constants/api';
import { FoodCatalogItem } from '../../models/food';
import { useFocusEffect } from '@react-navigation/native';
import { thumbnailImageUrl } from '../../services/documentService';
import { useCartStore } from '../../store/cartStore';
import { useAppTheme } from '../../theme/themeStore';
import { useLanguageStore } from '../../store/languageStore';
import { useAuthStore } from '../../store/authStore';

const DEFAULT_RESTAURANT_IMAGE =
  'https://images.unsplash.com/photo-1517248135467-4c7edcad34c4?w=600';
const DEFAULT_DISH_IMAGE = 'https://images.unsplash.com/photo-1546069901-ba9599a7e63c?w=600';

export function resolveRestaurantImage(url?: string): string {
  if (!url || !url.trim()) return DEFAULT_RESTAURANT_IMAGE;
  return thumbnailImageUrl(url);
}

function resolveDishImage(url?: string): string {
  if (!url || !url.trim()) return DEFAULT_DISH_IMAGE;
  return thumbnailImageUrl(url);
}

interface FoodHomeScreenProps {
  navigation: any;
}

const CATEGORIES = [
  'All',
  'Biryani',
  'North Indian',
  'South Indian',
  'Burgers',
  'Rolls',
  'Desserts',
];

interface RecentOrderSummary {
  id: string;
  rawId: number | string;
  orderNumber?: string;
  restaurantId?: number | string;
  restaurantName: string;
  itemsText: string;
  grandTotal: number;
  status: string;
  date: string;
}

export const FoodHomeScreen: React.FC<FoodHomeScreenProps> = ({ navigation }) => {
  const { theme, isDark } = useAppTheme();
  const { language } = useLanguageStore();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);

  const [selectedCategoryIndex, setSelectedCategoryIndex] = useState(0);
  const [filterVegOnly, setFilterVegOnly] = useState(false);
  const [filterRating4Plus, setFilterRating4Plus] = useState(false);
  const [filterFastDelivery, setFilterFastDelivery] = useState(false);
  const [filterOffers, setFilterOffers] = useState(false);
  const [sortBy, setSortBy] = useState<'rating' | 'deliveryTime' | 'default'>('default');
  const [searchQuery, setSearchQuery] = useState('');
  const [foods, setFoods] = useState<FoodCatalogItem[]>([]);
  const [deliverTo, setDeliverTo] = useState<string | null>(null);
  const [recentOrder, setRecentOrder] = useState<RecentOrderSummary | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const cartCount = useCartStore((s) => s.items.reduce((n, i) => n + i.quantity, 0));

  const [page, setPage] = useState(0);
  const [total, setTotal] = useState(0);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const request = React.useRef(0);
  const loadFoods = useCallback(
    async (next = 1) => {
      const version = ++request.current;
      setIsLoading(true);
      setLoadError(null);
      if (next === 1) {
        setFoods([]);
        setPage(0);
        setTotal(0);
      }
      try {
        const res = await apiClient.get<any>(ApiEndpoints.food.foods, {
          params: {
            search: searchQuery.trim(),
            category: selectedCategoryIndex ? CATEGORIES[selectedCategoryIndex] : undefined,
            isVegOnly: filterVegOnly,
            topRated: filterRating4Plus,
            offersOnly: filterOffers,
            fastDelivery: filterFastDelivery,
            sortBy,
            page: next,
            pageSize: 40,
          },
        });
        if (version !== request.current) return;
        const payload = res?.data ?? res;
        const items = payload?.items ?? payload;
        if (!Array.isArray(items)) throw new Error('Invalid dish catalogue');
        setFoods((previous) =>
          Array.from(
            new Map([...(next === 1 ? [] : previous), ...items].map((f) => [f.id, f])).values(),
          ),
        );
        setTotal(payload.totalCount ?? items.length);
        setPage(next);
      } catch (e: any) {
        if (version === request.current) setLoadError(e.message || 'Could not load dishes.');
      } finally {
        if (version === request.current) {
          setIsLoading(false);
          setIsRefreshing(false);
        }
      }
    },
    [
      searchQuery,
      selectedCategoryIndex,
      filterVegOnly,
      filterRating4Plus,
      filterOffers,
      filterFastDelivery,
      sortBy,
    ],
  );

  useFocusEffect(
    useCallback(() => {
      setIsLoading(true);
      setFoods([]);
      const timer = setTimeout(() => void loadFoods(), 280);
      return () => {
        ++request.current;
        clearTimeout(timer);
      };
    }, [loadFoods]),
  );

  useFocusEffect(
    useCallback(() => {
      if (!isAuthenticated) {
        setDeliverTo(null);
        setRecentOrder(null);
        return;
      }
      apiClient
        .get<any>(ApiEndpoints.common.addresses, { suppressAuthPrompt: true })
        .then((res) => {
          const payload = res?.data?.data ?? res?.data ?? res;
          const items = Array.isArray(payload) ? payload : [];
          const def = items.find((a: any) => a.isDefault) || items[0];
          setDeliverTo([def?.addressLine1, def?.city].filter(Boolean).join(', ') || null);
        })
        .catch(() => {
          setDeliverTo(null);
        });

      // Fetch user's recent food order for 1-tap reorder card
      apiClient
        .get<any>(ApiEndpoints.food.orders, { suppressAuthPrompt: true })
        .then((res) => {
          const payload = res?.data?.data ?? res?.data ?? res;
          if (Array.isArray(payload) && payload.length > 0) {
            const o = payload[0];
            const itemsText =
              Array.isArray(o.items) && o.items.length > 0
                ? o.items.map((i: any) => `${i.quantity}x ${i.itemName || i.name}`).join(', ')
                : 'Dishes';
            setRecentOrder({
              id: `#${o.orderNumber || `FO-${o.id}`}`,
              rawId: o.id,
              orderNumber: o.orderNumber,
              restaurantId: o.restaurantId,
              restaurantName: o.restaurantName || 'Restaurant',
              itemsText,
              grandTotal: Number(o.grandTotal || o.totalAmount || 0),
              status: String(o.status || 'COMPLETED').toUpperCase(),
              date: o.createdAt ? new Date(o.createdAt).toLocaleDateString() : 'Recent',
            });
          } else {
            setRecentOrder(null);
          }
        })
        .catch(() => {
          setRecentOrder(null);
        });
    }, [isAuthenticated]),
  );

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.background }]}
    >
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <ScrollView
        contentContainerStyle={styles.scrollContent}
        showsVerticalScrollIndicator={false}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => {
              setIsRefreshing(true);
              void loadFoods(1);
            }}
            tintColor={theme.primary}
            colors={[theme.primary]}
          />
        }
      >
        {/* Top Location Bar */}
        <View style={styles.topBar}>
          <TouchableOpacity
            style={[
              styles.locationGroup,
              { backgroundColor: theme.card, borderColor: theme.cardBorder },
              AppShadows.subtle,
            ]}
            onPress={() => navigation.navigate('SavedAddresses')}
            activeOpacity={0.8}
          >
            <View style={styles.locationIconBox}>
              <Ionicons name="location-sharp" size={17} color="#FF5A1F" />
            </View>
            <View style={styles.locationTextColumn}>
              <Text style={styles.deliverToCaption}>
                {language === 'hi' ? 'डिलीवरी पता' : 'DELIVER TO'}
              </Text>
              <View style={styles.cityRow}>
                <Text style={[styles.cityName, { color: theme.textPrimary }]} numberOfLines={1}>
                  {deliverTo ?? (language === 'hi' ? 'डिलीवरी पता चुनें' : 'Select delivery address')}
                </Text>
                <Ionicons name="chevron-down" size={14} color={theme.textTertiary} />
              </View>
            </View>
          </TouchableOpacity>

          <TouchableOpacity
            style={[
              styles.cartIconButton,
              { backgroundColor: theme.card, borderColor: theme.cardBorder },
              AppShadows.subtle,
            ]}
            onPress={() => {
              const rid = useCartStore.getState().restaurantId;
              if (rid) {
                navigation.navigate('RestaurantDetail', { restaurantId: String(rid) });
              } else {
                navigation.navigate('Profile');
              }
            }}
            activeOpacity={0.8}
          >
            <Ionicons name="bag-handle-outline" size={20} color={theme.textPrimary} />
            {cartCount > 0 && (
              <View style={styles.cartBadge}>
                <Text style={styles.cartBadgeText}>{cartCount}</Text>
              </View>
            )}
          </TouchableOpacity>
        </View>

        {/* Search Bar */}
        <View style={styles.searchWrapper}>
          <AppSearchBar
            testID="food-search-input"
            placeholder={
              language === 'hi'
                ? 'रेस्तरां, बिरयानी, पिज़्ज़ा खोजें...'
                : 'Search dishes, restaurants, cuisines...'
            }
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
        </View>

        {/* Quick Filter Chips */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filterChipsRow}
        >
          {/* Rating 4.0+ */}
          <TouchableOpacity
            style={[
              styles.filterChip,
              {
                backgroundColor: filterRating4Plus ? theme.primary : theme.card,
                borderColor: filterRating4Plus ? theme.primary : theme.cardBorder,
              },
              AppShadows.subtle,
            ]}
            onPress={() => setFilterRating4Plus(!filterRating4Plus)}
            activeOpacity={0.8}
          >
            <Ionicons
              name="star"
              size={13}
              color={filterRating4Plus ? '#FFFFFF' : '#F59E0B'}
              style={styles.chipIcon}
            />
            <Text
              style={[
                styles.filterChipText,
                { color: filterRating4Plus ? '#FFFFFF' : theme.textPrimary },
              ]}
            >
              Rating 4.0+
            </Text>
          </TouchableOpacity>

          {/* Fast Delivery */}
          <TouchableOpacity
            style={[
              styles.filterChip,
              {
                backgroundColor: filterFastDelivery ? theme.primary : theme.card,
                borderColor: filterFastDelivery ? theme.primary : theme.cardBorder,
              },
              AppShadows.subtle,
            ]}
            onPress={() => setFilterFastDelivery(!filterFastDelivery)}
            activeOpacity={0.8}
          >
            <Ionicons
              name="flash"
              size={13}
              color={filterFastDelivery ? '#FFFFFF' : '#3B82F6'}
              style={styles.chipIcon}
            />
            <Text
              style={[
                styles.filterChipText,
                { color: filterFastDelivery ? '#FFFFFF' : theme.textPrimary },
              ]}
            >
              Fast (≤25m)
            </Text>
          </TouchableOpacity>

          {/* Pure Veg */}
          <TouchableOpacity
            style={[
              styles.filterChip,
              {
                backgroundColor: filterVegOnly ? theme.primary : theme.card,
                borderColor: filterVegOnly ? theme.primary : theme.cardBorder,
              },
              AppShadows.subtle,
            ]}
            onPress={() => setFilterVegOnly(!filterVegOnly)}
            activeOpacity={0.8}
          >
            <Ionicons
              name="leaf"
              size={13}
              color={filterVegOnly ? '#FFFFFF' : '#10B981'}
              style={styles.chipIcon}
            />
            <Text
              style={[
                styles.filterChipText,
                { color: filterVegOnly ? '#FFFFFF' : theme.textPrimary },
              ]}
            >
              Pure Veg
            </Text>
          </TouchableOpacity>

          {/* Offers */}
          <TouchableOpacity
            style={[
              styles.filterChip,
              {
                backgroundColor: filterOffers ? theme.primary : theme.card,
                borderColor: filterOffers ? theme.primary : theme.cardBorder,
              },
              AppShadows.subtle,
            ]}
            onPress={() => setFilterOffers(!filterOffers)}
            activeOpacity={0.8}
          >
            <Ionicons
              name="pricetag"
              size={13}
              color={filterOffers ? '#FFFFFF' : '#EC4899'}
              style={styles.chipIcon}
            />
            <Text
              style={[
                styles.filterChipText,
                { color: filterOffers ? '#FFFFFF' : theme.textPrimary },
              ]}
            >
              Offers
            </Text>
          </TouchableOpacity>
        </ScrollView>

        {/* Repeat Last Order Card (authenticated users with past orders) */}
        {recentOrder && (
          <View
            style={[
              styles.reorderCard,
              { backgroundColor: theme.card, borderColor: theme.cardBorder },
              AppShadows.subtle,
            ]}
          >
            <View style={styles.reorderLeftCol}>
              <View style={styles.reorderBadgeRow}>
                <View style={styles.reorderIconBadge}>
                  <Ionicons name="repeat" size={11} color="#FFFFFF" />
                </View>
                <Text style={styles.reorderBadgeText}>
                  {language === 'hi' ? 'पिछला ऑर्डर दोहराएं' : 'REPEAT LAST ORDER'}
                </Text>
                <Text style={[styles.reorderDate, { color: theme.textTertiary }]}>
                  · {recentOrder.date}
                </Text>
              </View>
              <Text
                style={[styles.reorderRestaurant, { color: theme.textPrimary }]}
                numberOfLines={1}
              >
                {recentOrder.restaurantName}
              </Text>
              <Text
                style={[styles.reorderItemsText, { color: theme.textSecondary }]}
                numberOfLines={1}
              >
                {recentOrder.itemsText}
              </Text>
              <Text style={styles.reorderTotalText}>₹{recentOrder.grandTotal}</Text>
            </View>

            <TouchableOpacity
              style={styles.reorderActionBtn}
              onPress={() => {
                if (recentOrder.restaurantId) {
                  navigation.navigate('RestaurantDetail', {
                    restaurantId: String(recentOrder.restaurantId),
                  });
                } else {
                  navigation.navigate('Activity', { screen: 'Food Orders' });
                }
              }}
              activeOpacity={0.8}
              accessibilityRole="button"
              accessibilityLabel={`Reorder from ${recentOrder.restaurantName}`}
              testID="food-reorder-btn"
            >
              <Ionicons
                name="repeat-outline"
                size={14}
                color="#FFFFFF"
                style={{ marginRight: 4 }}
              />
              <Text style={styles.reorderActionText}>
                {language === 'hi' ? 'दोहराएं' : 'Reorder'}
              </Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Category Pills */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoryPillsRow}
        >
          {CATEGORIES.map((cat, index) => {
            const isSelected = index === selectedCategoryIndex;
            return (
              <TouchableOpacity
                key={index}
                style={[
                  styles.categoryPill,
                  {
                    backgroundColor: isSelected ? theme.primary : theme.card,
                    borderColor: isSelected ? theme.primary : theme.cardBorder,
                  },
                  AppShadows.subtle,
                ]}
                onPress={() => setSelectedCategoryIndex(index)}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.categoryPillText,
                    { color: isSelected ? '#FFFFFF' : theme.textSecondary },
                  ]}
                >
                  {cat}
                </Text>
              </TouchableOpacity>
            );
          })}
        </ScrollView>

        {/* Section Header */}
        <View style={styles.sectionRow}>
          <Text style={[styles.sectionHeaderTitle, { color: theme.textPrimary }]}>
            POPULAR DISHES ({total})
          </Text>
          <TouchableOpacity
            onPress={() => {
              if (sortBy === 'default') setSortBy('rating');
              else if (sortBy === 'rating') setSortBy('deliveryTime');
              else setSortBy('default');
            }}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={[styles.sortByText, { color: theme.primary }]}>
              Sort:{' '}
              {sortBy === 'rating' ? 'Rating ★' : sortBy === 'deliveryTime' ? 'Time ⏱' : 'Default'}{' '}
              ▼
            </Text>
          </TouchableOpacity>
        </View>

        {/* Loading State */}
        {isLoading && (
          <View style={{ alignItems: 'center', justifyContent: 'center', paddingVertical: 48 }}>
            <ActivityIndicator size="large" color={theme.primary} />
            <Text style={{ marginTop: 12, color: theme.textSecondary, fontSize: 13 }}>
              Finding great dishes near you...
            </Text>
          </View>
        )}

        {/* Error State */}
        {loadError && !isLoading && (
          <View
            style={{
              alignItems: 'center',
              justifyContent: 'center',
              paddingVertical: 40,
              paddingHorizontal: 24,
            }}
          >
            <Ionicons name="alert-circle-outline" size={44} color={theme.error} />
            <Text style={{ marginTop: 12, color: theme.error, textAlign: 'center', fontSize: 13 }}>
              {loadError}
            </Text>
            <TouchableOpacity
              style={[styles.retryBtn, { backgroundColor: theme.primary }]}
              onPress={() => loadFoods(page + 1)}
            >
              <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 12 }}>Retry</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Empty State */}
        {!isLoading && !loadError && foods.length === 0 && (
          <View style={{ alignItems: 'center', justifyContent: 'center', paddingVertical: 48 }}>
            <Ionicons name="fast-food-outline" size={44} color={theme.textTertiary} />
            <Text
              style={{ marginTop: 12, color: theme.textPrimary, fontSize: 15, fontWeight: '700' }}
            >
              No dishes found
            </Text>
            <Text style={{ fontSize: 12, color: theme.textSecondary, marginTop: 4 }}>
              Try adjusting your filters or search query.
            </Text>
          </View>
        )}

        {/* Food Dish Cards */}
        {foods.map((food) => (
          <TouchableOpacity
            key={`${food.restaurantId}-${food.id}`}
            style={[
              styles.restaurantCard,
              { backgroundColor: theme.card, borderColor: theme.cardBorder },
              AppShadows.subtle,
            ]}
            activeOpacity={0.9}
            accessibilityRole="button"
            testID={`food-card-${food.id}`}
            onPress={() =>
              navigation.navigate('RestaurantDetail', {
                restaurantId: food.restaurantId.toString(),
              })
            }
          >
            <View style={styles.imageHeader}>
              <Image
                source={{ uri: resolveDishImage(food.imageUrl || food.restaurantImageUrl) }}
                style={styles.restaurantImage}
                resizeMode="cover"
              />
              <LinearGradient
                colors={['transparent', 'rgba(0, 0, 0, 0.75)']}
                style={StyleSheet.absoluteFill}
              />

              <View style={styles.deliveryTimeBadge}>
                <Ionicons name="time" size={12} color="#FFFFFF" />
                <Text style={styles.deliveryTimeText}>
                  {food.avgDeliveryTimeMinutes || 20} mins
                </Text>
              </View>

              {food.isVeg && (
                <View style={styles.pureVegTag}>
                  <Ionicons name="leaf" size={11} color="#FFFFFF" />
                  <Text style={styles.pureVegTagText}>PURE VEG</Text>
                </View>
              )}

              <View style={styles.offerBanner}>
                <Ionicons name="pricetag" size={11} color="#FFFFFF" />
                <Text style={styles.offerBannerText}>
                  {food.discountPercent && food.discountPercent > 0
                    ? `${food.discountPercent}% OFF`
                    : food.isBestseller
                      ? 'BESTSELLER'
                      : 'ORDER NOW'}
                </Text>
              </View>
            </View>

            <View style={styles.infoSection}>
              <View style={styles.nameRatingRow}>
                <Text
                  style={[styles.restaurantName, { color: theme.textPrimary }]}
                  numberOfLines={1}
                >
                  {food.name}
                </Text>
                <RatingBadge rating={food.restaurantRating} />
              </View>

              <Text style={[styles.cuisinesText, { color: theme.textTertiary }]} numberOfLines={1}>
                {food.restaurantName}
                {food.categoryName ? ` • ${food.categoryName}` : ''}
              </Text>

              <View style={styles.bottomInfoRow}>
                <View style={styles.priceContainer}>
                  <Text style={[styles.priceForTwoText, { color: theme.textPrimary }]}>
                    ₹{Number(food.discountedPrice || food.basePrice || 0).toFixed(0)}
                  </Text>
                  {food.basePrice &&
                  food.discountedPrice &&
                  food.basePrice > food.discountedPrice ? (
                    <Text style={[styles.basePriceStrike, { color: theme.textTertiary }]}>
                      ₹{Number(food.basePrice).toFixed(0)}
                    </Text>
                  ) : null}
                </View>
                <View style={styles.viewMenuLink}>
                  <Text style={[styles.viewMenuText, { color: theme.primary }]}>View Menu</Text>
                  <Ionicons name="arrow-forward" size={12} color={theme.primary} />
                </View>
              </View>
            </View>
          </TouchableOpacity>
        ))}
        {!isLoading && !loadError && page * 40 < total && (
          <TouchableOpacity onPress={() => loadFoods(page + 1)} style={{ padding: 16 }}>
            <Text style={{ color: theme.primary, textAlign: 'center' }}>Load more dishes</Text>
          </TouchableOpacity>
        )}
      </ScrollView>

      {/* Floating Bottom Cart Bar */}
      {cartCount > 0 && (
        <TouchableOpacity
          style={[styles.floatingCartBar, { backgroundColor: theme.primary }, AppShadows.float]}
          onPress={() => {
            const rid = useCartStore.getState().restaurantId;
            if (rid) {
              navigation.navigate('RestaurantDetail', { restaurantId: String(rid) });
            }
          }}
          activeOpacity={0.9}
        >
          <View style={styles.cartBarContent}>
            <View style={styles.cartBarLeft}>
              <View style={styles.cartCountPill}>
                <Text style={styles.cartCountPillText}>{cartCount}</Text>
              </View>
              <Text style={styles.cartBarLabel}>View Food Cart</Text>
            </View>
            <View style={styles.cartBarRight}>
              <Text style={styles.cartBarAction}>Checkout</Text>
              <Ionicons name="arrow-forward" size={14} color="#FFFFFF" />
            </View>
          </View>
        </TouchableOpacity>
      )}
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: AppSpacing.lg,
    paddingTop: AppSpacing.sm,
    paddingBottom: 80,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: AppSpacing.md,
    gap: AppSpacing.sm,
  },
  locationGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    flex: 1,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: AppRadius.lg,
    borderWidth: 1,
  },
  locationIconBox: {
    width: 32,
    height: 32,
    borderRadius: AppRadius.md,
    backgroundColor: '#FF5A1F18',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 8,
  },
  locationTextColumn: {
    flex: 1,
    justifyContent: 'center',
  },
  deliverToCaption: {
    fontSize: 9,
    fontWeight: '800',
    color: '#FF5A1F',
    letterSpacing: 0.8,
  },
  cityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 1,
  },
  cityName: {
    fontSize: 13,
    fontWeight: '700',
    marginRight: 4,
    maxWidth: '85%',
  },
  cartIconButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  cartBadge: {
    position: 'absolute',
    top: -2,
    right: -2,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
  },
  cartBadgeText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
  searchWrapper: {
    marginBottom: AppSpacing.md,
  },
  filterChipsRow: {
    gap: AppSpacing.sm,
    marginBottom: AppSpacing.md,
  },
  filterChip: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: AppRadius.pill,
    borderWidth: 1,
  },
  chipIcon: {
    marginRight: 5,
  },
  filterChipText: {
    fontSize: 12,
    fontWeight: '600',
  },
  categoryPillsRow: {
    gap: AppSpacing.sm,
    marginBottom: AppSpacing.md,
  },
  categoryPill: {
    paddingHorizontal: 14,
    paddingVertical: 6,
    borderRadius: AppRadius.pill,
    borderWidth: 1,
  },
  categoryPillText: {
    fontSize: 12,
    fontWeight: '600',
  },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: AppSpacing.md,
    marginTop: AppSpacing.xs,
  },
  sectionHeaderTitle: {
    fontSize: 13,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  sortByText: {
    fontSize: 12,
    fontWeight: '600',
  },
  retryBtn: {
    marginTop: 12,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: AppRadius.sm,
  },
  restaurantCard: {
    borderRadius: 20,
    borderWidth: 1,
    overflow: 'hidden',
    marginBottom: AppSpacing.md,
  },
  imageHeader: {
    height: 180,
    width: '100%',
    position: 'relative',
  },
  restaurantImage: {
    width: '100%',
    height: '100%',
  },
  deliveryTimeBadge: {
    position: 'absolute',
    bottom: 10,
    left: 10,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.65)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: AppRadius.sm,
    gap: 4,
  },
  deliveryTimeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  pureVegTag: {
    position: 'absolute',
    top: 10,
    left: 10,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#10B981',
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: AppRadius.xs,
    gap: 3,
  },
  pureVegTagText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
  offerBanner: {
    position: 'absolute',
    bottom: 10,
    right: 10,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FF5A1F',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: AppRadius.sm,
    gap: 4,
  },
  offerBannerText: {
    color: '#FFFFFF',
    fontSize: 10,
    fontWeight: '800',
  },
  infoSection: {
    padding: AppSpacing.md,
  },
  nameRatingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  restaurantName: {
    fontSize: 15,
    fontWeight: '700',
    flex: 1,
    marginRight: 8,
  },
  cuisinesText: {
    fontSize: 12,
    marginBottom: 8,
  },
  bottomInfoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  priceContainer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  priceForTwoText: {
    fontSize: 15,
    fontWeight: '800',
  },
  basePriceStrike: {
    fontSize: 12,
    textDecorationLine: 'line-through',
  },
  viewMenuLink: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
  },
  viewMenuText: {
    fontSize: 12,
    fontWeight: '700',
  },
  floatingCartBar: {
    position: 'absolute',
    left: 16,
    right: 16,
    bottom: 16,
    borderRadius: AppRadius.lg,
    paddingVertical: 12,
    paddingHorizontal: 16,
  },
  cartBarContent: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  cartBarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  cartCountPill: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cartCountPillText: {
    color: '#FF5A1F',
    fontSize: 12,
    fontWeight: '800',
  },
  cartBarLabel: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  cartBarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  cartBarAction: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '700',
  },
  reorderCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginHorizontal: 16,
    marginBottom: 14,
    padding: 14,
    borderRadius: AppRadius.md,
    borderWidth: 1,
  },
  reorderLeftCol: {
    flex: 1,
    marginRight: 12,
  },
  reorderBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: 4,
  },
  reorderIconBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#FF5A1F',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  reorderBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FF5A1F',
    letterSpacing: 0.5,
  },
  reorderDate: {
    fontSize: 10,
    marginLeft: 4,
  },
  reorderRestaurant: {
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 2,
  },
  reorderItemsText: {
    fontSize: 12,
    marginBottom: 4,
  },
  reorderTotalText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#10B981',
  },
  reorderActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#FF5A1F',
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: AppRadius.full,
  },
  reorderActionText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
});
