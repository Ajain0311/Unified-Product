/** One ride as the passenger sees it, built from API answers and live events. Pure, so it can be tested. */
import type { VehicleType } from '../../models/ride';
import type { CaptainFix } from './captainMotion';
import {
  getRideMapPhase,
  haversineMeters,
  normalizeRideStatus,
  toLatLng,
  type LatLng,
} from './rideMapUtils';

export interface RideCaptain {
  id: number | null;
  name: string;
  phone: string;
  rating: number | null;
  totalRides: number | null;
  vehicleModel: string;
  vehicleColor: string;
  registrationNumber: string;
}

export interface RideStop {
  address: string;
  position: LatLng | null;
}

export interface RideTrackingState {
  rideNumber: string;
  /** Empty until something real is known. */
  status: string;
  vehicleType: VehicleType;
  pickup: RideStop;
  dropoff: RideStop;
  distanceKm: number | null;
  fare: number | null;
  paymentMethod: string;
  paymentStatus: string;
  startCode: string;
  /** When the search for a captain ends, on this phone's clock. */
  searchEndsAt: number | null;
  captain: RideCaptain | null;
  /** Only ever a position known to be recent. */
  captainFix: CaptainFix | null;
  /** Stored position of unknown age. Not shown unless it starts to move. */
  unconfirmedPosition: LatLng | null;
  captainCancelled: boolean;
  /** When a live event last changed the status. */
  statusEventAt: number;
}

export type RideTrackingAction =
  | { type: 'ride'; ride: any; requestedAt: number; receivedAt: number }
  | { type: 'status'; status: string; receivedAt: number }
  | { type: 'driver'; driver: any; receivedAt: number }
  | { type: 'location'; event: any; receivedAt: number };

const SEARCH_WINDOW_MS = 5 * 60 * 1000;
/** A stored position older than this would put the captain in the wrong place. */
const MAX_STORED_AGE_SECONDS = 120;
const MOVED_METERS = 8;

const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
const positive = (value: unknown): number | null => {
  const n = Number(value);
  return value != null && value !== '' && Number.isFinite(n) && n > 0 ? n : null;
};
const finite = (value: unknown): number | null => {
  const n = Number(value);
  return value != null && value !== '' && Number.isFinite(n) && n >= 0 ? n : null;
};

/** The API sends UTC, but not always with a time zone. Without one, phones would read local time. */
export function parseServerTime(value: unknown): number | null {
  const raw = text(value);
  if (!raw) return null;
  const time = Date.parse(/(z|[+-]\d{2}:?\d{2})$/i.test(raw) ? raw : `${raw}Z`);
  return Number.isFinite(time) ? time : null;
}

function searchEnd(ride: any, receivedAt: number, previous: number | null): number {
  const left = finite(ride.expiresInSeconds);
  const created = parseServerTime(ride.createdAt);
  let end = previous ?? receivedAt + SEARCH_WINDOW_MS;
  if (left !== null) end = receivedAt + left * 1000;
  else if (created !== null)
    end = Math.min(receivedAt + SEARCH_WINDOW_MS, Math.max(receivedAt, created + SEARCH_WINDOW_MS));
  // Network delay moves every answer a little; keep the countdown steady.
  return previous !== null && Math.abs(previous - end) < 3000 ? previous : end;
}

function toCaptain(driver: any): RideCaptain | null {
  if (!driver) return null;
  const model = text(driver.vehicleModel);
  return {
    id: positive(driver.id),
    name: text(driver.fullName),
    phone: text(driver.phone),
    rating: positive(driver.rating),
    totalRides: positive(driver.totalRides),
    vehicleModel: model === 'Vehicle' ? '' : model,
    vehicleColor: text(driver.vehicleColor),
    registrationNumber: text(driver.registrationNumber).toUpperCase(),
  };
}

type CaptainPart = Pick<RideTrackingState, 'captain' | 'captainFix' | 'unconfirmedPosition'>;

/** Adds captain details, and the stored position only when it can be trusted. */
function withDriver(
  state: RideTrackingState,
  driver: any,
  requestedAt: number,
  receivedAt: number,
): CaptainPart {
  const captain = toCaptain(driver) ?? state.captain;
  const sameCaptain = !state.captain || !captain || state.captain.id === captain.id;
  const fix = sameCaptain ? state.captainFix : null;
  const unconfirmed = sameCaptain ? state.unconfirmedPosition : null;
  const stored = toLatLng(driver?.currentLatitude, driver?.currentLongitude);
  if (!stored) return { captain, captainFix: fix, unconfirmedPosition: unconfirmed };

  const accept = (at: number): CaptainPart => ({
    captain,
    captainFix: { ...stored, heading: null, speed: null, at },
    unconfirmedPosition: null,
  });
  const age = finite(driver.locationAgeSeconds);
  if (age !== null) {
    const at = receivedAt - age * 1000;
    const usable = fix ? at > fix.at + 1000 : age <= MAX_STORED_AGE_SECONDS;
    return usable ? accept(at) : { captain, captainFix: fix, unconfirmedPosition: null };
  }
  // Age unknown. A position that changes between two answers is being updated right now.
  const reference = fix ?? unconfirmed;
  const moved = reference !== null && haversineMeters(reference, stored) > MOVED_METERS;
  if (moved && (!fix || requestedAt > fix.at)) return accept(receivedAt);
  return { captain, captainFix: fix, unconfirmedPosition: fix ? null : stored };
}

