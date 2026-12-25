import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Dimensions,
  FlatList,
  Image,
  Modal,
  NativeScrollEvent,
  NativeSyntheticEvent,
  PanResponder,
  Pressable,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import { MaterialIcons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ThemePalette } from '../../theme/themeStore';
import { thumbnailImageUrl } from '../../services/documentService';

const MIN_ZOOM = 1;
const MAX_ZOOM = 4;
const DOUBLE_TAP_ZOOM = 2.5;
const DOUBLE_TAP_DELAY_MS = 280;
const DISMISS_DRAG_THRESHOLD = 95;

function touchDistance(
  t1: { pageX: number; pageY: number },
  t2: { pageX: number; pageY: number },
): number {
  const dx = t1.pageX - t2.pageX;
  const dy = t1.pageY - t2.pageY;
  return Math.sqrt(dx * dx + dy * dy);
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function clampTranslation(
  tx: number,
  ty: number,
  scale: number,
  width: number,
  height: number,
): { x: number; y: number } {
  const maxX = Math.max(0, (width * (scale - 1)) / 2);
  const maxY = Math.max(0, (height * (scale - 1)) / 2);
  return { x: clamp(tx, -maxX, maxX), y: clamp(ty, -maxY, maxY) };
}

interface ProgressiveImageProps {
  uri: string;
  thumbUri?: string;
  style: any;
  resizeMode: 'cover' | 'contain';
  showSpinner?: boolean;
  onBroken?: () => void;
}

const ProgressiveListingImage: React.FC<ProgressiveImageProps> = React.memo(
  ({ uri, thumbUri, style, resizeMode, showSpinner = false }) => {
    const [loadedUri, setLoadedUri] = useState<string | null>(null);
    const [failedUri, setFailedUri] = useState<string | null>(null);
    const loaded = loadedUri === uri;
    const failed = failedUri === uri;

    const resolvedThumb = thumbUri || thumbnailImageUrl(uri);
    const hasDistinctThumb = Boolean(resolvedThumb && resolvedThumb !== uri);

    if (failed) {
      return (
        <View style={[style, styles.imageFallback]}>
          <MaterialIcons name="image-not-supported" size={40} color="rgba(255,255,255,0.45)" />
          <Text style={styles.imageFallbackText}>Photo unavailable</Text>
        </View>
      );
    }

    return (
      <View style={[style, styles.progressiveContainer]}>
        {hasDistinctThumb && !loaded ? (
          <Image
            source={{ uri: resolvedThumb }}
            style={StyleSheet.absoluteFill}
            resizeMode={resizeMode}
            blurRadius={1}
          />
        ) : null}
        <Image
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          resizeMode={resizeMode}
          onLoad={() => setLoadedUri(uri)}
          onError={() => setFailedUri(uri)}
        />
        {showSpinner && !loaded ? (
          <View style={styles.spinnerOverlay} pointerEvents="none">
            <ActivityIndicator size="small" color="#FFFFFF" />
          </View>
        ) : null}
      </View>
    );
  },
);

ProgressiveListingImage.displayName = 'ProgressiveListingImage';

export interface ListingImageCarouselProps {
  images: string[];
  fallbackThumb?: string | null;
  height?: number;
  activeIndex: number;
  onIndexChange: (index: number) => void;
  onImagePress: (index: number) => void;
  theme: ThemePalette;
}

export const ListingImageCarousel: React.FC<ListingImageCarouselProps> = ({
  images,
  fallbackThumb,
  height = 320,
  activeIndex,
  onIndexChange,
  onImagePress,
  theme,
}) => {
  const { width } = useWindowDimensions();
  const listRef = useRef<FlatList<string>>(null);
  const thumbListRef = useRef<FlatList<string>>(null);
  const lastReportedIndexRef = useRef(activeIndex);

  // Sync carousel position when activeIndex changes externally (e.g., closing fullscreen viewer).
  useEffect(() => {
    if (activeIndex === lastReportedIndexRef.current) return;
    lastReportedIndexRef.current = activeIndex;
    if (images.length > 0 && activeIndex >= 0 && activeIndex < images.length) {
      try {
        listRef.current?.scrollToIndex({ index: activeIndex, animated: false });
      } catch {
        // Ignore before initial layout.
      }
      try {
        thumbListRef.current?.scrollToIndex({
          index: activeIndex,
          animated: true,
          viewPosition: 0.5,
        });
      } catch {
        // Ignore before initial layout.
      }
    }
  }, [activeIndex, images.length]);

  // Prefetch adjacent full-res photos so swiping feels instantaneous.
  useEffect(() => {
    if (images.length <= 1) return;
    const neighbors = [images[activeIndex + 1], images[activeIndex - 1]].filter(Boolean);
    neighbors.forEach((url) => {
      Image.prefetch(url).catch(() => {});
    });
  }, [activeIndex, images]);

  const handleMomentumScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (width <= 0) return;
      const next = clamp(
        Math.round(e.nativeEvent.contentOffset.x / width),
        0,
        Math.max(0, images.length - 1),
      );
      if (next !== lastReportedIndexRef.current) {
        lastReportedIndexRef.current = next;
        onIndexChange(next);
        try {
          thumbListRef.current?.scrollToIndex({ index: next, animated: true, viewPosition: 0.5 });
        } catch {
          // Ignore before layout.
        }
      }
    },
    [width, images.length, onIndexChange],
  );

  const handleThumbPress = useCallback(
    (index: number) => {
      lastReportedIndexRef.current = index;
      onIndexChange(index);
      try {
        listRef.current?.scrollToIndex({ index, animated: true });
      } catch {
        listRef.current?.scrollToOffset({ offset: index * width, animated: true });
      }
    },
    [onIndexChange, width],
  );

  const getItemLayout = useCallback(
    (_: unknown, index: number) => ({
      length: width,
      offset: width * index,
      index,
    }),
    [width],
  );

  const renderHeroItem = useCallback(
    ({ item, index }: { item: string; index: number }) => (
      <Pressable
        onPress={() => onImagePress(index)}
        style={{ width, height }}
        accessibilityRole="imagebutton"
        accessibilityLabel={`View photo ${index + 1} of ${images.length} fullscreen`}
      >
        <ProgressiveListingImage
          uri={item}
          thumbUri={index === 0 && fallbackThumb ? fallbackThumb : undefined}
          style={{ width, height }}
          resizeMode="cover"
          showSpinner
        />
      </Pressable>
    ),
    [width, height, onImagePress, images.length, fallbackThumb],
  );

  return (
    <View>
      <View style={[styles.carouselContainer, { width, height, backgroundColor: theme.surface }]}>
        {images.length > 0 ? (
          <FlatList
            ref={listRef}
            data={images}
            horizontal
            pagingEnabled
            showsHorizontalScrollIndicator={false}
            keyExtractor={(item, idx) => `${idx}-${item}`}
            renderItem={renderHeroItem}
            getItemLayout={getItemLayout}
            snapToInterval={width}
            decelerationRate="fast"
            initialNumToRender={2}
            maxToRenderPerBatch={2}
            windowSize={3}
            onMomentumScrollEnd={handleMomentumScrollEnd}
            onScrollToIndexFailed={({ index }) => {
              listRef.current?.scrollToOffset({ offset: index * width, animated: false });
            }}
          />
        ) : (
          <View style={[styles.emptyHero, { width, height, backgroundColor: theme.card }]}>
            <MaterialIcons name="image-not-supported" size={48} color={theme.textTertiary} />
            <Text style={[styles.emptyHeroText, { color: theme.textTertiary }]}>No photos</Text>
          </View>
        )}

        {images.length > 0 ? (
          <TouchableOpacity
            style={styles.expandBadge}
            onPress={() => onImagePress(activeIndex)}
            activeOpacity={0.85}
            accessibilityLabel="Open fullscreen zoom viewer"
          >
            <MaterialIcons name="open-in-full" size={14} color="#FFFFFF" />
            <Text style={styles.expandBadgeText}>Zoom</Text>
          </TouchableOpacity>
        ) : null}

        {images.length > 1 ? (
          <View style={styles.dotsContainer} pointerEvents="none">
            {images.slice(0, 7).map((_, idx) => (
              <View
                key={idx}
                style={[
                  styles.dot,
                  idx === activeIndex && { width: 18, backgroundColor: theme.primary },
                ]}
              />
            ))}
          </View>
        ) : null}

        {images.length > 0 ? (
          <View style={styles.counterBadge} pointerEvents="none">
            <MaterialIcons name="photo-camera" size={12} color="#FFFFFF" />
            <Text style={styles.counterBadgeText}>
              {activeIndex + 1}/{images.length}
            </Text>
          </View>
        ) : null}
      </View>

      {/* OLX-style thumbnail strip below hero for fast multi-photo switching */}
      {images.length > 1 ? (
        <View
          style={[
            styles.thumbStripContainer,
            { backgroundColor: theme.surface, borderBottomColor: theme.cardBorder },
          ]}
        >
          <FlatList
            ref={thumbListRef}
            data={images}
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.thumbStripContent}
            keyExtractor={(item, idx) => `thumb-${idx}-${item}`}
            onScrollToIndexFailed={({ index }) => {
              thumbListRef.current?.scrollToOffset({ offset: index * 64, animated: false });
            }}
            renderItem={({ item, index }) => {
              const selected = index === activeIndex;
              return (
                <TouchableOpacity
                  onPress={() => handleThumbPress(index)}
                  activeOpacity={0.8}
                  style={[
                    styles.thumbItem,
                    {
                      borderColor: selected ? theme.primary : theme.cardBorder,
                      opacity: selected ? 1 : 0.72,
                    },
                  ]}
                  accessibilityLabel={`Select photo ${index + 1}`}
                >
                  <Image
                    source={{ uri: thumbnailImageUrl(item) }}
                    style={styles.thumbImage}
                    resizeMode="cover"
                  />
                </TouchableOpacity>
              );
            }}
          />
        </View>
      ) : null}
    </View>
  );
};

