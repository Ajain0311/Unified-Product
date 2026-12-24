import { useEffect, useState } from 'react';
import { locationService } from '../../services/locationService';

/** Longitude first, as the map wants it. */
export interface MapStart {
  center: [number, number];
  zoom: number;
}

/** Chittorgarh, the home of the service. Only a view to open with: it limits nothing. */
const HOME: MapStart = { center: [74.6269, 24.8887], zoom: 11 };

/**
 * Where a map opens before a place has been chosen: around the phone if it already knows where it
 * is, otherwise the home town. Null for the moment it takes to find out.
 */
export function useMapStart(): MapStart | null {
  const [start, setStart] = useState<MapStart | null>(null);
  useEffect(() => {
    let current = true;
    void locationService.getLastPosition().then((position) => {
      if (!current) return;
      setStart(position ? { center: [position.longitude, position.latitude], zoom: 14 } : HOME);
    });
    return () => {
      current = false;
    };
  }, []);
  return start;
}
