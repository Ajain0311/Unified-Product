import React from 'react';
import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { configService } from '../services/configService';

/**
 * Centralized Ecosystem Module Registry
 *
 * Future-ready architectural catalogue supporting dynamic module registration,
 * role-based filtering, and category-driven presentation.
 */

export type ModuleCategory =
  | 'hospitality'
  | 'delivery'
  | 'mobility'
  | 'commerce'
  | 'nightlife'
  | 'lifestyle'
  | 'b2b'
  | 'services';

export interface BusinessModuleConfig {
  id: string;
  key: string;
  nameEn: string;
  nameHi: string;
  badgeEn?: string;
  badgeHi?: string;
  icon: string; // Ionicons icon name
  route: string;
  gradient: [string, string];
  descriptionEn: string;
  descriptionHi: string;
  isReady: boolean;
  isEnabled: boolean;
  category: ModuleCategory;
  rolesAllowed?: ('CUSTOMER' | 'DRIVER' | 'VENDOR' | 'SELLER' | 'ADMIN')[];
  layoutVariant?: 'grid' | 'featured' | 'compact';
}

export const BUSINESS_MODULES: BusinessModuleConfig[] = [
  {
    id: 'mod-hotels',
    key: 'hotels',
    nameEn: 'Hotels & Stays',
    nameHi: 'होटल और विश्राम',
    badgeEn: 'Live',
    badgeHi: 'लाइव',
    icon: 'bed',
    route: 'HotelHome',
    gradient: ['#047857', '#10B981'],
    descriptionEn: 'Luxury resorts, boutique stays, anti-no-show booking',
    descriptionHi: 'शानदार रिसॉर्ट्स, बुटीक होटल और सुरक्षित बुकिंग',
    isReady: true,
    isEnabled: false,
    category: 'hospitality',
    rolesAllowed: ['CUSTOMER', 'ADMIN'],
    layoutVariant: 'featured',
  },
  {
    id: 'mod-food',
    key: 'food',
    nameEn: 'Food Delivery',
    nameHi: 'खाना डिलीवरी',
    badgeEn: 'Popular',
    badgeHi: 'लोकप्रिय',
    icon: 'fast-food',
    route: 'Food',
    gradient: ['#FF5A1F', '#FF7A45'],
    descriptionEn: 'Top restaurants, hot meals & snacks delivered fast',
    descriptionHi: 'शीर्ष रेस्तरां, गरमा-गरम भोजन और त्वरित डिलीवरी',
    isReady: true,
    isEnabled: true,
    category: 'delivery',
    rolesAllowed: ['CUSTOMER', 'VENDOR', 'ADMIN'],
    layoutVariant: 'featured',
  },
  {
    id: 'mod-rides',
    key: 'rides',
    nameEn: 'Cabs & Rides',
    nameHi: 'कैब और राइड्स',
    badgeEn: 'Instant',
    badgeHi: 'तुरंत',
    icon: 'car-sport',
    route: 'Rides',
    gradient: ['#2563EB', '#3B82F6'],
    descriptionEn: 'City rides, auto, bike & outstation cabs at transparent fares',
    descriptionHi: 'किफायती और सुरक्षित ऑटो, बाइक एवं कैब राइड्स',
    isReady: true,
    isEnabled: true,
    category: 'mobility',
    rolesAllowed: ['CUSTOMER', 'DRIVER', 'ADMIN'],
    layoutVariant: 'featured',
  },
  {
    id: 'mod-bazaar',
    key: 'bazaar',
    nameEn: 'City Bazaar',
    nameHi: 'सिटी बाज़ार',
    badgeEn: 'Shop',
    badgeHi: 'खरीदें',
    icon: 'bag-handle',
    route: 'Bazaar',
    gradient: ['#D97706', '#F59E0B'],
    descriptionEn: 'Local sellers, electronics, fashion and verified pre-owned items',
    descriptionHi: 'स्थानीय विक्रेता, इलेक्ट्रॉनिक्स, फैशन और सत्यापित वस्तुएं',
    isReady: true,
    isEnabled: true,
    category: 'commerce',
    rolesAllowed: ['CUSTOMER', 'SELLER', 'ADMIN'],
    layoutVariant: 'grid',
  },
  {
    id: 'mod-bars',
    key: 'bars',
    nameEn: 'Bars & Lounges',
    nameHi: 'बार्स और लाउंज',
    badgeEn: 'New',
    badgeHi: 'नया',
    icon: 'wine',
    route: 'BarHub',
    gradient: ['#7C3AED', '#8B5CF6'],
    descriptionEn: 'Nightlife, cocktail bars, craft breweries & VIP table reservations',
    descriptionHi: 'नाइटलाइफ़, कॉकटेल बार्स, क्राफ्ट ब्रुअरीज एवं वीआईपी टेबल बुकिंग',
    isReady: true,
    isEnabled: false,
    category: 'nightlife',
    rolesAllowed: ['CUSTOMER', 'ADMIN'],
    layoutVariant: 'grid',
  },
  {
    id: 'mod-beverages',
    key: 'beverages',
    nameEn: 'Beverages & Cafe',
    nameHi: 'कैफे और पेय',
    badgeEn: 'Fresh',
    badgeHi: 'ताज़ा',
    icon: 'cafe',
    route: 'BeverageHub',
    gradient: ['#0891B2', '#06B6D4'],
    descriptionEn: 'Artisan coffee, bubble tea, fresh juices, and specialty brews',
    descriptionHi: 'स्पेशलिटी कॉफी, बबल टी, ताज़ा जूस एवं शेक्स',
    isReady: true,
    isEnabled: false,
    category: 'lifestyle',
    rolesAllowed: ['CUSTOMER', 'ADMIN'],
    layoutVariant: 'grid',
  },
  {
    id: 'mod-supplies',
    key: 'supplies',
    nameEn: 'B2B Water Supplies',
    nameHi: 'थोक पानी आपूर्ति',
    badgeEn: 'B2B',
    badgeHi: 'थोक',
    icon: 'water',
    route: 'B2BWaterSupplies',
    gradient: ['#0284C7', '#38BDF8'],
    descriptionEn:
      'Wholesale mineral water crates, glass bottles & bar soda for hotels & restaurants',
    descriptionHi: 'होटलों, बार्स और रेस्तरां के लिए थोक पानी की बोतलें एवं आपूर्ति',
    isReady: true,
    isEnabled: false,
    category: 'b2b',
    rolesAllowed: ['CUSTOMER', 'VENDOR', 'ADMIN'],
    layoutVariant: 'grid',
  },
];