const NO_CAPTAIN: CaptainPart = { captain: null, captainFix: null, unconfirmedPosition: null };

function withStatus(state: RideTrackingState, status: string): RideTrackingState {
  if (!status || status === state.status) return state;
  if (getRideMapPhase(status) !== 'searching') {
    return { ...state, status, captainCancelled: false, searchEndsAt: null };
  }
  const lostCaptain = getRideMapPhase(state.status) === 'to_pickup' && state.status !== '';
  return {
    ...state,
    ...NO_CAPTAIN,
    status,
    captainCancelled: state.captainCancelled || lostCaptain,
  };
}

const EMPTY: RideTrackingState = {
  rideNumber: '',
  status: '',
  vehicleType: 'BIKE',
  pickup: { address: '', position: null },
  dropoff: { address: '', position: null },
  distanceKm: null,
  fare: null,
  paymentMethod: '',
  paymentStatus: '',
  startCode: '',
  searchEndsAt: null,
  ...NO_CAPTAIN,
  captainCancelled: false,
  statusEventAt: 0,
};

export function rideTrackingReducer(
  state: RideTrackingState,
  action: RideTrackingAction,
): RideTrackingState {
  switch (action.type) {
    case 'ride': {
      const { ride, requestedAt, receivedAt } = action;
      if (!ride) return state;
      const status = normalizeRideStatus(ride.status) || state.status;
      // Asked for before a newer live event arrived, so this answer describes the past.
      if (state.statusEventAt > requestedAt && status !== state.status) return state;

      const next = withStatus(state, status);
      const searching = getRideMapPhase(status) === 'searching';
      const vehicle = normalizeRideStatus(ride.vehicleType);
      const code = String(ride.otpCode ?? '').replace(/\D/g, '');
      const stop = (old: RideStop, address: unknown, lat: unknown, lng: unknown): RideStop => {
        const position = toLatLng(lat, lng);
        const same =
          position !== null && old.position !== null && haversineMeters(position, old.position) < 1;
        return {
          address: text(address) || old.address,
          position: same ? old.position : (position ?? old.position),
        };
      };
      return {
        ...next,
        ...(searching ? NO_CAPTAIN : withDriver(next, ride.driver, requestedAt, receivedAt)),
        rideNumber: text(ride.rideNumber) || state.rideNumber,
        vehicleType:
          vehicle === 'BIKE' || vehicle === 'AUTO' || vehicle === 'CAB'
            ? vehicle
            : state.vehicleType,
        pickup: stop(state.pickup, ride.pickupAddress, ride.pickupLatitude, ride.pickupLongitude),
        dropoff: stop(
          state.dropoff,
          ride.dropoffAddress,
          ride.dropoffLatitude,
          ride.dropoffLongitude,
        ),
        distanceKm: positive(ride.distanceKm) ?? state.distanceKm,
        fare: positive(ride.actualFare) ?? positive(ride.estimatedFare) ?? state.fare,
        paymentMethod: text(ride.paymentMethod).toUpperCase() || state.paymentMethod,
        paymentStatus: text(ride.paymentStatus).toUpperCase() || state.paymentStatus,
        startCode: code.length === 4 ? code : state.startCode,
        searchEndsAt: searching ? searchEnd(ride, receivedAt, state.searchEndsAt) : null,
      };
    }
    case 'status': {
      const status = normalizeRideStatus(action.status);
      if (!status) return state;
      return { ...withStatus(state, status), statusEventAt: action.receivedAt };
    }
    case 'driver': {
      // This event names no ride, so it only counts while this ride is waiting for a captain.
      if (!action.driver || getRideMapPhase(state.status) !== 'searching') return state;
      const next = withStatus(state, 'ACCEPTED');
      return {
        ...next,
        ...withDriver(next, action.driver, action.receivedAt, action.receivedAt),
        statusEventAt: action.receivedAt,
      };
    }
    case 'location': {
      const phase = getRideMapPhase(state.status);
      const position = toLatLng(action.event?.latitude, action.event?.longitude);
      if (!position || (phase !== 'to_pickup' && phase !== 'to_destination')) return state;
      return {
        ...state,
        captainFix: {
          ...position,
          heading: finite(action.event.heading),
          speed: finite(action.event.speed),
          at: action.receivedAt,
        },
        unconfirmedPosition: null,
      };
    }
  }
}

/** Starts from whatever the previous screen already knew, so the map is right from the first frame. */
export function createRideTrackingState(seed: any, now: number): RideTrackingState {
  return rideTrackingReducer(EMPTY, {
    type: 'ride',
    ride: seed,
    requestedAt: now,
    receivedAt: now,
  });
}
