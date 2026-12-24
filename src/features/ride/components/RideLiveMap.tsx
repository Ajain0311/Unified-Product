import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  type GestureResponderEvent,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { MapboxMaps, useMapboxReady } from '../../../components/maps/nativeMapbox';
import type { VehicleType } from '../../../models/ride';
import { useLanguageStore } from '../../../store/languageStore';
import { useAppTheme, useReducedMotion } from '../../../theme/themeStore';
import { USE_NATIVE_DRIVER, shadowStyle } from '../../../utils/platformStyles';
import { useCaptainPose, type CaptainFix, type MarkerPose } from '../captainMotion';
import {
  cameraForPoints,
  screenPoint,
  type LatLng,
  type MapCamera,
  type Position,
  type RideMapPhase,
  type Viewport,
} from '../rideMapUtils';
import { projectOnPath, slicePath } from '../routeGeometry';
import type { LiveRoute } from '../useRideRoute';

const LIGHT_STYLE = 'mapbox://styles/mapbox/streets-v12';
const DARK_STYLE = 'mapbox://styles/mapbox/navigation-night-v1';

const IMAGES = {
  'ride-bike': require('../../../../assets/ride/bike.png'),
  'ride-auto': require('../../../../assets/ride/auto.png'),
  'ride-cab': require('../../../../assets/ride/cab.png'),
  'ride-pickup': require('../../../../assets/ride/pickup.png'),
  'ride-drop': require('../../../../assets/ride/drop.png'),
};
const VEHICLE_IMAGE: Record<VehicleType, keyof typeof IMAGES> = {
  BIKE: 'ride-bike',
  AUTO: 'ride-auto',
  CAB: 'ride-cab',
};

const ROUTE_COLOR = { light: '#2563EB', dark: '#60A5FA' };
const ROUTE_EDGE = { light: '#FFFFFF', dark: '#0B1220' };

/** Room for the pins themselves around the framed points. */
const PIN_SPACE = { top: 56, side: 44, bottom: 28 };
const CLOSEST_ZOOM = 16.2;
/** Reframe once the view is this much wider than it needs to be. */
const ZOOM_SLACK = 0.7;
const CAMERA_MS = 800;
/** A move this many zoom levels or screens away flies there; sliding would only show a blur. */
const FAR_ZOOM = 2.5;
const FAR_SCREENS = 2;
const FLIGHT_MS = 1400;
const TAP_SLOP = 10;
/** Stop hiding the map after this long, even if it never reported that its style is ready. */
const SLOW_MAP_MS = 7000;
/** The travelled part of the line is trimmed in steps, hidden under the vehicle. */
const TRIM_STEP = 6;

const EMPTY = { type: 'FeatureCollection' as const, features: [] };
const lineShape = (coordinates: Position[]) => ({
  type: 'Feature' as const,
  properties: {},
  geometry: { type: 'LineString' as const, coordinates },
});
const pointFeature = (position: Position, properties: Record<string, string | number>) => ({
  type: 'Feature' as const,
  properties,
  geometry: { type: 'Point' as const, coordinates: position },
});

export interface RideLiveMapProps {
  phase: RideMapPhase;
  pickup: LatLng | null;
  /** Leave null to keep the destination off the map. */
  dropoff: LatLng | null;
  captain?: CaptainFix | null;
  /** The captain's position has not been refreshed for a while. */
  captainStale?: boolean;
  vehicleType?: VehicleType;
  route: LiveRoute | null;
  /** Ripples at the pickup while a captain is being found. */
  pulse?: boolean;
  /** Parts of the map covered by a header or bottom sheet. */
  covered?: { top: number; bottom: number };
  /** View to open with before any place is known. Without it the map waits instead of guessing. */
  startAt?: MapCamera | null;
  onPress?: (point: LatLng) => void;
  /** Set when the map sits inside a scrolling page. */
  insideScroll?: boolean;
}

const NOTHING_COVERED = { top: 0, bottom: 0 };

/**
 * The ride map for passenger and captain. It only ever shows places that came from the ride, moves
 * the captain along the road between GPS positions, and has a single owner for the camera.
 *
 * Light and dark each get their own map view: the Android library crashes when a position update
 * arrives while it is swapping styles, and here updates arrive many times a second.
 */
export const RideLiveMap = React.memo(function RideLiveMap(props: RideLiveMapProps) {
  const { isDark } = useAppTheme();
  return <ThemedMap key={isDark ? 'dark' : 'light'} {...props} />;
});

