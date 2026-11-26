import React, {useCallback, useRef, useState} from 'react';
import {useFocusEffect} from '@react-navigation/native';
import {
  Animated,
  BackHandler,
  FlatList,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type ListRenderItemInfo,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useDayNightTheme} from '../../../theme/DayNightTheme';
import Building3DScene, {
  type Building3DSceneHandle,
  type BuildingOrbit,
} from '../components/Building3DScene';
import BuildingGlassOverlay from '../components/BuildingGlassOverlay';
import HeroEnergyCard from '../components/HeroEnergyCard';
import SolarAndEVSection from '../components/SolarAndEVSection';
import UsageInsightsCard from '../components/UsageInsightsCard';
import HousePreviewSection from '../components/HousePreviewSection';
import ProceduralBuildingWireframe
  from '../procedural3d/ProceduralBuildingWireframe';

type HomeRow = 'hero' | 'solar-ev' | 'usage' |'native-house';

const HOME_ROWS: HomeRow[] = ['hero', 'solar-ev', 'usage', 'native-house'];

const INITIAL_ORBIT: BuildingOrbit = {
  yaw: 0.57,
  pitch: 0.4,
  distance: 42,
};
const SHOW_PROCEDURAL_WIREFRAME = true;

const clamp = (value: number, minimum: number, maximum: number) =>
  Math.min(maximum, Math.max(minimum, value));

function getTouchDistance(event: GestureResponderEvent): number {
  const touches = event.nativeEvent.touches;
  if (touches.length < 2) {
    return 0;
  }
  return Math.hypot(
    touches[0].pageX - touches[1].pageX,
    touches[0].pageY - touches[1].pageY,
  );
}

type GestureStart = BuildingOrbit & {pinchDistance: number};

