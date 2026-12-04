import React, {useCallback, useRef, useState} from 'react';
import {useFocusEffect} from '@react-navigation/native';
import {
  Animated,
  BackHandler,
  FlatList,
  Platform,
  StyleSheet,
  Text,
  ToastAndroid,
  View,
  useWindowDimensions,
  type LayoutChangeEvent,
  type ListRenderItemInfo,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';

import {useDayNightTheme} from '../../../theme/DayNightTheme';
import BuildingGlassOverlay from '../components/BuildingGlassOverlay';
import HeroEnergyCard from '../components/HeroEnergyCard';
import HousePreviewSection from '../components/HousePreviewSection';
import SolarAndEVSection from '../components/SolarAndEVSection';
import UsageInsightsCard from '../components/UsageInsightsCard';

type HomeRow = 'native-house' | 'hero' | 'solar-ev' | 'usage';

// Only the native Google Filament house is mounted.
// The existing dashboard sections stay in their original relative order.
const HOME_ROWS: HomeRow[] = ['native-house', 'hero', 'solar-ev', 'usage'];

export default function HomeScreen() {
  const {colors} = useDayNightTheme();
  const insets = useSafeAreaInsets();
  const {height} = useWindowDimensions();
  const [viewportHeight, setViewportHeight] = useState(height);
  const [contentHeight, setContentHeight] = useState(0);

  const listRef = useRef<FlatList<HomeRow>>(null);
  const scrollY = useRef(new Animated.Value(0)).current;
  const exitArmedRef = useRef(false);
  const hasFocusedOnceRef = useRef(false);

  // Preserve the existing Android Back -> top -> exit behavior.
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

  // The old full-screen GLB background is gone, so use a compact heading
  // instead of leaving an empty 3D touch area above the dashboard.
  const headerHeight = Math.max(132, Math.min(170, viewportHeight * 0.22));
  const glassTop = insets.top + 12 + headerHeight - 13;
  const glassHeight = Math.max(
    viewportHeight * 2,
    contentHeight > 0 ? contentHeight - glassTop + 28 : 0,
  );

  const renderItem = useCallback(
    ({item}: ListRenderItemInfo<HomeRow>) => {
      switch (item) {
        case 'native-house':
          return <HousePreviewSection />;
        case 'hero':
          return <HeroEnergyCard />;
        case 'solar-ev':
          return <SolarAndEVSection />;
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
      {/* Preserve the shared glass effect behind the dashboard sections. */}
      <BuildingGlassOverlay
        scrollY={scrollY}
        top={glassTop}
        height={glassHeight}
      />

      {/* One list owns vertical scrolling. Native camera gestures live inside
          HousePreviewSection / NativeHouseRenderer, not in HomeScreen. */}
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
          <View style={[styles.header, {height: headerHeight}]}>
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
                EXPLORE YOUR BUILDING · SWIPE UP FOR ENERGY ANALYTICS ↑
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
  list: {flex: 1, backgroundColor: 'transparent'},
  content: {paddingHorizontal: 16, paddingBottom: 190},
  header: {justifyContent: 'space-between'},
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