const ThemedMap: React.FC<RideLiveMapProps> = ({
  phase,
  pickup,
  dropoff,
  captain = null,
  captainStale = false,
  vehicleType = 'BIKE',
  route,
  pulse = false,
  covered = NOTHING_COVERED,
  startAt = null,
  onPress,
  insideScroll = false,
}) => {
  const { theme, isDark } = useAppTheme();
  const { language } = useLanguageStore();
  const reducedMotion = useReducedMotion();
  const tokenReady = useMapboxReady();
  const [viewport, setViewport] = useState<Viewport | null>(null);
  const [drawn, setDrawn] = useState(false);
  const [slow, setSlow] = useState(false);
  const usable = drawn || slow;
  const [following, setFollowing] = useState(true);
  const [settled, setSettled] = useState<MapCamera | null>(null);

  const cameraRef = useRef<any>(null);
  const lastCamera = useRef<MapCamera | null>(null);
  const settleTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);

  const onTrip = phase === 'to_pickup' || phase === 'to_destination';
  const shownCaptain = onTrip ? captain : null;
  const hasPlace = (pickup ?? shownCaptain ?? dropoff) !== null;

  const targetCamera = useCallback((): MapCamera | null => {
    if (!viewport) return null;
    const goal = phase === 'to_pickup' ? pickup : dropoff;
    const points = (shownCaptain ? [shownCaptain, goal] : [pickup, dropoff]).filter(
      (p): p is LatLng => p !== null,
    );
    if (points.length > 0 && route) {
      const from = shownCaptain ? projectOnPath(route.path, shownCaptain).along : 0;
      for (const [longitude, latitude] of slicePath(route.path, from, route.path.length)) {
        points.push({ latitude, longitude });
      }
    }
    if (points.length === 0) return startAt;
    return cameraForPoints(
      points,
      viewport,
      {
        top: covered.top + PIN_SPACE.top,
        bottom: covered.bottom + PIN_SPACE.bottom,
        left: PIN_SPACE.side,
        right: PIN_SPACE.side,
      },
      points.length > 1 ? CLOSEST_ZOOM : 15,
    );
  }, [viewport, phase, pickup, dropoff, shownCaptain, route, startAt, covered.top, covered.bottom]);

  const moveCamera = useCallback(
    (target: MapCamera | null) => {
      if (!target || !cameraRef.current || !viewport) return;
      const from = lastCamera.current;
      if (
        from &&
        Math.abs(from.zoom - target.zoom) < 0.01 &&
        Math.abs(from.center[0] - target.center[0]) < 1e-5 &&
        Math.abs(from.center[1] - target.center[1]) < 1e-5
      )
        return;
      const [longitude, latitude] = target.center;
      const there = from && screenPoint({ latitude, longitude }, from, viewport);
      const far =
        from !== null &&
        there !== null &&
        (Math.abs(from.zoom - target.zoom) > FAR_ZOOM ||
          Math.abs(there.x - viewport.width / 2) > viewport.width * FAR_SCREENS ||
          Math.abs(there.y - viewport.height / 2) > viewport.height * FAR_SCREENS);
      const duration = reducedMotion ? 0 : far ? FLIGHT_MS : CAMERA_MS;
      lastCamera.current = target;
      cameraRef.current.setCamera({
        centerCoordinate: target.center,
        zoomLevel: target.zoom,
        animationDuration: duration,
        animationMode: duration === 0 ? 'none' : far ? 'flyTo' : 'easeTo',
      });
      setSettled(null);
      if (settleTimer.current) clearTimeout(settleTimer.current);
      settleTimer.current = setTimeout(() => setSettled(target), duration + 60);
    },
    [reducedMotion, viewport],
  );

  // New places or a new stage of the ride: take the map back to them, even after a pan.
  const pointKey = (p: LatLng | null) => (p ? `${p.latitude},${p.longitude}` : '');
  const subject = `${phase}|${pointKey(pickup)}|${pointKey(dropoff)}`;
  const [lastSubject, setLastSubject] = useState(subject);
  if (lastSubject !== subject) {
    setLastSubject(subject);
    setFollowing(true);
  }

  // Reframe when what should be visible changes. The short wait merges changes that arrive together.
  const latestTarget = useRef(targetCamera);
  useEffect(() => {
    latestTarget.current = targetCamera;
  });
  const frameKey = [
    subject,
    route?.id,
    shownCaptain !== null,
    viewport?.width,
    viewport?.height,
    covered.top,
    covered.bottom,
  ].join('|');
  useEffect(() => {
    if (!following || !usable) return;
    const timer = setTimeout(() => moveCamera(latestTarget.current()), 120);
    return () => clearTimeout(timer);
  }, [frameKey, following, usable, moveCamera]);

  // Between those, stay still unless the captain leaves the view or it has become far too wide.
  useEffect(() => {
    const current = lastCamera.current;
    if (!following || !usable || !shownCaptain || !viewport || !current || touch.current) return;
    const target = latestTarget.current();
    if (!target) return;
    const { x, y } = screenPoint(shownCaptain, current, viewport);
    const outside =
      x < 24 ||
      x > viewport.width - 24 ||
      y < covered.top + 24 ||
      y > viewport.height - covered.bottom - 20;
    if (!outside && target.zoom < current.zoom + ZOOM_SLACK) return;
    const timer = setTimeout(() => moveCamera(target), 0);
    return () => clearTimeout(timer);
  }, [shownCaptain, following, usable, viewport, covered.top, covered.bottom, moveCamera]);

  useEffect(
    () => () => {
      if (settleTimer.current) clearTimeout(settleTimer.current);
    },
    [],
  );

  const canDraw =
    MapboxMaps !== null && tokenReady && (hasPlace || startAt !== null) && viewport !== null;
  useEffect(() => {
    if (!canDraw || drawn) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MAP_MS);
    return () => clearTimeout(timer);
  }, [canDraw, drawn]);

  // The passenger took hold of the map: from now on it is theirs until they ask for the ride again.
  const letGo = () => {
    setFollowing(false);
    lastCamera.current = null;
  };
  const onTouchStart = (e: GestureResponderEvent) => {
    const { pageX, pageY, touches } = e.nativeEvent;
    touch.current = { x: pageX, y: pageY };
    if (touches.length > 1) letGo();
  };
  const onTouchMove = (e: GestureResponderEvent) => {
    const start = touch.current;
    if (!start) return;
    const { pageX, pageY } = e.nativeEvent;
    if (Math.hypot(pageX - start.x, pageY - start.y) > TAP_SLOP) letGo();
  };
  const onTouchEnd = (e: GestureResponderEvent) => {
    onTouchMove(e);
    touch.current = null;
  };

  const [firstCamera, setFirstCamera] = useState<MapCamera | null>(null);
  if (canDraw && !firstCamera) {
    const first = targetCamera();
    if (first) setFirstCamera(first);
  }

  const pulseAt =
    pulse && following && settled && viewport && pickup
      ? screenPoint(pickup, settled, viewport)
      : null;

  const Maps = MapboxMaps;
  return (
    <View
      style={[StyleSheet.absoluteFill, { backgroundColor: theme.surfaceMuted }]}
      onLayout={(e) => {
        const { width, height } = e.nativeEvent.layout;
        setViewport((old) =>
          old && old.width === width && old.height === height ? old : { width, height },
        );
      }}
    >
      {Maps && canDraw && firstCamera ? (
        <View
          style={StyleSheet.absoluteFill}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onTouchCancel={onTouchEnd}
        >
          <Maps.MapView
            style={StyleSheet.absoluteFill}
            styleURL={isDark ? DARK_STYLE : LIGHT_STYLE}
            projection="mercator"
            logoEnabled={false}
            attributionEnabled={false}
            scaleBarEnabled={false}
            compassEnabled={false}
            rotateEnabled={false}
            pitchEnabled={false}
            requestDisallowInterceptTouchEvent={insideScroll}
            onDidFinishLoadingStyle={() => {
              lastCamera.current ??= firstCamera;
              setDrawn(true);
              setSettled((now) => now ?? firstCamera);
            }}
            onCameraChanged={(state: any) => {
              if (state?.gestures?.isGestureActive) letGo();
            }}
            onPress={
              onPress
                ? (feature: any) => {
                    const [longitude, latitude] = feature?.geometry?.coordinates ?? [];
                    if (Number.isFinite(latitude) && Number.isFinite(longitude))
                      onPress({ latitude, longitude });
                  }
                : undefined
            }
          >
            <Maps.Camera
              ref={cameraRef}
              defaultSettings={{
                centerCoordinate: firstCamera.center,
                zoomLevel: firstCamera.zoom,
              }}
            />
            <Maps.Images images={IMAGES} />
            <LiveLayers
              phase={phase}
              pickup={pickup}
              dropoff={dropoff}
              captain={shownCaptain}
              captainStale={captainStale}
              vehicleType={vehicleType}
              route={route}
              animate={!reducedMotion}
              isDark={isDark}
            />
          </Maps.MapView>
        </View>
      ) : null}

      {pulseAt ? <PickupPulse x={pulseAt.x} y={pulseAt.y} still={reducedMotion} /> : null}

      {!drawn ? (
        <View
          pointerEvents="none"
          style={[
            StyleSheet.absoluteFill,
            styles.placeholder,
            { paddingTop: covered.top, paddingBottom: covered.bottom },
            !slow && { backgroundColor: theme.surfaceMuted },
          ]}
        >
          {MapboxMaps ? (
            <ActivityIndicator color={theme.textTertiary} />
          ) : (
            <MaterialIcons name="map" size={32} color={theme.textTertiary} />
          )}
          {slow || !MapboxMaps ? (
            <Text
              style={[
                styles.placeholderText,
                { color: theme.textSecondary, backgroundColor: theme.surface },
              ]}
            >
              {MapboxMaps
                ? language === 'hi'
                  ? 'मैप लोड नहीं हो पा रहा। इंटरनेट जाँचें।'
                  : 'The map is taking long to load. Check your internet.'
                : language === 'hi'
                  ? 'मैप मोबाइल ऐप में दिखेगा।'
                  : 'The map is available in the mobile app.'}
            </Text>
          ) : null}
        </View>
      ) : null}

      {usable && !following ? (
        <TouchableOpacity
          style={[styles.recenter, { bottom: covered.bottom + 16, backgroundColor: theme.surface }]}
          onPress={() => setFollowing(true)}
          accessibilityRole="button"
          accessibilityLabel={language === 'hi' ? 'राइड पर वापस जाएँ' : 'Back to the ride'}
        >
          <MaterialIcons name="my-location" size={22} color={theme.textPrimary} />
        </TouchableOpacity>
      ) : null}
    </View>
  );
};

