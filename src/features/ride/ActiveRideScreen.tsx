import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Alert,
  BackHandler,
  Linking,
  Share,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RatingModal } from '../../components/RatingModal';
import { ApiEndpoints } from '../../constants/api';
import type { RootStackParamList } from '../../navigation/types';
import { apiClient } from '../../services/apiClient';
import { useNetworkStatus } from '../../services/networkService';
import { useAuthStore } from '../../store/authStore';
import { useLanguageStore } from '../../store/languageStore';
import { useRoleStore } from '../../store/roleStore';
import { useAppTheme } from '../../theme/themeStore';
import { shadowStyle } from '../../utils/platformStyles';
import { RideBottomSheet } from './components/RideBottomSheet';
import { RideLiveMap } from './components/RideLiveMap';
import {
  CaptainDetails,
  CaptainPanel,
  FinishedPanel,
  LoadingPanel,
  SearchingPanel,
  distanceText,
  minutesText,
  type CaptainLocation,
} from './components/RidePanels';
import { getRideMapPhase, haversineMeters } from './rideMapUtils';
import { remainingOnRoute, useRideRoute } from './useRideRoute';
import { useRideTracking } from './useRideTracking';

const TOP_BAR = 60;
/** After this long without an update the position is described as old. */
const LOCATION_OLD_MS = 45000;
/** How long to wait for a first position before saying there is none. */
const LOCATION_WAIT_MS = 12000;

