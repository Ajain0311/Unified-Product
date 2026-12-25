import { DeliveryQueue } from './DeliveryQueue';
import { useModuleEnabled } from '../../config/businessModules';
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Switch,
  ActivityIndicator,
  Alert,
  Platform,
  RefreshControl,
  TextInput,
  AppState,
  AppStateStatus,
  Linking,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { FormKeyboardAvoid } from '../../components/common/FormKeyboardAvoid';
import { Ionicons } from '@expo/vector-icons';
import { useRoute, RouteProp } from '@react-navigation/native';
import { driverService, DriverProfile, DriverRideItem } from '../../services/driverService';
import { signalRService } from '../../services/signalr';
import { locationService } from '../../services/locationService';
import { useLanguageStore } from '../../store/languageStore';
import { useLegacyTheme, LegacyPalette } from '../../theme/themeStore';
import type { typography as Typography } from '../../theme/typography';
import { spacing } from '../../theme/spacing';
import { MainTabParamList } from '../../navigation/types';
import { RideLiveMap } from '../ride/components/RideLiveMap';
import { distanceText, minutesText } from '../ride/components/RidePanels';
import {
  getRideMapPhase,
  haversineMeters,
  isTerminalRideStatus,
  shouldRevealDestination,
  toLatLng,
  type LatLng,
} from '../ride/rideMapUtils';
import { remainingOnRoute, useRideRoute } from '../ride/useRideRoute';
import type { VehicleType } from '../../models/ride';
import { useTripLocation } from './useTripLocation';

const PLACE_EVERY_MS = 60000;