interface ZoomableSlideProps {
  uri: string;
  width: number;
  height: number;
  isActive: boolean;
  resetToken: number;
  zoomToggleToken: number;
  onZoomChange: (zoomed: boolean) => void;
  onSingleTap: () => void;
  onSwipeDownClose: () => void;
}

function createZoomController() {
  const initialWindow = Dimensions.get('window');
  const scaleAnim = new Animated.Value(1);
  const txAnim = new Animated.Value(0);
  const tyAnim = new Animated.Value(0);

  const g = {
    scale: 1,
    tx: 0,
    ty: 0,
    isZoomed: false,
    isPinching: false,
    lastTouchCount: 0,
    pinchStartDist: 1,
    pinchStartScale: 1,
    panStartX: 0,
    panStartY: 0,
    panStartTx: 0,
    panStartTy: 0,
    isDismissDrag: false,
    width: initialWindow.width,
    height: initialWindow.height,
    onZoomChange: (_zoomed: boolean) => {},
    onSwipeDownClose: () => {},
  };

  const applyZoomState = (nextZoomed: boolean) => {
    if (g.isZoomed !== nextZoomed) {
      g.isZoomed = nextZoomed;
      g.onZoomChange(nextZoomed);
    }
  };

  const resetTransform = (animated: boolean) => {
    g.scale = 1;
    g.tx = 0;
    g.ty = 0;
    applyZoomState(false);
    if (animated) {
      Animated.parallel([
        Animated.spring(scaleAnim, { toValue: 1, useNativeDriver: true, friction: 7 }),
        Animated.spring(txAnim, { toValue: 0, useNativeDriver: true, friction: 7 }),
        Animated.spring(tyAnim, { toValue: 0, useNativeDriver: true, friction: 7 }),
      ]).start();
    } else {
      scaleAnim.setValue(1);
      txAnim.setValue(0);
      tyAnim.setValue(0);
    }
  };

  const zoomTo = (targetScale: number, focusX?: number, focusY?: number) => {
    const clampedScale = clamp(targetScale, MIN_ZOOM, MAX_ZOOM);
    let nextTx = 0;
    let nextTy = 0;
    if (clampedScale > 1.01 && focusX != null && focusY != null) {
      const offsetX = focusX - g.width / 2;
      const offsetY = focusY - g.height / 2;
      const clamped = clampTranslation(
        -offsetX * (clampedScale - 1),
        -offsetY * (clampedScale - 1),
        clampedScale,
        g.width,
        g.height,
      );
      nextTx = clamped.x;
      nextTy = clamped.y;
    }
    g.scale = clampedScale;
    g.tx = nextTx;
    g.ty = nextTy;
    applyZoomState(clampedScale > 1.01);
    Animated.parallel([
      Animated.spring(scaleAnim, {
        toValue: clampedScale,
        useNativeDriver: true,
        friction: 7,
        tension: 65,
      }),
      Animated.spring(txAnim, {
        toValue: nextTx,
        useNativeDriver: true,
        friction: 7,
        tension: 65,
      }),
      Animated.spring(tyAnim, {
        toValue: nextTy,
        useNativeDriver: true,
        friction: 7,
        tension: 65,
      }),
    ]).start();
  };

  const panResponder = PanResponder.create({
    onStartShouldSetPanResponderCapture: (evt) => evt.nativeEvent.touches.length >= 2,
    onMoveShouldSetPanResponderCapture: (evt) => evt.nativeEvent.touches.length >= 2,
    onStartShouldSetPanResponder: () => false,
    onMoveShouldSetPanResponder: (evt, gs) => {
      const touches = evt.nativeEvent.touches;
      if (touches.length >= 2) return true;
      if (g.isZoomed && (Math.abs(gs.dx) > 4 || Math.abs(gs.dy) > 4)) {
        return true;
      }
      // Vertical swipe-down dismiss when at 1x without stealing horizontal paging.
      if (!g.isZoomed && gs.dy > 14 && Math.abs(gs.dy) > Math.abs(gs.dx) * 1.8) {
        g.isDismissDrag = true;
        return true;
      }
      return false;
    },
    onPanResponderTerminationRequest: () => !g.isZoomed && !g.isPinching && !g.isDismissDrag,
    onPanResponderGrant: (evt) => {
      const touches = evt.nativeEvent.touches;
      g.lastTouchCount = touches.length;
      if (touches.length >= 2) {
        g.isPinching = true;
        g.isDismissDrag = false;
        g.pinchStartDist = Math.max(10, touchDistance(touches[0], touches[1]));
        g.pinchStartScale = g.scale;
        applyZoomState(true);
      } else {
        g.isPinching = false;
        g.panStartX = touches[0]?.pageX ?? 0;
        g.panStartY = touches[0]?.pageY ?? 0;
        g.panStartTx = g.tx;
        g.panStartTy = g.ty;
      }
    },
    onPanResponderMove: (evt, gs) => {
      const touches = evt.nativeEvent.touches;
      if (touches.length >= 2) {
        if (!g.isPinching || g.lastTouchCount < 2) {
          g.isPinching = true;
          g.isDismissDrag = false;
          g.pinchStartDist = Math.max(10, touchDistance(touches[0], touches[1]));
          g.pinchStartScale = g.scale;
        }
        const dist = touchDistance(touches[0], touches[1]);
        const nextScale = clamp(
          g.pinchStartScale * (dist / g.pinchStartDist),
          MIN_ZOOM,
          MAX_ZOOM,
        );
        g.scale = nextScale;
        const clamped = clampTranslation(g.tx, g.ty, nextScale, g.width, g.height);
        g.tx = clamped.x;
        g.ty = clamped.y;
        scaleAnim.setValue(nextScale);
        txAnim.setValue(clamped.x);
        tyAnim.setValue(clamped.y);
        applyZoomState(nextScale > 1.01);
      } else if (touches.length === 1) {
        // Re-anchor pan smoothly when lifting one finger out of a pinch.
        if (g.isPinching || g.lastTouchCount >= 2) {
          g.isPinching = false;
          g.panStartX = touches[0].pageX;
          g.panStartY = touches[0].pageY;
          g.panStartTx = g.tx;
          g.panStartTy = g.ty;
        } else if (g.isZoomed) {
          const rawTx = g.panStartTx + (touches[0].pageX - g.panStartX);
          const rawTy = g.panStartTy + (touches[0].pageY - g.panStartY);
          const clamped = clampTranslation(rawTx, rawTy, g.scale, g.width, g.height);
          g.tx = clamped.x;
          g.ty = clamped.y;
          txAnim.setValue(clamped.x);
          tyAnim.setValue(clamped.y);
        } else if (g.isDismissDrag) {
          const dy = Math.max(0, gs.dy);
          g.ty = dy;
          tyAnim.setValue(dy);
        }
      }
      g.lastTouchCount = touches.length;
    },
    onPanResponderRelease: (_evt, gs) => {
      const wasDismiss = g.isDismissDrag;
      g.isPinching = false;
      g.isDismissDrag = false;
      g.lastTouchCount = 0;

      if (wasDismiss) {
        if (gs.dy > DISMISS_DRAG_THRESHOLD || gs.vy > 1.1) {
          resetTransform(false);
          g.onSwipeDownClose();
        } else {
          g.ty = 0;
          Animated.spring(tyAnim, { toValue: 0, useNativeDriver: true, friction: 7 }).start();
        }
        return;
      }

      if (g.scale <= 1.06) {
        resetTransform(true);
      } else {
        const clamped = clampTranslation(g.tx, g.ty, g.scale, g.width, g.height);
        g.tx = clamped.x;
        g.ty = clamped.y;
        Animated.parallel([
          Animated.spring(txAnim, { toValue: clamped.x, useNativeDriver: true, friction: 7 }),
          Animated.spring(tyAnim, { toValue: clamped.y, useNativeDriver: true, friction: 7 }),
        ]).start();
        applyZoomState(true);
      }
    },
    onPanResponderTerminate: () => {
      g.isPinching = false;
      g.isDismissDrag = false;
      g.lastTouchCount = 0;
      if (g.scale <= 1.06) {
        resetTransform(true);
      }
    },
  });

  return {
    scaleAnim,
    txAnim,
    tyAnim,
    panResponder,
    resetTransform,
    zoomTo,
    isCurrentlyZoomed: () => g.scale > 1.05,
    syncProps: (
      width: number,
      height: number,
      onZoomChange: (zoomed: boolean) => void,
      onSwipeDownClose: () => void,
    ) => {
      g.width = width;
      g.height = height;
      g.onZoomChange = onZoomChange;
      g.onSwipeDownClose = onSwipeDownClose;
    },
  };
}

