import React from 'react';
import { View, Text, StyleSheet, TouchableOpacity } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useAppTheme } from '../../theme/themeStore';
import { useLanguageStore } from '../../store/languageStore';
import { useAuthStore } from '../../store/authStore';
import { AppSpacing, AppRadius, AppShadows } from '../../theme/spacing';

interface AppHeaderProps {
  deliverTo: string;
  onPressLocation: () => void;
  onPressNotifications: () => void;
  onPressProfile: () => void;
  unreadCount?: number;
}

export const AppHeader: React.FC<AppHeaderProps> = ({
  deliverTo,
  onPressLocation,
  onPressNotifications,
  onPressProfile,
  unreadCount = 0,
}) => {
  const { theme, isDark, toggleTheme, allowUserThemeSwitch } = useAppTheme();
  const { language, toggleLanguage, allowUserLanguageSwitch } = useLanguageStore();
  const user = useAuthStore((state) => state.user);

  const getInitials = () => {
    if (!user || !user.fullName) return 'U';
    const parts = user.fullName.trim().split(' ');
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
    }
    return user.fullName.substring(0, 2).toUpperCase();
  };

  return (
    <View style={styles.container}>
      {/* Single-Row Location Selector (auto-shrinks when dynamic buttons are visible) */}
      <TouchableOpacity
        style={[
          styles.locationCard,
          {
            backgroundColor: theme.card,
            borderColor: theme.cardBorder,
          },
          AppShadows.subtle,
        ]}
        accessibilityRole="button"
        accessibilityLabel={`Delivery location: ${deliverTo}`}
        onPress={onPressLocation}
        activeOpacity={0.8}
      >
        <LinearGradient colors={['#FF5A1F', '#FF8A5C']} style={styles.locationIconBox}>
          <Ionicons name="location-sharp" size={14} color="#FFFFFF" />
        </LinearGradient>

        <View style={styles.locationTextWrap}>
          <Text style={[styles.caption, { color: theme.primary }]} numberOfLines={1}>
            {language === 'hi' ? 'डिलीवरी पता' : 'DELIVER TO'}
          </Text>
          <View style={styles.addressRow}>
            <Text
              style={[styles.addressText, { color: theme.textPrimary }]}
              numberOfLines={1}
              ellipsizeMode="tail"
            >
              {deliverTo}
            </Text>
            <Ionicons name="chevron-down" size={13} color={theme.textTertiary} />
          </View>
        </View>
      </TouchableOpacity>

      {/* Right Quick Actions */}
      <View style={styles.actionsRow}>
        {/* Language Switch */}
        {allowUserLanguageSwitch && (
          <TouchableOpacity
            style={[
              styles.actionButton,
              { backgroundColor: theme.card, borderColor: theme.cardBorder },
              AppShadows.subtle,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Change language"
            onPress={toggleLanguage}
            activeOpacity={0.8}
          >
            <Text style={[styles.langText, { color: theme.primary }]}>
              {language === 'hi' ? 'EN' : 'हि'}
            </Text>
          </TouchableOpacity>
        )}

        {/* Theme Toggle */}
        {allowUserThemeSwitch && (
          <TouchableOpacity
            style={[
              styles.actionButton,
              { backgroundColor: theme.card, borderColor: theme.cardBorder },
              AppShadows.subtle,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Switch color theme"
            onPress={toggleTheme}
            activeOpacity={0.8}
          >
            <Ionicons
              name={isDark ? 'sunny' : 'moon'}
              size={16}
              color={isDark ? '#F59E0B' : '#475569'}
            />
          </TouchableOpacity>
        )}

        {/* Notifications */}
        <TouchableOpacity
          style={[
            styles.actionButton,
            { backgroundColor: theme.card, borderColor: theme.cardBorder },
            AppShadows.subtle,
          ]}
          accessibilityRole="button"
          accessibilityLabel={`Notifications, ${unreadCount} unread`}
          onPress={onPressNotifications}
          activeOpacity={0.8}
        >
          <Ionicons name="notifications-outline" size={17} color={theme.textPrimary} />
          {unreadCount > 0 && (
            <View style={styles.badge}>
              <Text style={styles.badgeText}>{unreadCount > 99 ? '99+' : unreadCount}</Text>
            </View>
          )}
        </TouchableOpacity>

        {/* Profile Avatar */}
        <TouchableOpacity
          style={[styles.avatarButton, AppShadows.subtle]}
          accessibilityRole="button"
          accessibilityLabel="Profile"
          onPress={onPressProfile}
          activeOpacity={0.8}
        >
          <LinearGradient
            colors={['#4F46E5', '#7C3AED']}
            start={{ x: 0, y: 0 }}
            end={{ x: 1, y: 1 }}
            style={styles.avatarGradient}
          >
            <Text style={styles.avatarText}>{getInitials()}</Text>
          </LinearGradient>
        </TouchableOpacity>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginBottom: AppSpacing.md,
  },
  locationCard: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    height: 44,
    paddingHorizontal: 8,
    borderRadius: AppRadius.lg,
    borderWidth: 1,
  },
  locationIconBox: {
    width: 28,
    height: 28,
    borderRadius: AppRadius.md,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
    flexShrink: 0,
  },
  locationTextWrap: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
  },
  caption: {
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  addressRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 1,
    minWidth: 0,
  },
  addressText: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '700',
    marginRight: 3,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 0,
    gap: 6,
  },
  actionButton: {
    width: 36,
    height: 36,
    borderRadius: 14,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  langText: {
    fontSize: 11,
    fontWeight: '800',
  },
  badge: {
    position: 'absolute',
    top: -3,
    right: -3,
    minWidth: 16,
    height: 16,
    borderRadius: 8,
    backgroundColor: '#EF4444',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 3,
    borderWidth: 1.5,
    borderColor: '#FFFFFF',
  },
  badgeText: {
    color: '#FFFFFF',
    fontSize: 8,
    fontWeight: '800',
  },
  avatarButton: {
    width: 36,
    height: 36,
    borderRadius: 14,
    overflow: 'hidden',
  },
  avatarGradient: {
    width: '100%',
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: {
    color: '#FFFFFF',
    fontSize: 12,
    fontWeight: '700',
  },
});
