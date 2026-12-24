/** Pure geometry for following a road route: where a vehicle is on it, and what is left of it. */
import { haversineMeters, type LatLng, type Position } from './rideMapUtils';

export interface RoutePath {
  points: Position[];
  /** Metres from the start of the route to each point. */
  marks: number[];
  length: number;
}

const toPoint = (p: Position): LatLng => ({ latitude: p[1], longitude: p[0] });

export function metersBetween(a: Position, b: Position): number {
  return haversineMeters(toPoint(a), toPoint(b));
}

export function buildRoutePath(coordinates: Position[] | null | undefined): RoutePath | null {
  const points: Position[] = [];
  const marks: number[] = [];
  let length = 0;
  for (const c of coordinates || []) {
    if (!Number.isFinite(c?.[0]) || !Number.isFinite(c?.[1])) continue;
    const last = points[points.length - 1];
    const step = last ? metersBetween(last, c) : 0;
    if (last && step === 0) continue;
    length += step;
    points.push([c[0], c[1]]);
    marks.push(length);
  }
  return points.length > 1 ? { points, marks, length } : null;
}

/** How far behind and ahead of the last known spot the vehicle is looked for first. */
const LOOK_BACK = 60;
const LOOK_AHEAD = 500;

/**
 * Nearest spot on the route. `near` is the last known distance along it: where a road passes close
 * to itself, that keeps the vehicle on the leg it is driving instead of jumping to the other one.
 */
export function projectOnPath(
  path: RoutePath,
  point: LatLng,
  near?: number | null,
): { along: number; offset: number } {
  const perLng = 111320 * Math.cos((point.latitude * Math.PI) / 180);
  const perLat = 110540;
  let best = { along: 0, offset: Infinity };
  let local = { along: 0, offset: Infinity };
  for (let i = 1; i < path.points.length; i++) {
    const ax = (path.points[i - 1][0] - point.longitude) * perLng;
    const ay = (path.points[i - 1][1] - point.latitude) * perLat;
    const dx = (path.points[i][0] - path.points[i - 1][0]) * perLng;
    const dy = (path.points[i][1] - path.points[i - 1][1]) * perLat;
    const lengthSquared = dx * dx + dy * dy;
    const t = lengthSquared ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lengthSquared)) : 0;
    const offset = Math.hypot(ax + t * dx, ay + t * dy);
    const along = path.marks[i - 1] + t * (path.marks[i] - path.marks[i - 1]);
    if (offset < best.offset) best = { along, offset };
    if (
      near != null &&
      offset < local.offset &&
      along >= near - LOOK_BACK &&
      along <= near + LOOK_AHEAD
    ) {
      local = { along, offset };
    }
  }
  return local.offset <= best.offset + 25 ? local : best;
}

export function positionAt(path: RoutePath, along: number): Position {
  if (along <= 0) return path.points[0];
  if (along >= path.length) return path.points[path.points.length - 1];
  let low = 0;
  let high = path.marks.length - 1;
  while (high - low > 1) {
    const mid = (low + high) >> 1;
    if (path.marks[mid] <= along) low = mid;
    else high = mid;
  }
  const t = (along - path.marks[low]) / (path.marks[high] - path.marks[low]);
  const [a, b] = [path.points[low], path.points[high]];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** The part of the route between two distances along it. */
export function slicePath(path: RoutePath, from: number, to: number): Position[] {
  const start = Math.max(0, Math.min(from, path.length));
  const end = Math.max(start, Math.min(to, path.length));
  const middle = path.points.filter((_, i) => path.marks[i] > start && path.marks[i] < end);
  return [positionAt(path, start), ...middle, positionAt(path, end)];
}

/** Compass direction from one point to another, 0 to 360. */
export function bearingBetween(a: Position, b: Position): number {
  const rad = Math.PI / 180;
  const dLng = (b[0] - a[0]) * rad;
  const y = Math.sin(dLng) * Math.cos(b[1] * rad);
  const x =
    Math.cos(a[1] * rad) * Math.sin(b[1] * rad) -
    Math.sin(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos(dLng);
  return (Math.atan2(y, x) / rad + 360) % 360;
}

/** Direction of travel at a spot on the route, looking a few metres ahead so corners turn smoothly. */
export function bearingAt(path: RoutePath, along: number): number {
  const from = Math.min(along, path.length - 8);
  return bearingBetween(positionAt(path, from), positionAt(path, from + 8));
}

/** Signed turn from one heading to another by the shorter side, -180 to 180. */
export function shortestTurn(from: number, to: number): number {
  return ((((to - from) % 360) + 540) % 360) - 180;
}