const ZoomableSlide: React.FC<ZoomableSlideProps> = React.memo(
  ({
    uri,
    width,
    height,
    isActive,
    resetToken,
    zoomToggleToken,
    onZoomChange,
    onSingleTap,
    onSwipeDownClose,
  }) => {
    const [zoom] = useState(createZoomController);
    const lastTapTimeRef = useRef(0);
    const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const prevZoomToggleRef = useRef(zoomToggleToken);

    useEffect(() => {
      zoom.syncProps(width, height, onZoomChange, onSwipeDownClose);
    }, [zoom, width, height, onZoomChange, onSwipeDownClose]);

    // Reset zoom whenever slide leaves focus or modal reopens.
    useEffect(() => {
      if (!isActive) {
        zoom.resetTransform(false);
      }
    }, [isActive, resetToken, zoom]);

    useEffect(() => {
      if (isActive && zoomToggleToken !== prevZoomToggleRef.current) {
        prevZoomToggleRef.current = zoomToggleToken;
        if (zoom.isCurrentlyZoomed()) {
          zoom.resetTransform(true);
        } else {
          zoom.zoomTo(DOUBLE_TAP_ZOOM);
        }
      } else {
        prevZoomToggleRef.current = zoomToggleToken;
      }
    }, [isActive, zoomToggleToken, zoom]);

    useEffect(() => {
      return () => {
        if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
      };
    }, []);

    const handleTap = useCallback(
      (locationX: number, locationY: number) => {
        const now = Date.now();
        if (now - lastTapTimeRef.current < DOUBLE_TAP_DELAY_MS) {
          if (singleTapTimerRef.current) {
            clearTimeout(singleTapTimerRef.current);
            singleTapTimerRef.current = null;
          }
          lastTapTimeRef.current = 0;
          if (zoom.isCurrentlyZoomed()) {
            zoom.resetTransform(true);
          } else {
            zoom.zoomTo(DOUBLE_TAP_ZOOM, locationX, locationY);
          }
          return;
        }
        lastTapTimeRef.current = now;
        if (singleTapTimerRef.current) clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = setTimeout(() => {
          onSingleTap();
          singleTapTimerRef.current = null;
        }, DOUBLE_TAP_DELAY_MS);
      },
      [onSingleTap, zoom],
    );

    return (
      <View style={[styles.viewerSlide, { width, height }]} {...zoom.panResponder.panHandlers}>
        <Pressable
          style={{ width, height }}
          onPress={(evt) => handleTap(evt.nativeEvent.locationX, evt.nativeEvent.locationY)}
        >
          <Animated.View
            style={{
              width,
              height,
              transform: [
                { translateX: zoom.txAnim },
                { translateY: zoom.tyAnim },
                { scale: zoom.scaleAnim },
              ],
            }}
          >
            <ProgressiveListingImage
              uri={uri}
              style={{ width, height }}
              resizeMode="contain"
              showSpinner
            />
          </Animated.View>
        </Pressable>
      </View>
    );
  },
);

