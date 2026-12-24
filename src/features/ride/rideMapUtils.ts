/**
 * Pure helpers shared by the passenger and captain ride maps.
 * The phase always follows the backend ride status, never a local button press.
 */

export type LatLng = { latitude: number; longitude: number };

/** Map order: longitude first. */
export type Position = [number, number];

export type RideMapPhase = 'searching' | 'to_pickup' | 'to_destination' | 'terminal';

const TERMINAL = new Set(['COMPLETED', 'CANCELLED', 'EXPIRED', 'FAILED']);

export function isValidLatLng(c: LatLng | null | undefined): c is LatLng {
  if (!c) return false;
  const lat = Number(c.latitude);
  const lng = Number(c.longitude);
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

/** Reads a coordinate pair from API data. Missing, broken and 0,0 values all become null. */
export function toLatLng(latitude: unknown, longitude: unknown): LatLng | null {
  if (latitude == null || longitude == null || latitude === '' || longitude === '') return null;
  const point = { latitude: Number(latitude), longitude: Number(longitude) };
  return isValidLatLng(point) ? point : null;
}

export function normalizeRideStatus(status: string | null | undefined): string {
  return String(status || '')
    .trim()
    .toUpperCase();
}

export function isTerminalRideStatus(status: string | null | undefined): boolean {
  return TERMINAL.has(normalizeRideStatus(status));
}

/** Map phase for a backend ride status. ARRIVING means the captain is waiting at the pickup. */
export function getRideMapPhase(status: string | null | undefined): RideMapPhase {
  const s = normalizeRideStatus(status);
  if (TERMINAL.has(s)) return 'terminal';
  if (s === 'STARTED') return 'to_destination';
  if (s === 'ASSIGNED' || s === 'ACCEPTED' || s === 'ARRIVING') return 'to_pickup';
  return 'searching';
}

/** Captains see the destination only after the passenger's start code is verified. */
export function shouldRevealDestination(phase: RideMapPhase): boolean {
  return phase === 'to_destination' || phase === 'terminal';
}

export function haversineMeters(a: LatLng, b: LatLng): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const R = 6371000;
  const dLat = toRad(b.latitude - a.latitude);
  const dLng = toRad(b.longitude - a.longitude);
  const lat1 = toRad(a.latitude);
  const lat2 = toRad(b.latitude);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type Viewport = { width: number; height: number };
export type Edges = { top: number; right: number; bottom: number; left: number };
export type MapCamera = { center: Position; zoom: number };

/** Size of the whole world in screen points at zoom 0. */
const WORLD = 512;
const MIN_VISIBLE = 80;

const mercatorX = (longitude: number) => (longitude + 180) / 360;
const mercatorY = (latitude: number) => {
  const s = Math.sin((latitude * Math.PI) / 180);
  return 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI);
};
const latitudeFromMercator = (y: number) =>
  (360 / Math.PI) * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - 90;

/**
 * Camera that shows every point inside the part of the map not covered by `covered`
 * (header, bottom sheet). For a map that is neither rotated nor tilted.
 */
export function cameraForPoints(
  points: LatLng[],
  viewport: Viewport,
  covered: Edges,
  maxZoom: number,
): MapCamera | null {
  if (!points.length || viewport.width <= 0 || viewport.height <= 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    const x = mercatorX(p.longitude);
    const y = mercatorY(p.latitude);
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  const width = Math.max(MIN_VISIBLE, viewport.width - covered.left - covered.right);
  const height = Math.max(MIN_VISIBLE, viewport.height - covered.top - covered.bottom);
  const zoom = Math.min(
    maxZoom,
    Math.log2(width / ((maxX - minX) * WORLD)),
    Math.log2(height / ((maxY - minY) * WORLD)),
  );
  const scale = WORLD * 2 ** zoom;
  const x = (minX + maxX) / 2 + (covered.right - covered.left) / 2 / scale;
  const y = (minY + maxY) / 2 + (covered.bottom - covered.top) / 2 / scale;
  return { center: [x * 360 - 180, latitudeFromMercator(y)], zoom };
}

/** Where a point appears on screen, measured from the top left corner of the map. */
export function screenPoint(
  point: LatLng,
  camera: MapCamera,
  viewport: Viewport,
): { x: number; y: number } {
  const scale = WORLD * 2 ** camera.zoom;
  return {
    x: viewport.width / 2 + (mercatorX(point.longitude) - mercatorX(camera.center[0])) * scale,
    y: viewport.height / 2 + (mercatorY(point.latitude) - mercatorY(camera.center[1])) * scale,
  };
}
