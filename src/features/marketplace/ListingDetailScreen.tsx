import { SafeAreaView } from 'react-native-safe-area-context';
import React, { useState, useEffect, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  StatusBar,
  Modal,
  TextInput,
  Alert,
  ActivityIndicator,
  Linking,
  Share,
} from 'react-native';
import { MaterialIcons, Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../../navigation/types';
import { ListingDetail } from '../../models/marketplace';
import { useMarketplaceStore } from '../../store/marketplaceStore';

import { typography } from '../../theme/typography';
import { spacing } from '../../theme/spacing';
import { apiClient } from '../../services/apiClient';
import { ApiEndpoints } from '../../constants/api';

import { FormKeyboardAvoid } from '../../components/common/FormKeyboardAvoid';
import {
  ListingImageCarousel,
  FullscreenImageViewerModal,
} from '../../components/marketplace/ListingImageGallery';
import { useAuthStore } from '../../store/authStore';
import { useAuthModalStore } from '../../store/authModalStore';
import { useAppTheme, ThemePalette } from '../../theme/themeStore';
import { isAuthenticationError } from '../../utils/authErrors';
import { absoluteImageUrl, thumbnailImageUrl } from '../../services/documentService';

function sanitizeDialNumber(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Keep leading + for country code; strip other non-digits
  const sanitized = trimmed.replace(/[^\d+]/g, '');
  const digits = sanitized.replace(/\D/g, '');
  if (digits.length < 6) return null;
  return sanitized.startsWith('+') ? `+${digits}` : digits;
}

async function openPhoneDialer(rawPhone: string): Promise<void> {
  const sanitized = sanitizeDialNumber(rawPhone);
  if (!sanitized) {
    Alert.alert('Invalid Phone Number', 'Seller phone number format is invalid.');
    return;
  }
  const telUrl = `tel:${sanitized}`;
  try {
    // Do not gate on canOpenURL — Android often returns false for tel: even when dialer works.
    await Linking.openURL(telUrl);
  } catch {
    Alert.alert('Call Error', `Could not open phone dialer. Number: ${rawPhone}`);
  }
}

function sanitizeWhatsAppNumber(raw: string): string | null {
  const digits = raw.replace(/\D/g, '');
  if (digits.length < 10) return null;
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

async function openWhatsAppChat(rawPhone: string, listingTitle?: string): Promise<void> {
  const sanitized = sanitizeWhatsAppNumber(rawPhone);
  if (!sanitized) {
    Alert.alert('Invalid WhatsApp Number', 'Seller phone number format is invalid.');
    return;
  }
  const defaultMsg = listingTitle
    ? `Namaste! I am interested in your listing "${listingTitle}" on RJ09 Sewa. Is it still available?`
    : `Namaste! I am interested in your listing on RJ09 Sewa. Is it still available?`;
  const url = `https://wa.me/${sanitized}?text=${encodeURIComponent(defaultMsg)}`;
  try {
    await Linking.openURL(url);
  } catch {
    Alert.alert('WhatsApp Error', 'Could not open WhatsApp on this device.');
  }
}

export const ListingDetailScreen: React.FC = () => {
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'ListingDetail'>>();
  const listingId = route.params?.listingId;
  const preview = route.params?.preview;
  const { theme, isDark } = useAppTheme();
  const styles = React.useMemo(() => createStyles(theme, isDark), [theme, isDark]);

  const { toggleFavorite } = useMarketplaceStore();
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);
  const [viewerVisible, setViewerVisible] = useState(false);
  const [showOfferModal, setShowOfferModal] = useState(false);
  const [showContactModal, setShowContactModal] = useState(false);
  const [showReportModal, setShowReportModal] = useState(false);
  const [reportReason, setReportReason] = useState('SPAM');
  const [reportDetails, setReportDetails] = useState('');
  const [isSubmittingReport, setIsSubmittingReport] = useState(false);
  const [offerPrice, setOfferPrice] = useState(() =>
    preview && Number.isFinite(Number(preview.price)) && Number(preview.price) > 0
      ? String(Math.round(Number(preview.price)))
      : '',
  );
  const [isSubmittingOffer, setIsSubmittingOffer] = useState(false);
  const [isRemoving, setIsRemoving] = useState(false);
  const [isMarkingSold, setIsMarkingSold] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editPrice, setEditPrice] = useState('');
  const [editLocation, setEditLocation] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editCondition, setEditCondition] = useState('USED');
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const currentUser = useAuthStore((s) => s.user);
  const currentUserId = currentUser?.id;
  const isAdmin = (currentUser?.roles || []).some((r) => String(r).toUpperCase() === 'ADMIN');

  const idNum = listingId != null && listingId !== '' ? parseInt(String(listingId), 10) : NaN;
  const savingFavorite = React.useRef(false);

  const previewCoverAbs = preview?.primaryImageUrl
    ? absoluteImageUrl(preview.primaryImageUrl)
    : '';
  const previewCoverThumb = preview?.primaryImageUrl
    ? thumbnailImageUrl(preview.primaryImageUrl)
    : null;

  const [detail, setDetail] = useState<ListingDetail | null>(() => {
    if (!preview) return null;
    return {
      id: Number.isFinite(idNum) ? idNum : 0,
      title: preview.title,
      description: null,
      price: Number(preview.price) || 0,
      condition: preview.condition ?? '',
      location: preview.location ?? null,
      images: previewCoverAbs ? [previewCoverAbs] : [],
      isFeatured: Boolean(preview.isFeatured),
      viewCount: Number(preview.viewCount) || 0,
      createdAt: '',
      categoryId: Number(preview.categoryId) || 0,
      categoryName: preview.categoryName ?? '',
      sellerId: -1,
      sellerName: '',
      sellerPhone: null,
      sellerJoinedAt: null,
      isFavorite: Boolean(preview.isFavorite),
    };
  });
  const [isLoading, setIsLoading] = useState(!preview);
  const [isHydratingDetail, setIsHydratingDetail] = useState(Boolean(preview));
  const [error, setError] = useState<string | null>(null);

  const fetchListing = useCallback(async (showSpinner = false) => {
    if (!listingId) {
      setError('Listing id is missing');
      setIsLoading(false);
      setIsHydratingDetail(false);
      return;
    }
    if (showSpinner) {
      setIsLoading(true);
      setError(null);
    }
    try {
      const res = await apiClient.get<any>(ApiEndpoints.marketplace.listingDetail(listingId));
      const data = res.data?.data || res.data;
      if (data && data.title) {
        const resolvedId = Number(data.id);
        const imagesRaw = Array.isArray(data.images) ? data.images : [];
        const images = imagesRaw
          .map((im: any) => (typeof im === 'string' ? im : im?.imageUrl))
          .filter((u: any) => typeof u === 'string' && u.trim().length > 0)
          .map((u: string) => absoluteImageUrl(u));
        if (images.length === 0 && data.primaryImageUrl) {
          images.push(absoluteImageUrl(String(data.primaryImageUrl)));
        }
        setDetail({
          id: Number.isFinite(resolvedId) ? resolvedId : idNum,
          title: data.title,
          description: data.description ?? null,
          price: Number(data.price),
          condition: data.condition ?? '',
          location: data.location ?? null,
          status: data.status ?? undefined,
          images,
          isFeatured: Boolean(data.isFeatured),
          viewCount: Number(data.viewCount) || 0,
          createdAt: data.createdAt ?? '',
          categoryId: Number(data.categoryId) || 0,
          categoryName: data.categoryName ?? '',
          sellerId: Number(data.sellerId),
          sellerName: data.sellerName ?? '',
          sellerPhone: data.sellerPhone ?? null,
          sellerJoinedAt: data.sellerJoinedAt ?? null,
          isFavorite: Boolean(data.isFavorite),
        });
        const listed = Number(data.price);
        if (Number.isFinite(listed) && listed > 0) {
          setOfferPrice(String(Math.round(listed)));
        } else {
          setOfferPrice('');
        }
      } else {
        setError('Listing details not found');
      }
    } catch (err: any) {
      // Fallback: check if the item is in customListings (local / offline)
      const localItem = useMarketplaceStore
        .getState()
        .customListings.find((c) => String(c.id) === String(listingId) || c.id === idNum);
      if (localItem) {
        const localImg = localItem.primaryImageUrl
          ? [absoluteImageUrl(localItem.primaryImageUrl)]
          : [];
        setDetail({
          id: localItem.id,
          title: localItem.title,
          description: null,
          price: Number(localItem.price),
          condition: localItem.condition ?? '',
          location: localItem.location ?? null,
          images: localImg,
          isFeatured: Boolean(localItem.isFeatured),
          viewCount: localItem.viewCount || 1,
          createdAt: localItem.createdAt || new Date().toISOString(),
          categoryId: localItem.categoryId || 0,
          categoryName: localItem.categoryName || '',
          sellerId: 0,
          sellerName: 'Local Seller',
          sellerPhone: null,
          sellerJoinedAt: null,
          isFavorite: useMarketplaceStore.getState().favorites.includes(localItem.id),
        });
        setError(null);
      } else {
        setError(err.message || 'Failed to load listing');
      }
    } finally {
      setIsLoading(false);
      setIsHydratingDetail(false);
    }
  }, [listingId, idNum]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void fetchListing(false);
    }, 0);
    return () => clearTimeout(timer);
  }, [fetchListing]);

  const isFav = detail?.isFavorite;
  const saveFavorite = async () => {
    if (!detail || savingFavorite.current) return;
    savingFavorite.current = true;
    try {
      const result = await apiClient.post(ApiEndpoints.marketplace.toggleFavorite(detail.id));
      if (typeof result.data !== 'boolean') throw new Error('Refresh and try again.');
      if (useMarketplaceStore.getState().isFavorite(detail.id) !== result.data)
        toggleFavorite(detail.id);
      setDetail({ ...detail, isFavorite: result.data });
    } catch (e: any) {
      Alert.alert('Could not update favourite', e.message);
    } finally {
      savingFavorite.current = false;
    }
  };

  const isOwner =
    detail != null && currentUserId != null && Number(currentUserId) === Number(detail.sellerId);
  const canRemoveListing = isOwner || isAdmin;
  const canContactSeller = detail != null && !isOwner;

  const submitOffer = async (price: number) => {
    if (!detail) return;
    setIsSubmittingOffer(true);
    try {
      await apiClient.post(ApiEndpoints.marketplace.makeOffer(detail.id), {
        offeredPrice: price,
      });
      setShowOfferModal(false);
      Alert.alert(
        'Offer Sent',
        `Offer of ₹${price} sent to ${detail.sellerName || 'seller'}. Track it in Activity → Marketplace.`,
      );
    } catch (err: any) {
      if (isAuthenticationError(err)) {
        useAuthModalStore.getState().openAuthModal({
          title: 'Sign in to make an offer',
          subtitle: 'Verify your phone number to send this offer.',
          onSuccess: () => {
            void submitOffer(price);
          },
        });
        return;
      }
      Alert.alert('Error', err.message || 'Could not send offer');
    } finally {
      setIsSubmittingOffer(false);
    }
  };

  const handleSendOffer = async () => {
    if (!detail || isOwner) return;
    const price = Number(offerPrice);
    if (!Number.isFinite(price) || price <= 0) {
      Alert.alert('Invalid Offer', 'Enter a valid offer amount greater than zero.');
      return;
    }

    if (!useAuthStore.getState().isAuthenticated) {
      useAuthModalStore.getState().openAuthModal({
        title: 'Sign in to make an offer',
        subtitle: 'Verify your phone number to send this offer.',
        onSuccess: () => {
          void submitOffer(price);
        },
      });
      return;
    }

    await submitOffer(price);
  };

  const handleShareListing = async () => {
    if (!detail) return;
    const priceText = Number.isFinite(detail.price) ? `₹${detail.price.toFixed(0)}` : '';
    const locText = detail.location ? ` (${detail.location})` : '';
    try {
      await Share.share({
        title: detail.title,
        message: `${detail.title}${priceText ? ` — ${priceText}` : ''}${locText}\nCheck it out on RJ09 Sewa Bazaar!\nhttps://rj09sewasuperapp.in`,
      });
    } catch {
      // User dismissed share sheet.
    }
  };

  const openEditModal = () => {
    if (!detail || !canRemoveListing) return;
    setEditTitle(detail.title);
    setEditPrice(Number.isFinite(detail.price) ? String(Math.round(detail.price)) : '');
    setEditLocation(detail.location ?? '');
    setEditDescription(detail.description ?? '');
    setEditCondition(detail.condition || 'USED');
    setShowEditModal(true);
  };

  const handleSaveEdit = async () => {
    if (!detail || !canRemoveListing || isSavingEdit) return;
    const trimmedTitle = editTitle.trim();
    const numericPrice = Number(editPrice);
    if (!trimmedTitle) {
      Alert.alert('Title Required', 'Please enter a title for your listing.');
      return;
    }
    if (!Number.isFinite(numericPrice) || numericPrice <= 0) {
      Alert.alert('Valid Price Required', 'Enter a valid price greater than zero.');
      return;
    }
    setIsSavingEdit(true);
    try {
      await apiClient.post(ApiEndpoints.marketplace.manageListings, {
        action: 'EDIT',
        id: detail.id,
        title: trimmedTitle,
        price: numericPrice,
        location: editLocation.trim() || detail.location || undefined,
        description: editDescription.trim(),
        condition: editCondition,
      });
      setDetail({
        ...detail,
        title: trimmedTitle,
        price: numericPrice,
        location: editLocation.trim() || detail.location,
        description: editDescription.trim(),
        condition: editCondition,
      });
      setShowEditModal(false);
      Alert.alert('Saved', 'Your listing has been updated.');
    } catch (err: any) {
      Alert.alert('Update Failed', err?.message || 'Could not update listing.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleMarkSold = () => {
    if (!detail || !canRemoveListing || isMarkingSold) return;
    Alert.alert('Mark as Sold?', 'This will mark the item as SOLD in Bazaar.', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Mark Sold',
        onPress: async () => {
          setIsMarkingSold(true);
          try {
            await apiClient.post(ApiEndpoints.marketplace.manageListings, {
              action: 'STATUS',
              id: detail.id,
              status: 'SOLD',
            });
            setDetail({ ...detail, status: 'SOLD' });
            Alert.alert('Updated', 'Listing marked as SOLD.');
          } catch (err: any) {
            Alert.alert('Could not mark sold', err?.message || 'Please check offers and retry.');
          } finally {
            setIsMarkingSold(false);
          }
        },
      },
    ]);
  };

  const handleRemoveListing = () => {
    if (!detail || !canRemoveListing) return;
    Alert.alert('Remove Listing', 'Remove this listing from the bazaar?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          setIsRemoving(true);
          try {
            await apiClient.post(ApiEndpoints.marketplace.manageListings, {
              action: 'DELETE',
              id: detail.id,
            });
            Alert.alert('Removed', 'Listing has been removed.');
            navigation.goBack();
          } catch (err: any) {
            Alert.alert('Error', err.message || 'Could not remove listing');
          } finally {
            setIsRemoving(false);
          }
        },
      },
    ]);
  };

  const handleOpenChat = () => {
    if (!detail || isOwner) return;
    navigation.navigate('MarketplaceChat', {
      listingId: detail.id,
      sellerId: detail.sellerId,
      sellerName: detail.sellerName || '',
      listingTitle: detail.title,
      listingPrice: detail.price,
      listingImageUrl: detail.images[0],
    });
  };

  const handleCallSeller = async () => {
    if (!detail || isOwner) return;
    const rawPhone = detail.sellerPhone?.trim();
    if (!rawPhone) {
      Alert.alert(
        'Phone Number Unavailable',
        'Seller has not shared a phone number. Use in-app chat instead.',
      );
      return;
    }
    await openPhoneDialer(rawPhone);
  };

  const handleWhatsAppSeller = async () => {
    if (!detail || isOwner) return;
    const rawPhone = detail.sellerPhone?.trim();
    if (!rawPhone) {
      Alert.alert(
        'WhatsApp Unavailable',
        'Seller has not shared a mobile number for WhatsApp. Use in-app chat instead.',
      );
      return;
    }
    await openWhatsAppChat(rawPhone, detail.title);
  };

  const handleReportListing = async () => {
    if (!reportReason) return;
    setIsSubmittingReport(true);
    try {
      await apiClient.post(`/marketplace/listings/${listingId}/report`, {
        reason: reportReason,
        details: reportDetails,
      });
      setShowReportModal(false);
      setReportDetails('');
      Alert.alert('Report Submitted', 'Thank you. Our moderation team has been notified.');
    } catch (err: any) {
      Alert.alert('Error', err.message || 'Could not submit report');
    } finally {
      setIsSubmittingReport(false);
    }
  };

  if (isLoading) {
    return (
      <SafeAreaView
        style={[styles.safeArea, styles.centerBox, { backgroundColor: theme.background }]}
      >
        <ActivityIndicator size="large" color={theme.primary} />
        <Text style={[styles.loadingText, { color: theme.textSecondary }]}>
          Loading listing details...
        </Text>
      </SafeAreaView>
    );
  }

  if (error || !detail) {
    return (
      <SafeAreaView
        style={[styles.safeArea, styles.centerBox, { backgroundColor: theme.background }]}
      >
        <MaterialIcons name="error-outline" size={48} color={theme.error} />
        <Text style={[styles.errorTitle, { color: theme.textPrimary }]}>Listing Unavailable</Text>
        <Text style={[styles.errorSubtitle, { color: theme.textSecondary }]}>
          {error || 'Listing could not be loaded'}
        </Text>
        <TouchableOpacity
          style={[styles.retryBtn, { backgroundColor: theme.primary }]}
          onPress={() => void fetchListing(true)}
        >
          <Text style={styles.retryBtnText}>Retry</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.goBackBtn} onPress={() => navigation.goBack()}>
          <Text style={[styles.goBackText, { color: theme.textSecondary }]}>Go Back</Text>
        </TouchableOpacity>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={[styles.safeArea, { backgroundColor: theme.background }]}>
      <StatusBar
        barStyle={isDark ? 'light-content' : 'dark-content'}
        backgroundColor="transparent"
        translucent
      />

      <ScrollView
        contentContainerStyle={[styles.scrollContent, { backgroundColor: theme.background }]}
        showsVerticalScrollIndicator={false}
      >
        {/* Photo Carousel (OLX-style swipe + thumbnails + tap to zoom) */}
        <View style={styles.carouselWrapper}>
          <ListingImageCarousel
            images={detail.images}
            fallbackThumb={previewCoverThumb}
            height={320}
            activeIndex={activePhotoIndex}
            onIndexChange={setActivePhotoIndex}
            onImagePress={(idx) => {
              setActivePhotoIndex(idx);
              setViewerVisible(true);
            }}
            theme={theme}
          />

          {/* Floating Top Nav Buttons */}
          <View style={styles.floatingTopBar}>
            <TouchableOpacity style={styles.roundIconButton} onPress={() => navigation.goBack()}>
              <MaterialIcons name="arrow-back" size={20} color="#FFFFFF" />
            </TouchableOpacity>

            <View style={styles.topRightActions}>
              <TouchableOpacity
                style={styles.roundIconButton}
                onPress={handleShareListing}
                accessibilityLabel="Share listing"
              >
                <MaterialIcons name="share" size={19} color="#FFFFFF" />
              </TouchableOpacity>

              {canRemoveListing ? (
                <TouchableOpacity
                  style={styles.roundIconButton}
                  onPress={handleRemoveListing}
                  disabled={isRemoving}
                  accessibilityLabel="Remove listing"
                >
                  {isRemoving ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <MaterialIcons name="delete-outline" size={20} color="#FFFFFF" />
                  )}
                </TouchableOpacity>
              ) : null}

              {!isOwner ? (
                <TouchableOpacity
                  style={styles.roundIconButton}
                  onPress={() => setShowReportModal(true)}
                >
                  <MaterialIcons name="flag" size={20} color="#FFFFFF" />
                </TouchableOpacity>
              ) : null}

              <TouchableOpacity style={styles.roundIconButton} onPress={saveFavorite}>
                <MaterialIcons
                  name={isFav ? 'favorite' : 'favorite-border'}
                  size={20}
                  color={isFav ? theme.error : '#FFFFFF'}
                />
              </TouchableOpacity>
            </View>
          </View>
        </View>

        {/* Details Content */}
        <View style={styles.contentBody}>
          {/* Price & Views */}
          <View style={styles.priceRow}>
            <Text style={styles.priceText}>
              ₹{Number.isFinite(detail.price) ? detail.price.toFixed(0) : '—'}
            </Text>
            <View style={styles.negotiableBadge}>
              <Text style={styles.negotiableText}>
                {detail.status?.toUpperCase() === 'SOLD' ? 'SOLD' : 'Negotiable'}
              </Text>
            </View>
            <View style={styles.viewsWrapper}>
              <MaterialIcons name="visibility" size={14} color={theme.textTertiary} />
              <Text style={styles.viewsText}>{detail.viewCount} views</Text>
            </View>
          </View>

          {/* Title */}
          <Text style={[styles.titleText, { color: theme.textPrimary }]}>{detail.title}</Text>

          {/* Meta Tags Row */}
          <View style={styles.metaTagsRow}>
            {detail.categoryName ? (
              <View style={[styles.categoryBadge, { backgroundColor: theme.chipBg }]}>
                <Text style={[styles.categoryBadgeText, { color: theme.textPrimary }]}>
                  {detail.categoryName}
                </Text>
              </View>
            ) : null}
            {detail.condition ? (
              <View style={styles.conditionBadge}>
                <Text style={styles.conditionBadgeText}>{detail.condition}</Text>
              </View>
            ) : null}
            {detail.location ? (
              <View style={styles.locationWrapper}>
                <MaterialIcons name="location-on" size={14} color={theme.textTertiary} />
                <Text style={[styles.locationText, { color: theme.textSecondary }]}>
                  {detail.location}
                </Text>
              </View>
            ) : null}
          </View>

          <View style={[styles.divider, { backgroundColor: theme.cardBorder }]} />

          {/* Description */}
          <Text style={[styles.sectionHeader, { color: theme.textPrimary }]}>Description</Text>
          <View
            style={[
              styles.descriptionBox,
              { backgroundColor: theme.card, borderColor: theme.cardBorder },
            ]}
          >
            {isHydratingDetail && !detail.description ? (
              <View style={styles.hydratingRow}>
                <ActivityIndicator size="small" color={theme.primary} />
                <Text style={[styles.descriptionText, { color: theme.textTertiary }]}>
                  Loading description & more photos...
                </Text>
              </View>
            ) : (
              <Text style={[styles.descriptionText, { color: theme.textSecondary }]}>
                {detail.description?.trim() ? detail.description : 'No description'}
              </Text>
            )}
          </View>

          <View style={[styles.divider, { backgroundColor: theme.cardBorder }]} />

          {/* Seller Profile */}
          <Text style={[styles.sectionHeader, { color: theme.textPrimary }]}>Seller Profile</Text>
          <View
            style={[
              styles.sellerCard,
              { backgroundColor: theme.card, borderColor: theme.cardBorder },
            ]}
          >
            <View style={styles.sellerRow}>
              <View style={[styles.sellerAvatar, { backgroundColor: theme.chipBg }]}>
                <MaterialIcons name="person" size={28} color={theme.textSecondary} />
              </View>
              <View style={styles.sellerMeta}>
                <View style={styles.sellerNameRow}>
                  <Text style={[styles.sellerName, { color: theme.textPrimary }]}>
                    {detail.sellerName?.trim() ? detail.sellerName : 'Seller'}
                  </Text>
                </View>
                {isOwner ? (
                  <Text style={[styles.sellerStats, { color: theme.textTertiary }]}>
                    This is your listing
                  </Text>
                ) : detail.sellerPhone ? (
                  <Text style={[styles.sellerStats, { color: theme.textTertiary }]}>
                    {detail.sellerPhone}
                  </Text>
                ) : null}
              </View>
            </View>

            {canContactSeller ? (
              <>
                <View style={styles.sellerDivider} />
                <View style={styles.sellerActionsRow}>
                  <TouchableOpacity style={styles.sellerChatBtn} onPress={handleOpenChat}>
                    <MaterialIcons name="chat-bubble-outline" size={16} color={theme.textPrimary} />
                    <Text style={styles.sellerActionText}>Chat</Text>
                  </TouchableOpacity>

                  <TouchableOpacity style={styles.sellerCallBtn} onPress={handleCallSeller}>
                    <MaterialIcons name="call" size={16} color={theme.textPrimary} />
                    <Text style={styles.sellerActionText}>Call</Text>
                  </TouchableOpacity>

                  <TouchableOpacity style={styles.sellerWhatsAppBtn} onPress={handleWhatsAppSeller}>
                    <Ionicons name="logo-whatsapp" size={16} color="#FFFFFF" />
                    <Text style={[styles.sellerActionText, { color: '#FFFFFF' }]}>WhatsApp</Text>
                  </TouchableOpacity>
                </View>
              </>
            ) : null}
          </View>

          {/* Safety Advice */}
          <View style={styles.safetyBox}>
            <MaterialIcons name="security" size={20} color={theme.secondary} />
            <View style={styles.safetyContent}>
              <Text style={styles.safetyTitle}>Safety Guidelines for Buyers</Text>
              <Text style={styles.safetyBody}>
                Always meet in public places, inspect the goods thoroughly in person, and never pay
                advance booking amounts.
              </Text>
            </View>
          </View>
        </View>
      </ScrollView>

      {/* Persistent Bottom Action Bar */}
      {canContactSeller ? (
        <View
          style={[
            styles.bottomBar,
            { backgroundColor: theme.surface, borderTopColor: theme.cardBorder },
          ]}
        >
          <TouchableOpacity
            style={styles.bottomWhatsAppBtn}
            onPress={handleWhatsAppSeller}
            accessibilityLabel="Chat on WhatsApp"
            activeOpacity={0.85}
          >
            <Ionicons name="logo-whatsapp" size={22} color="#FFFFFF" />
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.bottomContactBtn, { borderColor: theme.primary }]}
            onPress={() => setShowContactModal(true)}
          >
            <Text style={[styles.bottomContactText, { color: theme.primary }]}>Call / Chat</Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.bottomOfferBtn, { backgroundColor: theme.primary }]}
            onPress={() => setShowOfferModal(true)}
          >
            <Text style={styles.bottomOfferText}>Make an Offer</Text>
          </TouchableOpacity>
        </View>
      ) : canRemoveListing ? (
        <View
          style={[
            styles.bottomBar,
            { backgroundColor: theme.surface, borderTopColor: theme.cardBorder },
          ]}
        >
          <TouchableOpacity
            style={[styles.bottomContactBtn, { borderColor: theme.primary }]}
            onPress={openEditModal}
            disabled={isRemoving || isMarkingSold}
          >
            <Text style={[styles.bottomContactText, { color: theme.primary }]}>Edit</Text>
          </TouchableOpacity>

          {detail.status?.toUpperCase() !== 'SOLD' ? (
            <TouchableOpacity
              style={[styles.bottomOfferBtn, { flex: 1.4, backgroundColor: '#10B981' }]}
              onPress={handleMarkSold}
              disabled={isMarkingSold || isRemoving}
            >
              {isMarkingSold ? (
                <ActivityIndicator size="small" color="#FFFFFF" />
              ) : (
                <Text style={styles.bottomOfferText}>Mark Sold</Text>
              )}
            </TouchableOpacity>
          ) : null}

          <TouchableOpacity
            style={[styles.bottomOfferBtn, { flex: 1, backgroundColor: theme.error }]}
            onPress={handleRemoveListing}
            disabled={isRemoving || isMarkingSold}
          >
            {isRemoving ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Text style={styles.bottomOfferText}>Remove</Text>
            )}
          </TouchableOpacity>
        </View>
      ) : null}

      {/* Edit Listing Modal (Owner / Admin) */}
      <Modal visible={showEditModal} transparent animationType="slide">
        <FormKeyboardAvoid>
          <View style={styles.modalOverlay}>
            <View style={[styles.modalContent, { backgroundColor: theme.surface }]}>
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>Edit Listing</Text>
                <TouchableOpacity onPress={() => setShowEditModal(false)}>
                  <MaterialIcons name="close" size={24} color={theme.textSecondary} />
                </TouchableOpacity>
              </View>

              <Text style={[styles.modalPriceHint, { color: theme.textSecondary }]}>Title</Text>
              <TextInput
                value={editTitle}
                onChangeText={setEditTitle}
                placeholder="Item title"
                placeholderTextColor={theme.textTertiary}
                style={[styles.reportInput, { height: 44, marginBottom: 10 }]}
              />

              <Text style={[styles.modalPriceHint, { color: theme.textSecondary }]}>Price (₹)</Text>
              <TextInput
                keyboardType="numeric"
                value={editPrice}
                onChangeText={setEditPrice}
                placeholder="0"
                placeholderTextColor={theme.textTertiary}
                style={[styles.reportInput, { height: 44, marginBottom: 10 }]}
              />

              <Text style={[styles.modalPriceHint, { color: theme.textSecondary }]}>Location</Text>
              <TextInput
                value={editLocation}
                onChangeText={setEditLocation}
                placeholder="Locality or city"
                placeholderTextColor={theme.textTertiary}
                style={[styles.reportInput, { height: 44, marginBottom: 10 }]}
              />

              <View style={[styles.reasonsContainer, { marginBottom: 10 }]}>
                {['NEW', 'LIKE_NEW', 'USED'].map((cond) => (
                  <TouchableOpacity
                    key={cond}
                    style={[
                      styles.reasonOption,
                      editCondition === cond && styles.reasonOptionSelected,
                    ]}
                    onPress={() => setEditCondition(cond)}
                  >
                    <Text
                      style={[
                        styles.reasonOptionText,
                        editCondition === cond && styles.reasonOptionTextSelected,
                      ]}
                    >
                      {cond.replace('_', ' ')}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <TextInput
                value={editDescription}
                onChangeText={setEditDescription}
                placeholder="Description..."
                placeholderTextColor={theme.textTertiary}
                multiline
                numberOfLines={3}
                style={styles.reportInput}
              />

              <TouchableOpacity
                style={[styles.submitOfferBtn, isSavingEdit && { opacity: 0.65 }]}
                onPress={handleSaveEdit}
                disabled={isSavingEdit}
              >
                {isSavingEdit ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.submitOfferText}>Save Changes</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </FormKeyboardAvoid>
      </Modal>

      {/* Make Offer Modal */}
      <Modal visible={showOfferModal} transparent animationType="slide">
        <FormKeyboardAvoid>
          <View style={styles.modalOverlay}>
            <View style={[styles.modalContent, { backgroundColor: theme.surface }]}>
              <View style={styles.modalHeader}>
                <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>Make an Offer</Text>
                <TouchableOpacity onPress={() => setShowOfferModal(false)}>
                  <MaterialIcons name="close" size={24} color={theme.textSecondary} />
                </TouchableOpacity>
              </View>

              <Text style={[styles.modalPriceHint, { color: theme.textSecondary }]}>
                Listed price: ₹{Number.isFinite(detail.price) ? detail.price.toFixed(0) : '—'}
              </Text>

              <View style={[styles.offerInputWrapper, { backgroundColor: theme.inputBg }]}>
                <Text style={[styles.offerPrefix, { color: theme.primary }]}>₹ </Text>
                <TextInput
                  keyboardType="numeric"
                  value={offerPrice}
                  onChangeText={setOfferPrice}
                  style={[styles.offerInput, { color: theme.textPrimary }]}
                />
              </View>

              <TouchableOpacity
                style={styles.submitOfferBtn}
                onPress={handleSendOffer}
                disabled={isSubmittingOffer}
              >
                {isSubmittingOffer ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.submitOfferText}>Send Offer to Seller</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </FormKeyboardAvoid>
      </Modal>

      {/* Contact Options Modal */}
      <Modal visible={showContactModal && canContactSeller} transparent animationType="slide">
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                Contact {detail.sellerName?.trim() ? detail.sellerName : 'seller'}
              </Text>
              <TouchableOpacity onPress={() => setShowContactModal(false)}>
                <MaterialIcons name="close" size={24} color={theme.textSecondary} />
              </TouchableOpacity>
            </View>

            <TouchableOpacity
              style={styles.contactOptionRow}
              onPress={async () => {
                setShowContactModal(false);
                await handleWhatsAppSeller();
              }}
            >
              <View
                style={[styles.contactIconCircle, { backgroundColor: 'rgba(37, 211, 102, 0.18)' }]}
              >
                <Ionicons name="logo-whatsapp" size={20} color="#25D366" />
              </View>
              <View>
                <Text style={styles.contactOptionTitle}>Chat on WhatsApp</Text>
                <Text style={styles.contactOptionSub}>Direct inquiry with seller via WhatsApp</Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.contactOptionRow}
              onPress={async () => {
                setShowContactModal(false);
                await handleCallSeller();
              }}
            >
              <View
                style={[
                  styles.contactIconCircle,
                  { backgroundColor: isDark ? 'rgba(52, 211, 153, 0.2)' : 'rgba(0, 200, 83, 0.2)' },
                ]}
              >
                <MaterialIcons name="call" size={20} color={theme.secondary} />
              </View>
              <View>
                <Text style={styles.contactOptionTitle}>Call Seller Directly</Text>
                <Text style={styles.contactOptionSub}>
                  {detail.sellerPhone ? detail.sellerPhone : 'Number not provided'}
                </Text>
              </View>
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.contactOptionRow}
              onPress={() => {
                setShowContactModal(false);
                handleOpenChat();
              }}
            >
              <View
                style={[
                  styles.contactIconCircle,
                  {
                    backgroundColor: isDark ? 'rgba(96, 165, 250, 0.2)' : 'rgba(33, 150, 243, 0.2)',
                  },
                ]}
              >
                <MaterialIcons name="chat-bubble" size={20} color={theme.info} />
              </View>
              <View>
                <Text style={styles.contactOptionTitle}>Chat in SuperApp</Text>
                <Text style={styles.contactOptionSub}>In-app messages with the seller</Text>
              </View>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Report Listing Modal */}
      <Modal visible={showReportModal} transparent animationType="slide">
        <FormKeyboardAvoid>
          <View style={styles.modalOverlay}>
            <View style={styles.modalContent}>
              <View style={styles.modalHeader}>
                <Text style={styles.modalTitle}>Report Listing</Text>
                <TouchableOpacity onPress={() => setShowReportModal(false)}>
                  <MaterialIcons name="close" size={24} color={theme.textSecondary} />
                </TouchableOpacity>
              </View>

              <Text style={styles.reportSubtitle}>Select a reason for reporting this ad:</Text>

              <View style={styles.reasonsContainer}>
                {['SPAM', 'FRAUD', 'OFFENSIVE', 'MISLEADING', 'OTHER'].map((reason) => (
                  <TouchableOpacity
                    key={reason}
                    style={[
                      styles.reasonOption,
                      reportReason === reason && styles.reasonOptionSelected,
                    ]}
                    onPress={() => setReportReason(reason)}
                  >
                    <Text
                      style={[
                        styles.reasonOptionText,
                        reportReason === reason && styles.reasonOptionTextSelected,
                      ]}
                    >
                      {reason}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>

              <TextInput
                style={styles.reportInput}
                placeholder="Additional details (optional)..."
                placeholderTextColor={theme.textTertiary}
                value={reportDetails}
                onChangeText={setReportDetails}
                multiline
                numberOfLines={3}
              />

              <TouchableOpacity
                style={[styles.submitReportBtn, isSubmittingReport && { opacity: 0.6 }]}
                disabled={isSubmittingReport}
                onPress={handleReportListing}
              >
                {isSubmittingReport ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Text style={styles.submitReportText}>Submit Report</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </FormKeyboardAvoid>
      </Modal>
      {/* Fullscreen OLX-style Image Viewer (swipe + pinch/double-tap zoom) */}
      <FullscreenImageViewerModal
        visible={viewerVisible}
        images={detail.images}
        initialIndex={activePhotoIndex}
        title={detail.title}
        onClose={(finalIndex) => {
          setViewerVisible(false);
          setActivePhotoIndex(finalIndex);
        }}
      />
    </SafeAreaView>
  );
};

const createStyles = (theme: ThemePalette, isDark: boolean) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: theme.background,
    },
    scrollContent: {
      paddingBottom: 110,
    },
    carouselWrapper: {
      position: 'relative',
    },
    hydratingRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    floatingTopBar: {
      position: 'absolute',
      top: 12,
      left: 16,
      right: 16,
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
    },
    roundIconButton: {
      width: 36,
      height: 36,
      borderRadius: 18,
      backgroundColor: 'rgba(10, 14, 33, 0.7)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    topRightActions: {
      flexDirection: 'row',
      gap: 10,
    },
    contentBody: {
      padding: spacing.md,
    },
    priceRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
    },
    priceText: {
      ...typography.h1,
      color: theme.primary,
      fontWeight: '900',
      fontSize: 28,
    },
    negotiableBadge: {
      backgroundColor: isDark ? 'rgba(52, 211, 153, 0.2)' : 'rgba(0, 200, 83, 0.15)',
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 6,
      borderWidth: 1,
      borderColor: isDark ? 'rgba(52, 211, 153, 0.3)' : 'rgba(0, 200, 83, 0.3)',
    },
    negotiableText: {
      color: theme.secondary,
      fontSize: 11,
      fontWeight: 'bold',
    },
    viewsWrapper: {
      marginLeft: 'auto',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 4,
    },
    viewsText: {
      ...typography.caption,
      color: theme.textTertiary,
    },
    titleText: {
      ...typography.h2,
      color: theme.textPrimary,
      fontWeight: '700',
      marginTop: 10,
      lineHeight: 26,
    },
    metaTagsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 12,
      gap: 8,
    },
    categoryBadge: {
      backgroundColor: theme.surfaceLight,
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },
    categoryBadgeText: {
      color: theme.textPrimary,
      fontSize: 12,
      fontWeight: '600',
    },
    conditionBadge: {
      backgroundColor: isDark ? 'rgba(255, 122, 69, 0.2)' : 'rgba(255, 107, 53, 0.15)',
      paddingHorizontal: 8,
      paddingVertical: 4,
      borderRadius: 6,
    },
    conditionBadgeText: {
      color: theme.primary,
      fontSize: 12,
      fontWeight: 'bold',
    },
    locationWrapper: {
      marginLeft: 'auto',
      flexDirection: 'row',
      alignItems: 'center',
      gap: 2,
    },
    locationText: {
      ...typography.caption,
      color: theme.textSecondary,
    },
    divider: {
      height: 1,
      backgroundColor: theme.cardBorder,
      marginVertical: 18,
    },
    sectionHeader: {
      ...typography.h3,
      color: theme.textPrimary,
      fontWeight: 'bold',
      marginBottom: 10,
    },
    highlightsWrap: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
    },
    highlightChip: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: theme.card,
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: theme.cardBorder,
      gap: 6,
    },
    highlightChipText: {
      ...typography.caption,
      color: theme.textSecondary,
      fontWeight: '600',
    },
    descriptionBox: {
      backgroundColor: theme.card,
      borderRadius: 12,
      padding: 14,
      borderWidth: 1,
      borderColor: theme.cardBorder,
    },
    descriptionText: {
      ...typography.bodyMedium,
      color: theme.textSecondary,
      lineHeight: 22,
    },
    sellerCard: {
      backgroundColor: theme.card,
      borderRadius: 16,
      padding: 14,
      borderWidth: 1,
      borderColor: theme.cardBorder,
    },
    sellerRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    sellerAvatar: {
      width: 52,
      height: 52,
      borderRadius: 26,
      backgroundColor: theme.surfaceLight,
      alignItems: 'center',
      justifyContent: 'center',
    },
    sellerMeta: {
      marginLeft: 12,
      flex: 1,
    },
    sellerNameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    sellerName: {
      ...typography.bodyLarge,
      color: theme.textPrimary,
      fontWeight: 'bold',
    },
    sellerStats: {
      ...typography.caption,
      color: theme.textSecondary,
      marginTop: 2,
    },
    sellerDivider: {
      height: 1,
      backgroundColor: theme.cardBorder,
      marginVertical: 12,
    },
    sellerActionsRow: {
      flexDirection: 'row',
      gap: 10,
    },
    sellerChatBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 10,
      borderRadius: 10,
      borderWidth: 1,
      borderColor: theme.cardBorder,
      gap: 6,
    },
    sellerCallBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.surfaceLight,
      paddingVertical: 10,
      borderRadius: 10,
      gap: 6,
    },
    sellerWhatsAppBtn: {
      flex: 1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#25D366',
      paddingVertical: 10,
      borderRadius: 10,
      gap: 6,
    },
    sellerActionText: {
      color: theme.textPrimary,
      fontWeight: '600',
    },
    safetyBox: {
      flexDirection: 'row',
      backgroundColor: isDark ? 'rgba(20, 24, 41, 0.9)' : 'rgba(241, 245, 249, 0.9)',
      borderRadius: 12,
      padding: 14,
      borderWidth: 1,
      borderColor: theme.cardBorder,
      marginTop: 18,
      gap: 12,
    },
    safetyContent: {
      flex: 1,
    },
    safetyTitle: {
      ...typography.bodyMedium,
      color: theme.textPrimary,
      fontWeight: 'bold',
    },
    safetyBody: {
      ...typography.caption,
      color: theme.textSecondary,
      lineHeight: 18,
      marginTop: 4,
    },
    bottomBar: {
      position: 'absolute',
      bottom: 0,
      left: 0,
      right: 0,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.md,
      paddingVertical: 12,
      paddingBottom: 24,
      backgroundColor: theme.surface,
      borderTopWidth: 1,
      borderTopColor: theme.cardBorder,
      gap: 10,
    },
    bottomWhatsAppBtn: {
      width: 48,
      height: 48,
      backgroundColor: '#25D366',
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    bottomContactBtn: {
      flex: 1,
      height: 48,
      borderWidth: 1,
      borderColor: theme.primary,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    bottomContactText: {
      ...typography.bodyMedium,
      color: theme.primary,
      fontWeight: 'bold',
    },
    bottomOfferBtn: {
      flex: 2,
      height: 48,
      backgroundColor: theme.primary,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    bottomOfferText: {
      ...typography.bodyMedium,
      color: '#FFFFFF',
      fontWeight: 'bold',
    },
    modalOverlay: {
      flex: 1,
      backgroundColor: 'rgba(0, 0, 0, 0.7)',
      justifyContent: 'flex-end',
    },
    modalContent: {
      backgroundColor: theme.surface,
      borderTopLeftRadius: 20,
      borderTopRightRadius: 20,
      padding: 20,
      paddingBottom: 36,
    },
    modalHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: 8,
    },
    modalTitle: {
      ...typography.h3,
      color: theme.textPrimary,
      fontWeight: 'bold',
    },
    modalPriceHint: {
      ...typography.bodyMedium,
      color: theme.textSecondary,
      marginBottom: 16,
    },
    offerInputWrapper: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: theme.inputBg,
      borderRadius: 12,
      paddingHorizontal: 14,
      marginBottom: 20,
    },
    offerPrefix: {
      fontSize: 20,
      fontWeight: 'bold',
      color: theme.primary,
    },
    offerInput: {
      flex: 1,
      height: 52,
      fontSize: 20,
      fontWeight: 'bold',
      color: theme.textPrimary,
    },
    submitOfferBtn: {
      height: 48,
      backgroundColor: theme.primary,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    submitOfferText: {
      ...typography.bodyMedium,
      color: '#FFFFFF',
      fontWeight: 'bold',
    },
    contactOptionRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingVertical: 14,
      gap: 14,
    },
    contactIconCircle: {
      width: 44,
      height: 44,
      borderRadius: 22,
      alignItems: 'center',
      justifyContent: 'center',
    },
    contactOptionTitle: {
      ...typography.bodyMedium,
      color: theme.textPrimary,
      fontWeight: 'bold',
    },
    contactOptionSub: {
      ...typography.caption,
      color: theme.textSecondary,
      marginTop: 2,
    },
    centerBox: {
      justifyContent: 'center',
      alignItems: 'center',
      paddingHorizontal: 24,
    },
    loadingText: {
      ...typography.bodyMedium,
      color: theme.textSecondary,
      marginTop: 12,
    },
    errorTitle: {
      ...typography.h3,
      color: theme.textPrimary,
      marginTop: 16,
    },
    errorSubtitle: {
      ...typography.bodyMedium,
      color: theme.textSecondary,
      textAlign: 'center',
      marginTop: 8,
      marginBottom: 20,
    },
    retryBtn: {
      backgroundColor: theme.primary,
      paddingHorizontal: 24,
      paddingVertical: 12,
      borderRadius: 8,
      marginBottom: 12,
    },
    retryBtnText: {
      color: '#FFFFFF',
      fontWeight: '700',
    },
    goBackBtn: {
      paddingHorizontal: 16,
      paddingVertical: 8,
    },
    goBackText: {
      color: theme.textSecondary,
    },
    reportSubtitle: {
      ...typography.bodyMedium,
      color: theme.textSecondary,
      marginBottom: 14,
    },
    reasonsContainer: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      gap: 8,
      marginBottom: 16,
    },
    reasonOption: {
      paddingHorizontal: 12,
      paddingVertical: 8,
      borderRadius: 8,
      backgroundColor: theme.surfaceLight,
      borderWidth: 1,
      borderColor: theme.cardBorder,
    },
    reasonOptionSelected: {
      borderColor: theme.primary,
      backgroundColor: isDark ? 'rgba(255, 122, 69, 0.2)' : 'rgba(255, 68, 68, 0.15)',
    },
    reasonOptionText: {
      ...typography.caption,
      color: theme.textSecondary,
      fontWeight: '600',
    },
    reasonOptionTextSelected: {
      color: theme.primary,
    },
    reportInput: {
      backgroundColor: theme.inputBg,
      borderRadius: 8,
      padding: 12,
      color: theme.textPrimary,
      ...typography.bodyMedium,
      textAlignVertical: 'top',
      height: 80,
      marginBottom: 16,
      borderWidth: 1,
      borderColor: theme.cardBorder,
    },
    submitReportBtn: {
      backgroundColor: theme.primary,
      paddingVertical: 14,
      borderRadius: 10,
      alignItems: 'center',
    },
    submitReportText: {
      color: '#FFFFFF',
      fontWeight: '700',
      fontSize: 15,
    },
  });