ZoomableSlide.displayName = 'ZoomableSlide';

export interface FullscreenImageViewerModalProps {
  visible: boolean;
  images: string[];
  initialIndex: number;
  title?: string;
  onClose: (finalIndex: number) => void;
}

const FullscreenViewerBody: React.FC<Omit<FullscreenImageViewerModalProps, 'visible'>> = ({
  images,
  initialIndex,
  title,
  onClose,
}) => {
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const flatListRef = useRef<FlatList<string>>(null);
  const thumbRef = useRef<FlatList<string>>(null);

  const safeInitial = clamp(initialIndex, 0, Math.max(0, images.length - 1));
  const [currentIndex, setCurrentIndex] = useState(safeInitial);
  const [isZoomed, setIsZoomed] = useState(false);
  const [chromeVisible, setChromeVisible] = useState(true);
  const [zoomToggleToken, setZoomToggleToken] = useState(0);

  useEffect(() => {
    if (images.length <= 1) return;
    const neighbors = [images[currentIndex + 1], images[currentIndex - 1]].filter(Boolean);
    neighbors.forEach((url) => {
      Image.prefetch(url).catch(() => {});
    });
  }, [currentIndex, images]);

  const handleClose = useCallback(() => {
    setIsZoomed(false);
    onClose(currentIndex);
  }, [currentIndex, onClose]);

  const handleMomentumScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (width <= 0) return;
      const next = clamp(
        Math.round(e.nativeEvent.contentOffset.x / width),
        0,
        Math.max(0, images.length - 1),
      );
      setCurrentIndex(next);
      setIsZoomed(false);
      try {
        thumbRef.current?.scrollToIndex({ index: next, animated: true, viewPosition: 0.5 });
      } catch {
        // Ignore before layout.
      }
    },
    [width, images.length],
  );

  const handleThumbSelect = useCallback(
    (idx: number) => {
      setCurrentIndex(idx);
      setIsZoomed(false);
      try {
        flatListRef.current?.scrollToIndex({ index: idx, animated: true });
      } catch {
        flatListRef.current?.scrollToOffset({ offset: idx * width, animated: true });
      }
    },
    [width],
  );

  const toggleChrome = useCallback(() => {
    setChromeVisible((prev) => !prev);
  }, []);

  const getItemLayout = useCallback(
    (_: unknown, index: number) => ({
      length: width,
      offset: width * index,
      index,
    }),
    [width],
  );

  return (
    <Modal
      visible
      transparent={false}
      animationType="fade"
      statusBarTranslucent
      onRequestClose={handleClose}
    >
      <View style={styles.viewerRoot}>
        <StatusBar barStyle="light-content" backgroundColor="#000000" translucent />

        <FlatList
          ref={flatListRef}
          data={images}
          horizontal
          pagingEnabled
          scrollEnabled={!isZoomed}
          showsHorizontalScrollIndicator={false}
          initialScrollIndex={safeInitial}
          getItemLayout={getItemLayout}
          keyExtractor={(item, idx) => `viewer-${idx}-${item}`}
          snapToInterval={width}
          decelerationRate="fast"
          initialNumToRender={2}
          maxToRenderPerBatch={2}
          windowSize={3}
          onMomentumScrollEnd={handleMomentumScrollEnd}
          onScrollToIndexFailed={({ index }) => {
            flatListRef.current?.scrollToOffset({ offset: index * width, animated: false });
          }}
          renderItem={({ item, index }) => (
            <ZoomableSlide
              uri={item}
              width={width}
              height={height}
              isActive={index === currentIndex}
              resetToken={0}
              zoomToggleToken={zoomToggleToken}
              onZoomChange={(zoomed) => {
                if (index === currentIndex) setIsZoomed(zoomed);
              }}
              onSingleTap={toggleChrome}
              onSwipeDownClose={handleClose}
            />
          )}
        />

        {/* Top Chrome */}
        {chromeVisible ? (
          <View style={[styles.viewerTopBar, { paddingTop: Math.max(insets.top, 14) + 8 }]}>
            <TouchableOpacity
              style={styles.viewerIconBtn}
              onPress={handleClose}
              accessibilityRole="button"
              accessibilityLabel="Close fullscreen photo viewer"
            >
              <MaterialIcons name="close" size={22} color="#FFFFFF" />
            </TouchableOpacity>

            <View style={styles.viewerTitleWrap}>
              <Text style={styles.viewerCounter}>
                {currentIndex + 1} / {images.length}
              </Text>
              {title ? (
                <Text style={styles.viewerTitle} numberOfLines={1}>
                  {title}
                </Text>
              ) : null}
            </View>

            <TouchableOpacity
              style={styles.viewerIconBtn}
              onPress={() => setZoomToggleToken((t) => t + 1)}
              accessibilityRole="button"
              accessibilityLabel={isZoomed ? 'Reset zoom' : 'Zoom in'}
            >
              <MaterialIcons name={isZoomed ? 'zoom-out' : 'zoom-in'} size={22} color="#FFFFFF" />
            </TouchableOpacity>
          </View>
        ) : null}

        {/* Bottom Chrome */}
        {chromeVisible ? (
          <View style={[styles.viewerBottomBar, { paddingBottom: Math.max(insets.bottom, 12) + 8 }]}>
            {!isZoomed ? (
              <Text style={styles.viewerHint}>Pinch or double-tap to zoom • Swipe down to close</Text>
            ) : null}

            {images.length > 1 ? (
              <FlatList
                ref={thumbRef}
                data={images}
                horizontal
                showsHorizontalScrollIndicator={false}
                contentContainerStyle={styles.viewerThumbsContent}
                keyExtractor={(item, idx) => `vthumb-${idx}-${item}`}
                onScrollToIndexFailed={({ index }) => {
                  thumbRef.current?.scrollToOffset({ offset: index * 60, animated: false });
                }}
                renderItem={({ item, index }) => {
                  const selected = index === currentIndex;
                  return (
                    <TouchableOpacity
                      onPress={() => handleThumbSelect(index)}
                      activeOpacity={0.85}
                      style={[
                        styles.viewerThumb,
                        selected && styles.viewerThumbSelected,
                        !selected && { opacity: 0.6 },
                      ]}
                    >
                      <Image
                        source={{ uri: thumbnailImageUrl(item) }}
                        style={styles.viewerThumbImg}
                        resizeMode="cover"
                      />
                    </TouchableOpacity>
                  );
                }}
              />
            ) : null}
          </View>
        ) : null}
      </View>
    </Modal>
  );
};

