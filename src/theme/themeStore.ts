import { Appearance, AccessibilityInfo } from 'react-native';
import { useEffect, useMemo, useState } from 'react';
import { AppColors } from './colors';
import { typography as baseTypography } from './typography';
import { create } from 'zustand';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { configService } from '../services/configService';

export type ThemeMode = 'light' | 'dark';

export interface ThemePalette {
  background: string;
  surface: string;
  surfaceLight: string;
  surfaceMuted: string;
  surfaceHover: string;
  primary: string;
  primaryLight: string;
  primaryDark: string;
  primaryMuted: string;
  secondary: string;
  secondaryMuted: string;
  accent: string;
  textPrimary: string;
  textSecondary: string;
  textTertiary: string;
  border: string;
  borderSubtle: string;
  cardBg: string;
  card: string;
  cardBorder: string;
  headerBg: string;
  tabBarBg: string;
  inputBg: string;
  chipBg: string;
  chipActiveBg: string;
  chipActiveText: string;
  success: string;
  warning: string;
  error: string;
  info: string;
  statusBar: 'light-content' | 'dark-content';
}

export const lightTheme: ThemePalette = {
  background: '#F7F5F1',
  surface: '#FFFFFF',
  surfaceLight: '#F3F0EB',
  surfaceMuted: '#EAE5DE',
  surfaceHover: '#F7F5F1',
  primary: '#C53C15',
  primaryLight: '#FF7A45',
  primaryDark: '#9D2D10',
  primaryMuted: '#FFF3EE',
  secondary: '#087B52',
  secondaryMuted: '#ECFDF5',
  accent: '#F59E0B',
  textPrimary: '#20211F',
  textSecondary: '#51544F',
  textTertiary: '#646760',
  border: '#E0DBD4',
  borderSubtle: '#F0ECE6',
  cardBg: '#FFFFFF',
  card: '#FFFFFF',
  cardBorder: '#E0DBD4',
  headerBg: '#FFFFFF',
  tabBarBg: '#FFFFFF',
  inputBg: '#F7F5F1',
  chipBg: '#F3F0EB',
  chipActiveBg: '#C53C15',
  chipActiveText: '#FFFFFF',
  success: '#087B52',
  warning: '#9A5D08',
  error: '#B42318',
  info: '#2563EB',
  statusBar: 'dark-content',
};

export const darkTheme: ThemePalette = {
  background: '#101211',
  surface: '#191C1B',
  surfaceLight: '#242825',
  surfaceMuted: '#303631',
  surfaceHover: '#303631',
  primary: '#FF7A45',
  primaryLight: '#FFA07A',
  primaryDark: '#FF5A1F',
  primaryMuted: '#2A1810',
  secondary: '#34D399',
  secondaryMuted: '#062E1F',
  accent: '#FBBF24',
  textPrimary: '#F8FAFC',
  textSecondary: '#B7BEB7',
  textTertiary: '#A5ACA5',
  border: '#343B36',
  borderSubtle: '#262C28',
  cardBg: '#191C1B',
  card: '#191C1B',
  cardBorder: '#343B36',
  headerBg: '#101211',
  tabBarBg: '#191C1B',
  inputBg: '#242825',
  chipBg: '#242825',
  chipActiveBg: '#FF7A45',
  chipActiveText: '#151715',
  success: '#34D399',
  warning: '#FBBF24',
  error: '#F87171',
  info: '#60A5FA',
  statusBar: 'light-content',
};

interface ThemeState {
  mode: ThemeMode;
  isDark: boolean;
  colors: ThemePalette;
  theme: ThemePalette;
  allowUserThemeSwitch: boolean;
  setMode: (mode: ThemeMode) => void;
  toggleTheme: () => void;
  initTheme: () => Promise<void>;
  applyPlatformThemeControls: (controls?: {
    allowUserThemeSwitch?: boolean;
    defaultTheme?: string;
  }) => void;
}

const systemIsDark = Appearance.getColorScheme() === 'dark';
const initialMode: ThemeMode = systemIsDark ? 'dark' : 'light';
const initialPalette = systemIsDark ? darkTheme : lightTheme;

