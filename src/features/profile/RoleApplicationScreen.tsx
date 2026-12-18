import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  ActivityIndicator,
  Alert,
  Image,
  Platform,
  RefreshControl,
  Modal,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons, MaterialIcons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { useFocusEffect, useNavigation, useRoute, RouteProp } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../../navigation/types';
import { AppColors } from '../../theme/colors';
import { useAppTheme } from '../../theme/themeStore';
import { apiClient } from '../../services/apiClient';
import { documentService } from '../../services/documentService';
import { ApiEndpoints } from '../../constants/api';
import { FormKeyboardAvoid } from '../../components/common/FormKeyboardAvoid';
import { locationService } from '../../services/locationService';
import { mapboxService, SelectedMapPlace } from '../../services/mapboxService';
import { LocationMapPicker } from '../../components/maps/LocationMapPicker';
import { useAuthStore } from '../../store/authStore';
import { useAuthModalStore } from '../../store/authModalStore';
import { useLanguageStore } from '../../store/languageStore';

type RoleKind = 'DRIVER' | 'RESTAURANT_OWNER' | 'HOTEL_OWNER';

type RoleApp = {
  id: number;
  requestedRole?: string;
  status?: string;
  licenseNumber?: string;
  vehicleType?: string;
  vehicleRegistrationNumber?: string;
  vehicleMake?: string;
  vehicleModel?: string;
  hotelName?: string;
  hotelAddress?: string;
  hotelCity?: string;
  hotelPhone?: string;
  businessType?: string;
  applicantNotes?: string;
  adminNotes?: string;
  reviewedByAdminName?: string;
  reviewedAt?: string;
  createdAt?: string;
};

function statusMeta(status?: string) {
  const s = (status || '').toUpperCase();
  if (s === 'PENDING') {
    return {
      label: 'Pending review',
      color: '#F59E0B',
      bg: '#F59E0B22',
      icon: 'time-outline' as const,
      hint: 'Admin is reviewing your application. You will get a notification when it is decided.',
    };
  }
  if (s === 'APPROVED') {
    return {
      label: 'Approved',
      color: '#10B981',
      bg: '#10B98122',
      icon: 'checkmark-circle-outline' as const,
      hint: 'Role granted. Open Profile and switch role to start using it.',
    };
  }
  if (s === 'REJECTED') {
    return {
      label: 'Rejected',
      color: '#EF4444',
      bg: '#EF444422',
      icon: 'close-circle-outline' as const,
      hint: 'You can fix details and submit a new application below.',
    };
  }
  if (s === 'CANCELLED') {
    return {
      label: 'Cancelled',
      color: '#94A3B8',
      bg: '#94A3B822',
      icon: 'ban-outline' as const,
      hint: 'You cancelled this application. Submit again anytime.',
    };
  }
  return {
    label: status || 'Unknown',
    color: AppColors.textSecondary,
    bg: AppColors.surface,
    icon: 'help-circle-outline' as const,
    hint: '',
  };
}

function formatDate(value?: string) {
  if (!value) return '';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString();
}

