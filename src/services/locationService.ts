import * as Location from 'expo-location';
import { Linking, Platform } from 'react-native';
import { mapboxService } from './mapboxService';

export type LocationPermissionStatus = 'granted' | 'denied' | 'undetermined';

export type LocationStatusState =
  'SUCCESS' | 'GPS_DISABLED' | 'PERMISSION_DENIED' | 'PERMISSION_BLOCKED' | 'TIMEOUT' | 'ERROR';

export interface LocationCoordinates {
  latitude: number;
  longitude: number;
  formattedAddress: string;
  accuracy?: number | null;
  altitude?: number | null;
  speed?: number | null;
  heading?: number | null;
  timestamp?: number;
  isFallback?: boolean;
}

export interface LocationDetailResult {
  state: LocationStatusState;
  coordinates: LocationCoordinates | null;
  errorMessage?: string;
  canOpenSettings?: boolean;
}

export interface WatchLocationOptions {
  accuracy?: Location.Accuracy;
  timeInterval?: number;
  distanceInterval?: number;
  /** Skip the address lookup, which is a network request for every position. */
  withoutAddress?: boolean;
  /** Only check permission without showing a system prompt (for background/timer restarts). */
  skipPermissionPrompt?: boolean;
  /** Do not replace or get replaced by the shared singleton watcher. */
  independent?: boolean;
}

export class LocationService {
  private activeWatcherSubscription: Location.LocationSubscription | null = null;
  private bookingLocationRequest: Promise<LocationCoordinates> | null = null;

