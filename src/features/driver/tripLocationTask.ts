import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import * as TaskManager from 'expo-task-manager';
import { driverService } from '../../services/driverService';
import { haversineMeters, isValidLatLng } from '../ride/rideMapUtils';

export const TRIP_LOCATION_TASK = 'rj09-active-trip-location';
const ACTIVE_RIDE_KEY = '@rj09_active_trip_ride_id';
const SEND_METERS = 5;
const SEND_GAP_MS = 10000;
const POOR_ACCURACY_METERS = 80;

let activeRideIdMemory: number | null = null;
let lastSent: { latitude: number; longitude: number; at: number } | null = null;

function isBackgroundSupported(): boolean {
  return Platform.OS === 'android' || Platform.OS === 'ios';
}

try {
  if (isBackgroundSupported() && !TaskManager.isTaskDefined(TRIP_LOCATION_TASK)) {
    TaskManager.defineTask(TRIP_LOCATION_TASK, async ({ data, error }) => {
      if (error || !data) return;
      // Foreground watcher already streams fixes while app is active.
      if (AppState.currentState === 'active') return;

      const locations = (data as { locations?: Location.LocationObject[] }).locations;
      const latest = Array.isArray(locations) && locations.length > 0
        ? locations[locations.length - 1]
        : null;
      if (!latest?.coords) return;

      const { latitude, longitude, accuracy, heading, speed } = latest.coords;
      if (!isValidLatLng({ latitude, longitude })) return;
      if (accuracy != null && Number.isFinite(accuracy) && accuracy > POOR_ACCURACY_METERS) return;

      let rideId = activeRideIdMemory;
      if (!rideId) {
        const stored = await AsyncStorage.getItem(ACTIVE_RIDE_KEY);
        const parsed = stored ? Number(stored) : NaN;
        if (Number.isFinite(parsed) && parsed > 0) {
          rideId = parsed;
          activeRideIdMemory = parsed;
        }
      }
      if (!rideId) return;

      const now = Date.now();
      const due =
        !lastSent ||
        now - lastSent.at >= SEND_GAP_MS ||
        haversineMeters(lastSent, { latitude, longitude }) >= SEND_METERS;
      if (!due) return;

      const safeOpt = (value: number | null | undefined) =>
        value != null && Number.isFinite(value) && value >= 0 ? value : undefined;

      try {
        await driverService.updateLocation(
          latitude,
          longitude,
          rideId,
          safeOpt(heading),
          safeOpt(speed),
        );
        lastSent = { latitude, longitude, at: now };
      } catch {
        // Transient network drops recover on the next location callback.
      }
    });
  }
} catch {
  // Ignore on runtimes that do not support TaskManager (e.g. web / Expo Go).
}

export interface BgLocationStartResult {
  active: boolean;
  error: string | null;
}

export async function startTripBackgroundLocation(rideId: number): Promise<BgLocationStartResult> {
  if (!isBackgroundSupported()) return { active: false, error: 'Unsupported platform' };
  activeRideIdMemory = rideId;
  lastSent = null;
  try {
    await AsyncStorage.setItem(ACTIVE_RIDE_KEY, String(rideId));
    // Ensure Android 13+ notification permission is granted so the foreground trip notification is visible.
    if (Platform.OS === 'android') {
      try {
        const perm = await Notifications.getPermissionsAsync();
        if (perm.status !== 'granted') {
          await Notifications.requestPermissionsAsync();
        }
      } catch {
        // Continue — foreground service can still start even if prompt fails.
      }
    }
    const available = await TaskManager.isAvailableAsync();
    if (!available) return { active: false, error: 'TaskManager unavailable in this build' };

    const alreadyRunning = await Location.hasStartedLocationUpdatesAsync(TRIP_LOCATION_TASK);
    if (alreadyRunning) return { active: true, error: null };

    await Location.startLocationUpdatesAsync(TRIP_LOCATION_TASK, {
      accuracy: Location.Accuracy.High,
      timeInterval: 4000,
      distanceInterval: 5,
      pausesUpdatesAutomatically: false,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: 'RJ09 Sewa trip active',
        notificationBody: 'Sharing your live location with the passenger.',
        notificationColor: '#1976D2',
        killServiceOnDestroy: true,
      },
    });
    return { active: true, error: null };
  } catch (err: any) {
    const msg = err?.message || String(err);
    console.warn('[TripLocationTask] Could not start foreground GPS service:', msg);
    return { active: false, error: msg };
  }
}

export async function stopTripBackgroundLocation(): Promise<void> {
  activeRideIdMemory = null;
  lastSent = null;
  if (!isBackgroundSupported()) return;
  try {
    await AsyncStorage.removeItem(ACTIVE_RIDE_KEY);
    const available = await TaskManager.isAvailableAsync();
    if (!available) return;
    const running = await Location.hasStartedLocationUpdatesAsync(TRIP_LOCATION_TASK);
    if (running) {
      await Location.stopLocationUpdatesAsync(TRIP_LOCATION_TASK);
    }
  } catch {
    // Already stopped or unsupported runtime.
  }
}
