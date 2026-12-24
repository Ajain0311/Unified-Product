import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { configService } from '../../services/configService';
import { mapboxService } from '../../services/mapboxService';

/** The native map library, or null where it cannot run (web, or a build without it). */
let MapboxMaps: typeof import('@rnmapbox/maps') | null = null;
if (Platform.OS === 'ios' || Platform.OS === 'android') {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    MapboxMaps = require('@rnmapbox/maps');
  } catch {
    MapboxMaps = null;
  }
}

export { MapboxMaps };

/** Longest wait for the server's map token before drawing with the one built into the app. */
const TOKEN_WAIT_MS = 2500;

/**
 * True once a map can be drawn. A ride opened from a notification starts the app cold, before the
 * server's map token has arrived, so the token is fetched here instead of relying on another screen.
 */
export function useMapboxReady(): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!MapboxMaps) return;
    let active = true;
    const apply = () => {
      if (!active || !mapboxService.isConfigured()) return;
      MapboxMaps?.default?.setAccessToken?.(mapboxService.getAccessToken());
      setReady(true);
    };
    const timer = setTimeout(apply, TOKEN_WAIT_MS);
    configService
      .fetchConfig()
      .catch(() => null)
      .then(() => {
        clearTimeout(timer);
        apply();
      });
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, []);
  return ready;
}