export const useThemeStore = create<ThemeState>((set, get) => ({
  mode: initialMode,
  isDark: systemIsDark,
  colors: initialPalette,
  theme: initialPalette,
  allowUserThemeSwitch: true,

  applyPlatformThemeControls: (controls?: {
    allowUserThemeSwitch?: boolean;
    defaultTheme?: string;
  }) => {
    if (!controls) return;
    const isAllowed = controls.allowUserThemeSwitch ?? true;
    const defaultThemeName: ThemeMode = controls.defaultTheme === 'dark' ? 'dark' : 'light';

    if (!isAllowed) {
      const chosenColors = defaultThemeName === 'dark' ? darkTheme : lightTheme;
      set({
        allowUserThemeSwitch: false,
        mode: defaultThemeName,
        isDark: defaultThemeName === 'dark',
        colors: chosenColors,
        theme: chosenColors,
      });
      AsyncStorage.setItem('superapp_allow_theme_switch', 'false').catch(() => {});
      AsyncStorage.setItem('superapp_theme_mode', defaultThemeName).catch(() => {});
    } else {
      set({ allowUserThemeSwitch: true });
      AsyncStorage.setItem('superapp_allow_theme_switch', 'true').catch(() => {});
    }
  },

  setMode: (mode: ThemeMode) => {
    if (!get().allowUserThemeSwitch) {
      return;
    }
    const chosenColors = mode === 'dark' ? darkTheme : lightTheme;
    // 1. Immediate synchronous UI state transition (0ms latency)
    set({
      mode,
      isDark: mode === 'dark',
      colors: chosenColors,
      theme: chosenColors,
    });
    // 2. Non-blocking asynchronous persistence in background
    AsyncStorage.setItem('superapp_theme_mode', mode).catch((err) => {
      console.warn('[ThemeStore] Failed to persist theme:', err);
    });
  },

  toggleTheme: () => {
    if (!get().allowUserThemeSwitch || !configService.isThemeSwitchAllowed()) {
      return;
    }
    const next: ThemeMode = get().mode === 'dark' ? 'light' : 'dark';
    get().setMode(next);
  },

  initTheme: async () => {
    const savedAllowed = await AsyncStorage.getItem('superapp_allow_theme_switch');
    let isAllowed = savedAllowed !== 'false';
    set({ allowUserThemeSwitch: isAllowed });

    const remoteTheme = configService.getPlatformControls()?.theme;
    if (remoteTheme) {
      get().applyPlatformThemeControls(remoteTheme);
      if (remoteTheme.allowUserThemeSwitch === false) return;
      isAllowed = true;
    }

    const saved = await AsyncStorage.getItem('superapp_theme_mode');
    if (!isAllowed) {
      const lockedMode: ThemeMode = saved === 'dark' ? 'dark' : 'light';
      const chosenColors = lockedMode === 'dark' ? darkTheme : lightTheme;
      set({
        mode: lockedMode,
        isDark: lockedMode === 'dark',
        colors: chosenColors,
        theme: chosenColors,
      });
      return;
    }

    if (saved === 'light' || saved === 'dark') {
      const chosenColors = saved === 'dark' ? darkTheme : lightTheme;
      set({
        mode: saved,
        isDark: saved === 'dark',
        colors: chosenColors,
        theme: chosenColors,
      });
    } else {
      const defaultMode: ThemeMode = Appearance.getColorScheme() === 'dark' ? 'dark' : 'light';
      const chosenColors = defaultMode === 'dark' ? darkTheme : lightTheme;
      set({
        mode: defaultMode,
        isDark: defaultMode === 'dark',
        colors: chosenColors,
        theme: chosenColors,
      });
    }
  },
}));

Appearance.addChangeListener(({ colorScheme }) => {
  AsyncStorage.getItem('superapp_allow_theme_switch').then((savedAllowed) => {
    if (savedAllowed === 'false') return;
    AsyncStorage.getItem('superapp_theme_mode').then((saved) => {
      if (!saved) {
        const isSysDark = colorScheme === 'dark';
        const chosenColors = isSysDark ? darkTheme : lightTheme;
        useThemeStore.setState({
          mode: isSysDark ? 'dark' : 'light',
          isDark: isSysDark,
          colors: chosenColors,
          theme: chosenColors,
        });
      }
    });
  });
});

export function useAppTheme() {
  const { colors, theme, isDark, mode, allowUserThemeSwitch, toggleTheme, setMode } =
    useThemeStore();
  return { colors, theme, isDark, mode, allowUserThemeSwitch, toggleTheme, setMode };
}

/** Choose readable foregrounds on solid brand/semantic fills. */
export function contrastText(hex: string): string {
  const value = hex.replace(/^#/, '');
  if (!/^[0-9a-f]{6}$/i.test(value)) return '#FFFFFF';
  const rgb = [0, 2, 4]
    .map((i) => parseInt(value.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  const luminance = 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  return luminance > 0.179 ? '#151715' : '#FFFFFF';
}

export function useReducedMotion() {
  const [reducedMotion, setReducedMotion] = useState(true);
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((v) => {
        if (active) setReducedMotion(v);
      })
      .catch(() => {});
    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setReducedMotion,
    );
    return () => {
      active = false;
      subscription.remove();
    };
  }, []);
  return reducedMotion;
}

export type LegacyPalette = { [K in keyof typeof AppColors]: string };
export function useLegacyTheme() {
  const { theme, isDark } = useAppTheme();
  return useMemo(() => {
    const colors: LegacyPalette = {
      ...AppColors,
      ...theme,
      cardLight: theme.card,
      cardDark: theme.card,
      cardSubtle: theme.surfaceLight,
      surfaceSecondary: theme.surfaceMuted,
      divider: theme.border,
      borderFocus: theme.primary,
      textHint: theme.textTertiary,
      shimmerBase: theme.surfaceMuted,
      shimmerHighlight: theme.surfaceLight,
      blue: theme.info,
      blueMuted: isDark ? '#172C47' : '#EFF6FF',
      red: theme.error,
      redMuted: isDark ? '#41201D' : '#FEF2F2',
      yellow: theme.warning,
      yellowMuted: isDark ? '#3C2D16' : '#FFFBEB',
      secondaryDark: theme.secondary,
      secondaryLight: theme.secondary,
      purple: isDark ? '#B8A2FF' : '#6D28D9',
      purpleMuted: isDark ? '#302447' : '#F5F3FF',
      cyan: isDark ? '#67E8F9' : '#087C93',
      cyanMuted: isDark ? '#17353C' : '#ECFEFF',
      gold: theme.warning,
      vegBadge: theme.success,
      nonVegBadge: theme.error,
      glassBackground: isDark ? 'rgba(25,28,27,0.96)' : 'rgba(255,255,255,0.96)',
      glassBorder: theme.border,
    };
    const typography = Object.fromEntries(
      Object.entries(baseTypography).map(([key, style]) => {
        const colorKey = (
          ['textPrimary', 'textSecondary', 'textTertiary', 'primary'] as const
        ).find((token) => AppColors[token] === style.color);
        return [key, colorKey ? { ...style, color: colors[colorKey] } : style];
      }),
    ) as typeof baseTypography;
    return { colors, typography, isDark, theme };
  }, [theme, isDark]);
}