export const DriverHomeScreen: React.FC = () => {
  const { colors, typography } = useLegacyTheme();
  const { language } = useLanguageStore();
  const styles = React.useMemo(() => createStyles(colors, typography), [colors, typography]);

  const route = useRoute<RouteProp<MainTabParamList, 'DriverHome'>>();
  const [profile, setProfile] = useState<DriverProfile | null>(null);
  const foodEnabled = useModuleEnabled('food');
  const [onDelivery, setOnDelivery] = useState(false);
  const [isOnline, setIsOnline] = useState(false);
  const [activeRide, setActiveRide] = useState<any | null>(null);
  const [availableRides, setAvailableRides] = useState<DriverRideItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [isTogglingDuty, setIsTogglingDuty] = useState(false);
  const [startOtpInput, setStartOtpInput] = useState('');
  const [isStartingRide, setIsStartingRide] = useState(false);
  const alertedRideIdsRef = useRef<Set<number>>(new Set());

  /** Counts changes to the trip made on this phone, so an older server answer cannot undo them. */
  const tripChanges = useRef(0);
  const changeTrip = useCallback((next: any) => {
    tripChanges.current++;
    setActiveRide(next);
  }, []);

  const loadDriverData = useCallback(async () => {
    try {
      const p = await driverService.getProfile();
      setProfile(p);
      setIsOnline(p.isOnline);

      const changesBefore = tripChanges.current;
      // A failed request says nothing about the trip, so what is on screen stays as it is.
      const [active, available] = await Promise.allSettled([
        driverService.getActiveRide(),
        p.isOnline ? driverService.getAvailableRides() : Promise.resolve([]),
      ]);
      if (active.status === 'fulfilled') {
        if (tripChanges.current === changesBefore) setActiveRide(active.value ?? null);
      } else console.warn('[DriverHome] active ride fetch failed:', active.reason?.message);
      if (available.status === 'fulfilled') setAvailableRides(available.value);
      else console.warn('[DriverHome] available rides fetch failed:', available.reason?.message);
    } catch (e: any) {
      console.warn('[DriverHome] Error loading driver data:', e.message);
    } finally {
      setIsLoading(false);
      setIsRefreshing(false);
    }
  }, []);

  // Keep ride offers fresh while online (SignalR can miss events after role switch).
  const onTrip = activeRide !== null;
  useEffect(() => {
    if (!isOnline && !onTrip) return;
    const timer = setInterval(() => {
      loadDriverData();
      // Connecting also joins the offers and the trip again.
      if (!signalRService.isRideHubConnected()) void signalRService.connectRideHub();
    }, 8000);
    return () => clearInterval(timer);
  }, [isOnline, onTrip, loadDriverData]);

  // Requests can come from anywhere, so each one shows how far away its pickup is.
  const [myPlace, setMyPlace] = useState<LatLng | null>(null);
  const waiting = isOnline && !onTrip && !onDelivery;
  useEffect(() => {
    if (!waiting) return;
    let current = true;
    let busy = false;
    const look = async (ask: boolean) => {
      if (busy) return;
      busy = true;
      const place = await locationService.getQuickPosition(ask);
      busy = false;
      if (current && place) setMyPlace(place);
    };
    void look(true);
    const timer = setInterval(() => void look(false), PLACE_EVERY_MS);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [waiting]);
  const metersAway = (ride: { pickupLatitude?: number; pickupLongitude?: number }) => {
    const pickup = toLatLng(ride.pickupLatitude, ride.pickupLongitude);
    return myPlace && pickup ? haversineMeters(myPlace, pickup) : null;
  };
  const awayText = (ride: { pickupLatitude?: number; pickupLongitude?: number }) => {
    const meters = metersAway(ride);
    if (meters === null) return null;
    return language === 'hi'
      ? `पिकअप आपसे लगभग ${distanceText(meters)} दूर`
      : `Pickup about ${distanceText(meters)} from you`;
  };
  const nearestFirst = [...availableRides].sort(
    (a, b) => (metersAway(a) ?? Infinity) - (metersAway(b) ?? Infinity) || 0,
  );

  const mapPhase = getRideMapPhase(activeRide?.status);
  const isTripStarted = mapPhase === 'to_destination';
  const revealDestination = shouldRevealDestination(mapPhase);
  const pickupCoords = useMemo(
    () => toLatLng(activeRide?.pickupLatitude, activeRide?.pickupLongitude),
    [activeRide?.pickupLatitude, activeRide?.pickupLongitude],
  );
  const dropoffCoords = useMemo(
    () =>
      revealDestination
        ? toLatLng(activeRide?.dropoffLatitude, activeRide?.dropoffLongitude)
        : null,
    [revealDestination, activeRide?.dropoffLatitude, activeRide?.dropoffLongitude],
  );
  const targetCoords = isTripStarted ? dropoffCoords : pickupCoords;

  // Shared for as long as the trip runs, whatever the duty switch says: the passenger needs it.
  const isTracked = mapPhase === 'to_pickup' || isTripStarted;
  const tripLocation = useTripLocation(isTracked ? activeRide.id : null);
  const tripRoute = useRideRoute({
    phase: mapPhase,
    pickup: pickupCoords,
    dropoff: dropoffCoords,
    captain: tripLocation.fix,
  });

  const navigationDistanceText = (() => {
    if (!tripLocation.fix || !targetCoords) return null;
    const remaining = remainingOnRoute(tripRoute, tripLocation.fix);
    if (remaining)
      return `${distanceText(remaining.meters)} · ${minutesText(remaining.seconds, 'en')}`;
    return `About ${distanceText(haversineMeters(tripLocation.fix, targetCoords))}`;
  })();

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadDriverData();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadDriverData]);

  // AppState listener: synchronize available rides on background-to-foreground resume
  useEffect(() => {
    const subscription = AppState.addEventListener('change', (nextAppState: AppStateStatus) => {
      if (nextAppState === 'active') {
        loadDriverData();
      }
    });

    return () => {
      subscription.remove();
    };
  }, [loadDriverData]);

  const acceptingRide = useRef(false);
  const handleAcceptRide = async (rideId: number) => {
    if (acceptingRide.current || activeRide) return;
    acceptingRide.current = true;
    try {
      const updatedRide = await driverService.acceptRide(rideId);
      changeTrip(updatedRide);
      setAvailableRides((prev) => prev.filter((r) => r.id !== rideId));
      void loadDriverData();
      Alert.alert('Trip Accepted! 🚖', `Ride #${updatedRide.rideNumber} is now assigned to you.`);
    } catch (e: any) {
      setAvailableRides((prev) => prev.filter((r) => r.id !== rideId));
      Alert.alert(
        'Ride Unavailable',
        e.message || 'This ride has already been accepted by another driver.',
      );
      await loadDriverData();
    } finally {
      acceptingRide.current = false;
    }
  };

  // Deep-link handling: if launched via push notification with a focusRideId
  useEffect(() => {
    const focusRideId = route.params?.focusRideId;
    if (!focusRideId) return;

    const checkAndPromptRide = async () => {
      try {
        // If driver was offline when opening push, bring them online so they can accept
        if (!isOnline) {
          try {
            await driverService.toggleOnline(true);
            setIsOnline(true);
          } catch {
            // Non-blocking if toggle fails
          }
        }

        const available = await driverService.getAvailableRides();
        setAvailableRides(available);
        const matched = available.find((r) => r.id === focusRideId);
        if (matched) {
          if (!alertedRideIdsRef.current.has(matched.id)) {
            alertedRideIdsRef.current.add(matched.id);
            Alert.alert(
              '🚖 Ride Request',
              [
                `Ride #${matched.rideNumber}`,
                `Pickup: ${matched.pickupAddress}`,
                awayText(matched),
                `Drop: ${matched.dropoffAddress}`,
                `Fare: ₹${matched.fare}`,
              ]
                .filter(Boolean)
                .join('\n'),
              [
                { text: 'Ignore', style: 'cancel' },
                { text: 'Accept Trip', onPress: () => handleAcceptRide(matched.id) },
              ],
            );
          }
        } else {
          Alert.alert(
            'Ride Notice',
            'This ride is no longer available, has expired, or has already been accepted.',
          );
        }
      } catch {
        Alert.alert('Ride Notice', 'This ride is no longer available.');
      }
    };

    checkAndPromptRide();
  }, [route.params?.focusRideId]);

  // Stay in the group that receives ride offers for as long as this screen exists.
  useEffect(() => {
    void signalRService.joinDriversPool();
    return () => {
      void signalRService.leaveDriversPool();
    };
  }, []);

  const activeRideId: number | null = activeRide?.id ?? null;
  useEffect(() => {
    if (!activeRideId) return;
    signalRService.joinRide(activeRideId).catch(() => {});
    return () => {
      signalRService.leaveRide(activeRideId).catch(() => {});
    };
  }, [activeRideId]);

  // Real-time ride offers and changes to the active trip (rides only)
  const knownVehicleType = profile?.vehicle?.type?.trim().toUpperCase() as VehicleType | undefined;
  const vehicleType = (knownVehicleType || 'BIKE') as VehicleType;
  const liveRefs = useRef({
    awayText,
    handleAcceptRide,
    isOnline,
    knownVehicleType,
  });
  useEffect(() => {
    liveRefs.current = { awayText, handleAcceptRide, isOnline, knownVehicleType };
  });
  useEffect(() => {
    const forget = (rideId: number) => {
      alertedRideIdsRef.current.add(rideId);
      setAvailableRides((prev) => prev.filter((r) => r.id !== rideId));
    };
    const stops = [
      signalRService.onRideStatusChanged((event) => {
        if (!activeRideId || event.rideId !== activeRideId) return;
        tripChanges.current++;
        setActiveRide((prev: any) => (prev ? { ...prev, status: event.status } : null));
        if (isTerminalRideStatus(event.status)) loadDriverData();
      }),

      signalRService.onRideRequested((incoming: any) => {
        if (!incoming) return;
        // Offers go to every captain; keep only those for this captain's vehicle once known.
        const currentVehicle = liveRefs.current.knownVehicleType;
        if (
          currentVehicle &&
          (incoming.vehicleType || 'BIKE').toUpperCase() !== currentVehicle
        ) {
          return;
        }

        // Mark incoming as alerted to deduplicate with incoming push notifications
        if (alertedRideIdsRef.current.has(incoming.id)) return;
        alertedRideIdsRef.current.add(incoming.id);

        const fare = incoming.fare || incoming.estimatedFare || 0;
        setAvailableRides((prev) => {
          if (prev.some((r) => r.id === incoming.id)) return prev;
          const mapped: DriverRideItem = {
            id: incoming.id,
            rideNumber: incoming.rideNumber,
            pickupAddress: incoming.pickupAddress,
            dropoffAddress: incoming.dropoffAddress,
            fare,
            estimatedFare: fare,
            distanceKm: incoming.distanceKm,
            vehicleType: incoming.vehicleType || 'BIKE',
            status: incoming.status || 'REQUESTED',
            customerName: incoming.customerName || 'Customer',
            pickupLatitude: incoming.pickupLatitude,
            pickupLongitude: incoming.pickupLongitude,
            dropoffLatitude: incoming.dropoffLatitude,
            dropoffLongitude: incoming.dropoffLongitude,
            createdAt: incoming.createdAt || new Date().toISOString(),
          };
          return [mapped, ...prev];
        });

        if (liveRefs.current.isOnline && !onDelivery && !activeRideId) {
          Alert.alert(
            '🔔 New Ride Request Available!',
            [
              `Ride #${incoming.rideNumber}`,
              `Pickup: ${incoming.pickupAddress}`,
              liveRefs.current.awayText(incoming),
              `Estimated Fare: ₹${fare}`,
            ]
              .filter(Boolean)
              .join('\n'),
            [
              { text: 'Ignore', style: 'cancel' },
              {
                text: 'Accept Trip',
                onPress: () => liveRefs.current.handleAcceptRide(incoming.id),
              },
            ],
          );
        }
      }),

      // Another captain was faster; clear alerted flag so a later unassign can re-alert this captain.
      signalRService.onRideAcceptedByOther((data: any) => {
        if (!data?.rideId) return;
        alertedRideIdsRef.current.delete(data.rideId);
        setAvailableRides((prev) => prev.filter((r) => r.id !== data.rideId));
      }),

      signalRService.onRideCancelled((data: any) => {
        if (!data?.rideId) return;
        forget(data.rideId);
        if (data.rideId !== activeRideId) return;
        changeTrip(null);
        Alert.alert('Ride Cancelled', 'The customer has cancelled this ride request.');
        loadDriverData();
      }),

      // No captain accepted within 5 minutes
      signalRService.onRideExpired((data: any) => {
        if (!data?.rideId) return;
        forget(data.rideId);
        if (data.rideId !== activeRideId) return;
        changeTrip(null);
        loadDriverData();
      }),
    ];
    return () => stops.forEach((stop) => stop());
  }, [activeRideId, onDelivery, loadDriverData, changeTrip]);

  const handleToggleOnline = async (val: boolean) => {
    setIsTogglingDuty(true);
    try {
      const updatedStatus = await driverService.toggleOnline(val);
      setIsOnline(updatedStatus);
      if (updatedStatus) {
        const available = await driverService.getAvailableRides();
        setAvailableRides(available);
      } else {
        setAvailableRides([]);
      }
    } catch (e: any) {
      Alert.alert('Duty Toggle Failed', e.message || 'Could not update online status');
      setIsOnline(!val);
    } finally {
      setIsTogglingDuty(false);
    }
  };

  const handleMarkArriving = async () => {
    if (!activeRide) return;
    try {
      await driverService.markArriving(activeRide.id);
      changeTrip({ ...activeRide, status: 'ARRIVING' });
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Could not update status');
    }
  };

  const handleStartRide = async () => {
    if (!activeRide) return;
    if (!/^\d{4}$/.test(startOtpInput)) {
      Alert.alert('Invalid OTP', 'Please ask the passenger for their 4-digit ride OTP');
      return;
    }

    setIsStartingRide(true);
    try {
      await driverService.startRide(activeRide.id, startOtpInput);
      changeTrip({ ...activeRide, status: 'STARTED' });
      setStartOtpInput('');
      Alert.alert('Trip Started!', 'Drive safely towards the destination.');
    } catch (e: any) {
      Alert.alert(
        'OTP Verification Failed',
        e.message || 'Incorrect ride OTP code. Please verify with passenger.',
      );
    } finally {
      setIsStartingRide(false);
    }
  };

  const handleCompleteRide = async () => {
    if (!activeRide) return;
    try {
      await driverService.completeRide(activeRide.id);
      Alert.alert('Trip Completed! 🎉', `Fare settled: ₹${activeRide.estimatedFare}`);
      changeTrip(null);
      loadDriverData();
    } catch (e: any) {
      Alert.alert('Error', e.message || 'Could not complete ride');
    }
  };

  const handleCancelRide = async () => {
    if (!activeRide) return;
    Alert.alert('Cancel Trip', 'Are you sure you want to cancel this trip?', [
      { text: 'No', style: 'cancel' },
      {
        text: 'Cancel Trip',
        style: 'destructive',
        onPress: async () => {
          try {
            alertedRideIdsRef.current.add(activeRide.id);
            await driverService.cancelRide(activeRide.id, 'Driver cancelled');
            changeTrip(null);
            loadDriverData();
          } catch (e: any) {
            alertedRideIdsRef.current.delete(activeRide.id);
            Alert.alert('Error', e.message || 'Could not cancel ride');
          }
        },
      },
    ]);
  };

  const callPassenger = () => {
    const number = String(activeRide?.customerPhone ?? '').replace(/[^\d+]/g, '');
    Linking.openURL(`tel:${number}`).catch(() => Alert.alert('Passenger number', number));
  };

  const openDirectionsInExternalApp = (lat: number, lng: number, label: string) => {
    Alert.alert(
      'Open external maps?',
      'In-app live map is the default. External maps is only a fallback.',
      [
        { text: 'Stay in app', style: 'cancel' },
        {
          text: 'Open Maps',
          onPress: () => {
            const url = Platform.select({
              ios: `maps:0,0?q=${encodeURIComponent(label)}@${lat},${lng}`,
              android: `geo:0,0?q=${lat},${lng}(${encodeURIComponent(label)})`,
              default: `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`,
            });
            if (url) {
              Linking.openURL(url).catch(() => {
                Alert.alert('Navigation Error', 'Could not open native maps application.');
              });
            }
          },
        },
      ],
    );
  };

  if (isLoading) {
    return (
      <SafeAreaView style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#3B82F6" />
        <Text style={styles.loadingText}>Connecting to Driver Network...</Text>
      </SafeAreaView>
    );
  }

  const vehicleText = profile?.vehicle
    ? `${profile.vehicle.make} ${profile.vehicle.model} (${profile.vehicle.registrationNumber})`
    : 'Vehicle Assigned';

  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={styles.safeArea}>
      <FormKeyboardAvoid>
        <ScrollView
          contentContainerStyle={styles.container}
          keyboardShouldPersistTaps="handled"
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={() => {
                setIsRefreshing(true);
                loadDriverData();
              }}
              tintColor="#3B82F6"
            />
          }
        >
          {/* Driver Header Card */}
          <View style={styles.headerCard}>
            <View style={styles.profileRow}>
              <View style={styles.driverAvatar}>
                <Ionicons name="car-sport" size={28} color="#FFFFFF" />
              </View>
              <View style={styles.driverDetails}>
                <Text style={styles.driverName}>{profile?.fullName || 'Active Driver'}</Text>
                <Text style={styles.vehicleSubtitle}>{vehicleText}</Text>
                <View style={styles.ratingBadge}>
                  <Ionicons name="star" size={13} color="#F59E0B" />
                  <Text style={styles.ratingText}>{profile?.rating.toFixed(1) || '4.9'}</Text>
                  <Text style={styles.tripsText}>• {profile?.totalRides || 0} trips</Text>
                </View>
              </View>

              {/* Online Toggle */}
              <View style={styles.toggleContainer}>
                <Text style={[styles.toggleLabel, { color: isOnline ? '#10B981' : '#94A3B8' }]}>
                  {isOnline ? 'ONLINE' : 'OFFLINE'}
                </Text>
                {isTogglingDuty ? (
                  <ActivityIndicator size="small" color="#3B82F6" />
                ) : (
                  <Switch
                    value={isOnline}
                    onValueChange={handleToggleOnline}
                    trackColor={{ false: '#334155', true: '#10B98150' }}
                    thumbColor={isOnline ? '#10B981' : '#64748B'}
                  />
                )}
              </View>
            </View>
          </View>

          {/* Active Trip Section */}
          {foodEnabled && !activeRide && (
            <DeliveryQueue online={isOnline} onAssignment={setOnDelivery} />
          )}
          {activeRide && (
            <View style={styles.activeRideCard}>
              <View style={styles.activeRideHeader}>
                <View style={styles.activeStatusPill}>
                  <View style={styles.liveDot} />
                  <Text style={styles.activeStatusText}>ACTIVE TRIP — {activeRide.status}</Text>
                </View>
                <Text style={styles.activeFareText}>₹{activeRide.estimatedFare}</Text>
              </View>

              {activeRide.customerPhone ? (
                <View style={styles.passengerContact}>
                  <Ionicons name="person-circle" size={34} color="#3B82F6" />
                  <Text style={styles.passengerContactName} numberOfLines={1}>
                    {activeRide.customerName || (language === 'hi' ? 'यात्री' : 'Passenger')}
                  </Text>
                  <TouchableOpacity
                    style={styles.callPassengerBtn}
                    onPress={callPassenger}
                    accessibilityRole="button"
                    accessibilityLabel={language === 'hi' ? 'यात्री को कॉल करें' : 'Call passenger'}
                  >
                    <Ionicons name="call" size={20} color="#FFFFFF" />
                  </TouchableOpacity>
                </View>
              ) : null}

              <View style={styles.routeContainer}>
                <View style={styles.stopRow}>
                  <Ionicons name="radio-button-on" size={18} color="#10B981" />
                  <View style={styles.stopDetails}>
                    <Text style={styles.stopLabel}>PICKUP LOCATION</Text>
                    <Text style={styles.stopAddress} numberOfLines={2}>
                      {activeRide.pickupAddress}
                    </Text>
                    {pickupCoords ? (
                      <Text style={styles.stopCoordsText}>
                        GPS: {Number(activeRide.pickupLatitude).toFixed(5)},{' '}
                        {Number(activeRide.pickupLongitude).toFixed(5)}
                      </Text>
                    ) : null}
                  </View>
                </View>
                {revealDestination ? (
                  <>
                    <View style={styles.routeDivider} />
                    <View style={styles.stopRow}>
                      <Ionicons name="location" size={18} color="#EF4444" />
                      <View style={styles.stopDetails}>
                        <Text style={styles.stopLabel}>DESTINATION</Text>
                        <Text style={styles.stopAddress} numberOfLines={2}>
                          {activeRide.dropoffAddress}
                        </Text>
                      </View>
                    </View>
                  </>
                ) : (
                  <>
                    <View style={styles.routeDivider} />
                    <View style={styles.stopRow}>
                      <Ionicons name="lock-closed" size={18} color="#94A3B8" />
                      <View style={styles.stopDetails}>
                        <Text style={styles.stopLabel}>DESTINATION</Text>
                        <Text style={styles.stopAddress}>
                          Hidden until passenger OTP is verified
                        </Text>
                      </View>
                    </View>
                  </>
                )}
              </View>

              {/* Captain Live Navigation Map */}
              <View style={styles.captainMapWrapper}>
                <View style={styles.mapHeaderRow}>
                  <View style={styles.mapHeaderTitleRow}>
                    <Ionicons name="navigate-circle" size={18} color="#3B82F6" />
                    <Text style={styles.mapSectionTitle} numberOfLines={1}>
                      {isTripStarted ? 'Navigation to Dropoff' : 'Navigation to Pickup'}
                    </Text>
                  </View>
                  {navigationDistanceText ? (
                    <View
                      style={[
                        styles.distanceBadge,
                        isTripStarted && { backgroundColor: '#3B82F620' },
                      ]}
                    >
                      <Ionicons
                        name="speedometer-outline"
                        size={13}
                        color={isTripStarted ? '#3B82F6' : '#10B981'}
                      />
                      <Text
                        style={[styles.distanceBadgeText, isTripStarted && { color: '#3B82F6' }]}
                      >
                        {navigationDistanceText}
                      </Text>
                    </View>
                  ) : null}
                </View>

                {tripLocation.bgError ? (
                  <TouchableOpacity
                    style={styles.locationProblem}
                    onPress={() => locationService.openDeviceSettings()}
                    accessibilityRole="button"
                  >
                    <Ionicons name="notifications-off-outline" size={18} color="#B45309" />
                    <Text style={styles.locationProblemText}>
                      Background GPS notification off: {tripLocation.bgError}
                    </Text>
                  </TouchableOpacity>
                ) : tripLocation.bgActive ? (
                  <View
                    style={[
                      styles.locationProblem,
                      { backgroundColor: '#ECFDF5', borderColor: '#A7F3D0' },
                    ]}
                  >
                    <Ionicons name="radio-outline" size={16} color="#047857" />
                    <Text style={[styles.locationProblemText, { color: '#065F46' }]}>
                      Live background GPS sharing is active
                    </Text>
                  </View>
                ) : null}

                {tripLocation.problem ? (
                  <TouchableOpacity
                    style={styles.locationProblem}
                    onPress={() =>
                      tripLocation.problem === 'gps'
                        ? locationService.promptEnableGps()
                        : locationService.openDeviceSettings()
                    }
                    accessibilityRole="button"
                  >
                    <Ionicons name="warning" size={18} color="#B45309" />
                    <Text style={styles.locationProblemText}>
                      {tripLocation.problem === 'gps'
                        ? language === 'hi'
                          ? 'ग्राहक आपको मैप पर नहीं देख पा रहे। GPS चालू करने के लिए टैप करें।'
                          : 'The passenger cannot see you on the map. Tap to turn on GPS.'
                        : language === 'hi'
                          ? 'ग्राहक आपको मैप पर नहीं देख पा रहे। लोकेशन की अनुमति देने के लिए टैप करें।'
                          : 'The passenger cannot see you on the map. Tap to allow location.'}
                    </Text>
                  </TouchableOpacity>
                ) : null}

                {!pickupCoords && !dropoffCoords ? (
                  <View style={styles.mapFallbackCard}>
                    <Ionicons name="alert-circle-outline" size={22} color="#F59E0B" />
                    <Text style={styles.mapFallbackText}>
                      GPS coordinates unavailable or invalid. Please refer to written address above.
                    </Text>
                  </View>
                ) : (
                  <View style={styles.nativeMapContainer}>
                    <RideLiveMap
                      phase={mapPhase}
                      pickup={pickupCoords}
                      dropoff={dropoffCoords}
                      captain={tripLocation.fix}
                      vehicleType={vehicleType}
                      route={tripRoute}
                      insideScroll
                    />
                    {targetCoords ? (
                      <TouchableOpacity
                        style={styles.openExternalNavBtn}
                        onPress={() =>
                          openDirectionsInExternalApp(
                            targetCoords.latitude,
                            targetCoords.longitude,
                            isTripStarted ? activeRide.dropoffAddress : activeRide.pickupAddress,
                          )
                        }
                        accessibilityLabel="Open external maps fallback"
                      >
                        <Ionicons name="navigate-outline" size={14} color="#FFFFFF" />
                        <Text style={styles.openExternalNavText}>External maps (optional)</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                )}
              </View>

              {/* Trip Action Controls */}
              {activeRide.status === 'ACCEPTED' && (
                <View style={styles.tripActions}>
                  <TouchableOpacity style={styles.arrivingBtn} onPress={handleMarkArriving}>
                    <Ionicons name="navigate-outline" size={18} color="#FFFFFF" />
                    <Text style={styles.btnText}>Arrived at Pickup</Text>
                  </TouchableOpacity>
                  <TouchableOpacity style={styles.cancelTripBtn} onPress={handleCancelRide}>
                    <Text style={styles.cancelBtnText}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              )}

              {activeRide.status === 'ARRIVING' && (
                <View style={styles.otpVerifyContainer}>
                  <Text style={styles.otpPrompt}>Ask Passenger for 4-Digit Ride OTP:</Text>
                  <View style={styles.otpInputRow}>
                    <TextInput
                      style={styles.otpTextInput}
                      placeholder="Enter OTP (e.g. 4829)"
                      placeholderTextColor="#64748B"
                      keyboardType="number-pad"
                      maxLength={4}
                      value={startOtpInput}
                      onChangeText={setStartOtpInput}
                    />
                    <TouchableOpacity
                      style={[styles.startTripBtn, isStartingRide && styles.btnDisabled]}
                      onPress={handleStartRide}
                      disabled={isStartingRide}
                    >
                      {isStartingRide ? (
                        <ActivityIndicator size="small" color="#FFFFFF" />
                      ) : (
                        <Text style={styles.btnText}>Verify & Start</Text>
                      )}
                    </TouchableOpacity>
                  </View>
                  <TouchableOpacity style={styles.cancelTripBtn} onPress={handleCancelRide}>
                    <Text style={styles.cancelBtnText}>Cancel</Text>
                  </TouchableOpacity>
                </View>
              )}

              {activeRide.status === 'STARTED' && (
                <View style={styles.tripActions}>
                  <TouchableOpacity style={styles.completeTripBtn} onPress={handleCompleteRide}>
                    <Ionicons name="checkmark-circle-outline" size={20} color="#FFFFFF" />
                    <Text style={styles.btnText}>
                      Complete Trip & Collect ₹{activeRide.estimatedFare}
                    </Text>
                  </TouchableOpacity>
                </View>
              )}

              <View style={styles.mapNoticeRow}>
                <Ionicons name="information-circle-outline" size={14} color="#94A3B8" />
                <Text style={styles.mapNoticeText}>
                  Turn-by-turn road navigation is powered by live device GPS.
                </Text>
              </View>
            </View>
          )}

          {/* Offline Warning Banner */}
          {!isOnline && (
            <View style={styles.offlineBanner}>
              <Ionicons name="cloud-offline-outline" size={22} color="#F59E0B" />
              <View style={styles.offlineBannerText}>
                <Text style={styles.offlineTitle}>You are currently OFFLINE</Text>
                <Text style={styles.offlineSubtitle}>
                  Switch duty to Online above to receive ride requests.
                </Text>
              </View>
            </View>
          )}

          {/* Live Available Trip Requests */}
          {isOnline && !onDelivery && !activeRide && (
            <View style={styles.availableSection}>
              <View style={styles.sectionHeader}>
                <Text style={styles.sectionTitle}>Available Trips</Text>
                <View style={styles.countBadge}>
                  <Text style={styles.countBadgeText}>{availableRides.length}</Text>
                </View>
              </View>

              {availableRides.length === 0 ? (
                <View style={styles.emptyRequestsCard}>
                  <ActivityIndicator size="small" color="#3B82F6" style={{ marginBottom: 12 }} />
                  <Text style={styles.emptyRequestsTitle}>Listening for ride requests...</Text>
                  <Text style={styles.emptyRequestsSubtitle}>
                    Stay on this screen. New passenger booking requests will pop up here instantly.
                  </Text>
                </View>
              ) : (
                nearestFirst.map((ride) => (
                  <View key={ride.id} style={styles.requestCard}>
                    <View style={styles.requestCardHeader}>
                      <View style={styles.passengerRow}>
                        <Ionicons name="person-circle" size={24} color="#3B82F6" />
                        <Text style={styles.passengerName}>{ride.customerName}</Text>
                      </View>
                      <Text style={styles.fareTag}>₹{ride.fare}</Text>
                    </View>

                    <View style={styles.requestRoute}>
                      <View style={styles.routeItem}>
                        <Ionicons name="radio-button-on" size={14} color="#10B981" />
                        <Text style={styles.routeAddress} numberOfLines={1}>
                          {ride.pickupAddress}
                        </Text>
                      </View>
                      {awayText(ride) ? (
                        <Text style={styles.awayText}>{awayText(ride)}</Text>
                      ) : null}
                      <View style={styles.routeItem}>
                        <Ionicons name="location" size={14} color="#EF4444" />
                        <Text style={styles.routeAddress} numberOfLines={1}>
                          {ride.dropoffAddress}
                        </Text>
                        {ride.distanceKm ? (
                          <Text style={styles.tripLengthText}>
                            {distanceText(Number(ride.distanceKm) * 1000)}
                          </Text>
                        ) : null}
                      </View>
                    </View>

                    <TouchableOpacity
                      style={styles.acceptBtn}
                      activeOpacity={0.8}
                      onPress={() => handleAcceptRide(ride.id)}
                    >
                      <Ionicons name="checkmark-circle" size={18} color="#FFFFFF" />
                      <Text style={styles.acceptBtnText}>ACCEPT TRIP</Text>
                    </TouchableOpacity>
                  </View>
                ))
              )}
            </View>
          )}
        </ScrollView>
      </FormKeyboardAvoid>
    </SafeAreaView>
  );
};