export const RoleApplicationScreen: React.FC = () => {
  const { theme, isDark } = useAppTheme();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const route = useRoute<RouteProp<RootStackParamList, 'RoleApplication'>>();
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const openAuthModal = useAuthModalStore((s) => s.openAuthModal);
  const { language } = useLanguageStore();
  const initialRole: RoleKind =
    route.params?.role === 'HOTEL_OWNER'
      ? 'HOTEL_OWNER'
      : route.params?.role === 'RESTAURANT_OWNER'
        ? 'RESTAURANT_OWNER'
        : 'DRIVER';
  const [activeTabRole, setActiveTabRole] = useState<RoleKind>(initialRole);
  const requestedRole = activeTabRole;
  const isDriver = requestedRole === 'DRIVER';
  const isHotelOwner = requestedRole === 'HOTEL_OWNER';
  const isRestaurantOwner = requestedRole === 'RESTAURANT_OWNER';

  const [licenseNumber, setLicenseNumber] = useState('');
  const [vehicleType, setVehicleType] = useState<'BIKE' | 'AUTO' | 'CAB'>('BIKE');
  const [vehicleReg, setVehicleReg] = useState('');
  const [vehicleMake, setVehicleMake] = useState('');
  const [vehicleModel, setVehicleModel] = useState('');
  const [hotelName, setHotelName] = useState('');
  const [hotelAddress, setHotelAddress] = useState('');
  const [hotelCity, setHotelCity] = useState('');
  const [hotelPhone, setHotelPhone] = useState('');
  const [businessType, setBusinessType] = useState<'RESTAURANT' | 'CAFE' | 'BAR'>('RESTAURANT');
  const [fetchingGps, setFetchingGps] = useState(false);
  const [gpsCoordinates, setGpsCoordinates] = useState<{
    latitude: number;
    longitude: number;
  } | null>(null);
  const [notes, setNotes] = useState('');
  const [docUri, setDocUri] = useState<string | null>(null);
  const [docNo, setDocNo] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loadingApp, setLoadingApp] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [apps, setApps] = useState<RoleApp[]>([]);
  const [cancellingId, setCancellingId] = useState<number | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Map & Place Search States
  const [isMapModalVisible, setIsMapModalVisible] = useState(false);
  const [placeHits, setPlaceHits] = useState<
    { label: string; latitude: number; longitude: number; city?: string }[]
  >([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const title = useMemo(
    () =>
      isDriver
        ? 'Become a Rider / Captain'
        : isHotelOwner
          ? 'Register as Hotel Partner'
          : 'Open a Restaurant / Cafe',
    [isDriver, isHotelOwner],
  );

  const loadMine = useCallback(
    async (pull = false) => {
      if (!useAuthStore.getState().isAuthenticated) {
        setLoadingApp(false);
        setRefreshing(false);
        setApps([]);
        setLoadError(null);
        return;
      }
      if (pull) setRefreshing(true);
      else setLoadingApp(true);
      setLoadError(null);
      try {
        const res = await apiClient.get<any>(ApiEndpoints.roleApplications.mine);
        const data = res?.data?.data ?? res?.data;
        const list: RoleApp[] = Array.isArray(data) ? data : [];
        const forRole = list
          .filter((a) => String(a.requestedRole || '').toUpperCase() === requestedRole)
          .sort((a, b) => {
            const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
            const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
            return tb - ta;
          });
        setApps(forRole);
        // Prefill license from latest driver app when adding another vehicle
        if (isDriver) {
          const withLicense = forRole.find((a) => a.licenseNumber);
          if (withLicense?.licenseNumber) {
            setLicenseNumber((prev) => prev || withLicense.licenseNumber || '');
          }
        }
      } catch (e: any) {
        setLoadError(
          e?.response?.data?.message || e?.message || 'Could not load application status',
        );
      } finally {
        setLoadingApp(false);
        setRefreshing(false);
      }
    },
    [requestedRole, isDriver],
  );

  useFocusEffect(
    useCallback(() => {
      loadMine();
    }, [loadMine]),
  );

  const hasApproved = apps.some((a) => String(a.status || '').toUpperCase() === 'APPROVED');
  const pendingCount = apps.filter(
    (a) => String(a.status || '').toUpperCase() === 'PENDING',
  ).length;
  const formTitle = isDriver
    ? hasApproved
      ? 'Add another vehicle'
      : 'Submit rider application'
    : isHotelOwner
      ? hasApproved
        ? 'Register another property'
        : 'Submit hotel application'
      : hasApproved
        ? 'Add another hotel / cafe'
        : 'Submit outlet application';

  const handleFetchGpsLocation = async () => {
    setFetchingGps(true);
    try {
      const result = await locationService.getDetailedLocation({ timeoutMs: 12000 });
      if (result.state === 'SUCCESS' && result.coordinates) {
        const { latitude, longitude, formattedAddress } = result.coordinates;
        setGpsCoordinates({ latitude, longitude });
        setHotelAddress(formattedAddress || `${latitude.toFixed(6)}, ${longitude.toFixed(6)}`);

        // Extract city from address if possible
        const parts = formattedAddress.split(',').map((s) => s.trim());
        if (parts.length >= 2) {
          const possibleCity = parts[parts.length - 2];
          setHotelCity(possibleCity);
        }
        Alert.alert(
          'GPS Location Captured',
          'Your outlet location has been verified and set via GPS.',
        );
      } else if (result.state === 'GPS_DISABLED') {
        Alert.alert(
          'GPS Required',
          'Please enable GPS/Location Services on your phone to capture the outlet location.',
        );
        await locationService.promptEnableGps();
      } else if (result.state === 'PERMISSION_DENIED' || result.state === 'PERMISSION_BLOCKED') {
        Alert.alert(
          'Permission Denied',
          'Location permission is required to verify your restaurant/cafe location.',
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Settings', onPress: () => locationService.openDeviceSettings() },
          ],
        );
      } else {
        Alert.alert(
          'Location Error',
          result.errorMessage || 'Failed to detect GPS location. Please try again.',
        );
      }
    } catch (err: any) {
      Alert.alert('Error', err?.message || 'Could not fetch current GPS location.');
    } finally {
      setFetchingGps(false);
    }
  };

  const handleAddressSearch = (text: string) => {
    setHotelAddress(text);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);

    if (text.trim().length < 2) {
      setPlaceHits([]);
      setIsSearchingPlaces(false);
      return;
    }

    setIsSearchingPlaces(true);
    searchDebounceRef.current = setTimeout(async () => {
      try {
        const hits = await mapboxService.searchPlaces(text.trim(), gpsCoordinates || undefined);
        setPlaceHits(
          hits.map((hit) => ({
            label: hit.address || hit.name,
            latitude: hit.latitude,
            longitude: hit.longitude,
            city: hit.city,
          })),
        );
      } catch {
        setPlaceHits([]);
      } finally {
        setIsSearchingPlaces(false);
      }
    }, 250);
  };

  const handleSelectPlaceHit = (hit: {
    label: string;
    latitude: number;
    longitude: number;
    city?: string;
  }) => {
    setHotelAddress(hit.label);
    setGpsCoordinates({ latitude: hit.latitude, longitude: hit.longitude });
    if (hit.city) {
      setHotelCity(hit.city);
    } else {
      const parts = hit.label.split(',').map((s) => s.trim());
      if (parts.length >= 2) {
        setHotelCity(parts[parts.length - 2]);
      }
    }
    setPlaceHits([]);
  };

  const handleMapPlaceSelect = (place: SelectedMapPlace) => {
    setGpsCoordinates({ latitude: place.latitude, longitude: place.longitude });
    const resolved = place.address || `${place.latitude.toFixed(6)}, ${place.longitude.toFixed(6)}`;
    setHotelAddress(resolved);
    if (place.city) {
      setHotelCity(place.city);
    } else {
      const parts = resolved.split(',').map((s) => s.trim());
      if (parts.length >= 2) {
        setHotelCity(parts[parts.length - 2]);
      }
    }
    setIsMapModalVisible(false);
  };

  const pickDocument = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      Alert.alert('Permission needed', 'Please allow photo library access to upload documents.');
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      quality: 0.8,
    });
    if (result.canceled || !result.assets?.[0]?.uri) return;

    setDocUri(result.assets[0].uri);
    setUploading(true);
    try {
      const uploaded = await documentService.upload(
        result.assets[0].uri,
        isDriver
          ? 'driving-license.jpg'
          : isHotelOwner
            ? 'hotel-ownership-doc.jpg'
            : 'business-fssai-document.jpg',
      );
      setDocNo(uploaded.documentNo);
    } catch (e: any) {
      setDocUri(null);
      setDocNo(null);
      Alert.alert('Upload failed', e?.message || 'Could not upload document');
    } finally {
      setUploading(false);
    }
  };

  const handleSubmit = async () => {
    if (!useAuthStore.getState().isAuthenticated) {
      openAuthModal({
        title: language === 'hi' ? 'लॉगिन आवश्यक है' : 'Sign In Required',
        subtitle:
          language === 'hi'
            ? 'पार्टनर आवेदन सबमिट करने के लिए कृपया अपने फोन नंबर से लॉगिन करें।'
            : 'Please sign in with your mobile number to submit your partner application.',
      });
      return;
    }
    if (
      isHotelOwner &&
      (!hotelCity.trim() || hotelName.trim().length > 120 || hotelAddress.trim().length > 250)
    ) {
      Alert.alert(
        'Check property details',
        'Enter a city, hotel name (maximum 120 characters) and address (maximum 250 characters).',
      );
      return;
    }
    if (!isDriver && !gpsCoordinates && !hotelAddress.trim()) {
      Alert.alert(
        'GPS Location Required',
        'Please tap "Use Current GPS Location" so your outlet can be mapped accurately for food delivery.',
      );
      return;
    }
    if (!docNo) {
      Alert.alert(
        'Document required',
        isDriver
          ? 'Please upload your driving license photo.'
          : isHotelOwner
            ? 'Please upload Hotel / Property registration or ownership certificate.'
            : 'Please upload business / FSSAI document.',
      );
      return;
    }
    setSubmitting(true);
    try {
      const body = isDriver
        ? {
            requestedRole: 'DRIVER',
            licenseNumber: licenseNumber.trim(),
            licenseDocumentNo: docNo,
            vehicleType,
            vehicleRegistrationNumber: vehicleReg.trim(),
            vehicleMake: vehicleMake.trim() || undefined,
            vehicleModel: vehicleModel.trim() || undefined,
            applicantNotes: notes.trim() || undefined,
          }
        : isHotelOwner
          ? {
              requestedRole: 'HOTEL_OWNER',
              hotelName: hotelName.trim(),
              hotelAddress: hotelAddress.trim(),
              hotelCity: hotelCity.trim() || undefined,
              hotelPhone: hotelPhone.trim(),
              businessType: 'HOTEL',
              businessDocumentNo: docNo,
              applicantNotes: notes.trim() || undefined,
            }
          : {
              requestedRole: 'RESTAURANT_OWNER',
              hotelName: hotelName.trim(),
              hotelAddress: hotelAddress.trim(),
              hotelCity: hotelCity.trim() || undefined,
              hotelPhone: hotelPhone.trim(),
              businessType,
              businessDocumentNo: docNo,
              applicantNotes: notes.trim() || undefined,
            };

      await apiClient.post(ApiEndpoints.roleApplications.submit, body);
      Alert.alert(
        'Submitted',
        isDriver
          ? 'Vehicle application is pending admin approval. You can add more vehicles after this one is reviewed, or cancel and resubmit.'
          : isHotelOwner
            ? 'After approval, open Hotels → Manage property to add rooms and rates.'
            : 'Outlet application is pending admin approval. You can add another restaurant/cafe after review, or cancel this one.',
      );
      setVehicleReg('');
      setVehicleMake('');
      setVehicleModel('');
      setHotelName('');
      setHotelAddress('');
      setHotelCity('');
      setHotelPhone('');
      setNotes('');
      setDocUri(null);
      setDocNo(null);
      await loadMine();
    } catch (e: any) {
      Alert.alert('Could not submit', e?.response?.data?.message || e?.message || 'Try again');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancel = (appId: number) => {
    Alert.alert('Cancel application?', 'You can submit again later from this same screen.', [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Cancel application',
        style: 'destructive',
        onPress: async () => {
          setCancellingId(appId);
          try {
            await apiClient.post(ApiEndpoints.roleApplications.cancel(appId), {});
            Alert.alert('Cancelled', 'Your application was cancelled.');
            await loadMine();
          } catch (e: any) {
            Alert.alert(
              'Could not cancel',
              e?.response?.data?.message || e?.message || 'Try again',
            );
          } finally {
            setCancellingId(null);
          }
        },
      },
    ]);
  };

  const vehicleLabel = (t?: string) => {
    const v = String(t || '').toUpperCase();
    if (v === 'BIKE') return 'Bike / Scooty';
    if (v === 'AUTO') return 'Auto';
    if (v === 'CAB') return 'Car / Taxi';
    return t || 'Vehicle';
  };

  return (
    <SafeAreaView
      style={[styles.safe, { backgroundColor: theme.background }]}
      edges={['top', 'bottom']}
    >
      <View
        style={[
          styles.header,
          { backgroundColor: theme.surface, borderBottomColor: theme.cardBorder },
        ]}
      >
        <TouchableOpacity onPress={() => navigation.goBack()} style={styles.backBtn}>
          <Ionicons name="arrow-back" size={22} color={theme.textPrimary} />
        </TouchableOpacity>
        <Text style={[styles.headerTitle, { color: theme.textPrimary }]}>{title}</Text>
        <View style={{ width: 32 }} />
      </View>

      {/* Role Switcher Tabs */}
      <View
        style={{
          flexDirection: 'row',
          backgroundColor: isDark ? '#1E293B' : '#E2E8F0',
          padding: 4,
          marginHorizontal: 16,
          marginTop: 10,
          borderRadius: 12,
        }}
      >
        <TouchableOpacity
          onPress={() => setActiveTabRole('DRIVER')}
          style={{
            flex: 1,
            paddingVertical: 8,
            alignItems: 'center',
            borderRadius: 8,
            backgroundColor: isDriver ? theme.primary : 'transparent',
          }}
        >
          <Text
            style={{
              color: isDriver ? '#FFF' : theme.textSecondary,
              fontSize: 12,
              fontWeight: isDriver ? '700' : '500',
            }}
          >
            Rider
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setActiveTabRole('RESTAURANT_OWNER')}
          style={{
            flex: 1,
            paddingVertical: 8,
            alignItems: 'center',
            borderRadius: 8,
            backgroundColor: isRestaurantOwner ? theme.primary : 'transparent',
          }}
        >
          <Text
            style={{
              color: isRestaurantOwner ? '#FFF' : theme.textSecondary,
              fontSize: 12,
              fontWeight: isRestaurantOwner ? '700' : '500',
            }}
          >
            Restaurant
          </Text>
        </TouchableOpacity>

        <TouchableOpacity
          onPress={() => setActiveTabRole('HOTEL_OWNER')}
          style={{
            flex: 1,
            paddingVertical: 8,
            alignItems: 'center',
            borderRadius: 8,
            backgroundColor: isHotelOwner ? theme.primary : 'transparent',
          }}
        >
          <Text
            style={{
              color: isHotelOwner ? '#FFF' : theme.textSecondary,
              fontSize: 12,
              fontWeight: isHotelOwner ? '700' : '500',
            }}
          >
            Hotel Partner
          </Text>
        </TouchableOpacity>
      </View>

      <FormKeyboardAvoid>
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={refreshing}
              onRefresh={() => loadMine(true)}
              tintColor={AppColors.primary}
            />
          }
        >
          <Text style={[styles.intro, { color: theme.textSecondary }]}>
            {isDriver
              ? 'Apply for Bike/Scooty, Auto, or Car/Taxi. Already approved? Submit again to add another vehicle — admin must approve each one.'
              : 'Apply for a hotel, restaurant, or cafe. Already have one outlet? Submit again to add another — admin must approve each outlet.'}
          </Text>

          {!isAuthenticated && (
            <View
              style={[
                styles.authCard,
                { backgroundColor: theme.surface, borderColor: theme.cardBorder },
              ]}
            >
              <View style={styles.authCardHeader}>
                <View style={styles.authIconWrap}>
                  <Ionicons name="lock-closed" size={22} color="#FF5A1F" />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.authCardTitle, { color: theme.textPrimary }]}>
                    {language === 'hi'
                      ? 'आवेदन करने के लिए लॉगिन करें'
                      : 'Sign in to Partner with RJ09 Sewa'}
                  </Text>
                  <Text style={[styles.authCardSub, { color: theme.textSecondary }]}>
                    {language === 'hi'
                      ? 'आवेदन जमा करने और स्थिति देखने के लिए कृपया लॉगिन करें।'
                      : 'Please sign in with your mobile number to submit and track your partner application.'}
                  </Text>
                </View>
              </View>
              <TouchableOpacity
                style={styles.authLoginBtn}
                onPress={() =>
                  openAuthModal({
                    title: language === 'hi' ? 'पार्टनर लॉगिन' : 'Partner Sign In',
                    subtitle:
                      language === 'hi'
                        ? 'आवेदन जारी रखने के लिए अपने नंबर से लॉगिन करें'
                        : 'Sign in to continue your partner application',
                  })
                }
                activeOpacity={0.85}
              >
                <Ionicons name="log-in-outline" size={18} color="#FFFFFF" />
                <Text style={styles.authLoginBtnText}>
                  {language === 'hi' ? 'लॉगिन / साइन इन करें' : 'Sign In / Register'}
                </Text>
              </TouchableOpacity>
            </View>
          )}

          {loadingApp ? (
            <View
              style={[
                styles.statusLoading,
                { backgroundColor: theme.surface, borderColor: theme.cardBorder },
              ]}
            >
              <ActivityIndicator color={theme.primary} />
              <Text style={[styles.statusLoadingText, { color: theme.textSecondary }]}>
                Checking your applications…
              </Text>
            </View>
          ) : loadError ? (
            <View
              style={[
                styles.statusCard,
                { backgroundColor: theme.surface, borderColor: theme.cardBorder },
              ]}
            >
              <Text style={styles.errorText}>{loadError}</Text>
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
                <TouchableOpacity
                  style={[styles.retryBtn, { backgroundColor: theme.surfaceMuted }]}
                  onPress={() => loadMine()}
                >
                  <Text style={[styles.retryText, { color: theme.textPrimary }]}>Retry</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.retryBtn, { backgroundColor: '#FF5A1F', borderColor: '#FF5A1F' }]}
                  onPress={() =>
                    openAuthModal({
                      title: 'Sign In',
                      subtitle: 'Verify your mobile number to access partner services.',
                    })
                  }
                >
                  <Text style={[styles.retryText, { color: '#FFFFFF', fontWeight: '700' }]}>
                    Sign In
                  </Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : apps.length > 0 ? (
            <View style={styles.appsList}>
              <Text style={[styles.appsListTitle, { color: theme.textPrimary }]}>
                Your applications{pendingCount > 0 ? ` · ${pendingCount} pending` : ''}
              </Text>
              {apps.map((app) => {
                const st = String(app.status || '').toUpperCase();
                const m = statusMeta(st);
                return (
                  <View
                    key={app.id}
                    style={[
                      styles.statusCard,
                      { borderColor: m.color + '55', backgroundColor: isDark ? m.bg : '#F8FAFC' },
                    ]}
                  >
                    <View style={styles.statusHeader}>
                      <Ionicons name={m.icon} size={20} color={m.color} />
                      <Text style={[styles.statusLabel, { color: m.color }]}>{m.label}</Text>
                    </View>
                    {isDriver ? (
                      <Text style={[styles.summaryLine, { color: theme.textPrimary }]}>
                        {vehicleLabel(app.vehicleType)}
                        {app.vehicleRegistrationNumber ? ` · ${app.vehicleRegistrationNumber}` : ''}
                      </Text>
                    ) : (
                      <Text style={[styles.summaryLine, { color: theme.textPrimary }]}>
                        {app.hotelName || 'Outlet'}
                        {app.businessType ? ` · ${app.businessType}` : ''}
                      </Text>
                    )}
                    <Text style={[styles.statusMeta, { color: theme.textTertiary }]}>
                      Submitted: {formatDate(app.createdAt)}
                    </Text>
                    {app.adminNotes ? (
                      <Text style={styles.adminNotes}>Admin note: {app.adminNotes}</Text>
                    ) : null}
                    {st === 'PENDING' ? (
                      <TouchableOpacity
                        style={[styles.cancelBtn, cancellingId === app.id && { opacity: 0.7 }]}
                        onPress={() => handleCancel(app.id)}
                        disabled={cancellingId != null}
                      >
                        {cancellingId === app.id ? (
                          <ActivityIndicator color="#FFF" />
                        ) : (
                          <Text style={styles.cancelText}>Cancel</Text>
                        )}
                      </TouchableOpacity>
                    ) : null}
                  </View>
                );
              })}
            </View>
          ) : (
            <View
              style={[
                styles.emptyStatus,
                { backgroundColor: theme.surface, borderColor: theme.cardBorder, borderWidth: 1 },
              ]}
            >
              <Ionicons name="document-text-outline" size={20} color={theme.textSecondary} />
              <Text style={[styles.emptyStatusText, { color: theme.textSecondary }]}>
                No application yet. Fill the form below to get started.
              </Text>
            </View>
          )}

          <>
            <Text style={[styles.reapplyTitle, { color: theme.textPrimary }]}>{formTitle}</Text>
            {pendingCount >= 5 ? (
              <Text style={styles.adminNotes}>
                You already have 5 pending requests. Cancel one or wait for admin review before
                adding more.
              </Text>
            ) : null}

            {isDriver ? (
              <>
                <Text style={[styles.label, { color: theme.textSecondary }]}>
                  Driving License Number *
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: theme.inputBg,
                      color: theme.textPrimary,
                      borderColor: theme.cardBorder,
                    },
                  ]}
                  value={licenseNumber}
                  onChangeText={setLicenseNumber}
                  autoCapitalize="characters"
                  placeholder="e.g. RJ-14201100XXXX"
                  placeholderTextColor={theme.textTertiary}
                />

                <Text style={[styles.label, { color: theme.textSecondary }]}>Vehicle Type *</Text>
                <View style={styles.chipRow}>
                  {(
                    [
                      { id: 'BIKE' as const, label: 'Bike / Scooty' },
                      { id: 'AUTO' as const, label: 'Auto' },
                      { id: 'CAB' as const, label: 'Car / Taxi' },
                    ] as const
                  ).map((t) => (
                    <TouchableOpacity
                      key={t.id}
                      style={[
                        styles.chip,
                        { backgroundColor: theme.surface, borderColor: theme.cardBorder },
                        vehicleType === t.id && {
                          borderColor: theme.primary,
                          backgroundColor: theme.primaryMuted,
                        },
                      ]}
                      onPress={() => setVehicleType(t.id)}
                    >
                      <Text
                        style={[
                          styles.chipText,
                          { color: theme.textSecondary },
                          vehicleType === t.id && { color: theme.primary },
                        ]}
                      >
                        {t.label}
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>

                <Text style={[styles.label, { color: theme.textSecondary }]}>
                  Vehicle Registration *
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: theme.inputBg,
                      color: theme.textPrimary,
                      borderColor: theme.cardBorder,
                    },
                  ]}
                  value={vehicleReg}
                  onChangeText={setVehicleReg}
                  autoCapitalize="characters"
                  placeholder="RJ14AB1234"
                  placeholderTextColor={theme.textTertiary}
                />

                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.label, { color: theme.textSecondary }]}>Make</Text>
                    <TextInput
                      style={[
                        styles.input,
                        {
                          backgroundColor: theme.inputBg,
                          color: theme.textPrimary,
                          borderColor: theme.cardBorder,
                        },
                      ]}
                      value={vehicleMake}
                      onChangeText={setVehicleMake}
                      placeholder="Hero"
                      placeholderTextColor={theme.textTertiary}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.label, { color: theme.textSecondary }]}>Model</Text>
                    <TextInput
                      style={[
                        styles.input,
                        {
                          backgroundColor: theme.inputBg,
                          color: theme.textPrimary,
                          borderColor: theme.cardBorder,
                        },
                      ]}
                      value={vehicleModel}
                      onChangeText={setVehicleModel}
                      placeholder="Splendor"
                      placeholderTextColor={theme.textTertiary}
                    />
                  </View>
                </View>
              </>
            ) : (
              <>
                {!isHotelOwner ? (
                  <>
                    <Text style={[styles.label, { color: theme.textSecondary }]}>
                      Business type *
                    </Text>
                    <View style={styles.chipRow}>
                      {(
                        [
                          ['RESTAURANT', 'Restaurant'],
                          ['CAFE', 'Cafe'],
                          ['BAR', 'Bar & Lounge'],
                        ] as const
                      ).map(([value, label]) => (
                        <TouchableOpacity
                          key={value}
                          style={[
                            styles.chip,
                            { backgroundColor: theme.surface, borderColor: theme.cardBorder },
                            businessType === value && {
                              borderColor: theme.primary,
                              backgroundColor: theme.primaryMuted,
                            },
                          ]}
                          onPress={() => setBusinessType(value)}
                        >
                          <Text
                            style={[
                              styles.chipText,
                              { color: theme.textSecondary },
                              businessType === value && { color: theme.primary },
                            ]}
                          >
                            {label}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                  </>
                ) : null}
                <Text style={[styles.label, { color: theme.textSecondary }]}>
                  Hotel / Cafe / Restaurant Name *
                </Text>
                <TextInput
                  style={[
                    styles.input,
                    {
                      backgroundColor: theme.inputBg,
                      color: theme.textPrimary,
                      borderColor: theme.cardBorder,
                    },
                  ]}
                  value={hotelName}
                  onChangeText={setHotelName}
                  placeholder={isHotelOwner ? 'Property name' : 'Spice Hub Cafe'}
                  placeholderTextColor={theme.textTertiary}
                />
                <Text style={[styles.label, { color: theme.textSecondary }]}>
                  Outlet Address (Search or Pin on Map) *
                </Text>

                {/* Action buttons: GPS + Pin on Map */}
                <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10 }}>
                  <TouchableOpacity
                    style={{
                      flex: 1,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: theme.primaryMuted,
                      borderColor: theme.primary,
                      borderWidth: 1,
                      borderRadius: 10,
                      paddingVertical: 10,
                      paddingHorizontal: 8,
                    }}
                    onPress={handleFetchGpsLocation}
                    disabled={fetchingGps}
                  >
                    {fetchingGps ? (
                      <ActivityIndicator
                        size="small"
                        color={theme.primary}
                        style={{ marginRight: 6 }}
                      />
                    ) : (
                      <MaterialIcons
                        name="my-location"
                        size={18}
                        color={theme.primary}
                        style={{ marginRight: 6 }}
                      />
                    )}
                    <Text
                      style={{ color: theme.primary, fontWeight: '700', fontSize: 13 }}
                      numberOfLines={1}
                    >
                      {fetchingGps ? 'Locating…' : 'Use GPS'}
                    </Text>
                  </TouchableOpacity>

                  <TouchableOpacity
                    style={{
                      flex: 1,
                      flexDirection: 'row',
                      alignItems: 'center',
                      justifyContent: 'center',
                      backgroundColor: isDark ? 'rgba(59, 130, 246, 0.18)' : '#EFF6FF',
                      borderColor: '#2563EB',
                      borderWidth: 1,
                      borderRadius: 10,
                      paddingVertical: 10,
                      paddingHorizontal: 8,
                    }}
                    onPress={() => setIsMapModalVisible(true)}
                  >
                    <MaterialIcons
                      name="map"
                      size={18}
                      color="#2563EB"
                      style={{ marginRight: 6 }}
                    />
                    <Text
                      style={{ color: '#2563EB', fontWeight: '700', fontSize: 13 }}
                      numberOfLines={1}
                    >
                      Pick on Map
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Address Input Field with Autocomplete & Clear Button */}
                <View style={{ position: 'relative' }}>
                  <TextInput
                    style={[
                      styles.input,
                      {
                        backgroundColor: theme.inputBg,
                        color: theme.textPrimary,
                        borderColor: theme.cardBorder,
                        paddingRight: hotelAddress ? 40 : 12,
                      },
                    ]}
                    value={hotelAddress}
                    onChangeText={handleAddressSearch}
                    placeholder="Type address or search location..."
                    placeholderTextColor={theme.textTertiary}
                  />
                  {hotelAddress.length > 0 && (
                    <TouchableOpacity
                      style={{
                        position: 'absolute',
                        right: 10,
                        top: 12,
                        padding: 4,
                      }}
                      onPress={() => {
                        setHotelAddress('');
                        setGpsCoordinates(null);
                        setPlaceHits([]);
                      }}
                    >
                      <MaterialIcons name="cancel" size={18} color={theme.textTertiary} />
                    </TouchableOpacity>
                  )}
                </View>

                {/* Autocomplete Suggestions Dropdown */}
                {isSearchingPlaces && placeHits.length === 0 && (
                  <View
                    style={[
                      styles.autocompleteBox,
                      { backgroundColor: theme.surface, borderColor: theme.cardBorder },
                    ]}
                  >
                    <ActivityIndicator size="small" color={theme.primary} style={{ padding: 10 }} />
                  </View>
                )}

                {placeHits.length > 0 && (
                  <View
                    style={[
                      styles.autocompleteBox,
                      { backgroundColor: theme.surface, borderColor: theme.cardBorder },
                    ]}
                  >
                    {placeHits.map((hit, idx) => (
                      <TouchableOpacity
                        key={`${hit.latitude}-${hit.longitude}-${idx}`}
                        onPress={() => handleSelectPlaceHit(hit)}
                        style={[styles.autocompleteItem, { borderBottomColor: theme.cardBorder }]}
                      >
                        <MaterialIcons
                          name="place"
                          size={18}
                          color={theme.primary}
                          style={{ marginRight: 8, marginTop: 2 }}
                        />
                        <Text
                          style={[styles.autocompleteItemText, { color: theme.textPrimary }]}
                          numberOfLines={2}
                        >
                          {hit.label}
                        </Text>
                      </TouchableOpacity>
                    ))}
                  </View>
                )}

                {gpsCoordinates && (
                  <Text style={{ color: '#10B981', fontSize: 11, fontWeight: '600', marginTop: 4 }}>
                    ✓ Coordinates locked: {gpsCoordinates.latitude.toFixed(5)},{' '}
                    {gpsCoordinates.longitude.toFixed(5)}
                  </Text>
                )}
                <View style={styles.row}>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.label, { color: theme.textSecondary }]}>City</Text>
                    <TextInput
                      style={[
                        styles.input,
                        {
                          backgroundColor: theme.inputBg,
                          color: theme.textPrimary,
                          borderColor: theme.cardBorder,
                        },
                      ]}
                      value={hotelCity}
                      onChangeText={setHotelCity}
                      placeholder="Jaipur"
                      placeholderTextColor={theme.textTertiary}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={[styles.label, { color: theme.textSecondary }]}>Phone *</Text>
                    <TextInput
                      style={[
                        styles.input,
                        {
                          backgroundColor: theme.inputBg,
                          color: theme.textPrimary,
                          borderColor: theme.cardBorder,
                        },
                      ]}
                      value={hotelPhone}
                      onChangeText={setHotelPhone}
                      keyboardType="phone-pad"
                      placeholder="98XXXXXXXX"
                      placeholderTextColor={theme.textTertiary}
                    />
                  </View>
                </View>
              </>
            )}

            <Text style={[styles.label, { color: theme.textSecondary }]}>
              {isDriver
                ? 'License Photo *'
                : isHotelOwner
                  ? 'Property registration / ownership document *'
                  : 'Business / FSSAI Document *'}
            </Text>
            <TouchableOpacity
              style={[styles.uploadBtn, { backgroundColor: theme.surfaceMuted }]}
              onPress={pickDocument}
              disabled={uploading}
            >
              {uploading ? (
                <ActivityIndicator color={theme.primary} />
              ) : (
                <>
                  <Ionicons name="cloud-upload-outline" size={20} color={theme.textPrimary} />
                  <Text style={[styles.uploadText, { color: theme.textPrimary }]}>
                    {docNo ? 'Replace document' : 'Upload document photo'}
                  </Text>
                </>
              )}
            </TouchableOpacity>
            {docUri ? <Image source={{ uri: docUri }} style={styles.preview} /> : null}
            {docNo ? <Text style={styles.docOk}>Uploaded ✓ ({docNo})</Text> : null}

            <Text style={[styles.label, { color: theme.textSecondary }]}>Notes (optional)</Text>
            <TextInput
              style={[
                styles.input,
                {
                  backgroundColor: theme.inputBg,
                  color: theme.textPrimary,
                  borderColor: theme.cardBorder,
                  minHeight: 70,
                },
              ]}
              value={notes}
              onChangeText={setNotes}
              multiline
              placeholder="Anything admin should know"
              placeholderTextColor={theme.textTertiary}
            />

            <TouchableOpacity
              style={[
                styles.submitBtn,
                { backgroundColor: theme.primary },
                (submitting || uploading || pendingCount >= 5) && { opacity: 0.7 },
              ]}
              onPress={handleSubmit}
              disabled={submitting || uploading || pendingCount >= 5}
            >
              {submitting ? (
                <ActivityIndicator color="#FFF" />
              ) : (
                <Text style={styles.submitText}>
                  {!isAuthenticated
                    ? language === 'hi'
                      ? 'लॉगिन करके आवेदन सबमिट करें'
                      : 'Sign In to Submit Application'
                    : isDriver
                      ? hasApproved
                        ? 'Submit Another Vehicle'
                        : 'Submit for Admin Approval'
                      : hasApproved
                        ? 'Submit Another Outlet'
                        : 'Submit for Admin Approval'}
                </Text>
              )}
            </TouchableOpacity>
          </>
        </ScrollView>
      </FormKeyboardAvoid>

      {/* Pin on Map Modal */}
      <Modal
        visible={isMapModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setIsMapModalVisible(false)}
      >
        <View style={styles.modalOverlay}>
          <View
            style={[
              styles.modalSheet,
              { backgroundColor: theme.card, borderColor: theme.cardBorder },
            ]}
          >
            <View style={styles.modalHeader}>
              <View>
                <Text style={[styles.modalTitle, { color: theme.textPrimary }]}>
                  Pin Outlet on Map
                </Text>
                <Text style={{ fontSize: 12, color: theme.textSecondary, marginTop: 2 }}>
                  Drag map or tap location to set exact hotel / restaurant point
                </Text>
              </View>
              <TouchableOpacity
                onPress={() => setIsMapModalVisible(false)}
                style={styles.modalCloseBtn}
              >
                <MaterialIcons name="close" size={24} color={theme.textPrimary} />
              </TouchableOpacity>
            </View>

            <View style={styles.modalMapContent}>
              <LocationMapPicker
                label="Search or move pin"
                initialCoordinate={gpsCoordinates || undefined}
                initialAddress={hotelAddress}
                height={320}
                hideSearchInput={false}
                onSelect={handleMapPlaceSelect}
              />
            </View>

            <TouchableOpacity
              style={[styles.modalDoneBtn, { backgroundColor: theme.primary }]}
              onPress={() => setIsMapModalVisible(false)}
            >
              <Text style={styles.modalDoneBtnText}>Done</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: AppColors.background },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: AppColors.border,
    backgroundColor: AppColors.surface,
  },
  backBtn: { padding: 4 },
  headerTitle: {
    color: '#FFF',
    fontSize: 16,
    fontWeight: '700',
    flexShrink: 1,
    textAlign: 'center',
  },
  content: { padding: 16, paddingBottom: 40 },
  intro: { color: AppColors.textSecondary, fontSize: 13, lineHeight: 19, marginBottom: 16 },
  authCard: {
    borderWidth: 1,
    borderRadius: 14,
    padding: 16,
    marginBottom: 16,
  },
  authCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginBottom: 14,
  },
  authIconWrap: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 90, 31, 0.12)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  authCardTitle: {
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 3,
  },
  authCardSub: {
    fontSize: 12,
    lineHeight: 17,
  },
  authLoginBtn: {
    backgroundColor: '#FF5A1F',
    borderRadius: 10,
    paddingVertical: 10,
    paddingHorizontal: 16,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  authLoginBtnText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '700',
  },
  statusLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 14,
    borderRadius: 12,
    backgroundColor: AppColors.surface,
    marginBottom: 16,
  },
  statusLoadingText: { color: AppColors.textSecondary, fontSize: 13 },
  appsList: { marginBottom: 12, gap: 10 },
  appsListTitle: {
    color: '#FFF',
    fontSize: 14,
    fontWeight: '700',
    marginBottom: 4,
  },
  statusCard: {
    borderWidth: 1,
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  statusHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 6 },
  statusLabel: { fontSize: 16, fontWeight: '800' },
  statusHint: { color: AppColors.textSecondary, fontSize: 13, lineHeight: 18, marginBottom: 8 },
  statusMeta: { color: '#94A3B8', fontSize: 12, marginTop: 2 },
  adminNotes: { color: '#FCA5A5', fontSize: 13, marginTop: 8, lineHeight: 18 },
  summaryBox: {
    marginTop: 10,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: 'rgba(148,163,184,0.25)',
    gap: 4,
  },
  summaryLine: { color: '#E2E8F0', fontSize: 13 },
  cancelBtn: {
    marginTop: 14,
    backgroundColor: '#7F1D1D',
    paddingVertical: 11,
    borderRadius: 10,
    alignItems: 'center',
  },
  cancelText: { color: '#FFF', fontWeight: '700', fontSize: 13 },
  emptyStatus: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 12,
    borderRadius: 12,
    backgroundColor: AppColors.surface,
    marginBottom: 16,
  },
  emptyStatusText: { color: AppColors.textSecondary, fontSize: 13, flex: 1 },
  errorText: { color: '#FCA5A5', fontSize: 13, marginBottom: 8 },
  retryBtn: {
    alignSelf: 'flex-start',
    backgroundColor: '#334155',
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
  },
  retryText: { color: '#FFF', fontWeight: '700', fontSize: 12 },
  reapplyTitle: {
    color: '#FFF',
    fontSize: 15,
    fontWeight: '700',
    marginBottom: 4,
    marginTop: 4,
  },
  label: {
    color: AppColors.textSecondary,
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
    marginTop: 10,
  },
  input: {
    backgroundColor: AppColors.surface,
    borderWidth: 1,
    borderColor: AppColors.border,
    borderRadius: 10,
    color: '#FFF',
    paddingHorizontal: 12,
    paddingVertical: Platform.OS === 'ios' ? 12 : 10,
    fontSize: 14,
  },
  row: { flexDirection: 'row', gap: 10 },
  chipRow: { flexDirection: 'row', gap: 8 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: AppColors.border,
    backgroundColor: AppColors.surface,
  },
  chipActive: { borderColor: AppColors.primary, backgroundColor: AppColors.primary + '30' },
  chipText: { color: AppColors.textSecondary, fontWeight: '700', fontSize: 12 },
  chipTextActive: { color: AppColors.primary },
  uploadBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    backgroundColor: '#334155',
    paddingVertical: 12,
    borderRadius: 10,
  },
  uploadText: { color: '#FFF', fontWeight: '700' },
  preview: { width: '100%', height: 160, borderRadius: 10, marginTop: 10 },
  docOk: { color: '#10B981', marginTop: 8, fontSize: 12, fontWeight: '600' },
  submitBtn: {
    marginTop: 24,
    backgroundColor: AppColors.primary,
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: 'center',
  },
  submitText: { color: '#FFF', fontWeight: '800', fontSize: 15 },
  autocompleteBox: {
    borderWidth: 1,
    borderRadius: 10,
    marginTop: 6,
    overflow: 'hidden',
    maxHeight: 180,
  },
  autocompleteItem: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  autocompleteItemText: {
    flex: 1,
    fontSize: 13,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.7)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    borderTopWidth: 1,
    padding: 16,
    maxHeight: '90%',
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 12,
  },
  modalTitle: {
    fontSize: 17,
    fontWeight: '700',
  },
  modalCloseBtn: {
    padding: 4,
  },
  modalMapContent: {
    marginVertical: 8,
    borderRadius: 12,
    overflow: 'hidden',
  },
  modalDoneBtn: {
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 8,
  },
  modalDoneBtnText: {
    color: '#FFFFFF',
    fontWeight: '800',
    fontSize: 15,
  },
});
