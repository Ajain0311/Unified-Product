import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, PanResponder, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useLanguageStore } from '../../../store/languageStore';
import { useAppTheme, useReducedMotion } from '../../../theme/themeStore';
import { USE_NATIVE_DRIVER, shadowStyle } from '../../../utils/platformStyles';

const HANDLE = 26;
/** Shares of the screen the sheet may cover when resting and when pulled up. */
const MAX_RESTING = 0.72;
const MAX_OPEN = 0.9;
const FLICK = 0.4;

export interface RideBottomSheetProps {
  /** Always visible. */
  children: React.ReactNode;
  /** Visible once the sheet is pulled up. */
  details?: React.ReactNode;
  /** Height of the screen the sheet slides over. */
  height: number;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  /** Reports how much the resting sheet covers, so the map can stay clear of it. */
  onRestingHeight: (height: number) => void;
}

export const RideBottomSheet: React.FC<RideBottomSheetProps> = ({
  children,
  details,
  height,
  expanded,
  onExpandedChange,
  onRestingHeight,
}) => {
  const { theme } = useAppTheme();
  const { language } = useLanguageStore();
  const insets = useSafeAreaInsets();
  const reducedMotion = useReducedMotion();
  const [mainHeight, setMainHeight] = useState(0);
  const [detailsHeight, setDetailsHeight] = useState(0);
  const [top] = useState(() => new Animated.Value(height));
  const scroll = useRef<ScrollView>(null);

  const edge = Math.max(insets.bottom, 12);
  const mainNeeds = HANDLE + mainHeight + edge;
  const allNeeds = mainNeeds + (details ? detailsHeight : 0);
  const resting = mainHeight ? Math.round(Math.min(mainNeeds, height * MAX_RESTING)) : 0;
  const open = Math.max(resting, Math.round(Math.min(allNeeds, height * MAX_OPEN)));
  const canExpand = resting > 0 && open - resting > 24;
  const isOpen = expanded && canExpand;
  const scrolls = isOpen ? allNeeds > open : mainNeeds > resting;

  useEffect(() => {
    if (resting) onRestingHeight(resting);
  }, [resting, onRestingHeight]);

  const settle = useCallback(
    (toOpen: boolean, velocity = 0) => {
      const toValue = height - (toOpen ? open : resting);
      if (reducedMotion) {
        top.setValue(toValue);
        return;
      }
      Animated.spring(top, {
        toValue,
        velocity: velocity * 1000,
        damping: 28,
        stiffness: 260,
        mass: 0.9,
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
    },
    [height, open, resting, reducedMotion, top],
  );

  useEffect(() => {
    if (!resting) return;
    settle(isOpen);
    if (!isOpen) scroll.current?.scrollTo({ y: 0, animated: false });
  }, [isOpen, resting, settle]);

  // The gesture handler lives as long as the sheet, so it reads the current sizes from here.
  const now = useRef({
    height,
    open,
    resting,
    canExpand,
    isOpen,
    scrolls,
    settle,
    onExpandedChange,
  });
  useEffect(() => {
    now.current = { height, open, resting, canExpand, isOpen, scrolls, settle, onExpandedChange };
  });
  const scrolled = useRef(0);
  const dragFrom = useRef(0);

  // eslint-disable-next-line react-hooks/refs -- read by the gesture callbacks only, never while drawing
  const [responder] = useState(() => {
    const finish = (dy: number, vy: number) => {
      const s = now.current;
      const visible = s.height - (dragFrom.current + dy);
      const toOpen = Math.abs(vy) > FLICK ? vy < 0 : visible > (s.open + s.resting) / 2;
      s.settle(toOpen, vy);
      if (toOpen !== s.isOpen) s.onExpandedChange(toOpen);
    };
    return PanResponder.create({
      onMoveShouldSetPanResponder: (_, g) => {
        const s = now.current;
        if (!s.canExpand || Math.abs(g.dy) < 6 || Math.abs(g.dy) < Math.abs(g.dx) * 1.5)
          return false;
        if (!s.isOpen) return g.dy < 0;
        return g.dy > 0 && (!s.scrolls || scrolled.current <= 0);
      },
      onPanResponderGrant: () => {
        const s = now.current;
        dragFrom.current = s.height - (s.isOpen ? s.open : s.resting);
        // Caught while still sliding: carry on from where it really is.
        top.stopAnimation((value) => {
          dragFrom.current = value;
        });
      },
      onPanResponderMove: (_, g) => {
        const s = now.current;
        const highest = s.height - s.open;
        const lowest = s.height - s.resting;
        top.setValue(Math.min(lowest, Math.max(highest, dragFrom.current + g.dy)));
      },
      onPanResponderRelease: (_, g) => finish(g.dy, g.vy),
      onPanResponderTerminate: (_, g) => finish(g.dy, 0),
    });
  });

  const detailsOpacity = canExpand
    ? top.interpolate({
        inputRange: [height - open, height - resting],
        outputRange: [1, 0],
        extrapolate: 'clamp',
      })
    : 1;
  const label =
    language === 'hi'
      ? isOpen
        ? 'राइड की जानकारी छिपाएँ'
        : 'राइड की जानकारी देखें'
      : isOpen
        ? 'Hide ride details'
        : 'Show ride details';

  return (
    <Animated.View
      style={[
        styles.sheet,
        { height, backgroundColor: theme.surface, transform: [{ translateY: top }] },
      ]}
      {...responder.panHandlers}
    >
      <Pressable
        style={styles.handleArea}
        disabled={!canExpand}
        onPress={() => onExpandedChange(!isOpen)}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: isOpen }}
        accessibilityElementsHidden={!canExpand}
        importantForAccessibility={canExpand ? 'yes' : 'no-hide-descendants'}
        hitSlop={{ top: 12, bottom: 4, left: 0, right: 0 }}
      >
        {canExpand ? <View style={[styles.handle, { backgroundColor: theme.border }]} /> : null}
      </Pressable>
      <ScrollView
        ref={scroll}
        style={{ flexGrow: 0, height: Math.max(0, (isOpen || !scrolls ? open : resting) - HANDLE) }}
        scrollEnabled={scrolls}
        bounces={false}
        showsVerticalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onScroll={(e) => {
          scrolled.current = e.nativeEvent.contentOffset.y;
        }}
      >
        <View onLayout={(e) => setMainHeight(Math.ceil(e.nativeEvent.layout.height))}>
          {children}
        </View>
        {details ? (
          <Animated.View
            onLayout={(e) => setDetailsHeight(Math.ceil(e.nativeEvent.layout.height))}
            style={{ opacity: detailsOpacity }}
            pointerEvents={canExpand && !isOpen ? 'none' : 'auto'}
            accessibilityElementsHidden={canExpand && !isOpen}
            importantForAccessibility={canExpand && !isOpen ? 'no-hide-descendants' : 'auto'}
          >
            {details}
          </Animated.View>
        ) : null}
        <View style={{ height: edge }} />
      </ScrollView>
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  sheet: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    ...shadowStyle({ offsetY: -4, opacity: 0.14, radius: 16, elevation: 16 }),
  },
  handleArea: { height: HANDLE, alignItems: 'center', justifyContent: 'center' },
  handle: { width: 40, height: 4, borderRadius: 2 },
});