function useNow(everyMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

const lastTenDigits = (phone: string | null | undefined) =>
  String(phone ?? '')
    .replace(/\D/g, '')
    .slice(-10);

export const ActiveRideScreen: React.FC = () => {
  const { params } = useRoute<RouteProp<RootStackParamList, 'ActiveRide'>>();
  // Some notifications carry the id only as rideId. Ride numbers such as RD-12 are not ids.
  const id = Number(params?.rideNumericId ?? params?.rideId);
  const rideId = Number.isInteger(id) && id > 0 ? id : null;
  // A notification can switch this open screen to another ride, which must start from nothing.
  return <RideView key={rideId ?? 'unknown'} rideId={rideId} seed={params?.rideData} />;
};

const RideView: React.FC<{ rideId: number | null; seed: unknown }> = ({ rideId, seed }) => {
  const { theme, isDark } = useAppTheme();
  const { language } = useLanguageStore();
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const { isConnected } = useNetworkStatus();
  const { ride, error, refresh } = useRideTracking(rideId, seed);

  const [height, setHeight] = useState(0);
  const [sheetHeight, setSheetHeight] = useState(0);
  const [expanded, setExpanded] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [rating, setRating] = useState(false);
  const [rated, setRated] = useState(false);

  const say = (en: string, hi: string) => (language === 'hi' ? hi : en);
  const loaded = ride.status !== '';
  const phase = getRideMapPhase(ride.status);
  const searching = loaded && phase === 'searching';
  const withCaptain = phase === 'to_pickup' || phase === 'to_destination';
  const now = useNow(searching ? 1000 : 5000);
  if (expanded && !withCaptain) setExpanded(false);

  const route = useRideRoute({
    phase,
    pickup: ride.pickup.position,
    dropoff: ride.dropoff.position,
    captain: ride.captainFix,
    captainId: ride.captain?.id,
  });

  // ---- where the captain is

  const fix = withCaptain ? ride.captainFix : null;
  const waiting = withCaptain && !fix;
  const [waitingSince, setWaitingSince] = useState<number | null>(null);
  if (waiting !== (waitingSince !== null)) setWaitingSince(waiting ? now : null);

  const locationAge = fix ? Math.max(0, now - fix.at) : 0;
  const goal = phase === 'to_pickup' ? ride.pickup.position : ride.dropoff.position;
  const location: CaptainLocation = {
    state: fix
      ? locationAge < LOCATION_OLD_MS
        ? 'live'
        : 'old'
      : waitingSince !== null && now - waitingSince > LOCATION_WAIT_MS
        ? 'missing'
        : 'waiting',
    minutesOld: Math.floor(locationAge / 60000),
    remaining: fix ? remainingOnRoute(route, fix) : null,
    // Without a route there is still an honest answer to "how far", but not to "how long".
    straightMeters: fix && goal ? haversineMeters(fix, goal) : null,
  };

  // The backend decides when a search is over; ask it as soon as the time is up.
  const searchOver = searching && ride.searchEndsAt !== null && now >= ride.searchEndsAt;
  useEffect(() => {
    if (searchOver) void refresh();
  }, [searchOver, refresh]);

  // ---- leaving

  // `pop` returns to the tabs that are already open. Without it a second copy of them is stacked on
  // top, and this screen keeps running underneath.
  const goHome = useCallback(
    () => navigation.navigate('MainTabs', { screen: 'Home' }, { pop: true }),
    [navigation],
  );
  const bookAgain = () => navigation.navigate('MainTabs', { screen: 'Rides' }, { pop: true });

  useFocusEffect(
    useCallback(() => {
      const back = BackHandler.addEventListener('hardwareBackPress', () => {
        if (expanded) setExpanded(false);
        else goHome();
        return true;
      });
      return () => back.remove();
    }, [expanded, goHome]),
  );

  // Captains get ride notifications too, and those open this passenger page.
  const myPhone = lastTenDigits(useAuthStore((s) => s.user?.mobileNumber));
  const actingAsCaptain = useRoleStore((s) => s.activeRole) === 'DRIVER';
  const isMyTrip =
    actingAsCaptain && myPhone !== '' && myPhone === lastTenDigits(ride.captain?.phone);
  useEffect(() => {
    if (isMyTrip) navigation.navigate('MainTabs', { screen: 'DriverHome' }, { pop: true });
  }, [isMyTrip, navigation]);

  // ---- actions

  const callCaptain = () => {
    const phone = ride.captain?.phone ?? '';
    const number = phone.replace(/[^\d+]/g, '');
    const showNumber = () =>
      Alert.alert(
        say("Captain's number", 'कैप्टन का नंबर'),
        phone || say('Not available', 'उपलब्ध नहीं'),
      );
    if (number.length < 5) showNumber();
    else Linking.openURL(`tel:${number}`).catch(showNumber);
  };

  const shareTrip = () => {
    const captain = ride.captain;
    const message = [
      `My RJ09 Sewa ride${rideId ? ` #${rideId}` : ''}`,
      ride.pickup.address && `Pickup: ${ride.pickup.address}`,
      ride.dropoff.address && `Destination: ${ride.dropoff.address}`,
      captain?.name && `Captain: ${captain.name}`,
      captain?.registrationNumber && `Vehicle: ${captain.registrationNumber}`,
    ]
      .filter(Boolean)
      .join('\n');
    Share.share({ message }).catch(() =>
      Alert.alert(
        say('Unable to share', 'शेयर नहीं हो पाया'),
        say('Use your messaging app to share trip details.', 'अपने मैसेज ऐप से ट्रिप की जानकारी भेजें।'),
      ),
    );
  };

  const openSafety = () =>
    Alert.alert(
      say('Ride safety', 'राइड सुरक्षा'),
      say(
        'Call emergency services (112) or share your trip details with someone you trust. RJ09 Sewa does not automatically dispatch emergency responders.',
        'इमरजेंसी सेवा (112) को कॉल करें या ट्रिप की जानकारी किसी भरोसेमंद व्यक्ति को भेजें। RJ09 Sewa अपने आप इमरजेंसी मदद नहीं भेजता।',
      ),
      [
        { text: say('Close', 'बंद करें'), style: 'cancel' },
        { text: say('Share trip', 'ट्रिप शेयर करें'), onPress: shareTrip },
        {
          text: say('Call 112', '112 पर कॉल करें'),
          onPress: () =>
            Linking.openURL('tel:112').catch(() =>
              Alert.alert(
                say('Unable to open dialer', 'डायलर नहीं खुला'),
                say('Dial 112 directly from your phone.', 'अपने फ़ोन से सीधे 112 डायल करें।'),
              ),
            ),
        },
      ],
    );

  const cancelRide = () =>
    Alert.alert(
      say('Cancel this ride?', 'राइड कैंसिल करें?'),
      withCaptain
        ? say('Your captain has already taken this ride.', 'कैप्टन आपकी राइड ले चुके हैं।')
        : say('We will stop looking for a captain.', 'हम कैप्टन ढूँढना बंद कर देंगे।'),
      [
        { text: say('Keep ride', 'राइड रखें'), style: 'cancel' },
        {
          text: say('Cancel ride', 'राइड कैंसिल करें'),
          style: 'destructive',
          onPress: async () => {
            if (!rideId) return;
            setCancelling(true);
            try {
              await apiClient.post(ApiEndpoints.ride.cancel(rideId));
              await refresh();
            } catch (err: any) {
              Alert.alert(
                say('Ride not cancelled', 'राइड कैंसिल नहीं हुई'),
                err?.message || say('Please try again.', 'फिर से कोशिश करें।'),
              );
            } finally {
              setCancelling(false);
            }
          },
        },
      ],
    );

  // ---- layout

  const covered = useMemo(
    () => ({ top: insets.top + TOP_BAR, bottom: sheetHeight }),
    [insets.top, sheetHeight],
  );
  const trip = [
    ride.distanceKm ? distanceText(ride.distanceKm * 1000) : '',
    searching && route ? minutesText(route.durationSeconds, language) : '',
  ]
    .filter(Boolean)
    .join(' · ');

  const panel = () => {
    if (!loaded)
      return (
        <LoadingPanel
          error={rideId ? error : say('This ride could not be found.', 'यह राइड नहीं मिली।')}
          onRetry={rideId ? () => void refresh() : undefined}
          onHome={goHome}
        />
      );
    if (searching)
      return (
        <SearchingPanel
          ride={ride}
          now={now}
          trip={trip}
          cancelling={cancelling}
          onCancel={cancelRide}
        />
      );
    if (withCaptain)
      return (
        <CaptainPanel
          ride={ride}
          location={location}
          now={now}
          expanded={expanded}
          onToggleDetails={() => setExpanded(!expanded)}
          onCall={callCaptain}
          onShare={shareTrip}
          onSafety={openSafety}
        />
      );
    return (
      <FinishedPanel
        ride={ride}
        rated={rated}
        onRate={() => setRating(true)}
        onDone={goHome}
        onBookAgain={bookAgain}
      />
    );
  };

  return (
    <View
      style={[styles.screen, { backgroundColor: theme.surfaceMuted }]}
      onLayout={(e) => setHeight(e.nativeEvent.layout.height)}
    >
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <RideLiveMap
        phase={phase}
        pickup={ride.pickup.position}
        dropoff={ride.dropoff.position}
        captain={fix}
        captainStale={location.state === 'old'}
        vehicleType={ride.vehicleType}
        route={route}
        pulse={searching}
        covered={covered}
      />

      <View style={[styles.topBar, { top: insets.top + 8 }]} pointerEvents="box-none">
        <TouchableOpacity
          style={[styles.round, { backgroundColor: theme.surface }]}
          onPress={goHome}
          accessibilityRole="button"
          accessibilityLabel={say('Back to Home', 'होम पर वापस जाएँ')}
        >
          <MaterialIcons name="arrow-back" size={24} color={theme.textPrimary} />
        </TouchableOpacity>
        {isConnected ? null : (
          <View
            style={[styles.offline, { backgroundColor: theme.surface }]}
            accessibilityLiveRegion="polite"
          >
            <MaterialIcons name="wifi-off" size={16} color={theme.warning} />
            <Text style={[styles.offlineText, { color: theme.textPrimary }]} numberOfLines={1}>
              {say('No internet', 'इंटरनेट नहीं है')}
            </Text>
          </View>
        )}
        <TouchableOpacity
          style={[styles.sos, { backgroundColor: theme.surface }]}
          onPress={openSafety}
          accessibilityRole="button"
          accessibilityLabel={say('Emergency options', 'इमरजेंसी विकल्प')}
        >
          <MaterialIcons name="shield" size={18} color={theme.error} />
          <Text style={[styles.sosText, { color: theme.error }]}>SOS</Text>
        </TouchableOpacity>
      </View>

      {height > 0 ? (
        <RideBottomSheet
          height={height}
          expanded={expanded}
          onExpandedChange={setExpanded}
          onRestingHeight={setSheetHeight}
          details={
            withCaptain ? (
              <CaptainDetails
                ride={ride}
                trip={trip}
                cancelling={cancelling}
                onCancel={cancelRide}
                onShare={shareTrip}
                onSafety={openSafety}
              />
            ) : null
          }
        >
          {panel()}
        </RideBottomSheet>
      ) : null}

      {ride.captain?.id ? (
        <RatingModal
          visible={rating}
          targetType="DRIVER"
          targetId={ride.captain.id}
          title={say('How was your ride?', 'आपकी राइड कैसी रही?')}
          subtitle={ride.captain.name || undefined}
          onClose={() => setRating(false)}
          onSuccess={() => setRated(true)}
        />
      ) : null}
    </View>
  );
};

const styles = StyleSheet.create({
  screen: { flex: 1, overflow: 'hidden' },
  topBar: {
    position: 'absolute',
    left: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  round: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadowStyle({ opacity: 0.18, radius: 8, elevation: 5 }),
  },
  sos: {
    height: 46,
    paddingHorizontal: 14,
    borderRadius: 23,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    ...shadowStyle({ opacity: 0.18, radius: 8, elevation: 5 }),
  },
  sosText: { fontSize: 14, fontWeight: '800' },
  offline: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
    ...shadowStyle({ opacity: 0.18, radius: 8, elevation: 5 }),
  },
  offlineText: { fontSize: 13, fontWeight: '700', flexShrink: 1 },
});