interface LiveLayersProps {
  phase: RideMapPhase;
  pickup: LatLng | null;
  dropoff: LatLng | null;
  captain: CaptainFix | null;
  captainStale: boolean;
  vehicleType: VehicleType;
  route: LiveRoute | null;
  animate: boolean;
  isDark: boolean;
}

/** Route, pins and captain. Kept apart because it draws about 30 times a second while moving. */
const LiveLayers: React.FC<LiveLayersProps> = ({
  phase,
  pickup,
  dropoff,
  captain,
  captainStale,
  vehicleType,
  route,
  animate,
  isDark,
}) => {
  const { ShapeSource, LineLayer, SymbolLayer, CircleLayer } = MapboxMaps!;
  const path = route?.path ?? null;
  const pose: MarkerPose | null = useCaptainPose(captain, path, animate);
  const reveal = useReveal(captain ? null : (route?.id ?? null), animate);

  const travelled = pose && path && pose.path === path && pose.along !== null ? pose.along : 0;
  const trimFrom = Math.floor(travelled / TRIM_STEP) * TRIM_STEP;
  const line = useMemo(() => {
    // Nearly there: what is left of the line would only be a stub under the vehicle.
    if (!path || path.length - trimFrom < 20) return EMPTY;
    return lineShape(slicePath(path, trimFrom, path.length * reveal));
  }, [path, trimFrom, reveal]);

  const mode = isDark ? 'dark' : 'light';
  const routeLayers = useMemo(
    () => (
      <ShapeSource id="ride-route" shape={line}>
        <LineLayer
          id="ride-route-edge"
          style={{
            lineColor: ROUTE_EDGE[mode],
            lineWidth: 9,
            lineCap: 'round',
            lineJoin: 'round',
          }}
        />
        <LineLayer
          id="ride-route-line"
          style={{
            lineColor: ROUTE_COLOR[mode],
            lineWidth: 5.5,
            lineCap: 'round',
            lineJoin: 'round',
          }}
        />
      </ShapeSource>
    ),
    [ShapeSource, LineLayer, line, mode],
  );

  const hasCaptain = captain !== null;
  const pins = useMemo(() => {
    const features = [];
    if (pickup && !(phase === 'to_destination' && hasCaptain))
      features.push(pointFeature([pickup.longitude, pickup.latitude], { icon: 'ride-pickup' }));
    if (dropoff && !(phase === 'to_pickup' && hasCaptain))
      features.push(pointFeature([dropoff.longitude, dropoff.latitude], { icon: 'ride-drop' }));
    return (
      <ShapeSource id="ride-pins" shape={{ type: 'FeatureCollection', features }}>
        <SymbolLayer
          id="ride-pins-icons"
          style={{
            iconImage: ['get', 'icon'],
            iconAnchor: 'bottom',
            iconAllowOverlap: true,
            iconIgnorePlacement: true,
          }}
        />
      </ShapeSource>
    );
  }, [ShapeSource, SymbolLayer, pickup, dropoff, phase, hasCaptain]);

  const captainShape = pose
    ? pointFeature(pose.position, {
        icon: VEHICLE_IMAGE[vehicleType],
        heading: Math.round(pose.heading),
        opacity: captainStale ? 0.55 : 1,
      })
    : EMPTY;

  return (
    <>
      {routeLayers}
      {pins}
      <ShapeSource id="ride-captain" shape={captainShape}>
        <CircleLayer
          id="ride-captain-base"
          style={{
            circleRadius: 21,
            circleColor: ROUTE_COLOR[mode],
            circleOpacity: 0.18,
            circlePitchAlignment: 'map',
          }}
        />
        {/* Still marks the captain if the vehicle picture cannot be loaded. */}
        <CircleLayer
          id="ride-captain-dot"
          style={{
            circleRadius: 6,
            circleColor: ROUTE_COLOR[mode],
            circleStrokeColor: '#FFFFFF',
            circleStrokeWidth: 2,
          }}
        />
        <SymbolLayer
          id="ride-captain-icon"
          style={{
            iconImage: ['get', 'icon'],
            iconRotate: ['get', 'heading'],
            iconOpacity: ['get', 'opacity'],
            iconRotationAlignment: 'map',
            iconAllowOverlap: true,
            iconIgnorePlacement: true,
          }}
        />
      </ShapeSource>
    </>
  );
};

