import { apiClient } from './apiClient';
import { ApiEndpoints } from '../constants/api';

export interface VehicleInfo {
  id: number;
  type: string;
  make?: string;
  model?: string;
  registrationNumber: string;
  color?: string;
  year?: number;
}

export interface DriverProfile {
  id: number;
  userId: number;
  fullName: string;
  mobileNumber: string;
  licenseNumber?: string;
  isVerified: boolean;
  isOnline: boolean;
  currentLatitude?: number;
  currentLongitude?: number;
  rating: number;
  totalRides: number;
  vehicle?: VehicleInfo;
}

export interface DriverRideItem {
  id: number;
  rideNumber: string;
  pickupAddress: string;
  dropoffAddress: string;
  fare: number;
  estimatedFare?: number;
  distanceKm?: number;
  vehicleType?: string;
  status: string;
  createdAt: string;
  customerName: string;
  customerPhone: string;
  otpCode?: string;
  pickupLatitude?: number;
  pickupLongitude?: number;
  dropoffLatitude?: number;
  dropoffLongitude?: number;
}

export interface DriverSettlementRecord {
  referenceId: string;
  date: string;
  tripsCount: number;
  grossFares: number;
  netPayout: number;
  status: string;
}

export interface DriverEarnings {
  todayEarnings: number;
  todayRides: number;
  weeklyEarnings: number;
  weeklyRides: number;
  totalEarnings: number;
  totalRides: number;
  platformFee?: number;
  netSettledPayout?: number;
  settlementStatus?: string;
  recentTrips: DriverRideItem[];
  settlementHistory?: DriverSettlementRecord[];
}

class DriverService {
  async getProfile(): Promise<DriverProfile> {
    const res = await apiClient.get<{ success: boolean; data: DriverProfile }>(
      ApiEndpoints.driver.profile,
    );
    return res.data;
  }

  async toggleOnline(isOnline: boolean): Promise<boolean> {
    const res = await apiClient.post<{ success: boolean; data: boolean }>(
      ApiEndpoints.driver.toggleOnline,
      {
        isOnline,
      },
    );
    return res.data;
  }

  async getAvailableRides(): Promise<DriverRideItem[]> {
    const res = await apiClient.get<{ success: boolean; data: DriverRideItem[] }>(
      ApiEndpoints.driver.availableRides,
      { headers: { 'Cache-Control': 'no-cache' } },
    );
    return res.data || [];
  }

  async getActiveRide(): Promise<any | null> {
    const res = await apiClient.get<{ success: boolean; data: any }>(
      ApiEndpoints.driver.activeRide,
      { headers: { 'Cache-Control': 'no-cache' } },
    );
    return res.data;
  }

  async acceptRide(id: number | string): Promise<any> {
    const res = await apiClient.post<{ success: boolean; data: any }>(
      ApiEndpoints.driver.acceptRide(id),
    );
    return res.data;
  }

  async markArriving(id: number | string): Promise<void> {
    await apiClient.post(ApiEndpoints.driver.arriving(id));
  }

  async startRide(id: number | string, otpCode: string): Promise<void> {
    await apiClient.post(ApiEndpoints.driver.startRide(id), { otpCode });
  }

  async completeRide(id: number | string): Promise<void> {
    await apiClient.post(ApiEndpoints.driver.completeRide(id));
  }

  async cancelRide(id: number | string, reason?: string): Promise<void> {
    await apiClient.post(ApiEndpoints.driver.cancelRide(id), {
      reason: reason || 'Cancelled by driver',
    });
  }

  async updateLocation(
    latitude: number,
    longitude: number,
    rideId?: number,
    heading?: number,
    speed?: number,
  ): Promise<void> {
    await apiClient.post(ApiEndpoints.driver.updateLocation, {
      latitude,
      longitude,
      rideId,
      heading,
      speed,
    });
  }

  async getAvailableFoodOrders(): Promise<any[]> {
    const res = await apiClient.get<{ success: boolean; data: any[] } | any[]>(
      ApiEndpoints.driver.availableFood,
      { headers: { 'Cache-Control': 'no-cache' } },
    );
    const list = Array.isArray(res) ? res : res?.data;
    return Array.isArray(list) ? list : [];
  }

  async getActiveFoodOrder(): Promise<any | null> {
    const res = await apiClient.get<{ success: boolean; data: any } | any>(
      ApiEndpoints.driver.activeFood,
      { headers: { 'Cache-Control': 'no-cache' } },
    );
    if (!res) return null;
    if (typeof res === 'object' && 'data' in res) return res.data ?? null;
    // Some payloads omit null data; treat bare success envelope as no active order.
    if (typeof res === 'object' && 'success' in res && !('id' in res)) return null;
    return res;
  }

  async acceptFoodOrder(id: number | string): Promise<any> {
    const res = await apiClient.post<{ success: boolean; data: any } | any>(
      ApiEndpoints.driver.acceptFood(id),
    );
    if (res && typeof res === 'object' && 'data' in res) return res.data;
    return res;
  }

  async unassignFoodOrder(id: number | string): Promise<void> {
    await apiClient.post(ApiEndpoints.driver.unassignFood(id));
  }

  async pickupFoodOrder(id: number | string): Promise<void> {
    await apiClient.post(ApiEndpoints.driver.pickupFood(id));
  }

  async deliverFoodOrder(id: number | string): Promise<void> {
    await apiClient.post(ApiEndpoints.driver.deliverFood(id));
  }

  async getHistory(beforeId?: number, status?: string): Promise<DriverRideItem[]> {
    const res = await apiClient.get<{ success: boolean; data: DriverRideItem[] }>(
      ApiEndpoints.driver.history,
      {
        params: { beforeId, status },
        headers: { 'Cache-Control': 'no-cache' },
      },
    );
    return res.data || [];
  }

  async getEarnings(): Promise<DriverEarnings> {
    const res = await apiClient.get<{ success: boolean; data: DriverEarnings }>(
      ApiEndpoints.driver.earnings,
    );
    return res.data;
  }
}

export const driverService = new DriverService();