export const FullscreenImageViewerModal: React.FC<FullscreenImageViewerModalProps> = ({
  visible,
  images,
  initialIndex,
  title,
  onClose,
}) => {
  if (!visible || images.length === 0) return null;
  return (
    <FullscreenViewerBody
      key={`${initialIndex}-${images.length}`}
      images={images}
      initialIndex={initialIndex}
      title={title}
      onClose={onClose}
    />
  );
};

const styles = StyleSheet.create({
  carouselContainer: {
    position: 'relative',
    overflow: 'hidden',
  },
  progressiveContainer: {
    position: 'relative',
    backgroundColor: 'rgba(0,0,0,0.06)',
  },
  spinnerOverlay: {
    ...StyleSheet.absoluteFill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  imageFallback: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#1E293B',
    gap: 8,
  },
  imageFallbackText: {
    color: 'rgba(255,255,255,0.65)',
    fontSize: 12,
    fontWeight: '600',
  },
  emptyHero: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  emptyHeroText: {
    fontSize: 13,
    fontWeight: '500',
  },
  expandBadge: {
    position: 'absolute',
    bottom: 14,
    left: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(0, 0, 0, 0.62)',
  },
  expandBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '700',
  },
  dotsContainer: {
    position: 'absolute',
    bottom: 18,
    left: 0,
    right: 0,
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 6,
  },
  dot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: 'rgba(255, 255, 255, 0.55)',
  },
  counterBadge: {
    position: 'absolute',
    bottom: 14,
    right: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
  },
  counterBadgeText: {
    color: '#FFFFFF',
    fontSize: 11,
    fontWeight: '800',
  },
  thumbStripContainer: {
    borderBottomWidth: 1,
    paddingVertical: 8,
  },
  thumbStripContent: {
    paddingHorizontal: 12,
    gap: 8,
  },
  thumbItem: {
    width: 56,
    height: 56,
    borderRadius: 8,
    borderWidth: 2,
    overflow: 'hidden',
  },
  thumbImage: {
    width: '100%',
    height: '100%',
  },
  viewerRoot: {
    flex: 1,
    backgroundColor: '#000000',
  },
  viewerSlide: {
    backgroundColor: '#000000',
    justifyContent: 'center',
    alignItems: 'center',
  },
  viewerTopBar: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingBottom: 12,
    backgroundColor: 'rgba(0, 0, 0, 0.58)',
    gap: 10,
  },
  viewerIconBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  viewerTitleWrap: {
    flex: 1,
    alignItems: 'center',
  },
  viewerCounter: {
    color: '#FFFFFF',
    fontSize: 15,
    fontWeight: '800',
  },
  viewerTitle: {
    color: 'rgba(255, 255, 255, 0.78)',
    fontSize: 12,
    marginTop: 2,
  },
  viewerBottomBar: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    paddingTop: 10,
    backgroundColor: 'rgba(0, 0, 0, 0.58)',
    alignItems: 'center',
    gap: 10,
  },
  viewerHint: {
    color: 'rgba(255, 255, 255, 0.72)',
    fontSize: 11,
    fontWeight: '600',
  },
  viewerThumbsContent: {
    paddingHorizontal: 14,
    gap: 8,
  },
  viewerThumb: {
    width: 52,
    height: 52,
    borderRadius: 8,
    overflow: 'hidden',
    borderWidth: 2,
    borderColor: 'rgba(255,255,255,0.2)',
  },
  viewerThumbSelected: {
    borderColor: '#FFFFFF',
  },
  viewerThumbImg: {
    width: '100%',
    height: '100%',
  },
});
