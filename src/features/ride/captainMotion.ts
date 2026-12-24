/** Turns occasional GPS positions into one continuous drive along the road. */
import { useEffect, useRef, useState } from 'react';
import type { LatLng, Position } from './rideMapUtils';
import {
  bearingAt,
  bearingBetween,
  metersBetween,
  positionAt,
  projectOnPath,
  shortestTurn,
  type RoutePath,
} from './routeGeometry';

export interface CaptainFix extends LatLng {
  heading: number | null;
  speed: number | null;
  /** When this position was true, on this phone's clock. */
  at: number;
}

export interface MarkerPose {
  position: Position;
  heading: number;
  /** Distance along `path`, or null when there is no route yet. */
  along: number | null;
  path: RoutePath | null;
}

export interface MarkerMove {
  durationMs: number;
  poseAt: (t: number) => MarkerPose;
}

/** GPS is this far off the road at most; beyond it the captain is really somewhere else. */
export const SNAP_METERS = 35;
const JITTER_METERS = 4;
const STEP_BACK_METERS = 25;
/** No vehicle covers this distance at this speed: the earlier position was wrong or long ago. */
const JUMP_METERS = 150;
const JUMP_SPEED = 60;
const FRAME_MS = 30;

/** Slightly longer than the gap between positions, so the marker never stops and waits for the next. */
function moveDuration(sinceLastFixMs: number): number {
  if (sinceLastFixMs > 10000) return 2000;
  return Math.min(6000, Math.max(900, sinceLastFixMs * 1.1));
}

export function planMarkerMove(
  from: MarkerPose | null,
  fix: Pick<CaptainFix, 'latitude' | 'longitude' | 'heading' | 'speed'>,
  path: RoutePath | null,
  sinceLastFixMs: number,
): MarkerMove {
  const hint = from && from.path === path ? from.along : null;
  const hit = path ? projectOnPath(path, fix, hint) : null;
  const onRoute = path !== null && hit !== null && hit.offset <= SNAP_METERS;
  const along = hit ? hit.along : null;
  const end: Position = onRoute ? positionAt(path, hit.along) : [fix.longitude, fix.latitude];
  const reported = fix.heading !== null && fix.speed !== null && fix.speed > 1 ? fix.heading : null;

  const stay = (pose: MarkerPose): MarkerMove => ({ durationMs: 0, poseAt: () => pose });

  const gap = from ? metersBetween(from.position, end) : Infinity;
  if (!from || (gap > JUMP_METERS && gap > (JUMP_SPEED * sinceLastFixMs) / 1000)) {
    const heading = onRoute ? bearingAt(path, hit.along) : (reported ?? from?.heading ?? 0);
    return stay({ position: end, heading, along, path });
  }

  const durationMs = moveDuration(sinceLastFixMs);

  if (onRoute) {
    const start = projectOnPath(
      path,
      { latitude: from.position[1], longitude: from.position[0] },
      hint,
    );
    const ahead = hit.along - start.along;
    if (start.offset <= SNAP_METERS && ahead > -STEP_BACK_METERS) {
      if (ahead < JITTER_METERS && start.offset < JITTER_METERS)
        return stay({ ...from, along: start.along, path });
      const travel = Math.max(0, ahead);
      const origin = positionAt(path, start.along);
      const [offLng, offLat] = [from.position[0] - origin[0], from.position[1] - origin[1]];
      return {
        durationMs,
        poseAt: (t) => {
          const spot = start.along + travel * t;
          const road = positionAt(path, spot);
          // Glide back onto the road during the first half instead of stepping sideways.
          const off = Math.max(0, 1 - t * 2);
          return {
            position: [road[0] + offLng * off, road[1] + offLat * off],
            heading: travel > 0 ? bearingAt(path, spot) : from.heading,
            along: spot,
            path,
          };
        },
      };
    }
  }

  if (gap < JITTER_METERS) return stay({ ...from, along, path });
  const heading = gap > 8 ? bearingBetween(from.position, end) : (reported ?? from.heading);
  return {
    durationMs,
    poseAt: (t) => ({
      position: [
        from.position[0] + (end[0] - from.position[0]) * t,
        from.position[1] + (end[1] - from.position[1]) * t,
      ],
      heading,
      along,
      path,
    }),
  };
}

/** Marker pose for each drawn frame. Draws only while something moves, so a parked captain costs nothing. */
export function useCaptainPose(
  fix: CaptainFix | null,
  path: RoutePath | null,
  animate: boolean,
): MarkerPose | null {
  const [pose, setPose] = useState<MarkerPose | null>(null);
  const shown = useRef<MarkerPose | null>(null);
  const lastFix = useRef<{ fix: CaptainFix; at: number } | null>(null);

  useEffect(() => {
    const startedAt = Date.now();
    let move: MarkerMove | null = null;
    if (fix) {
      const previous = lastFix.current;
      const isNew = previous?.fix !== fix;
      move = planMarkerMove(
        shown.current,
        fix,
        path,
        previous && isNew ? startedAt - previous.at : 1000,
      );
      if (isNew) lastFix.current = { fix, at: startedAt };
    } else {
      lastFix.current = null;
    }

    let frame = 0;
    let drawnAt = 0;
    const draw = () => {
      if (!move) {
        shown.current = null;
        setPose(null);
        return;
      }
      const now = Date.now();
      if (now - drawnAt < FRAME_MS) {
        frame = requestAnimationFrame(draw);
        return;
      }
      drawnAt = now;
      const t =
        animate && move.durationMs > 0 ? Math.min(1, (now - startedAt) / move.durationMs) : 1;
      const target = move.poseAt(t);
      const facing = shown.current?.heading ?? target.heading;
      const turn = shortestTurn(facing, target.heading);
      const turning = animate && Math.abs(turn) > 1;
      const next = {
        ...target,
        heading: turning ? (facing + turn * 0.25 + 360) % 360 : target.heading,
      };
      shown.current = next;
      setPose(next);
      if (t < 1 || turning) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [fix, path, animate]);

  return pose;
}
