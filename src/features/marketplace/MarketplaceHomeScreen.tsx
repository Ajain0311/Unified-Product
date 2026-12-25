import { SafeAreaView } from 'react-native-safe-area-context';
import React, { useState, useMemo, useCallback, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  FlatList,
  TouchableOpacity,
  Image,
  StatusBar,
  Alert,
  RefreshControl,
  ActivityIndicator,
  Platform,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useNavigation, useFocusEffect } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../../navigation/types';
import { AppSearchBar } from '../../components/common/AppSearchBar';
import { useMarketplaceStore } from '../../store/marketplaceStore';
import { ListingSummary, MarketplaceCategory } from '../../models/marketplace';
import { apiClient } from '../../services/apiClient';
import { ApiEndpoints } from '../../constants/api';
import { thumbnailImageUrl } from '../../services/documentService';
import { useAppTheme, ThemePalette } from '../../theme/themeStore';
import { useLanguageStore } from '../../store/languageStore';
import { AppRadius, AppSpacing, AppShadows } from '../../theme/spacing';

const QUICK_FILTERS = ['All', 'Featured', 'Under ₹10k', 'Like New'];
const PAGE_SIZE = 24;
const SKELETON_ITEMS = [1, 2, 3, 4, 5, 6];

function getRelativeTime(iso?: string): string {
  if (!iso) return '';
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return '';
  const diffMin = Math.floor((Date.now() - ts) / 60000);
  if (diffMin < 1) return 'Just now';
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay}d`;
  return `${Math.floor(diffDay / 30)}mo`;
}

function getConditionColor(cond: string, fallback: string): string {
  switch (cond?.toUpperCase()) {
    case 'NEW':
      return '#2563EB';
    case 'LIKE_NEW':
      return '#10B981';
    case 'USED':
      return '#D97706';
    default:
      return fallback;
  }
}

function formatConditionText(cond: string): string {
  switch (cond?.toUpperCase()) {
    case 'LIKE_NEW':
      return 'LIKE NEW';
    case 'NEW':
      return 'BRAND NEW';
    case 'USED':
      return 'GENTLY USED';
    default:
      return cond;
  }
}

function getCategoryIcon(name: string): keyof typeof MaterialIcons.glyphMap {
  switch (name) {
    case 'Mobiles':
      return 'phone-iphone';
    case 'Vehicles':
      return 'two-wheeler';
    case 'Electronics':
      return 'laptop-mac';
    case 'Furniture':
      return 'chair';
    case 'Fashion':
      return 'checkroom';
    case 'Books':
      return 'menu-book';
    case 'Sports':
      return 'fitness-center';
    case 'Others':
      return 'category';
    default:
      return 'grid-view';
  }
}

interface ProductCardProps {
  item: ListingSummary;
  theme: ThemePalette;
  onPress: (item: ListingSummary) => void;
  onToggleFavorite: (id: number) => void;
}

const ProductCard: React.FC<ProductCardProps> = React.memo(
  ({ item, theme, onPress, onToggleFavorite }) => {
    const condColor = getConditionColor(item.condition, theme.textSecondary);
    const thumbUri = item.primaryImageUrl ? thumbnailImageUrl(item.primaryImageUrl) : '';
    const timeLabel = getRelativeTime(item.createdAt);

    return (
      <TouchableOpacity
        activeOpacity={0.88}
        style={[
          styles.productCard,
          { backgroundColor: theme.card, borderColor: theme.cardBorder },
          item.isFeatured && { borderColor: '#D97706' },
          AppShadows.subtle,
        ]}
        onPress={() => onPress(item)}
      >
        <View style={styles.imageWrapper}>
          {thumbUri ? (
            <Image
              source={{ uri: thumbUri }}
              style={styles.productImage}
              resizeMode="cover"
              fadeDuration={120}
            />
          ) : (
            <View style={[styles.productImage, { backgroundColor: theme.chipBg }]}>
              <MaterialIcons name="image-not-supported" size={28} color={theme.textTertiary} />
            </View>
          )}

          {item.isFeatured && (
            <View style={styles.featuredRibbon}>
              <Text style={styles.featuredRibbonText}>FEATURED</Text>
            </View>
          )}

          <TouchableOpacity
            style={styles.heartButton}
            onPress={() => onToggleFavorite(item.id)}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <MaterialIcons
              name={item.isFavorite ? 'favorite' : 'favorite-border'}
              size={17}
              color={item.isFavorite ? '#EF4444' : '#FFFFFF'}
            />
          </TouchableOpacity>

          <View style={[styles.conditionBadge, { backgroundColor: `${condColor}20` }]}>
            <Text style={[styles.conditionBadgeText, { color: condColor }]}>
              {formatConditionText(item.condition)}
            </Text>
          </View>

          {item.imageCount && item.imageCount > 1 ? (
            <View style={styles.photoCountBadge}>
              <MaterialIcons name="photo-camera" size={10} color="#FFFFFF" />
              <Text style={styles.photoCountText}>{item.imageCount}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.cardContent}>
          <Text style={[styles.productPrice, { color: theme.primary }]}>
            ₹{Number.isFinite(Number(item.price)) ? Number(item.price).toFixed(0) : '0'}
          </Text>
          <Text numberOfLines={2} style={[styles.productTitle, { color: theme.textPrimary }]}>
            {item.title}
          </Text>

          <View style={styles.locationRow}>
            <MaterialIcons name="location-on" size={12} color={theme.textTertiary} />
            <Text
              numberOfLines={1}
              style={[styles.locationText, { color: theme.textTertiary, flex: 1 }]}
            >
              {item.location || 'Local Area'}
            </Text>
            {timeLabel ? (
              <Text style={[styles.timeText, { color: theme.textTertiary }]}>{timeLabel}</Text>
            ) : null}
          </View>
        </View>
      </TouchableOpacity>
    );
  },
);

ProductCard.displayName = 'ProductCard';

export const MarketplaceHomeScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { theme, isDark } = useAppTheme();
  const { language } = useLanguageStore();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState(0);
  const [selectedFilter, setSelectedFilter] = useState('All');
  const [categories, setCategories] = useState<MarketplaceCategory[]>([{ id: 0, name: 'All' }]);
  const [serverListings, setServerListings] = useState<ListingSummary[]>([]);
  const [isInitialLoading, setIsInitialLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);

  const requestSeqRef = useRef(0);
  const loadingMoreRef = useRef(false);
  const { customListings, favorites, toggleFavorite } = useMarketplaceStore();

  const loadCategories = useCallback((forceRefresh = false) => {
    const config = forceRefresh ? { headers: { 'Cache-Control': 'no-cache' } } : undefined;
    apiClient
      .get<any>(ApiEndpoints.marketplace.categories, config)
      .then((res) => {
        const data = res.data?.data || res.data;
        if (Array.isArray(data) && data.length > 0) {
          setCategories([{ id: 0, name: 'All' }, ...data]);
        }
      })
      .catch(() => {});
  }, []);

  const loadListings = useCallback(
    async (categoryId: number, nextPage = 1, forceRefresh = false) => {
      const seq = nextPage === 1 ? ++requestSeqRef.current : requestSeqRef.current;
      const params: Record<string, number> = { page: nextPage, pageSize: PAGE_SIZE };
      if (categoryId > 0) params.categoryId = categoryId;

      const config = {
        params,
        ...(forceRefresh ? { headers: { 'Cache-Control': 'no-cache' } } : {}),
      };

      try {
        const res = await apiClient.get<any>(ApiEndpoints.marketplace.listings, config);
        if (seq !== requestSeqRef.current) return;
        const data = res.data?.data || res.data;
        const items: ListingSummary[] = Array.isArray(data?.items)
          ? data.items
          : Array.isArray(data)
            ? data
            : [];
        const totalCount = Number(data?.totalCount);

        if (nextPage === 1) {
          setServerListings(items);
          setPage(1);
          setHasMore(
            Number.isFinite(totalCount) ? items.length < totalCount : items.length === PAGE_SIZE,
          );
        } else {
          setServerListings((prev) => {
            const seen = new Set(prev.map((p) => p.id));
            const merged = [...prev, ...items.filter((i) => !seen.has(i.id))];
            setHasMore(
              Number.isFinite(totalCount) ? merged.length < totalCount : items.length === PAGE_SIZE,
            );
            return merged;
          });
          setPage(nextPage);
        }
      } catch {
        // Keep existing cached items visible on transient errors.
      } finally {
        if (seq === requestSeqRef.current) {
          setIsInitialLoading(false);
          setIsRefreshing(false);
        }
        loadingMoreRef.current = false;
        setIsLoadingMore(false);
      }
    },
    [],
  );

  useFocusEffect(
    useCallback(() => {
      loadCategories(false);
      void loadListings(selectedCategoryId, 1, false);
    }, [loadCategories, loadListings, selectedCategoryId]),
  );

  const handleRefresh = useCallback(() => {
    setIsRefreshing(true);
    loadCategories(true);
    void loadListings(selectedCategoryId, 1, true);
  }, [loadCategories, loadListings, selectedCategoryId]);

  const handleLoadMore = useCallback(() => {
    if (loadingMoreRef.current || !hasMore || isInitialLoading || isRefreshing) return;
    loadingMoreRef.current = true;
    setIsLoadingMore(true);
    void loadListings(selectedCategoryId, page + 1, false);
  }, [hasMore, isInitialLoading, isRefreshing, loadListings, selectedCategoryId, page]);

  const allListings = useMemo(() => {
    const serverIds = new Set(serverListings.map((s) => s.id));
    const uniqueCustom = customListings
      .filter((c) => !serverIds.has(c.id))
      .map((c) => ({ ...c, isFavorite: favorites.includes(c.id) }));
    return [...uniqueCustom, ...serverListings];
  }, [customListings, serverListings, favorites]);

  const filteredListings = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allListings.filter((item) => {
      const matchesCategory = selectedCategoryId === 0 || item.categoryId === selectedCategoryId;
      const matchesQuery =
        !q ||
        item.title.toLowerCase().includes(q) ||
        (item.location && item.location.toLowerCase().includes(q));

      let matchesFilter = true;
      if (selectedFilter === 'Featured') {
        matchesFilter = item.isFeatured;
      } else if (selectedFilter === 'Under ₹10k') {
        matchesFilter = item.price <= 10000;
      } else if (selectedFilter === 'Like New') {
        matchesFilter = item.condition === 'LIKE_NEW' || item.condition === 'NEW';
      }

      return matchesCategory && matchesQuery && matchesFilter;
    });
  }, [allListings, searchQuery, selectedCategoryId, selectedFilter]);

  const pendingFavorites = useRef(new Set<number>());
  const handleToggleFavorite = useCallback(
    async (id: number) => {
      if (pendingFavorites.current.has(id)) return;
      pendingFavorites.current.add(id);

      // Optimistic toggle so the heart feels instantaneous.
      let previousState = false;
      setServerListings((items) =>
        items.map((l) => {
          if (l.id === id) {
            previousState = l.isFavorite;
            return { ...l, isFavorite: !l.isFavorite };
          }
          return l;
        }),
      );

      try {
        const result = await apiClient.post(ApiEndpoints.marketplace.toggleFavorite(id));
        if (typeof result.data !== 'boolean') throw new Error('Refresh and try again.');
        if (useMarketplaceStore.getState().isFavorite(id) !== result.data) toggleFavorite(id);
        setServerListings((items) =>
          items.map((l) => (l.id === id ? { ...l, isFavorite: result.data } : l)),
        );
      } catch (error: any) {
        setServerListings((items) =>
          items.map((l) => (l.id === id ? { ...l, isFavorite: previousState } : l)),
        );
        Alert.alert('Could not update favourite', error.message);
      } finally {
        pendingFavorites.current.delete(id);
      }
    },
    [toggleFavorite],
  );

  const handleOpenDetail = useCallback(
    (item: ListingSummary) => {
      navigation.navigate('ListingDetail', {
        listingId: String(item.id),
        preview: {
          title: item.title,
          price: item.price,
          condition: item.condition,
          location: item.location,
          primaryImageUrl: item.primaryImageUrl,
          categoryId: item.categoryId,
          categoryName: item.categoryName,
          imageCount: item.imageCount,
          viewCount: item.viewCount,
          isFavorite: item.isFavorite,
          isFeatured: item.isFeatured,
        },
      });
    },
    [navigation],
  );

  const renderProductCard = useCallback(
    ({ item }: { item: ListingSummary }) => (
      <ProductCard
        item={item}
        theme={theme}
        onPress={handleOpenDetail}
        onToggleFavorite={handleToggleFavorite}
      />
    ),
    [theme, handleOpenDetail, handleToggleFavorite],
  );

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[styles.safeArea, { backgroundColor: theme.background }]}
    >
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {/* Header */}
      <View
        style={[
          styles.header,
          { backgroundColor: theme.surface, borderBottomColor: theme.cardBorder },
        ]}
      >
        <View>
          <View style={styles.tagRow}>
            <View style={[styles.bazaarBadge, { backgroundColor: '#D9770620' }]}>
              <Text style={[styles.bazaarBadgeText, { color: '#D97706' }]}>CITY BAZAAR</Text>
            </View>
            <MaterialIcons name="verified-user" size={13} color="#10B981" />
            <Text style={[styles.verifiedText, { color: '#10B981' }]}>Verified Local Sellers</Text>
          </View>
          <Text style={[styles.titleText, { color: theme.textPrimary }]}>
            {language === 'hi' ? 'कम्युनिटी मार्केटप्लेस' : 'Community Marketplace'}
          </Text>
        </View>

        <TouchableOpacity
          style={[
            styles.shieldButton,
            { backgroundColor: theme.chipBg, borderColor: theme.cardBorder },
          ]}
          onPress={() =>
            Alert.alert(
              'Safety & Trust',
              'Safety tip: Always meet sellers in well-lit public spots!',
            )
          }
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <MaterialIcons name="security" size={19} color={theme.textSecondary} />
        </TouchableOpacity>
      </View>

      {/* Search Bar */}
      <View style={styles.searchContainer}>
        <AppSearchBar
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder={
            language === 'hi'
              ? 'इलेक्ट्रॉनिक्स, बाइक, फर्नीचर खोजें...'
              : 'Search pre-loved electronics, bikes, furniture...'
          }
          onClear={() => setSearchQuery('')}
        />
      </View>

      {/* Category Horizontal Carousel */}
      <View style={styles.categoriesSection}>
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.categoriesList}
          data={categories}
          keyExtractor={(c) => String(c.id)}
          renderItem={({ item }) => {
            const isSelected = item.id === selectedCategoryId;
            return (
              <TouchableOpacity
                style={[
                  styles.categoryPill,
                  {
                    backgroundColor: isSelected ? theme.primary : theme.card,
                    borderColor: isSelected ? theme.primary : theme.cardBorder,
                  },
                  AppShadows.subtle,
                ]}
                onPress={() => setSelectedCategoryId(item.id)}
                activeOpacity={0.8}
              >
                <MaterialIcons
                  name={getCategoryIcon(item.name)}
                  size={15}
                  color={isSelected ? '#FFFFFF' : theme.textSecondary}
                />
                <Text
                  style={[
                    styles.categoryText,
                    {
                      color: isSelected ? '#FFFFFF' : theme.textPrimary,
                      fontWeight: isSelected ? '700' : '500',
                    },
                  ]}
                >
                  {item.name}
                </Text>
              </TouchableOpacity>
            );
          }}
        />
      </View>

      {/* Quick Filter Chips */}
      <View style={styles.filtersSection}>
        <FlatList
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.filtersList}
          data={QUICK_FILTERS}
          keyExtractor={(f) => f}
          renderItem={({ item }) => {
            const isSelected = selectedFilter === item;
            return (
              <TouchableOpacity
                style={[
                  styles.filterChip,
                  {
                    backgroundColor: isSelected ? theme.primary : theme.card,
                    borderColor: isSelected ? theme.primary : theme.cardBorder,
                  },
                  AppShadows.subtle,
                ]}
                onPress={() => setSelectedFilter(item)}
                activeOpacity={0.8}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    {
                      color: isSelected ? '#FFFFFF' : theme.textSecondary,
                      fontWeight: isSelected ? '700' : '500',
                    },
                  ]}
                >
                  {item}
                </Text>
              </TouchableOpacity>
            );
          }}
        />
      </View>

      {/* Product Grid */}
      {isInitialLoading && allListings.length === 0 ? (
        <View style={styles.skeletonGrid}>
          {SKELETON_ITEMS.map((k) => (
            <View
              key={k}
              style={[
                styles.productCard,
                { backgroundColor: theme.card, borderColor: theme.cardBorder },
              ]}
            >
              <View style={[styles.imageWrapper, { backgroundColor: theme.chipBg }]} />
              <View style={styles.cardContent}>
                <View style={[styles.skeletonLine, { width: '42%', backgroundColor: theme.chipBg }]} />
                <View style={[styles.skeletonLine, { width: '88%', backgroundColor: theme.chipBg }]} />
                <View style={[styles.skeletonLine, { width: '60%', backgroundColor: theme.chipBg }]} />
              </View>
            </View>
          ))}
        </View>
      ) : (
        <FlatList
          data={filteredListings}
          keyExtractor={(item) => String(item.id)}
          numColumns={2}
          columnWrapperStyle={styles.gridRow}
          contentContainerStyle={styles.gridContent}
          renderItem={renderProductCard}
          showsVerticalScrollIndicator={false}
          initialNumToRender={6}
          maxToRenderPerBatch={6}
          windowSize={5}
          removeClippedSubviews={Platform.OS === 'android'}
          onEndReached={handleLoadMore}
          onEndReachedThreshold={0.4}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={handleRefresh}
              tintColor={theme.primary}
              colors={[theme.primary]}
            />
          }
          ListFooterComponent={
            isLoadingMore ? (
              <View style={styles.footerLoader}>
                <ActivityIndicator size="small" color={theme.primary} />
              </View>
            ) : null
          }
          ListEmptyComponent={
            <View style={styles.emptyContainer}>
              <View style={[styles.emptyIconCircle, { backgroundColor: theme.chipBg }]}>
                <MaterialIcons name="search-off" size={44} color={theme.textTertiary} />
              </View>
              <Text style={[styles.emptyTitle, { color: theme.textPrimary }]}>No items found</Text>
              <Text style={[styles.emptySubtitle, { color: theme.textSecondary }]}>
                Try changing keywords or clearing the category filter.
              </Text>
              <TouchableOpacity
                style={[styles.resetButton, { backgroundColor: theme.primary }]}
                onPress={() => {
                  setSearchQuery('');
                  setSelectedCategoryId(0);
                  setSelectedFilter('All');
                }}
              >
                <Text style={styles.resetButtonText}>Reset All Filters</Text>
              </TouchableOpacity>
            </View>
          }
        />
      )}

      {/* Sell Item FAB */}
      <TouchableOpacity
        activeOpacity={0.88}
        style={[styles.fab, { backgroundColor: theme.primary }, AppShadows.float]}
        onPress={() => navigation.navigate('AddListing')}
      >
        <MaterialIcons name="camera-alt" size={19} color="#FFFFFF" />
        <Text style={styles.fabText}>Post Ad</Text>
      </TouchableOpacity>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safeArea: { flex: 1 },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: AppSpacing.lg,
    paddingVertical: AppSpacing.md,
    borderBottomWidth: 1,
  },
  tagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginBottom: 2,
  },
  bazaarBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: AppRadius.xs,
  },
  bazaarBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  verifiedText: {
    fontSize: 11,
    fontWeight: '600',
  },
  titleText: {
    fontSize: 18,
    fontWeight: '700',
    letterSpacing: -0.3,
  },
  shieldButton: {
    width: 36,
    height: 36,
    borderRadius: 18,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  searchContainer: {
    paddingHorizontal: AppSpacing.lg,
    paddingTop: AppSpacing.sm,
    paddingBottom: AppSpacing.xs,
  },
  categoriesSection: {
    marginBottom: AppSpacing.sm,
  },
  categoriesList: {
    paddingHorizontal: AppSpacing.lg,
    gap: AppSpacing.sm,
  },
  categoryPill: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: AppRadius.pill,
    borderWidth: 1,
    gap: 5,
  },
  categoryText: {
    fontSize: 12,
  },
  filtersSection: {
    marginBottom: AppSpacing.sm,
  },
  filtersList: {
    paddingHorizontal: AppSpacing.lg,
    gap: AppSpacing.xs,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: AppRadius.pill,
    borderWidth: 1,
  },
  filterChipText: {
    fontSize: 11,
  },
  gridRow: {
    justifyContent: 'space-between',
    paddingHorizontal: AppSpacing.lg,
  },
  gridContent: {
    paddingBottom: 90,
    paddingTop: AppSpacing.xs,
  },
  productCard: {
    width: '48.5%',
    borderRadius: AppRadius.lg,
    borderWidth: 1,
    marginBottom: AppSpacing.md,
    overflow: 'hidden',
  },
  imageWrapper: {
    width: '100%',
    height: 140,
    position: 'relative',
  },
  productImage: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  featuredRibbon: {
    position: 'absolute',
    top: 8,
    left: 8,
    backgroundColor: '#D97706',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: AppRadius.xs,
  },
  featuredRibbonText: {
    color: '#FFFFFF',
    fontSize: 8,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  heartButton: {
    position: 'absolute',
    top: 8,
    right: 8,
    backgroundColor: 'rgba(0,0,0,0.5)',
    width: 28,
    height: 28,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  conditionBadge: {
    position: 'absolute',
    bottom: 8,
    left: 8,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: AppRadius.xs,
  },
  conditionBadgeText: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.3,
  },
  cardContent: {
    padding: AppSpacing.sm,
  },
  productPrice: {
    fontSize: 15,
    fontWeight: '800',
    marginBottom: 2,
  },
  productTitle: {
    fontSize: 12,
    fontWeight: '600',
    lineHeight: 16,
    minHeight: 32,
    marginBottom: 6,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  locationText: {
    fontSize: 11,
  },
  timeText: {
    fontSize: 10,
    fontWeight: '600',
  },
  photoCountBadge: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: AppRadius.xs,
    backgroundColor: 'rgba(0,0,0,0.62)',
  },
  photoCountText: {
    color: '#FFFFFF',
    fontSize: 9,
    fontWeight: '800',
  },
  skeletonGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'space-between',
    paddingHorizontal: AppSpacing.lg,
    paddingTop: AppSpacing.xs,
  },
  skeletonLine: {
    height: 11,
    borderRadius: 5,
    marginBottom: 8,
  },
  footerLoader: {
    paddingVertical: 16,
    alignItems: 'center',
  },
  emptyContainer: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 56,
    paddingHorizontal: 24,
  },
  emptyIconCircle: {
    width: 72,
    height: 72,
    borderRadius: 36,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    marginBottom: 4,
  },
  emptySubtitle: {
    fontSize: 13,
    textAlign: 'center',
    marginBottom: 16,
  },
  resetButton: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: AppRadius.pill,
  },
  resetButtonText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
  fab: {
    position: 'absolute',
    bottom: 20,
    right: 20,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 18,
    borderRadius: AppRadius.pill,
    gap: 6,
  },
  fabText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontWeight: '800',
  },
});