export default function HomeScreen() {
  const {colors} = useDayNightTheme();
  const insets = useSafeAreaInsets();
  const {height} = useWindowDimensions();
  const [viewportHeight, setViewportHeight] = useState(height);
  const [contentHeight, setContentHeight] = useState(0);

  const listRef = useRef<FlatList<HomeRow>>(null);
  const scrollY = useRef(new Animated.Value(0)).current;
  const sceneRef = useRef<Building3DSceneHandle>(null);
  const orbitRef = useRef<BuildingOrbit>(INITIAL_ORBIT);
  const gestureStartRef = useRef<GestureStart>({
    ...INITIAL_ORBIT,
    pinchDistance: 0,
  });
  const cameraFrameRef = useRef<number | null>(null);
  const pendingOrbitRef = useRef<BuildingOrbit | null>(null);
  const exitArmedRef = useRef(false);
  const hasFocusedOnceRef = useRef(false);

  // Keep the 3D camera responsive without updating React on every touch event.
  const updateCamera = useCallback((next: BuildingOrbit, immediate = false) => {
    orbitRef.current = next;
    pendingOrbitRef.current = next;
    if (immediate) {
      if (cameraFrameRef.current !== null) {
        cancelAnimationFrame(cameraFrameRef.current);
        cameraFrameRef.current = null;
      }
      pendingOrbitRef.current = null;
      sceneRef.current?.setOrbit({...next});
      return;
    }
    if (cameraFrameRef.current !== null) {
      return;
    }
    cameraFrameRef.current = requestAnimationFrame(() => {
      cameraFrameRef.current = null;
      const latest = pendingOrbitRef.current;
      pendingOrbitRef.current = null;
      if (latest) {
        sceneRef.current?.setOrbit({...latest});
      }
    });

  }, []);

  const zoom = useCallback((factor: number) => {
    updateCamera(
      {
        ...orbitRef.current,
        distance: clamp(orbitRef.current.distance * factor, 20, 100),
      },
      true,
    );
  }, [updateCamera]);

  const resetCamera = useCallback(() => {
    updateCamera({...INITIAL_ORBIT}, true);
  }, [updateCamera]);

  // These handlers are attached ONLY to the building area inside the list header.
  // Horizontal drag rotates; vertical swipes are left to FlatList for analytics.
  const buildingPan = useRef(
    PanResponder.create({
      onStartShouldSetPanResponder: event =>
        event.nativeEvent.touches.length >= 2,
      onMoveShouldSetPanResponder: (event, gesture) => {
        if (event.nativeEvent.touches.length >= 2) {
          return true;
        }
        return (
          Math.abs(gesture.dx) > 8 &&
          Math.abs(gesture.dx) > Math.abs(gesture.dy) * 1.2
        );
      },
      onPanResponderGrant: event => {
        gestureStartRef.current = {
          ...orbitRef.current,
          pinchDistance: getTouchDistance(event),
        };
      },
      onPanResponderMove: (event, gesture) => {
        const pinchDistance = getTouchDistance(event);
        const start = gestureStartRef.current;

        if (pinchDistance > 0) {
          if (start.pinchDistance <= 0) {
            gestureStartRef.current = {
              ...orbitRef.current,
              pinchDistance,
            };
            return;
          }
          updateCamera({
            ...orbitRef.current,
            distance: clamp(
              (start.distance * start.pinchDistance) / pinchDistance,
              20,
              100,
            ),
          });
          return;
        }

        if (start.pinchDistance > 0) {
          gestureStartRef.current = {
            ...orbitRef.current,
            pinchDistance: 0,
          };
          return;
        }

        updateCamera({
          ...orbitRef.current,
          yaw: start.yaw + gesture.dx * 0.007,
          pitch: clamp(start.pitch - gesture.dy * 0.005, 0.12, 1.15),
        });
      },
      onPanResponderRelease: () => sceneRef.current?.setOrbit({...orbitRef.current}),
      onPanResponderTerminate: () => sceneRef.current?.setOrbit({...orbitRef.current}),
      onPanResponderTerminationRequest: () => false,
    }),
  ).current;

  // Preserve SWYTCHO's Android Back -> building top -> exit behavior.
  useFocusEffect(
    useCallback(() => {
      const returningToHome = hasFocusedOnceRef.current;
      hasFocusedOnceRef.current = true;
      exitArmedRef.current = returningToHome;
      listRef.current?.scrollToOffset({offset: 0, animated: false});

      if (Platform.OS !== 'android') {
        return;
      }

      const subscription = BackHandler.addEventListener(
        'hardwareBackPress',
        () => {
          if (exitArmedRef.current) {
            BackHandler.exitApp();
            return true;
          }
          exitArmedRef.current = true;
          listRef.current?.scrollToOffset({offset: 0, animated: true});
          ToastAndroid.show('Press Back again to exit', ToastAndroid.SHORT);
          return true;
        },
      );

      return () => {
        exitArmedRef.current = false;
        subscription.remove();
      };
    }, []),
  );

  const onLayout = useCallback((event: LayoutChangeEvent) => {
    const measured = event.nativeEvent.layout.height;
    if (measured > 0) {
      setViewportHeight(previous =>
        Math.abs(previous - measured) < 1 ? previous : measured,
      );
    }
  }, []);

  const handleContentSizeChange = useCallback(
    (_width: number, nextHeight: number) => {
      setContentHeight(previous =>
        Math.abs(previous - nextHeight) < 2 ? previous : nextHeight,
      );
    },
    [],
  );

  // Keep a little of the first analytics card visible above the bottom dock.
  const cardPeekHeight = Math.min(180, Math.max(145, viewportHeight * 0.23));
  const revealHeight = Math.max(
    300,
    viewportHeight - insets.top - 12 - cardPeekHeight,
  );
  const sceneTouchHeight = Math.max(155, revealHeight - 170);
  const buildingHeight = insets.top + 12 + sceneTouchHeight;
  const analyticsStart = insets.top + 12 + revealHeight;
  const glassTop = analyticsStart - 13;
  const glassHeight = Math.max(
    viewportHeight * 2,
    contentHeight > 0 ? contentHeight - glassTop + 28 : 0,
  );

  const renderItem = useCallback(
    ({item}: ListRenderItemInfo<HomeRow>) => {
      switch (item) {
        case 'hero':
          return <HeroEnergyCard />;
        case 'solar-ev':
          return <SolarAndEVSection />;
        case 'native-house':
          return <HousePreviewSection />;
        case 'usage':
          return (
            <View style={styles.insightsStart}>
              <View style={styles.headingRow}>
                <Text style={[styles.sectionHeading, {color: colors.text}]}>
                  Building Insights
                </Text>
                <Text style={[styles.meta, {color: colors.secondaryText}]}>
                  ENERGY & SYSTEMS
                </Text>
              </View>
              <UsageInsightsCard />
            </View>
          );
        default:
          return null;
      }
    },
    [colors.text, colors.secondaryText],
  );

  return (
    <View
      onLayout={onLayout}
      style={[styles.root, {backgroundColor: colors.background}]}>
      {/* 1. One fixed Filament GLB. It never blocks the FlatList's touch area. */}
      <View
        pointerEvents="none"
        style={[styles.buildingLayer, {height: buildingHeight}]}>
        {SHOW_PROCEDURAL_WIREFRAME ? (
          <ProceduralBuildingWireframe ref={sceneRef} />
          ) : (
            <Building3DScene ref={sceneRef} />
            )}
      </View>

      {/* 2. One shared glass sheet underneath all the real analytics cards. */}
      <BuildingGlassOverlay
        scrollY={scrollY}
        top={glassTop}
        height={glassHeight}
      />

      {/* 3. One list owns all vertical scrolling; no full-screen touch overlay. */}
      <Animated.FlatList
        ref={listRef}
        style={styles.list}
        data={HOME_ROWS}
        keyExtractor={item => item}
        renderItem={renderItem}
        scrollEnabled={true}
        nestedScrollEnabled={true}
        onContentSizeChange={handleContentSizeChange}
        onScroll={Animated.event(
          [{nativeEvent: {contentOffset: {y: scrollY}}}],
          {useNativeDriver: true},
        )}
        scrollEventThrottle={16}
        onScrollBeginDrag={() => {
          exitArmedRef.current = false;
        }}
        ListHeaderComponent={
          <View style={[styles.header, {height: revealHeight}]}>
            {/* Gestures only belong to the 3D model region. */}
            <View
              style={[styles.buildingTouchZone, {height: sceneTouchHeight}]}
              {...buildingPan.panHandlers}>
              <View pointerEvents="none" style={styles.gestureBadge}>
                <Text style={styles.gestureText}>
                  DRAG SIDEWAYS TO ROTATE · PINCH TO ZOOM
                </Text>
              </View>
              <View style={styles.cameraControls}>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Zoom out building"
                  onPress={() => zoom(1.22)}
                  style={styles.cameraButton}>
                  <Text style={styles.cameraButtonText}>−</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Reset building camera"
                  onPress={resetCamera}
                  style={styles.resetButton}>
                  <Text style={styles.resetText}>RESET</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Zoom in building"
                  onPress={() => zoom(1 / 1.22)}
                  style={styles.cameraButton}>
                  <Text style={styles.cameraButtonText}>+</Text>
                </Pressable>
              </View>
            </View>

            <View style={styles.headerCopy}>
              <Text style={styles.eyebrow}>SWYTCHO · BUILDING</Text>
              <Text style={styles.heading}>Your Building</Text>
              <Text style={styles.description}>G + 3 · Puri, Odisha</Text>
              <Text style={styles.conceptNote}>
                ARCHITECTURAL CONCEPT PREVIEW
              </Text>
            </View>
            <View style={styles.scrollHintWrap}>
              <Text style={styles.scrollHint}>
                SWIPE UP FOR ENERGY ANALYTICS  ↑
              </Text>
            </View>
          </View>
        }
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.content,
          {paddingTop: insets.top + 12},
        ]}
        initialNumToRender={3}
        maxToRenderPerBatch={3}
        windowSize={4}
        removeClippedSubviews={false}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, overflow: 'hidden'},
  buildingLayer: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
  },
  list: {flex: 1, backgroundColor: 'transparent'},
  content: {paddingHorizontal: 16, paddingBottom: 190},
  header: {justifyContent: 'space-between'},
  buildingTouchZone: {
    marginHorizontal: -16,
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingBottom: 8,
  },
  gestureBadge: {
    marginTop: 10,
    borderRadius: 11,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: 'rgba(7, 28, 23, 0.72)',
    borderWidth: 1,
    borderColor: 'rgba(149, 239, 189, 0.24)',
  },
  gestureText: {
    fontSize: 9,
    fontWeight: '700',
    color: '#B8F5D6',
    letterSpacing: 0.4,
  },
  cameraControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  cameraButton: {
    width: 42,
    height: 35,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(8, 38, 29, 0.86)',
    borderColor: 'rgba(129, 239, 177, 0.45)',
    borderWidth: 1,
  },
  cameraButtonText: {color: '#D7FFE8', fontSize: 22, fontWeight: '700'},
  resetButton: {
    height: 35,
    paddingHorizontal: 15,
    borderRadius: 12,
    justifyContent: 'center',
    backgroundColor: 'rgba(8, 38, 29, 0.86)',
    borderColor: 'rgba(129, 239, 177, 0.45)',
    borderWidth: 1,
  },
  resetText: {color: '#D7FFE8', fontSize: 10, fontWeight: '800'},
  headerCopy: {paddingTop: 5},
  eyebrow: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 1.3,
    color: '#91EEC0',
  },
  heading: {
    fontSize: 28,
    fontWeight: '800',
    marginTop: 6,
    color: '#F1FFF3',
  },
  description: {fontSize: 12, marginTop: 5, color: '#B2D7C6'},
  conceptNote: {
    marginTop: 10,
    fontSize: 9,
    fontWeight: '700',
    letterSpacing: 0.7,
    color: '#83BB9F',
  },
  scrollHintWrap: {alignItems: 'center', paddingBottom: 12},
  scrollHint: {
    color: '#B0D9C5',
    fontSize: 9,
    fontWeight: '800',
    letterSpacing: 0.8,
    backgroundColor: 'rgba(5, 26, 23, 0.68)',
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderWidth: 1,
    borderColor: 'rgba(124, 237, 179, 0.26)',
    borderRadius: 20,
    overflow: 'hidden',
  },
  insightsStart: {marginTop: 22},
  headingRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 8,
    marginBottom: 13,
  },
  sectionHeading: {fontSize: 18, fontWeight: '700', flexShrink: 1},
  meta: {fontSize: 9, fontWeight: '700', letterSpacing: 0.6},
});
