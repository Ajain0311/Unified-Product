import { useEffect, useState } from 'react';
import { AppState } from 'react-native';
import * as Location from 'expo-location';
import { driverService } from '../../services/driverService';
import { locationService, type LocationCoordinates } from '../../services/locationService';
import type { CaptainFix } from '../ride/captainMotion';
import { haversineMeters, isValidLatLng } from '../ride/rideMapUtils';
import { startTripBackgroundLocation, stopTripBackgroundLocation } from './tripLocationTask';

/** Why the passenger cannot see this captain on their map. */
export type LocationProblem = 'permission' | 'gps';

const SEND_METERS = 5;
/** Also sent while standing still, so the passenger's app knows the position is still true. */
const SEND_GAP_MS = 10000;
const POOR_ACCURACY_METERS = 80;
const GOOD_FIX_MS = 15000;
const CHECK_MS = 15000;
const SILENT_MS = 20000;

interface TripLocation {
  fix: CaptainFix | null;
  problem: LocationProblem | null;
  bgActive: boolean;
  bgError: string | null;
}
const NOTHING: TripLocation = { fix: null, problem: null, bgActive: false, bgError: null };

/** The captain's own live position during a trip: for their map, and sent on to the passenger. */
export function useTripLocation(rideId: number | null): TripLocation {
  const [state, setState] = useState<TripLocation & { rideId: number | null }>({
    ...NOTHING,
    rideId: null,
  });

  useEffect(() => {
    if (!rideId) return;
    let stopped = false;
    let stopWatching: (() => void) | null = null;
    let starting = false;
    let heardAt = Date.now();
    let goodAt = 0;
    let sending = false;
    let newest: CaptainFix | null = null;
    let sent: { fix: CaptainFix; at: number } | null = null;

    const report = (change: Partial<TripLocation>) => {
      if (stopped) return;
      setState((old) => ({ ...(old.rideId === rideId ? old : NOTHING), ...change, rideId }));
    };

    /** One request at a time. On a slow connection the positions in between are skipped, not queued. */
    const send = async (fix: CaptainFix) => {
      newest = fix;
      if (sending) return;
      sending = true;
      while (newest && !stopped) {
        const next: CaptainFix = newest;
        newest = null;
        const due =
          !sent ||
          Date.now() - sent.at >= SEND_GAP_MS ||
          haversineMeters(sent.fix, next) >= SEND_METERS;
        if (!due) continue;
        try {
          await driverService.updateLocation(
            next.latitude,
            next.longitude,
            rideId,
            next.heading ?? undefined,
            next.speed ?? undefined,
          );
          sent = { fix: next, at: Date.now() };
        } catch {
          // Lost on the way: the next position is only seconds behind it.
        }
      }
      sending = false;
    };

    const onPosition = (position: LocationCoordinates) => {
      if (stopped || !isValidLatLng(position)) return;
      const now = Date.now();
      heardAt = now;
      // Now and then the phone guesses from cell towers. One such jump must not replace a good fix.
      if (position.accuracy != null && position.accuracy <= POOR_ACCURACY_METERS) goodAt = now;
      else if (now - goodAt < GOOD_FIX_MS) return;

      const known = (value: number | null | undefined) =>
        value != null && Number.isFinite(value) && value >= 0 ? value : null;
      const fix: CaptainFix = {
        latitude: position.latitude,
        longitude: position.longitude,
        heading: known(position.heading),
        speed: known(position.speed),
        at: now,
      };
      report({ fix, problem: null });
      void send(fix);
    };

    const start = async (ask: boolean) => {
      if (starting || stopped) return;
      starting = true;
      try {
        const permission = ask
          ? await locationService.requestPermission()
          : await locationService.checkPermission();
        if (permission !== 'granted') {
          stopWatching?.();
          stopWatching = null;
          return report({ problem: 'permission' });
        }
        if (!(await locationService.isLocationServicesEnabled())) {
          stopWatching?.();
          stopWatching = null;
          return report({ problem: 'gps' });
        }
        report({ problem: null });
        if (stopped) return;
        stopWatching?.();
        stopWatching = null;
        const stop = await locationService.watchLocation(onPosition, {
          accuracy: Location.Accuracy.High,
          timeInterval: 3000,
          distanceInterval: 0,
          withoutAddress: true,
          skipPermissionPrompt: !ask,
          independent: true,
        });
        // The trip may have ended while the phone was getting ready.
        if (stopped) stop();
        else {
          stopWatching = stop;
          void startTripBackgroundLocation(rideId).then((res) => {
            if (!stopped) report({ bgActive: res.active, bgError: res.error });
          });
        }
        heardAt = Date.now();
      } finally {
        starting = false;
      }
    };

    void start(true);
    // Location can be switched off, or be stopped by the phone, without any message to the app.
    const restartIfSilent = (afterMs: number) => {
      if (!stopWatching || Date.now() - heardAt > afterMs) void start(false);
    };
    const timer = setInterval(() => restartIfSilent(SILENT_MS), CHECK_MS);
    const appState = AppState.addEventListener('change', (next) => {
      if (next === 'active') restartIfSilent(5000);
    });
    return () => {
      stopped = true;
      stopWatching?.();
      void stopTripBackgroundLocation();
      clearInterval(timer);
      appState.remove();
    };
  }, [rideId]);

  return state.rideId === rideId ? state : NOTHING;
}