  async getBookingGradeLocation(options: {
    timeoutMs: number;
    maxAgeSeconds: number;
    maxAccuracyMeters: number;
  }): Promise<LocationCoordinates> {
    if (this.bookingLocationRequest) return this.bookingLocationRequest;
    const request = (async () => {
      if (
        !Number.isFinite(options.maxAgeSeconds) ||
        options.maxAgeSeconds <= 0 ||
        !Number.isFinite(options.maxAccuracyMeters) ||
        options.maxAccuracyMeters <= 0
      ) {
        throw new Error(
          'GPS quality settings are unavailable. Select your pickup point on the map.',
        );
      }
      const enabled = await this.isLocationServicesEnabled();
      if (!enabled)
        throw new Error('Location services are disabled. Select your pickup point on the map.');
      if ((await this.requestPermission()) !== 'granted')
        throw new Error('Location permission is unavailable. Select your pickup point on the map.');

      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('GPS request timed out. Select your pickup point on the map.')),
            options.timeoutMs,
          );
        });
        const position = await Promise.race([
          Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }),
          timeout,
        ]);
        const ageMs = Date.now() - position.timestamp;
        const { latitude, longitude, accuracy } = position.coords;
        if (!Number.isFinite(ageMs) || ageMs < -5000 || ageMs > options.maxAgeSeconds * 1000)
          throw new Error('GPS fix is stale. Try again or select your pickup point on the map.');
        if (
          !Number.isFinite(latitude) ||
          latitude < -90 ||
          latitude > 90 ||
          !Number.isFinite(longitude) ||
          longitude < -180 ||
          longitude > 180
        )
          throw new Error('GPS returned invalid coordinates. Select your pickup point on the map.');
        if (accuracy == null || !Number.isFinite(accuracy) || accuracy > options.maxAccuracyMeters)
          throw new Error(
            'GPS accuracy is too low. Try again or select your pickup point on the map.',
          );

        let formattedAddress = `${latitude.toFixed(4)}°, ${longitude.toFixed(4)}°`;
        try {
          const address = await this.reverseGeocode(latitude, longitude);
          if (address?.trim()) formattedAddress = address;
        } catch {
          /* Valid GPS coordinates remain usable if reverse geocoding fails. */
        }
        return {
          latitude,
          longitude,
          formattedAddress,
          accuracy,
          timestamp: position.timestamp,
          isFallback: false,
        };
      } finally {
        if (timer) clearTimeout(timer);
      }
    })();
    this.bookingLocationRequest = request;
    try {
      return await request;
    } finally {
      if (this.bookingLocationRequest === request) this.bookingLocationRequest = null;
    }
  }

  /**
   * Opens the device app settings screen so user can unblock permanently denied permissions
   */
  async openDeviceSettings(): Promise<void> {
    try {
      await Linking.openSettings();
    } catch (err) {
      console.warn('[LocationService] openDeviceSettings error:', err);
    }
  }

  /**
   * On Android, triggers native system dialog to turn on GPS provider if disabled
   */
  async promptEnableGps(): Promise<boolean> {
    try {
      if (Platform.OS === 'android' && typeof Location.enableNetworkProviderAsync === 'function') {
        await Location.enableNetworkProviderAsync();
        return await this.isLocationServicesEnabled();
      }
      return false;
    } catch (err) {
      console.warn('[LocationService] promptEnableGps error:', err);
      return false;
    }
  }

  /**
   * Production-grade detailed location retrieval implementing States A through F:
   * State A: GPS Enabled & Granted -> returns real device coordinates.
   * State B: GPS Disabled -> reports disabled GPS, prompts to open settings.
   * State C: Undetermined -> requests foreground permission with disclosure.
   * State D: Denied -> reports denied with retry capability.
   * State E: Permanently Denied -> guides user to open app settings.
   * State F: Location retrieval timeout or hardware failure -> reports actionable error.
   */
  async getDetailedLocation(options?: {
    accuracy?: Location.Accuracy;
    timeoutMs?: number;
  }): Promise<LocationDetailResult> {
    const timeoutMs = options?.timeoutMs ?? 10000;
    const accuracy = options?.accuracy ?? Location.Accuracy.Balanced;

    // 1. Check if hardware GPS is enabled
    const gpsEnabled = await this.isLocationServicesEnabled();
    if (!gpsEnabled) {
      return {
        state: 'GPS_DISABLED',
        coordinates: null,
        errorMessage:
          'Location services (GPS) are turned off on your device. Please enable GPS to locate your pickup point accurately.',
        canOpenSettings: true,
      };
    }

    // 2. Check permission status
    const permissionResponse = await Location.getForegroundPermissionsAsync();
    if (
      permissionResponse.status === Location.PermissionStatus.DENIED &&
      !permissionResponse.canAskAgain
    ) {
      return {
        state: 'PERMISSION_BLOCKED',
        coordinates: null,
        errorMessage:
          'Location permission is blocked in your phone settings. Please tap below to open Settings and allow location access.',
        canOpenSettings: true,
      };
    }

    // 3. Request permission if not already granted
    let finalStatus = permissionResponse.status;
    if (finalStatus !== Location.PermissionStatus.GRANTED) {
      const requestResponse = await Location.requestForegroundPermissionsAsync();
      finalStatus = requestResponse.status;
      if (finalStatus !== Location.PermissionStatus.GRANTED) {
        if (!requestResponse.canAskAgain) {
          return {
            state: 'PERMISSION_BLOCKED',
            coordinates: null,
            errorMessage:
              'Location permission was denied permanently. Tap below to enable location in Settings.',
            canOpenSettings: true,
          };
        }
        return {
          state: 'PERMISSION_DENIED',
          coordinates: null,
          errorMessage:
            'Location permission was denied. We need access to show nearby services and set pickup locations.',
          canOpenSettings: false,
        };
      }
    }

    // 4. Permission is granted and GPS is on -> acquire real device position
    try {
      // Step 4a: Fast-path check for cached hardware position (0ms delay, eliminates GPS timeout on Android)
      try {
        const lastKnown = await Location.getLastKnownPositionAsync({
          maxAge: 30000,
          requiredAccuracy: 100,
        });
        if (lastKnown && lastKnown.coords) {
          const { latitude, longitude, accuracy: posAcc } = lastKnown.coords;
          let formattedAddress = `${latitude.toFixed(4)}°, ${longitude.toFixed(4)}°`;
          try {
            const reversed = await this.reverseGeocode(latitude, longitude);
            if (reversed && reversed.trim()) formattedAddress = reversed;
          } catch {}

          return {
            state: 'SUCCESS',
            coordinates: {
              latitude,
              longitude,
              formattedAddress,
              accuracy: posAcc,
              altitude: lastKnown.coords.altitude,
              speed: lastKnown.coords.speed,
              heading: lastKnown.coords.heading,
              timestamp: lastKnown.timestamp,
              isFallback: true,
            },
          };
        }
      } catch (lastErr) {
        console.debug?.('[LocationService] getLastKnownPositionAsync skipped:', lastErr);
      }

      let timeoutHandle: any;
      const positionPromise = Location.getCurrentPositionAsync({ accuracy });
      const timeoutPromise = new Promise<never>((_, reject) => {
        timeoutHandle = setTimeout(() => reject(new Error('GPS timeout')), timeoutMs);
      });

      const position = await Promise.race([positionPromise, timeoutPromise]);
      if (timeoutHandle) clearTimeout(timeoutHandle);

      const { latitude, longitude, accuracy: posAcc, altitude, speed, heading } = position.coords;
      let formattedAddress = `${latitude.toFixed(4)}°, ${longitude.toFixed(4)}°`;
      try {
        const reversed = await this.reverseGeocode(latitude, longitude);
        if (reversed && reversed.trim()) {
          formattedAddress = reversed;
        }
      } catch (revErr) {
        console.debug?.('[LocationService] reverseGeocode fallback:', revErr);
      }

      return {
        state: 'SUCCESS',
        coordinates: {
          latitude,
          longitude,
          formattedAddress,
          accuracy: posAcc,
          altitude,
          speed,
          heading,
          timestamp: position.timestamp,
          isFallback: false,
        },
      };
    } catch (err: any) {
      // Fallback: use only a recent, reasonably accurate cached position
      try {
        const fallbackPos = await Location.getLastKnownPositionAsync({
          maxAge: 30000,
          requiredAccuracy: 100,
        });
        if (fallbackPos && fallbackPos.coords) {
          const { latitude, longitude } = fallbackPos.coords;
          return {
            state: 'SUCCESS',
            coordinates: {
              latitude,
              longitude,
              formattedAddress: `${latitude.toFixed(4)}°, ${longitude.toFixed(4)}°`,
              accuracy: fallbackPos.coords.accuracy,
              isFallback: true,
              timestamp: fallbackPos.timestamp,
            },
          };
        }
      } catch {}

      if (err?.message === 'GPS timeout') {
        return {
          state: 'TIMEOUT',
          coordinates: null,
          errorMessage: 'GPS request timed out. Please select your location on the map.',
          canOpenSettings: false,
        };
      }
      return {
        state: 'ERROR',
        coordinates: null,
        errorMessage:
          err?.message || 'Could not determine location. Please select your address manually.',
        canOpenSettings: false,
      };
    }
  }

  /**
   * Check current foreground location permission status without prompting user
   */
  async checkPermission(): Promise<LocationPermissionStatus> {
    try {
      const { status } = await Location.getForegroundPermissionsAsync();
      if (status === Location.PermissionStatus.GRANTED) return 'granted';
      if (status === Location.PermissionStatus.DENIED) return 'denied';
      return 'undetermined';
    } catch (error) {
      console.warn('[LocationService] checkPermission error:', error);
      return 'undetermined';
    }
  }

  /**
   * Request foreground location permission from the user
   */
  async requestPermission(): Promise<LocationPermissionStatus> {
    try {
      const { status } = await Location.requestForegroundPermissionsAsync();
      if (status === Location.PermissionStatus.GRANTED) return 'granted';
      if (status === Location.PermissionStatus.DENIED) return 'denied';
      return 'undetermined';
    } catch (error) {
      console.warn('[LocationService] requestPermission error:', error);
      return 'denied';
    }
  }

  /**
   * Check if hardware GPS / location services are enabled on the device
   */
  async isLocationServicesEnabled(): Promise<boolean> {
    try {
      return await Location.hasServicesEnabledAsync();
    } catch (error) {
      console.warn('[LocationService] isLocationServicesEnabled error:', error);
      return false;
    }
  }

  /**
   * Reverse geocode coordinates to a human-readable street address
   */
  async reverseGeocode(latitude: number, longitude: number): Promise<string> {
    // 1. Try Mapbox Geocoding first for high-detail village, mohalla, and landmark names (e.g. Hiran Magri)
    try {
      if (mapboxService.isConfigured()) {
        const mapboxPlace = await mapboxService.reverseGeocode(latitude, longitude);
        if (mapboxPlace?.address && !mapboxPlace.address.includes('°')) {
          return mapboxPlace.address;
        }
      }
    } catch (mapboxErr) {
      console.debug?.(
        '[LocationService] mapbox reverseGeocode fallback to native geocode:',
        mapboxErr,
      );
    }

    // 2. Fallback to device native reverse geocode (expo-location)
    try {
      const addresses = await Location.reverseGeocodeAsync({ latitude, longitude });
      if (addresses && addresses.length > 0) {
        const addr = addresses[0];
        // Filter out broad administrative divisions like 'Udaipur Division' so local names take priority
        const sanitizePart = (val: string | null | undefined): string | null => {
          if (!val) return null;
          const trimmed = val.trim();
          if (/division/i.test(trimmed)) return null;
          return trimmed;
        };

        const parts = [
          sanitizePart(addr.name),
          sanitizePart(addr.street),
          sanitizePart(addr.district) || sanitizePart(addr.subregion) || sanitizePart(addr.city),
          sanitizePart(addr.city !== addr.district ? addr.city : null),
          sanitizePart(addr.postalCode),
        ].filter(Boolean);

        if (parts.length > 0) {
          const deduped: string[] = [];
          for (const p of parts as string[]) {
            if (!deduped.some((d) => d.toLowerCase() === p.toLowerCase())) {
              deduped.push(p);
            }
          }
          return deduped.join(', ');
        }
      }
      return `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
    } catch (error) {
      console.warn('[LocationService] reverseGeocode error:', error);
      return `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
    }
  }

  /** The phone's recent position, if it is already known. Never asks for permission or waits for GPS. */
  async getLastPosition(): Promise<{ latitude: number; longitude: number } | null> {
    const known = (async () => {
      if ((await this.checkPermission()) !== 'granted') return null;
      const last = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60 * 1000 });
      return last ? { latitude: last.coords.latitude, longitude: last.coords.longitude } : null;
    })().catch(() => null);
    const giveUp = new Promise<null>((resolve) => setTimeout(() => resolve(null), 800));
    return Promise.race([known, giveUp]);
  }

  /** One position without its address, for showing distances. Null when the phone will not say. */
  async getQuickPosition(ask: boolean): Promise<{ latitude: number; longitude: number } | null> {
    const permission = ask ? await this.requestPermission() : await this.checkPermission();
    if (permission !== 'granted' || !(await this.isLocationServicesEnabled())) return null;
    try {
      const { coords } = await Location.getCurrentPositionAsync({
        accuracy: Location.Accuracy.Balanced,
        mayShowUserSettingsDialog: false,
      });
      return { latitude: coords.latitude, longitude: coords.longitude };
    } catch {
      return null;
    }
  }

  /**
   * Get current device foreground GPS location with timeout protection and address resolution.
   * Throws when there is none: a made-up place must never pass for the person's own.
   */
  async getCurrentLocation(options?: {
    accuracy?: Location.Accuracy;
    timeoutMs?: number;
    maxAgeMs?: number;
    maxAccuracyMeters?: number;
    forceFresh?: boolean;
  }): Promise<LocationCoordinates> {
    const timeoutMs = options?.timeoutMs ?? 10000;
    const accuracy = options?.accuracy ?? Location.Accuracy.Balanced;
    const maxAgeMs = options?.maxAgeMs ?? 60000;
    const maxAccuracyMeters = options?.maxAccuracyMeters ?? 100;
    const forceFresh = options?.forceFresh ?? false;

    const enabled = await this.isLocationServicesEnabled();
    if (!enabled) {
      console.warn('[LocationService] Location services are disabled.');
      throw new Error('Location services are disabled on your device. Please turn on GPS.');
    }

    const permission = await this.requestPermission();
    if (permission !== 'granted') {
      console.warn('[LocationService] Permission not granted.');
      throw new Error('Location permission denied.');
    }

    let timeoutId: any;
    try {
      let position: Location.LocationObject | null = null;
      if (!forceFresh && typeof Location.getLastKnownPositionAsync === 'function') {
        try {
          const lastKnown = await Location.getLastKnownPositionAsync({
            maxAge: maxAgeMs,
            requiredAccuracy: maxAccuracyMeters,
          });
          if (
            lastKnown &&
            Date.now() - lastKnown.timestamp <= maxAgeMs &&
            (lastKnown.coords.accuracy == null || lastKnown.coords.accuracy <= maxAccuracyMeters)
          ) {
            position = lastKnown;
          }
        } catch (lastKnownErr) {
          console.debug?.('[LocationService] getLastKnownPositionAsync skipped:', lastKnownErr);
        }
      }

      if (!position) {
        const locationPromise = Location.getCurrentPositionAsync({ accuracy });
        const timeoutPromise = new Promise<never>((_, reject) => {
          timeoutId = setTimeout(() => reject(new Error('Location request timed out')), timeoutMs);
        });

        position = await Promise.race([locationPromise, timeoutPromise]);
      }

      if (timeoutId) clearTimeout(timeoutId);

      const {
        latitude,
        longitude,
        accuracy: posAccuracy,
        altitude,
        speed,
        heading,
      } = position.coords;

      // Validate accuracy threshold if reported
      if (posAccuracy != null && maxAccuracyMeters && posAccuracy > maxAccuracyMeters) {
        console.warn(
          `[LocationService] GPS accuracy ${posAccuracy}m exceeds threshold ${maxAccuracyMeters}m`,
        );
      }

      // Reverse geocode with graceful coordinate fallback so valid coordinates are never discarded
      let formattedAddress = `${latitude.toFixed(4)}°, ${longitude.toFixed(4)}°`;
      try {
        const reverseResolved = await this.reverseGeocode(latitude, longitude);
        if (reverseResolved && reverseResolved.trim()) {
          formattedAddress = reverseResolved;
        }
      } catch (geoErr) {
        console.warn('[LocationService] Reverse geocode failed, using coordinates:', geoErr);
      }

      return {
        latitude,
        longitude,
        formattedAddress,
        accuracy: posAccuracy,
        altitude,
        speed,
        heading,
        timestamp: position.timestamp,
        isFallback: false,
      };
    } catch (error) {
      if (timeoutId) clearTimeout(timeoutId);
      console.warn('[LocationService] getCurrentLocation failed:', error);
      throw error instanceof Error ? error : new Error(String(error));
    }
  }

  /**
   * Watch location changes continuously while in foreground.
   * Returns a cleanup function that must be called to unsubscribe.
   */
  async watchLocation(
    callback: (location: LocationCoordinates) => void,
    options?: WatchLocationOptions,
  ): Promise<() => void> {
    const permission = options?.skipPermissionPrompt
      ? await this.checkPermission()
      : await this.requestPermission();
    if (permission !== 'granted') {
      console.warn('[LocationService] Cannot watch location: permission denied');
      return () => {};
    }

    try {
      // Clean up any existing shared watcher before starting a new shared one
      if (!options?.independent && this.activeWatcherSubscription) {
        this.activeWatcherSubscription.remove();
        this.activeWatcherSubscription = null;
      }

      const subscription = await Location.watchPositionAsync(
        {
          accuracy: options?.accuracy ?? Location.Accuracy.Balanced,
          timeInterval: options?.timeInterval ?? 5000,
          distanceInterval: options?.distanceInterval ?? 10,
        },
        async (position) => {
          const { latitude, longitude, accuracy, altitude, speed, heading } = position.coords;
          const formattedAddress = options?.withoutAddress
            ? ''
            : await this.reverseGeocode(latitude, longitude);

          callback({
            latitude,
            longitude,
            formattedAddress,
            accuracy,
            altitude,
            speed,
            heading,
            timestamp: position.timestamp,
          });
        },
      );

      if (!options?.independent) {
        this.activeWatcherSubscription = subscription;
      }

      return () => {
        subscription.remove();
        if (!options?.independent && this.activeWatcherSubscription === subscription) {
          this.activeWatcherSubscription = null;
        }
      };
    } catch (error) {
      console.warn('[LocationService] watchLocation error:', error);
      return () => {};
    }
  }

  /**
   * Stop any active location watcher
   */
  stopWatching(): void {
    if (this.activeWatcherSubscription) {
      this.activeWatcherSubscription.remove();
      this.activeWatcherSubscription = null;
    }
  }

  /**
   * Calculate Haversine distance in kilometers between two GPS points
   * Applies 1.25x factor for urban city layout (matching backend routing)
   */
  calculateDistanceKm(startLat: number, startLng: number, endLat: number, endLng: number): number {
    const earthRadiusKm = 6371.0;
    const dLat = this.degreesToRadians(endLat - startLat);
    const dLon = this.degreesToRadians(endLng - startLng);

    const lat1 = this.degreesToRadians(startLat);
    const lat2 = this.degreesToRadians(endLat);

    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.sin(dLon / 2) * Math.sin(dLon / 2) * Math.cos(lat1) * Math.cos(lat2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));

    // Multiply by 1.25 for urban city road layout
    return Number((earthRadiusKm * c * 1.25).toFixed(1));
  }

  /**
   * Estimate driving duration in minutes (22 km/h average urban speed)
   */
  estimateDurationMinutes(distanceKm: number): number {
    return Math.max(4, Math.round((distanceKm / 22.0) * 60));
  }

  private degreesToRadians(degrees: number): number {
    return degrees * (Math.PI / 180.0);
  }
}

export const locationService = new LocationService();