const createStyles = (colors: LegacyPalette, typography: typeof Typography) =>
  StyleSheet.create({
    safeArea: {
      flex: 1,
      backgroundColor: colors.background,
    },
    loadingContainer: {
      flex: 1,
      backgroundColor: colors.background,
      justifyContent: 'center',
      alignItems: 'center',
    },
    loadingText: {
      ...typography.bodySm,
      color: colors.textSecondary,
      marginTop: spacing.md,
    },
    container: {
      padding: spacing.md,
      paddingBottom: spacing.xxl,
    },
    headerCard: {
      backgroundColor: colors.surface,
      borderRadius: 20,
      padding: spacing.md,
      marginBottom: spacing.md,
      borderWidth: 1,
      borderColor: colors.border,
      ...Platform.select({
        ios: {
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 4 },
          shadowOpacity: 0.1,
          shadowRadius: 8,
        },
        android: { elevation: 4 },
        web: { boxShadow: '0 4px 12px rgba(0,0,0,0.05)' } as any,
      }),
    },
    profileRow: {
      flexDirection: 'row',
      alignItems: 'center',
    },
    driverAvatar: {
      width: 50,
      height: 50,
      borderRadius: 14,
      backgroundColor: '#3B82F6',
      alignItems: 'center',
      justifyContent: 'center',
      marginRight: spacing.md,
    },
    driverDetails: {
      flex: 1,
    },
    driverName: {
      ...typography.h4,
      color: colors.textPrimary,
    },
    vehicleSubtitle: {
      ...typography.caption,
      color: colors.textSecondary,
      marginTop: 2,
    },
    ratingBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: 4,
    },
    ratingText: {
      fontSize: 12,
      fontWeight: '700',
      color: '#F59E0B',
      marginLeft: 3,
    },
    tripsText: {
      fontSize: 11,
      color: colors.textTertiary,
      marginLeft: 6,
    },
    toggleContainer: {
      alignItems: 'center',
      marginLeft: spacing.sm,
    },
    toggleLabel: {
      fontSize: 10,
      fontWeight: '800',
      letterSpacing: 0.5,
      marginBottom: 4,
    },
    activeRideCard: {
      backgroundColor: colors.surface,
      borderRadius: 20,
      padding: spacing.md,
      marginBottom: spacing.md,
      borderWidth: 1.5,
      borderColor: '#3B82F6',
      ...Platform.select({
        ios: {
          shadowColor: '#3B82F6',
          shadowOffset: { width: 0, height: 4 },
          shadowOpacity: 0.15,
          shadowRadius: 8,
        },
        android: { elevation: 6 },
        web: { boxShadow: '0 4px 16px rgba(59,130,246,0.15)' } as any,
      }),
    },
    activeRideHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: spacing.md,
    },
    activeStatusPill: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: '#3B82F620',
      paddingHorizontal: 10,
      paddingVertical: 5,
      borderRadius: 8,
    },
    liveDot: {
      width: 8,
      height: 8,
      borderRadius: 4,
      backgroundColor: '#3B82F6',
      marginRight: 6,
    },
    activeStatusText: {
      fontSize: 11,
      fontWeight: '800',
      color: '#3B82F6',
    },
    activeFareText: {
      ...typography.h3,
      color: '#10B981',
    },
    routeContainer: {
      backgroundColor: colors.surfaceSecondary,
      borderRadius: 14,
      padding: spacing.md,
      marginBottom: spacing.md,
    },
    stopRow: {
      flexDirection: 'row',
      alignItems: 'flex-start',
    },
    stopDetails: {
      marginLeft: spacing.sm,
      flex: 1,
    },
    stopLabel: {
      fontSize: 10,
      fontWeight: '800',
      color: colors.textTertiary,
      letterSpacing: 0.5,
    },
    stopAddress: {
      ...typography.bodySm,
      color: colors.textPrimary,
      marginTop: 2,
    },
    routeDivider: {
      height: 14,
      width: 1.5,
      backgroundColor: colors.border,
      marginLeft: 8,
      marginVertical: 4,
    },
    tripActions: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    arrivingBtn: {
      flex: 1,
      backgroundColor: '#3B82F6',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: spacing.md,
      borderRadius: 12,
      gap: 6,
    },
    completeTripBtn: {
      flex: 1,
      backgroundColor: '#10B981',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: spacing.md,
      borderRadius: 12,
      gap: 6,
    },
    cancelTripBtn: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
      borderRadius: 12,
      borderWidth: 1,
      borderColor: '#EF444450',
      alignItems: 'center',
      justifyContent: 'center',
    },
    cancelBtnText: {
      fontSize: 13,
      fontWeight: '600',
      color: '#EF4444',
    },
    btnText: {
      fontSize: 14,
      fontWeight: '700',
      color: '#FFFFFF',
    },
    btnDisabled: {
      opacity: 0.6,
    },
    otpVerifyContainer: {
      marginBottom: spacing.xs,
    },
    otpPrompt: {
      ...typography.bodySm,
      fontWeight: '600',
      color: colors.textPrimary,
      marginBottom: spacing.xs,
    },
    otpInputRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginBottom: spacing.sm,
    },
    otpTextInput: {
      flex: 1,
      backgroundColor: colors.surfaceSecondary,
      borderWidth: 1,
      borderColor: colors.border,
      borderRadius: 12,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      color: colors.textPrimary,
      fontSize: 15,
    },
    startTripBtn: {
      backgroundColor: '#10B981',
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm + 2,
      borderRadius: 12,
      alignItems: 'center',
      justifyContent: 'center',
    },
    mapNoticeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      marginTop: spacing.sm,
      paddingTop: spacing.xs,
    },
    mapNoticeText: {
      fontSize: 11,
      color: colors.textTertiary,
      marginLeft: 4,
    },
    offlineBanner: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: '#F59E0B15',
      borderWidth: 1,
      borderColor: '#F59E0B40',
      padding: spacing.md,
      borderRadius: 16,
      marginBottom: spacing.md,
    },
    offlineBannerText: {
      marginLeft: spacing.md,
      flex: 1,
    },
    offlineTitle: {
      ...typography.h4,
      color: '#F59E0B',
    },
    offlineSubtitle: {
      ...typography.caption,
      color: colors.textSecondary,
      marginTop: 2,
    },
    availableSection: {
      marginTop: spacing.xs,
    },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      marginBottom: spacing.md,
    },
    sectionTitle: {
      ...typography.h3,
      color: colors.textPrimary,
    },
    countBadge: {
      backgroundColor: '#3B82F625',
      paddingHorizontal: 10,
      paddingVertical: 3,
      borderRadius: 10,
    },
    countBadgeText: {
      fontSize: 12,
      fontWeight: '800',
      color: '#3B82F6',
    },
    emptyRequestsCard: {
      backgroundColor: colors.surface,
      padding: spacing.xl,
      borderRadius: 20,
      alignItems: 'center',
      borderWidth: 1,
      borderColor: colors.border,
    },
    emptyRequestsTitle: {
      ...typography.h4,
      color: colors.textPrimary,
      marginBottom: 4,
    },
    emptyRequestsSubtitle: {
      ...typography.caption,
      color: colors.textSecondary,
      textAlign: 'center',
    },
    requestCard: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: spacing.md,
      marginBottom: spacing.md,
      borderWidth: 1,
      borderColor: colors.border,
      ...Platform.select({
        ios: {
          shadowColor: '#000',
          shadowOffset: { width: 0, height: 2 },
          shadowOpacity: 0.05,
          shadowRadius: 4,
        },
        android: { elevation: 2 },
        web: { boxShadow: '0 2px 8px rgba(0,0,0,0.03)' } as any,
      }),
    },
    requestCardHeader: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: spacing.sm,
    },
    passengerRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
    },
    passengerName: {
      ...typography.h4,
      color: colors.textPrimary,
    },
    fareTag: {
      fontSize: 18,
      fontWeight: '800',
      color: '#10B981',
    },
    requestRoute: {
      backgroundColor: colors.surfaceSecondary,
      padding: spacing.sm,
      borderRadius: 10,
      gap: 6,
      marginBottom: spacing.md,
    },
    routeItem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
    },
    routeAddress: {
      ...typography.bodySm,
      color: colors.textPrimary,
      flex: 1,
    },
    awayText: {
      fontSize: 13,
      fontWeight: '700',
      color: colors.textPrimary,
      marginLeft: 22,
    },
    tripLengthText: {
      fontSize: 12,
      fontWeight: '700',
      color: colors.textSecondary,
    },
    passengerContact: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      marginBottom: spacing.md,
    },
    passengerContactName: {
      ...typography.h4,
      color: colors.textPrimary,
      flex: 1,
    },
    callPassengerBtn: {
      width: 46,
      height: 46,
      borderRadius: 23,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: '#047857',
    },
    acceptBtn: {
      backgroundColor: '#3B82F6',
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      paddingVertical: 12,
      borderRadius: 12,
      gap: 6,
    },
    acceptBtnText: {
      fontSize: 14,
      fontWeight: '800',
      color: '#FFFFFF',
      letterSpacing: 0.5,
    },
    stopCoordsText: {
      fontSize: 11,
      color: '#3B82F6',
      marginTop: 2,
      fontFamily: Platform.OS === 'ios' ? 'Courier' : 'monospace',
    },
    captainMapWrapper: {
      marginBottom: spacing.md,
      backgroundColor: colors.surfaceSecondary,
      borderRadius: 14,
      padding: spacing.sm,
      borderWidth: 1,
      borderColor: '#3B82F640',
    },
    mapHeaderRow: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      alignItems: 'center',
      marginBottom: spacing.xs,
      paddingHorizontal: 4,
    },
    mapHeaderTitleRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 6,
      flexShrink: 1,
    },
    mapSectionTitle: {
      flexShrink: 1,
      fontSize: 13,
      fontWeight: '700',
      color: colors.textPrimary,
    },
    distanceBadge: {
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: '#10B98120',
      paddingHorizontal: 8,
      paddingVertical: 3,
      borderRadius: 12,
      gap: 4,
    },
    distanceBadgeText: {
      fontSize: 11,
      fontWeight: '700',
      color: '#10B981',
    },
    nativeMapContainer: {
      height: 300,
      borderRadius: 12,
      overflow: 'hidden',
      position: 'relative',
      marginTop: spacing.xs,
    },
    openExternalNavBtn: {
      position: 'absolute',
      bottom: 8,
      left: 8,
      backgroundColor: '#0F172AEE',
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: 10,
      paddingVertical: 6,
      borderRadius: 8,
      gap: 6,
      borderWidth: 1,
      borderColor: '#64748B80',
    },
    openExternalNavText: {
      fontSize: 12,
      fontWeight: '700',
      color: '#FFFFFF',
    },
    mapFallbackCard: {
      backgroundColor: colors.surface,
      borderRadius: 10,
      padding: spacing.md,
      marginTop: spacing.xs,
    },
    mapFallbackText: {
      fontSize: 12,
      color: colors.textSecondary,
      marginTop: spacing.xs,
      lineHeight: 18,
    },
    locationProblem: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      minHeight: 44,
      padding: 10,
      borderRadius: 10,
      backgroundColor: '#FEF3C7',
    },
    locationProblemText: {
      flex: 1,
      fontSize: 13,
      fontWeight: '600',
      lineHeight: 18,
      color: '#78350F',
    },
  });
