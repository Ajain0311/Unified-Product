import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { ApiEndpoints } from '../../constants/api';
import { apiClient } from '../../services/apiClient';
import { signalRService } from '../../services/signalr';
import { getRideMapPhase, type RideMapPhase } from './rideMapUtils';
import {
  createRideTrackingState,
  rideTrackingReducer,
  type RideTrackingState,
} from './rideTrackingState';

/**
 * Live events do the work; these checks catch whatever a weak connection misses. While the live
 * connection is down they are also the only source of the captain's position.
 */
const CHECK_MS: Record<Exclude<RideMapPhase, 'terminal'>, number> = {
  searching: 5000,
  to_pickup: 10000,
  to_destination: 15000,
};
const CHECK_WITHOUT_LIVE_MS = 5000;

export interface RideTracking {
  ride: RideTrackingState;
  /** Why the ride could not be loaded, or null. An already loaded ride stays on screen. */
  error: string | null;
  refresh: () => Promise<void>;
}

export function useRideTracking(rideId: number | null, seed: unknown): RideTracking {
  const [ride, dispatch] = useReducer(rideTrackingReducer, seed, (known) =>
    createRideTrackingState(known, Date.now()),
  );
  const [error, setError] = useState<string | null>(null);
  const running = useRef<Promise<void> | null>(null);
  const again = useRef(false);

  const refresh = useCallback((): Promise<void> => {
    if (!rideId) return Promise.resolve();
    if (running.current) {
      // The answer on its way may be older than whatever asked for this refresh.
      again.current = true;
      return running.current;
    }
    const load = async () => {
      do {
        again.current = false;
        const requestedAt = Date.now();
        try {
          const answer = await apiClient.get<any>(ApiEndpoints.ride.detail(rideId), {
            headers: { 'Cache-Control': 'no-cache' },
          });
          const data = answer?.data?.data || answer?.data;
          if (data) dispatch({ type: 'ride', ride: data, requestedAt, receivedAt: Date.now() });
          setError(null);
        } catch (err: any) {
          setError(err?.message || 'Ride could not be loaded.');
        }
      } while (again.current);
    };
    running.current = load().finally(() => {
      running.current = null;
    });
    return running.current;
  }, [rideId]);

  useEffect(() => {
    if (!rideId) return;
    const stops = [
      signalRService.onRideStatusChanged((event) => {
        if (Number(event?.rideId) !== rideId) return;
        dispatch({ type: 'status', status: event.status, receivedAt: Date.now() });
        void refresh();
      }),
      signalRService.onDriverAssigned((driver) => {
        if (driver?.rideId != null && Number(driver.rideId) !== rideId) return;
        dispatch({ type: 'driver', driver, receivedAt: Date.now() });
        void refresh();
      }),
      signalRService.onDriverLocationUpdated((event) => {
        if (Number(event?.rideId) !== rideId) return;
        dispatch({ type: 'location', event, receivedAt: Date.now() });
      }),
    ];
    // Listeners first: an event between joining and listening would be lost. The second refresh
    // covers what happened before joining was complete.
    signalRService
      .joinRide(rideId)
      .catch(() => {})
      .then(refresh);
    void refresh();
    return () => {
      stops.forEach((stop) => stop());
      signalRService.leaveRide(rideId).catch(() => {});
    };
  }, [rideId, refresh]);

  const phase = getRideMapPhase(ride.status);
  useEffect(() => {
    if (!rideId || phase === 'terminal') return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    const schedule = () => {
      clearTimeout(timer);
      if (stopped) return;
      const live = signalRService.isRideHubConnected();
      timer = setTimeout(
        () => {
          // Connecting also joins this ride again.
          if (!signalRService.isRideHubConnected()) void signalRService.connectRideHub();
          void refresh().finally(schedule);
        },
        live ? CHECK_MS[phase] : CHECK_WITHOUT_LIVE_MS,
      );
    };
    if (AppState.currentState !== 'background') schedule();
    const appState = AppState.addEventListener('change', (state) => {
      clearTimeout(timer);
      if (state !== 'active') return;
      void refresh().finally(schedule);
    });
    return () => {
      stopped = true;
      clearTimeout(timer);
      appState.remove();
    };
  }, [rideId, phase, refresh]);

  return { ride, error, refresh };
}
