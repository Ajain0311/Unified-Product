import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { useAppTheme } from '../../theme/themeStore';

interface StatusBadgeProps {
  text?: string;
  status?: string;
  color?: string;
  textColor?: string;
}

export const StatusBadge: React.FC<StatusBadgeProps> = ({ text, status, color, textColor }) => {
  const { theme } = useAppTheme();
  const label = text || status || '';
  const getStatusColor = (): string => {
    if (color) return color;
    switch (label.toUpperCase()) {
      case 'REFUND_PENDING':
      case 'REFUND_DUE':
      case 'UNDER_REVIEW':
      case 'PENDING':
      case 'REQUESTED':
        return theme.warning;
      case 'ACCEPTED':
      case 'CONFIRMED':
      case 'ASSIGNED':
      case 'PREPARING':
      case 'ARRIVING':
        return theme.info;
      case 'READY':
      case 'STARTED':
      case 'CHECKED_IN':
      case 'PICKED_UP':
        return theme.primary;
      case 'PAID':
      case 'REFUNDED':
      case 'APPROVED':
      case 'DELIVERED':
      case 'COMPLETED':
        return theme.success;
      case 'FAILED':
      case 'REJECTED':
      case 'CANCELLED':
        return theme.error;
      case 'ACTIVE':
        return theme.success;
      case 'SOLD':
        return theme.primary;
      default:
        return theme.textSecondary;
    }
  };

  const statusColor = getStatusColor();

  return (
    <View
      style={[
        styles.badge,
        { backgroundColor: theme.surfaceLight, borderColor: statusColor, borderWidth: 1 },
      ]}
    >
      <Text style={[styles.text, { color: textColor || statusColor }]}>
        {label.replace(/_/g, ' ')}
      </Text>
    </View>
  );
};

const styles = StyleSheet.create({
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: 10,
    alignSelf: 'flex-start',
  },
  text: {
    fontSize: 11,
    fontWeight: '700',
    letterSpacing: 0.1,
  },
});