/** Draws a new route from its start instead of popping it in. Returns the visible share, 0 to 1. */
function useReveal(id: number | null, animate: boolean): number {
  const [progress, setProgress] = useState<{ id: number | null; value: number }>({
    id: null,
    value: 1,
  });
  useEffect(() => {
    if (id === null || !animate) return;
    const startedAt = Date.now();
    let frame = 0;
    const step = () => {
      const t = Math.min(1, (Date.now() - startedAt) / 700);
      setProgress({ id, value: 1 - (1 - t) ** 3 });
      if (t < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
    return () => cancelAnimationFrame(frame);
  }, [id, animate]);
  if (id === null || !animate) return 1;
  return progress.id === id ? progress.value : 0;
}

const PULSE_SIZE = 180;

/** Ripples over the map. A plain view, so the map itself has nothing to redraw while searching. */
const PickupPulse: React.FC<{ x: number; y: number; still: boolean }> = ({ x, y, still }) => {
  const [progress] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(
      Animated.timing(progress, {
        toValue: 1,
        duration: 2400,
        easing: Easing.linear,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [progress, still]);

  const ring = (delay: number) => {
    if (still) return { opacity: 0.18, transform: [{ scale: delay ? 0.9 : 0.5 }] };
    // Each ring runs the same loop, shifted by its delay.
    const inputRange = delay ? [0, 1 - delay, 1 - delay + 0.001, 1] : [0, 1];
    return {
      opacity: progress.interpolate({
        inputRange,
        outputRange: delay ? [0.32 * (1 - delay), 0, 0.32, 0.32 * (1 - delay)] : [0.32, 0],
      }),
      transform: [
        {
          scale: progress.interpolate({
            inputRange,
            outputRange: delay ? [0.12 + 0.88 * delay, 1, 0.12, 0.12 + 0.88 * delay] : [0.12, 1],
          }),
        },
      ],
    };
  };

  return (
    <View
      pointerEvents="none"
      style={[styles.pulse, { left: x - PULSE_SIZE / 2, top: y - PULSE_SIZE / 2 }]}
    >
      <Animated.View style={[styles.pulseRing, ring(0)]} />
      <Animated.View style={[styles.pulseRing, ring(0.5)]} />
    </View>
  );
};

const styles = StyleSheet.create({
  placeholder: { alignItems: 'center', justifyContent: 'center', gap: 10 },
  placeholderText: {
    fontSize: 13,
    textAlign: 'center',
    marginHorizontal: 32,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 12,
    overflow: 'hidden',
  },
  recenter: {
    position: 'absolute',
    right: 14,
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    ...shadowStyle({ opacity: 0.2, radius: 8, elevation: 5 }),
  },
  pulse: { position: 'absolute', width: PULSE_SIZE, height: PULSE_SIZE },
  pulseRing: {
    position: 'absolute',
    width: PULSE_SIZE,
    height: PULSE_SIZE,
    borderRadius: PULSE_SIZE / 2,
    backgroundColor: '#16A34A',
  },
});
