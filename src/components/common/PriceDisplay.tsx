import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import { AppConstants } from '../../constants/app';
import { useAppTheme } from '../../theme/themeStore';

interface PriceDisplayProps {
  price: number;
  originalPrice?: number;
  fontSize?: number;
}

export const PriceDisplay: React.FC<PriceDisplayProps> = ({
  price,
  originalPrice,
  fontSize = 16,
}) => {
  const { theme } = useAppTheme();
  const hasDiscount = originalPrice !== undefined && originalPrice > price;

  return (
    <View style={styles.container}>
      <Text style={[styles.price, { fontSize, color: theme.primary }]}>
        {AppConstants.currency}
        {Number(price).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
      </Text>
      {hasDiscount && (
        <Text
          style={[styles.originalPrice, { fontSize: fontSize * 0.75, color: theme.textTertiary }]}
        >
          {AppConstants.currency}
          {Number(originalPrice).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
        </Text>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'baseline',
  },
  price: {
    fontWeight: '800',
  },
  originalPrice: {
    fontWeight: '400',
    textDecorationLine: 'line-through',
    marginLeft: 6,
  },
});
