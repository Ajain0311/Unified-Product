import { useCallback, useEffect, useRef, useState } from 'react';
import { mapboxService } from '../../services/mapboxService';
import type { CaptainFix } from './captainMotion';
import type { LatLng, RideMapPhase } from './rideMapUtils';
import { buildRoutePath, metersBetween, projectOnPath, type RoutePath } from './routeGeometry';

export interface LiveRoute {
  /** New for every new line. */
  id: number;
  path: RoutePath;
  durationSeconds: number;
  /** From the place asked about to the road, for example out of a large parking area. */
  startGap: number;
}

/** Further than this from the line means the captain took another road. */
const OFF_ROUTE_METERS = 60;
/** Long enough for the next position: a single wrong one is not worth a new route. */
const OFF_ROUTE_MS = 4000;
const REROUTE_GAP_MS = 10000;
const RETRY_MS = 8000;
const SLOWEST_RETRY_MS = 60000;
/** Used only if the map service returns no duration: about 20 km/h. */
const FALLBACK_SPEED = 5.5;
const MAX_REMEMBERED = 12;

let nextId = 1;
/** Booking and tracking show the same trip one after the other; ask for its route only once. */
const remembered = new Map<string, LiveRoute>();

const place = (p: LatLng) => `${p.latitude.toFixed(5)},${p.longitude.toFixed(5)}`;

async function loadRoute(from: LatLng, to: LatLng): Promise<LiveRoute | null> {
  const key = `${place(from)}>${place(to)}`;
  const known = remembered.get(key);
  if (known) return known;
  const answer = await mapboxService.getDirectionsRoute(from, to);
  const path = buildRoutePath(answer?.coordinates);
  if (!answer || !path) return null;
  const route: LiveRoute = {
    id: nextId++,
    path,
    durationSeconds: answer.durationSeconds || path.length / FALLBACK_SPEED,
    startGap: metersBetween([from.longitude, from.latitude], path.points[0]),
  };
  remembered.set(key, route);
  if (remembered.size > MAX_REMEMBERED) remembered.delete(remembered.keys().next().value!);
  return route;
}

function isOffRoute(route: LiveRoute, captain: LatLng): boolean {
  return projectOnPath(route.path, captain).offset > OFF_ROUTE_METERS + route.startGap;
}

/**
 * The road route for the current part of the ride: the whole trip while searching, captain to pickup
 * once a captain is coming, then on to the destination.
 *
 * A route is fetched once and followed. It is fetched again only when the captain leaves it, so a
 * new GPS position never interrupts a request. There is no straight line as a stand-in: a line
 * across fields looks like a wrong map.
 */
export function useRideRoute(args: {
  phase: RideMapPhase;
  pickup: LatLng | null;
  dropoff: LatLng | null;
  captain: CaptainFix | null;
  captainId?: number | null;
}): LiveRoute | null {
  const { phase, pickup, dropoff, captain, captainId } = args;
  const approaching = phase === 'to_pickup' && captain !== null;
  const target = approaching ? pickup : dropoff;
  const hasStart = approaching || pickup !== null || captain !== null;
  const key =
    target && hasStart
      ? `${approaching ? `to-pickup-${captainId ?? ''}` : `trip-${pickup ? place(pickup) : ''}`}>${place(target)}`
      : null;

  const [routes, setRoutes] = useState<Record<string, LiveRoute>>({});
  const route = key ? (routes[key] ?? null) : null;

  const [retry, setRetry] = useState(0);
  const latest = useRef(args);
  const loading = useRef<string | null>(null);
  const reroutedAt = useRef(0);
  const failures = useRef(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    latest.current = args;
  });

  const request = useCallback((forKey: string) => {
    if (loading.current === forKey) return;
    const now = latest.current;
    const toPickup = forKey.startsWith('to-pickup');
    const moving = toPickup || now.phase === 'to_destination';
    const from = (moving ? now.captain : null) ?? now.pickup;
    const to = toPickup ? now.pickup : now.dropoff;
    if (!from || !to) return;

    loading.current = forKey;
    loadRoute(from, to)
      .catch(() => null)
      .then((found) => {
        if (loading.current !== forKey) return;
        loading.current = null;
        if (found) {
          failures.current = 0;
          setRoutes((all) => ({ ...all, [forKey]: found }));
          return;
        }
        const wait = Math.min(SLOWEST_RETRY_MS, RETRY_MS * 2 ** failures.current++);
        retryTimer.current = setTimeout(() => setRetry((n) => n + 1), wait);
      });
  }, []);

  // Also runs again when a failed request is due for another try.
  const missing = key !== null && route === null;
  useEffect(() => {
    if (!missing || !key) return;
    request(key);
    return () => {
      // The ride moved on to another target; an answer for the old one is no longer wanted.
      if (loading.current === key) loading.current = null;
      if (retryTimer.current) clearTimeout(retryTimer.current);
    };
  }, [missing, key, retry, request]);

  const following = phase === 'to_pickup' || phase === 'to_destination';
  const offRoute = following && route !== null && captain !== null && isOffRoute(route, captain);
  useEffect(() => {
    if (!offRoute || !key) return;
    const wait = Math.max(OFF_ROUTE_MS, reroutedAt.current + REROUTE_GAP_MS - Date.now());
    const timer = setTimeout(() => {
      reroutedAt.current = Date.now();
      request(key);
    }, wait);
    return () => clearTimeout(timer);
  }, [offRoute, key, route, retry, request]);

  useEffect(
    () => () => {
      loading.current = null;
      if (retryTimer.current) clearTimeout(retryTimer.current);
    },
    [],
  );

  return route;
}

/** What is left of the route from the captain's position. Null while they are not on it. */
export function remainingOnRoute(
  route: LiveRoute | null,
  captain: LatLng | null,
): { meters: number; seconds: number } | null {
  if (!route || (captain && isOffRoute(route, captain))) return null;
  const done = captain ? projectOnPath(route.path, captain).along : 0;
  const meters = Math.max(0, route.path.length - done);
  return { meters, seconds: (route.durationSeconds * meters) / route.path.length };
}
