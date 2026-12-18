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
export const hotelService = {
  ownerRooms: () => apiClient.get<OwnerRoom[]>('/stays/owner/rooms'),
  updateRoom: (
    id: number,
    input: Pick<OwnerRoom, 'inventory' | 'capacity' | 'nightlyRate' | 'active'>,
  ) => apiClient.put('/stays/owner/rooms/' + id, input),
  availability: (id: number, from: string, to: string) =>
    apiClient.get<{ date: string; available: number }[]>('/stays/rooms/' + id + '/availability', {
      params: { from, to },
    }),
  rooms: () => apiClient.get<Room[]>('/stays/rooms'),
  bookings: (owner: boolean) => apiClient.get<Stay[]>('/stays/bookings', { params: { owner } }),
  reserve: (request: StayRequest) => apiClient.post<Stay>('/stays/bookings', request),
  update: (id: number, action: 'cancel' | 'check-in' | 'complete') =>
    apiClient.post('/stays/bookings/' + id + '/' + action, {}),
};
