import * as SecureStore from 'expo-secure-store';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';

const AUTH_TOKEN_KEY = 'superapp_auth_token';
const USER_DATA_KEY = 'superapp_user_data';
const ACTIVE_ROLE_KEY = 'superapp_active_role';
const MASTER_ADMIN_MFA_KEY = 'superapp_master_admin_mfa_verified';

class StorageService {
  private isWeb = Platform.OS === 'web';

  // A native credential never falls back to unencrypted AsyncStorage.
  private revoked = false;
  private readonly revokedKey = AUTH_TOKEN_KEY + '_revoked';

  async setToken(token: string): Promise<void> {
    if (this.isWeb) {
      await AsyncStorage.setItem(AUTH_TOKEN_KEY, token);
    } else {
      await AsyncStorage.setItem(this.revokedKey, 'true');
      await SecureStore.setItemAsync(AUTH_TOKEN_KEY, token);
      await AsyncStorage.removeItem(AUTH_TOKEN_KEY);
      await AsyncStorage.removeItem(this.revokedKey);
    }
    this.revoked = false;
  }

  async getToken(): Promise<string | null> {
    if (this.revoked) return null;
    if (this.isWeb) return AsyncStorage.getItem(AUTH_TOKEN_KEY);
    try {
      if (await AsyncStorage.getItem(this.revokedKey)) return null;
      await AsyncStorage.removeItem(AUTH_TOKEN_KEY); // discard legacy insecure credentials
      return await SecureStore.getItemAsync(AUTH_TOKEN_KEY);
    } catch {
      return null;
    }
  }

  async clearToken(): Promise<void> {
    this.revoked = true;
    if (!this.isWeb) {
      // A failed native deletion must not resurrect the old session after restart.
      await AsyncStorage.setItem(this.revokedKey, 'true');
      try {
        await SecureStore.deleteItemAsync(AUTH_TOKEN_KEY);
      } finally {
        await AsyncStorage.removeItem(AUTH_TOKEN_KEY);
      }
    } else {
      await AsyncStorage.removeItem(AUTH_TOKEN_KEY);
    }
  }

  async setUserData(data: any): Promise<void> {
    await AsyncStorage.setItem(USER_DATA_KEY, JSON.stringify(data));
  }

  async getUserData<T = any>(): Promise<T | null> {
    const raw = await AsyncStorage.getItem(USER_DATA_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as T;
    } catch {
      return null;
    }
  }

  async setActiveRole(role: string): Promise<void> {
    await AsyncStorage.setItem(ACTIVE_ROLE_KEY, role);
  }

  async getActiveRole(): Promise<string | null> {
    return await AsyncStorage.getItem(ACTIVE_ROLE_KEY);
  }

  async clearActiveRole(): Promise<void> {
    await AsyncStorage.removeItem(ACTIVE_ROLE_KEY);
  }

  async setMasterAdminMfaVerified(verified: boolean): Promise<void> {
    if (verified) {
      await AsyncStorage.setItem(MASTER_ADMIN_MFA_KEY, 'true');
    } else {
      await AsyncStorage.removeItem(MASTER_ADMIN_MFA_KEY);
    }
  }

  async isMasterAdminMfaVerified(): Promise<boolean> {
    const val = await AsyncStorage.getItem(MASTER_ADMIN_MFA_KEY);
    return val === 'true';
  }

  async clearAll(): Promise<void> {
    await this.clearToken();
    await AsyncStorage.removeItem(USER_DATA_KEY);
    await this.clearActiveRole();
    await AsyncStorage.removeItem(MASTER_ADMIN_MFA_KEY);
  }
}

export const storage = new StorageService();
