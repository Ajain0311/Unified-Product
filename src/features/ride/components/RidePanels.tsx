import React, { useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import type { VehicleType } from '../../../models/ride';
import { useLanguageStore, type LanguageCode } from '../../../store/languageStore';
import {
  contrastText,
  useAppTheme,
  useReducedMotion,
  type ThemePalette,
} from '../../../theme/themeStore';
import { USE_NATIVE_DRIVER } from '../../../utils/platformStyles';
import type { RideCaptain, RideTrackingState } from '../rideTrackingState';

type IconName = keyof typeof MaterialIcons.glyphMap;

const VEHICLES: Record<VehicleType, { icon: IconName; en: string; hi: string }> = {
  BIKE: { icon: 'two-wheeler', en: 'bike', hi: 'बाइक' },
  AUTO: { icon: 'electric-rickshaw', en: 'auto', hi: 'ऑटो' },
  CAB: { icon: 'directions-car', en: 'cab', hi: 'कैब' },
};

const pick = (language: LanguageCode) => (en: string, hi: string) => (language === 'hi' ? hi : en);

function useRidePanel() {
  const { theme } = useAppTheme();
  const { language } = useLanguageStore();
  const styles = useMemo(() => createStyles(theme), [theme]);
  return { theme, styles, language, say: pick(language) };
}

export function distanceText(meters: number): string {
  if (meters < 1000) return `${Math.max(10, Math.round(meters / 10) * 10)} m`;
  return `${(meters / 1000).toFixed(meters < 100000 ? 1 : 0)} km`;
}

function wholeMinutes(seconds: number) {
  const total = Math.max(1, Math.round(seconds / 60));
  return { hours: Math.floor(total / 60), minutes: total % 60 };
}

export function minutesText(seconds: number, language: LanguageCode): string {
  const { hours, minutes } = wholeMinutes(seconds);
  const hi = language === 'hi';
  return [
    hours ? `${hours} ${hi ? (hours === 1 ? 'घंटा' : 'घंटे') : 'hr'}` : '',
    minutes ? `${minutes} ${hi ? 'मिनट' : 'min'}` : '',
  ]
    .filter(Boolean)
    .join(' ');
}

export function clockText(time: number): string {
  const date = new Date(time);
  const hours = date.getHours();
  const minutes = String(date.getMinutes()).padStart(2, '0');
  return `${hours % 12 || 12}:${minutes} ${hours < 12 ? 'AM' : 'PM'}`;
}

function countdownText(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

const rupees = (amount: number) =>
  `₹${Number.isInteger(amount) ? amount : amount.toFixed(2).replace(/\.00$/, '')}`;

// ---------------------------------------------------------------- shared pieces

const Heading: React.FC<{
  title: string;
  subtitle?: string;
  right?: React.ReactNode;
  icon?: React.ReactNode;
}> = ({ title, subtitle, right, icon }) => {
  const { styles } = useRidePanel();
  return (
    <View style={styles.heading}>
      {icon}
      <View style={styles.headingText} accessibilityLiveRegion="polite">
        <Text style={styles.title} accessibilityRole="header">
          {title}
        </Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      </View>
      {right}
    </View>
  );
};

const EtaPill: React.FC<{ seconds: number }> = ({ seconds }) => {
  const { styles, language, say } = useRidePanel();
  const { hours, minutes } = wholeMinutes(seconds);
  return (
    <View style={styles.eta} accessible accessibilityLabel={minutesText(seconds, language)}>
      <Text style={styles.etaValue}>
        {hours ? `${hours}:${String(minutes).padStart(2, '0')}` : minutes}
      </Text>
      <Text style={styles.etaUnit}>{hours ? say('hr', 'घंटे') : say('min', 'मिनट')}</Text>
    </View>
  );
};

/** The code comes from the backend only. Nothing is shown until it is known. */
const StartCode: React.FC<{ code: string; prominent: boolean }> = ({ code, prominent }) => {
  const { styles, say } = useRidePanel();
  if (code.length !== 4) return null;
  return (
    <View
      style={[styles.code, prominent && styles.codeProminent]}
      accessible
      accessibilityLabel={`${say('Start code', 'स्टार्ट कोड')} ${code.split('').join(' ')}`}
    >
      <View style={styles.codeText}>
        <Text style={styles.codeTitle}>{say('Start code', 'स्टार्ट कोड')}</Text>
        <Text style={styles.codeHint}>
          {say('Tell it to the captain when you meet', 'कैप्टन से मिलने पर उन्हें बताएँ')}
        </Text>
      </View>
      <View style={styles.codeDigits}>
        {code.split('').map((digit, i) => (
          <View key={i} style={[styles.digit, prominent && styles.digitProminent]}>
            <Text style={[styles.digitText, prominent && styles.digitTextProminent]}>{digit}</Text>
          </View>
        ))}
      </View>
    </View>
  );
};

const CaptainRow: React.FC<{
  captain: RideCaptain | null;
  vehicleType: VehicleType;
  onCall: () => void;
}> = ({ captain, vehicleType, onCall }) => {
  const { styles, theme, say } = useRidePanel();
  if (!captain) {
    return (
      <View style={styles.captain}>
        <View style={[styles.avatar, styles.blank]} />
        <View style={styles.captainText}>
          <View style={[styles.blankLine, { width: '55%' }]} />
          <View style={[styles.blankLine, { width: '35%', marginTop: 8 }]} />
        </View>
      </View>
    );
  }
  const vehicle = [captain.vehicleColor, captain.vehicleModel].filter(Boolean).join(' ');
  return (
    <View style={styles.captain}>
      <View style={styles.avatar}>
        <MaterialIcons
          name={VEHICLES[vehicleType].icon}
          size={26}
          color={contrastText(theme.info)}
        />
      </View>
      <View style={styles.captainText}>
        {captain.registrationNumber ? (
          <View style={styles.plate}>
            <Text style={styles.plateText}>{captain.registrationNumber}</Text>
          </View>
        ) : null}
        <Text style={styles.captainName} numberOfLines={1}>
          {captain.name || say('Captain', 'कैप्टन')}
        </Text>
        <View style={styles.inline}>
          {captain.rating ? (
            <>
              <MaterialIcons name="star" size={14} color={theme.accent} />
              <Text style={styles.small}>{captain.rating.toFixed(1)}</Text>
            </>
          ) : null}
          {vehicle ? (
            <Text style={styles.small} numberOfLines={1}>
              {captain.rating ? `· ${vehicle}` : vehicle}
            </Text>
          ) : null}
        </View>
      </View>
      {captain.phone ? (
        <TouchableOpacity
          style={styles.call}
          onPress={onCall}
          accessibilityRole="button"
          accessibilityLabel={say('Call captain', 'कैप्टन को कॉल करें')}
        >
          <MaterialIcons name="call" size={22} color={contrastText(theme.success)} />
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

const Stops: React.FC<{ ride: RideTrackingState; lines?: number }> = ({ ride, lines = 2 }) => {
  const { styles, theme, say } = useRidePanel();
  return (
    <View style={styles.stops}>
      <View style={styles.stop}>
        <View style={[styles.stopDot, { backgroundColor: '#16A34A' }]} />
        <Text
          style={styles.stopText}
          numberOfLines={lines}
          accessibilityLabel={`${say('Pickup', 'पिकअप')}: ${ride.pickup.address}`}
        >
          {ride.pickup.address || say('Pickup', 'पिकअप')}
        </Text>
      </View>
      <View style={[styles.stopLine, { backgroundColor: theme.border }]} />
      <View style={styles.stop}>
        <View style={[styles.stopDot, styles.stopSquare, { backgroundColor: '#DC2626' }]} />
        <Text
          style={styles.stopText}
          numberOfLines={lines}
          accessibilityLabel={`${say('Drop', 'ड्रॉप')}: ${ride.dropoff.address}`}
        >
          {ride.dropoff.address || say('Drop', 'ड्रॉप')}
        </Text>
      </View>
    </View>
  );
};

const FareRow: React.FC<{ ride: RideTrackingState; trip?: string }> = ({ ride, trip }) => {
  const { styles, say } = useRidePanel();
  return (
    <View style={styles.fareRow}>
      <Text style={styles.fare}>
        {ride.fare !== null ? rupees(ride.fare) : '—'}
        <Text style={styles.small}>{`  ${paymentLabel(ride, say)}`}</Text>
      </Text>
      {trip ? <Text style={styles.small}>{trip}</Text> : null}
    </View>
  );
};

function paymentLabel(ride: RideTrackingState, say: (en: string, hi: string) => string): string {
  if (ride.paymentMethod === 'ONLINE' || ride.paymentMethod === 'RAZORPAY') {
    const paid = ride.paymentStatus === 'PAID' || ride.paymentStatus === 'COMPLETED';
    return paid
      ? say('Paid online', 'ऑनलाइन भुगतान हो गया')
      : say('Online payment pending', 'ऑनलाइन भुगतान बाकी');
  }
  return say('Cash or UPI to captain', 'कैप्टन को कैश या UPI');
}

export const RideButton: React.FC<{
  label: string;
  onPress: () => void;
  kind?: 'primary' | 'plain' | 'danger';
  icon?: IconName;
  busy?: boolean;
  grow?: boolean;
}> = ({ label, onPress, kind = 'plain', icon, busy = false, grow = false }) => {
  const { styles, theme } = useRidePanel();
  const color =
    kind === 'primary'
      ? contrastText(theme.primary)
      : kind === 'danger'
        ? theme.error
        : theme.textPrimary;
  return (
    <TouchableOpacity
      style={[
        styles.button,
        kind === 'primary' && { backgroundColor: theme.primary, borderColor: theme.primary },
        grow && { flex: 1 },
        busy && { opacity: 0.6 },
      ]}
      onPress={onPress}
      disabled={busy}
      activeOpacity={0.8}
      accessibilityRole="button"
      accessibilityState={{ busy, disabled: busy }}
    >
      {busy ? (
        <ActivityIndicator size="small" color={color} />
      ) : icon ? (
        <MaterialIcons name={icon} size={18} color={color} />
      ) : null}
      <Text style={[styles.buttonText, { color }]}>{label}</Text>
    </TouchableOpacity>
  );
};

/** A bar sliding back and forth: work is going on, without pretending to know how far along it is. */
const SearchBar: React.FC = () => {
  const { styles, theme } = useRidePanel();
  const reducedMotion = useReducedMotion();
  const [progress] = useState(() => new Animated.Value(0));
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (reducedMotion) return;
    const half = (toValue: number) =>
      Animated.timing(progress, {
        toValue,
        duration: 1100,
        easing: Easing.inOut(Easing.quad),
        useNativeDriver: USE_NATIVE_DRIVER,
      });
    const loop = Animated.loop(Animated.sequence([half(1), half(0)]));
    loop.start();
    return () => loop.stop();
  }, [progress, reducedMotion]);
  const bar = width * 0.35;
  return (
    <View style={styles.track} onLayout={(e) => setWidth(e.nativeEvent.layout.width)}>
      <Animated.View
        style={[
          styles.trackBar,
          {
            width: bar,
            backgroundColor: theme.primary,
            transform: [
              {
                translateX: progress.interpolate({
                  inputRange: [0, 1],
                  outputRange: [0, Math.max(0, width - bar)],
                }),
              },
            ],
          },
        ]}
      />
    </View>
  );
};

// ---------------------------------------------------------------- one panel per stage

export const LoadingPanel: React.FC<{
  error: string | null;
  onRetry?: () => void;
  onHome: () => void;
}> = ({ error, onRetry, onHome }) => {
  const { styles, theme, say } = useRidePanel();
  return (
    <View style={styles.panel}>
      <Heading
        title={
          error
            ? say('Ride could not load', 'राइड लोड नहीं हुई')
            : say('Loading ride…', 'राइड लोड हो रही है…')
        }
        subtitle={error ?? undefined}
        right={error ? null : <ActivityIndicator color={theme.primary} />}
      />
      {error && onRetry ? (
        <RideButton kind="primary" label={say('Try again', 'फिर से कोशिश करें')} onPress={onRetry} />
      ) : null}
      {error ? <RideButton label={say('Go to Home', 'होम पर जाएँ')} onPress={onHome} /> : null}
    </View>
  );
};

export const SearchingPanel: React.FC<{
  ride: RideTrackingState;
  now: number;
  trip?: string;
  cancelling: boolean;
  onCancel: () => void;
}> = ({ ride, now, trip, cancelling, onCancel }) => {
  const { styles, theme, say } = useRidePanel();
  const vehicle = VEHICLES[ride.vehicleType];
  return (
    <View style={styles.panel}>
      <Heading
        title={say('Finding your captain', 'आपके लिए कैप्टन ढूँढ रहे हैं')}
        subtitle={say(
          `Online ${vehicle.en} captains can see your request`,
          `ऑनलाइन ${vehicle.hi} कैप्टन आपकी रिक्वेस्ट देख रहे हैं`,
        )}
        right={
          ride.searchEndsAt !== null ? (
            <View style={styles.countdown}>
              <Text style={styles.countdownText}>{countdownText(ride.searchEndsAt - now)}</Text>
              <Text style={styles.countdownUnit}>{say('left', 'बाकी')}</Text>
            </View>
          ) : null
        }
      />
      <SearchBar />
      {ride.captainCancelled ? (
        <View style={styles.notice} accessibilityLiveRegion="polite">
          <MaterialIcons name="info-outline" size={18} color={theme.warning} />
          <Text style={styles.noticeText}>
            {say(
              'Your captain cancelled. We are finding another one.',
              'कैप्टन ने राइड कैंसिल की। हम दूसरा कैप्टन ढूँढ रहे हैं।',
            )}
          </Text>
        </View>
      ) : null}
      <Stops ride={ride} lines={1} />
      <FareRow ride={ride} trip={trip} />
      <RideButton
        kind="danger"
        label={say('Cancel ride', 'राइड कैंसिल करें')}
        busy={cancelling}
        onPress={onCancel}
      />
    </View>
  );
};

export interface CaptainLocation {
  /** live: moving on the map. old: last known place. waiting / missing: nothing to show. */
  state: 'live' | 'old' | 'waiting' | 'missing';
  minutesOld: number;
  /** Along the road. Null until the route is known. */
  remaining: { meters: number; seconds: number } | null;
  /** As the crow flies. */
  straightMeters: number | null;
}

export const CaptainPanel: React.FC<{
  ride: RideTrackingState;
  location: CaptainLocation;
  now: number;
  expanded: boolean;
  onToggleDetails: () => void;
  onCall: () => void;
  onShare: () => void;
  onSafety: () => void;
}> = ({ ride, location, now, expanded, onToggleDetails, onCall, onShare, onSafety }) => {
  const { styles, theme, say, language } = useRidePanel();
  const arrived = ride.status === 'ARRIVING';
  const onTrip = ride.status === 'STARTED';
  const { state, remaining, straightMeters, minutesOld } = location;
  const known = state === 'live' || (state === 'old' && minutesOld < 3);

  const title = arrived
    ? say('Captain has arrived', 'कैप्टन पहुँच गए हैं')
    : onTrip
      ? say('On the way to your drop', 'आप ड्रॉप की ओर जा रहे हैं')
      : say('Captain is on the way', 'कैप्टन आ रहे हैं');

  const whereabouts = () => {
    if (state === 'waiting') return say('Getting live location…', 'लाइव लोकेशन आ रही है…');
    if (state === 'missing')
      return say('Live location is not available right now', 'अभी लाइव लोकेशन नहीं मिल रही');
    if (state === 'old')
      return minutesOld < 1
        ? say('Location is a little old', 'लोकेशन थोड़ी पुरानी है')
        : say(`Last seen ${minutesOld} min ago`, `आखिरी लोकेशन ${minutesOld} मिनट पहले की`);
    if (!remaining) {
      if (straightMeters === null) return undefined;
      const about = distanceText(straightMeters);
      return onTrip
        ? say(`About ${about} left`, `लगभग ${about} बाकी`)
        : say(`About ${about} away`, `लगभग ${about} दूर`);
    }
    const distance = distanceText(remaining.meters);
    if (onTrip) {
      const reach = clockText(now + remaining.seconds * 1000);
      return say(`${distance} left · reach by ${reach}`, `${distance} बाकी · ${reach} तक पहुँचेंगे`);
    }
    return remaining.meters < 80
      ? say('Captain is almost here', 'कैप्टन बस पहुँचने वाले हैं')
      : say(`${distance} away`, `${distance} दूर`);
  };

  return (
    <View style={styles.panel}>
      <Heading
        title={title}
        subtitle={arrived ? say('Meet at the pickup point', 'पिकअप पॉइंट पर मिलें') : whereabouts()}
        right={!arrived && known && remaining ? <EtaPill seconds={remaining.seconds} /> : null}
      />
      {onTrip ? null : <StartCode code={ride.startCode} prominent={arrived} />}
      <CaptainRow captain={ride.captain} vehicleType={ride.vehicleType} onCall={onCall} />
      {onTrip ? (
        <View style={styles.actions}>
          <RideButton grow icon="share" label={say('Share trip', 'ट्रिप शेयर')} onPress={onShare} />
          <RideButton grow icon="shield" label={say('Safety', 'सुरक्षा')} onPress={onSafety} />
        </View>
      ) : null}
      <TouchableOpacity
        style={styles.detailsToggle}
        onPress={onToggleDetails}
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        hitSlop={{ top: 6, bottom: 6, left: 0, right: 0 }}
      >
        <Text style={styles.detailsToggleText}>
          {language === 'hi' ? 'राइड की जानकारी' : 'Ride details'}
        </Text>
        <MaterialIcons
          name={expanded ? 'keyboard-arrow-down' : 'keyboard-arrow-up'}
          size={20}
          color={theme.textSecondary}
        />
      </TouchableOpacity>
    </View>
  );
};

export const CaptainDetails: React.FC<{
  ride: RideTrackingState;
  trip?: string;
  cancelling: boolean;
  onCancel: () => void;
  onShare: () => void;
  onSafety: () => void;
}> = ({ ride, trip, cancelling, onCancel, onShare, onSafety }) => {
  const { styles, say } = useRidePanel();
  const onTrip = ride.status === 'STARTED';
  return (
    <View style={styles.panel}>
      <Stops ride={ride} />
      <FareRow ride={ride} trip={trip} />
      {onTrip ? null : (
        <>
          <View style={styles.actions}>
            <RideButton grow icon="share" label={say('Share trip', 'ट्रिप शेयर')} onPress={onShare} />
            <RideButton grow icon="shield" label={say('Safety', 'सुरक्षा')} onPress={onSafety} />
          </View>
          <RideButton
            kind="danger"
            label={say('Cancel ride', 'राइड कैंसिल करें')}
            busy={cancelling}
            onPress={onCancel}
          />
        </>
      )}
      {ride.rideNumber ? <Text style={styles.rideNumber}>{ride.rideNumber}</Text> : null}
    </View>
  );
};

export const FinishedPanel: React.FC<{
  ride: RideTrackingState;
  rated: boolean;
  onRate: () => void;
  onDone: () => void;
  onBookAgain: () => void;
}> = ({ ride, rated, onRate, onDone, onBookAgain }) => {
  const { styles, theme, say } = useRidePanel();
  if (ride.status === 'COMPLETED') {
    return (
      <View style={styles.panel}>
        <Heading
          icon={<MaterialIcons name="check-circle" size={34} color={theme.success} />}
          title={say('Ride completed', 'राइड पूरी हुई')}
          subtitle={ride.dropoff.address || undefined}
        />
        <View style={styles.total}>
          <Text style={styles.totalAmount}>{ride.fare !== null ? rupees(ride.fare) : '—'}</Text>
          <Text style={styles.small}>{paymentLabel(ride, say)}</Text>
        </View>
        {ride.captain?.id && !rated ? (
          <RideButton
            kind="primary"
            icon="star"
            label={say(
              `Rate ${ride.captain.name || 'your captain'}`,
              `${ride.captain.name || 'कैप्टन'} को रेटिंग दें`,
            )}
            onPress={onRate}
          />
        ) : null}
        <RideButton
          kind={rated ? 'primary' : 'plain'}
          label={say('Done', 'हो गया')}
          onPress={onDone}
        />
      </View>
    );
  }
  const expired = ride.status === 'EXPIRED';
  return (
    <View style={styles.panel}>
      <Heading
        icon={
          <MaterialIcons
            name={expired ? 'schedule' : 'cancel'}
            size={34}
            color={expired ? theme.warning : theme.error}
          />
        }
        title={
          expired
            ? say('No captain found', 'कोई कैप्टन नहीं मिला')
            : say('Ride cancelled', 'राइड कैंसिल हो गई')
        }
        subtitle={
          expired
            ? say(
                'No one accepted within 5 minutes. You can try again.',
                '5 मिनट में किसी ने स्वीकार नहीं किया। आप फिर से कोशिश कर सकते हैं।',
              )
            : say('No captain is coming for this ride.', 'इस राइड के लिए अब कोई कैप्टन नहीं आएगा।')
        }
      />
      <RideButton kind="primary" label={say('Book again', 'फिर से बुक करें')} onPress={onBookAgain} />
      <RideButton label={say('Go to Home', 'होम पर जाएँ')} onPress={onDone} />
    </View>
  );
};

const createStyles = (theme: ThemePalette) =>
  StyleSheet.create({
    panel: { paddingHorizontal: 16, paddingBottom: 12, gap: 14 },
    heading: { flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 48 },
    headingText: { flex: 1 },
    title: { fontSize: 20, fontWeight: '800', color: theme.textPrimary },
    subtitle: { fontSize: 13.5, lineHeight: 19, color: theme.textSecondary, marginTop: 2 },
    eta: {
      minWidth: 58,
      paddingHorizontal: 12,
      paddingVertical: 6,
      borderRadius: 14,
      alignItems: 'center',
      backgroundColor: theme.info,
    },
    etaValue: {
      fontSize: 20,
      lineHeight: 24,
      fontWeight: '800',
      color: contrastText(theme.info),
      fontVariant: ['tabular-nums'],
    },
    etaUnit: { fontSize: 11.5, fontWeight: '700', color: contrastText(theme.info) },
    countdown: { alignItems: 'flex-end' },
    countdownText: {
      fontSize: 18,
      fontWeight: '800',
      color: theme.textPrimary,
      fontVariant: ['tabular-nums'],
    },
    countdownUnit: { fontSize: 11.5, color: theme.textSecondary },
    track: {
      height: 5,
      borderRadius: 3,
      overflow: 'hidden',
      backgroundColor: theme.surfaceMuted,
    },
    trackBar: { height: 5, borderRadius: 3 },
    notice: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 8,
      padding: 10,
      borderRadius: 12,
      backgroundColor: theme.surfaceLight,
    },
    noticeText: { flex: 1, fontSize: 13, lineHeight: 18, color: theme.textPrimary },
    code: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 10,
      padding: 12,
      borderRadius: 16,
      backgroundColor: theme.surfaceLight,
      borderWidth: 1,
      borderColor: theme.borderSubtle,
    },
    codeProminent: { backgroundColor: theme.primaryMuted, borderColor: theme.primary },
    codeText: { flex: 1 },
    codeTitle: { fontSize: 14.5, fontWeight: '800', color: theme.textPrimary },
    codeHint: { fontSize: 12, lineHeight: 16, color: theme.textSecondary, marginTop: 1 },
    codeDigits: { flexDirection: 'row', gap: 5 },
    digit: {
      minWidth: 31,
      paddingVertical: 5,
      borderRadius: 9,
      alignItems: 'center',
      backgroundColor: theme.surface,
      borderWidth: 1,
      borderColor: theme.border,
    },
    digitProminent: { minWidth: 36, paddingVertical: 7, borderColor: theme.primary },
    digitText: { fontSize: 18, fontWeight: '800', color: theme.textPrimary },
    digitTextProminent: { fontSize: 22 },
    captain: { flexDirection: 'row', alignItems: 'center', gap: 12 },
    avatar: {
      width: 52,
      height: 52,
      borderRadius: 26,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.info,
    },
    blank: { backgroundColor: theme.surfaceMuted },
    blankLine: { height: 12, borderRadius: 6, backgroundColor: theme.surfaceMuted },
    captainText: { flex: 1, alignItems: 'flex-start' },
    captainName: { fontSize: 14.5, fontWeight: '600', color: theme.textPrimary, marginTop: 3 },
    inline: { flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%' },
    small: { fontSize: 12.5, fontWeight: '500', color: theme.textSecondary, flexShrink: 1 },
    plate: {
      paddingHorizontal: 9,
      paddingVertical: 2,
      borderRadius: 6,
      borderWidth: 1.5,
      borderColor: '#1F2937',
      backgroundColor: '#FACC15',
    },
    plateText: { fontSize: 16, fontWeight: '800', letterSpacing: 0.6, color: '#111827' },
    call: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: theme.success,
    },
    stops: { paddingVertical: 2 },
    stop: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    stopDot: { width: 10, height: 10, borderRadius: 5 },
    stopSquare: { borderRadius: 2 },
    stopLine: { width: 2, height: 12, marginLeft: 4, marginVertical: 2 },
    stopText: { flex: 1, fontSize: 14, lineHeight: 20, color: theme.textPrimary },
    fareRow: {
      flexDirection: 'row',
      flexWrap: 'wrap',
      alignItems: 'center',
      justifyContent: 'space-between',
      gap: 6,
      paddingTop: 12,
      borderTopWidth: 1,
      borderTopColor: theme.borderSubtle,
    },
    fare: { fontSize: 18, fontWeight: '800', color: theme.textPrimary },
    actions: { flexDirection: 'row', gap: 10 },
    button: {
      minHeight: 48,
      paddingHorizontal: 16,
      paddingVertical: 10,
      borderRadius: 14,
      borderWidth: 1,
      borderColor: theme.border,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    buttonText: { fontSize: 15, fontWeight: '700', flexShrink: 1, textAlign: 'center' },
    detailsToggle: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 2,
      minHeight: 32,
    },
    detailsToggleText: { fontSize: 13.5, fontWeight: '700', color: theme.textSecondary },
    rideNumber: { fontSize: 11.5, textAlign: 'center', color: theme.textTertiary },
    total: {
      alignItems: 'center',
      gap: 2,
      paddingVertical: 14,
      borderRadius: 16,
      backgroundColor: theme.surfaceLight,
    },
    totalAmount: { fontSize: 32, fontWeight: '800', color: theme.textPrimary },
  });