interface EcosystemModuleStoreState {
  rawRemoteModules: any[] | null;
  version: number;
  setRemoteModules: (remoteModules: any[]) => void;
  loadCachedModules: () => Promise<void>;
}

export const useEcosystemModuleStore = create<EcosystemModuleStoreState>((set) => ({
  rawRemoteModules: null,
  version: 0,
  setRemoteModules: (remoteModules: any[]) => {
    set((state) => ({ rawRemoteModules: remoteModules, version: state.version + 1 }));
    AsyncStorage.setItem('superapp_cached_remote_modules', JSON.stringify(remoteModules)).catch(
      () => {},
    );
  },
  loadCachedModules: async () => {
    try {
      const saved = await AsyncStorage.getItem('superapp_cached_remote_modules');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          set((state) => ({ rawRemoteModules: parsed, version: state.version + 1 }));
        }
      }
    } catch {}
  },
}));

/**
 * Filter enabled modules for active user role
 */
export function getAvailableModules(activeRole: string = 'CUSTOMER'): BusinessModuleConfig[] {
  return BUSINESS_MODULES.filter((m) => {
    if (!m.isEnabled || !m.isReady) return false;
    if (!m.rolesAllowed) return true;
    return m.rolesAllowed.includes(activeRole as any);
  });
}

/**
 * Resolves ecosystem modules dynamically respecting Master Admin remote configuration
 * (active killswitch status, visibility, and custom sort order).
 */
export function resolveConfiguredModules(activeRole: string = 'CUSTOMER'): BusinessModuleConfig[] {
  const storeModules = useEcosystemModuleStore.getState().rawRemoteModules;
  const remoteModules = storeModules || configService.getPlatformControls()?.modules;
  if (!remoteModules || remoteModules.length === 0) {
    return getAvailableModules(activeRole);
  }

  const remoteMap = new Map<string, any>();
  remoteModules.forEach((rm) => remoteMap.set(rm.key.toLowerCase(), rm));

  const resolved: BusinessModuleConfig[] = [];

  for (const base of BUSINESS_MODULES) {
    const remote = remoteMap.get(base.key.toLowerCase());
    if (remote) {
      if (!remote.isEnabled) {
        // Disabled by Master Admin
        continue;
      }
      if (base.rolesAllowed && !base.rolesAllowed.includes(activeRole as any)) {
        continue;
      }
      resolved.push({
        ...base,
        nameEn: remote.nameEn || base.nameEn,
        nameHi: remote.nameHi || base.nameHi,
        badgeEn: remote.badgeEn ?? base.badgeEn,
        badgeHi: remote.badgeHi ?? base.badgeHi,
        isEnabled: remote.isEnabled,
      });
    } else {
      if (
        base.isEnabled &&
        base.isReady &&
        (!base.rolesAllowed || base.rolesAllowed.includes(activeRole as any))
      ) {
        resolved.push(base);
      }
    }
  }

  // Sort by Master Admin sortOrder
  resolved.sort((a, b) => {
    const orderA = remoteMap.get(a.key.toLowerCase())?.sortOrder ?? 999;
    const orderB = remoteMap.get(b.key.toLowerCase())?.sortOrder ?? 999;
    return orderA - orderB;
  });

  return resolved;
}

/**
 * Reactive hook that re-renders components whenever Master Admin updates module controls.
 */
export function useConfiguredModules(activeRole: string = 'CUSTOMER'): BusinessModuleConfig[] {
  const version = useEcosystemModuleStore((s) => s.version);
  return React.useMemo(() => {
    return resolveConfiguredModules(activeRole);
  }, [version, activeRole]);
}

/**
 * Checks if a specific module is active according to Master Admin controls.
 */
export function isModuleEnabled(key: string): boolean {
  if (!key) return true;
  const storeModules = useEcosystemModuleStore.getState().rawRemoteModules;
  const remoteModules = storeModules || configService.getPlatformControls()?.modules;
  if (remoteModules && remoteModules.length > 0) {
    const found = remoteModules.find((m) => m.key.toLowerCase() === key.toLowerCase());
    if (found) {
      return found.isEnabled;
    }
  }
  const base = BUSINESS_MODULES.find((m) => m.key.toLowerCase() === key.toLowerCase());
  return base ? base.isEnabled && base.isReady : true;
}

/**
 * Reactive hook to check if a specific module is active.
 */
export function useModuleEnabled(key: string): boolean {
  const version = useEcosystemModuleStore((s) => s.version);
  return React.useMemo(() => {
    return isModuleEnabled(key);
  }, [version, key]);
}

/**
 * Retrieve module by key
 */
export function getModuleByKey(key: string): BusinessModuleConfig | undefined {
  return BUSINESS_MODULES.find((m) => m.key.toLowerCase() === key.toLowerCase());
}
