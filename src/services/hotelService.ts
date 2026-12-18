import { apiClient } from './apiClient';

export type Room = {
  id: number;
  hotelName: string;
  roomName: string;
  address: string;
  city: string;
  capacity: number;
  nightlyRate: number;
};
export type OwnerRoom = Room & { inventory: number; active: boolean };
export type Stay = Pick<Room, 'hotelName' | 'roomName' | 'address' | 'city'> & {
  id: number;
  arrival: string;
  departure: string;
  guests: number;
  guestName: string;
  total: number;
  status: 'CONFIRMED' | 'CANCELLED' | 'CHECKED_IN' | 'COMPLETED';
};
export type StayRequest = Pick<Stay, 'arrival' | 'departure' | 'guests' | 'guestName'> & {
  roomId: number;
  expectedTotal: number;
  requestId: string;
};
export type Property = { id: number; hotelName: string; hotelCity: string; hotelAddress: string };
export type StayAction = 'cancel' | 'owner-cancel' | 'check-in' | 'complete';
const fresh = { headers: { 'Cache-Control': 'no-cache' } };
export const hotelService = {
  properties: () => apiClient.get<Property[]>('/stays/owner/properties', fresh),
  addRoom: (
    input: Pick<OwnerRoom, 'roomName' | 'inventory' | 'capacity' | 'nightlyRate'> & {
      applicationId: number;
    },
  ) => apiClient.post('/stays/owner/rooms', input),
  ownerRooms: () => apiClient.get<OwnerRoom[]>('/stays/owner/rooms', fresh),
  updateRoom: (
    id: number,
    input: Pick<OwnerRoom, 'inventory' | 'capacity' | 'nightlyRate' | 'active'>,
  ) => apiClient.put('/stays/owner/rooms/' + id, input),
  availability: (id: number, from: string, to: string) =>
    apiClient.get<{ date: string; available: number }[]>('/stays/rooms/' + id + '/availability', {
      ...fresh,
      params: { from, to },
    }),
  rooms: () => apiClient.get<Room[]>('/stays/rooms', fresh),
  bookings: (owner: boolean) =>
    apiClient.get<Stay[]>('/stays/bookings', { ...fresh, params: { owner } }),
  reserve: (request: StayRequest) => apiClient.post<Stay>('/stays/bookings', request),
  update: (id: number, action: StayAction) =>
    apiClient.post('/stays/bookings/' + id + '/' + action, {}),
};
