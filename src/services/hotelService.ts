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
export type Stay = Pick<Room, 'hotelName' | 'roomName' | 'address' | 'city'> & {
  id: number;
  arrival: string;
  departure: string;
  guests: number;
  guestName: string;
  total: number;
  status: 'CONFIRMED' | 'CANCELLED' | 'CHECKED_IN' | 'COMPLETED';
};
export type StayRequest = Pick<
  Stay,
  'arrival' | 'departure' | 'guests' | 'guestName'
> & { roomId: number; expectedTotal: number; requestId: string };
export const hotelService = {
  rooms: () => apiClient.get<Room[]>('/stays/rooms'),
  bookings: (owner: boolean) =>
    apiClient.get<Stay[]>('/stays/bookings', { params: { owner } }),
  reserve: (request: StayRequest) =>
    apiClient.post<Stay>('/stays/bookings', request),
  update: (id: number, action: 'cancel' | 'check-in' | 'complete') =>
    apiClient.post('/stays/bookings/' + id + '/' + action, {}),
};
