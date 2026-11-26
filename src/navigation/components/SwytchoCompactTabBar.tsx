import React, {useEffect, useRef, useState} from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  View,
  useWindowDimensions,
} from 'react-native';
import type {BottomTabBarProps} from '@react-navigation/bottom-tabs';
import {Bell, House, Plus} from 'lucide-react-native';
import Svg, {Path} from 'react-native-svg';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {useDayNightTheme} from '../../theme/DayNightTheme';
import ExpandableNavSheet, {
  type NavPanel,
  type NavSheetRoute,
} from './ExpandableNavSheet';
import {activeAlertCount} from '../data/navigationDemoNotifications';

type DockPosition = 'home' | 'more' | 'notifications';

const SIDE_WIDTH = 82;
const DOCK_PADDING = 15;
// User-selected compact dimensions.
const DOCK_HEIGHT = 64;
const FLOATING_TOP = 5;
const SIDE_HEIGHT = 52;
const MARKER_WIDTH = 20;
const SIDE_BOTTOM_GAP = 6;
const NOTCH_CLEARANCE = 7;
const MIN_SPACE_BELOW_NOTCH = 10;
const MORE_BUTTON_SIZE = 58;
const MORE_AREA_WIDTH = 80;
const DOCK_HORIZONTAL_MARGIN = 10;

/**
 * The old 54% offset caused the + and its notch to sit to the RIGHT of
 * the true midpoint between Home and Notifications. This is the measured
 * physical center of the dock, shared by both elements.
 */
function moreCenterForWidth(width: number): number {
  return width / 2;
}

/**
 * A deeper, perfectly symmetric U-shaped cradle around the floating +.
 * Its bottom follows the button after FLOATING_TOP moves downward.
 * Both the button and this SVG use moreCenterX, so they stay aligned.
 */
function makeCurvedDockPath(
  width: number,
  height: number,
  center: number,
): string {
  const corner = 22;
  const buttonBottom = FLOATING_TOP + MORE_BUTTON_SIZE;
  const notchDepth = buttonBottom + NOTCH_CLEARANCE; // Clearance below the + button.
  const shoulder = 76;

  return [
    `M ${corner} 0`,
    `H ${center - shoulder}`,
    // Rounded transition down from the straight upper edge.
    `C ${center - 55} 0, ${center - 49} 5, ${center - 43} 23`,
    // Deep U; level tangent at the center makes the notch symmetric.
    `C ${center - 35} ${notchDepth - 13}, ${center - 18} ${notchDepth}, ${center} ${notchDepth}`,
    `C ${center + 18} ${notchDepth}, ${center + 35} ${notchDepth - 13}, ${center + 43} 23`,
    `C ${center + 49} 5, ${center + 55} 0, ${center + shoulder} 0`,
    `H ${width - corner}`,
    `Q ${width} 0, ${width} ${corner}`,
    `V ${height - corner}`,
    `Q ${width} ${height}, ${width - corner} ${height}`,
    `H ${corner}`,
    `Q 0 ${height}, 0 ${height - corner}`,
    `V ${corner}`,
    `Q 0 0, ${corner} 0`,
    'Z',
  ].join(' ');
}

export default function SwytchoCompactTabBar({
  state,
  navigation,
}: BottomTabBarProps) {
  const {colors, mode} = useDayNightTheme();
  const insets = useSafeAreaInsets();
  const {width: screenWidth} = useWindowDimensions();
  const [panel, setPanel] = useState<NavPanel | null>(null);
  const [dockWidth, setDockWidth] = useState(
    Math.max(0, screenWidth - DOCK_HORIZONTAL_MARGIN * 2),
  );

  const activeX = useRef(new Animated.Value(DOCK_PADDING)).current;
  const activeY = useRef(new Animated.Value(0)).current;

  const bottomInset = Math.max(insets.bottom, 0);
  // With FLOATING_TOP=5 and a 58dp button, the button ends at y=63.
  // A 7dp recess gap needs y=70: larger than the 64dp nominal dock.
  // Preserve the compact side-button layout while reserving enough
  // actual SVG/dock height for the recess and Android system inset.
  const notchDepth = FLOATING_TOP + MORE_BUTTON_SIZE + NOTCH_CLEARANCE;
  const dockHeight = Math.max(
    DOCK_HEIGHT + bottomInset,
    notchDepth + MIN_SPACE_BELOW_NOTCH,
  );
  const sideTop = Math.max(0, DOCK_HEIGHT - SIDE_HEIGHT - SIDE_BOTTOM_GAP);
  const sideBottomPadding = dockHeight - sideTop - SIDE_HEIGHT;
  const moreCenterX = moreCenterForWidth(dockWidth);
  const night = mode === 'night';
  const routeName = state.routes[state.index]?.name;
  const homeActive = routeName === 'Home';

  const activeSheetRoute: NavSheetRoute | null =
    routeName === 'GridMap' ||
    routeName === 'Energy' ||
    routeName === 'Facilities' ||
    routeName === 'More'
      ? routeName
      : null;

  const selectedPosition: DockPosition =
    panel === 'notifications'
      ? 'notifications'
      : panel === 'more' || !homeActive
        ? 'more'
        : 'home';

  useEffect(() => {
    if (dockWidth <= 0) {
      return;
    }

    // A small animated underline replaces the large green selected box.
    const targetX =
      selectedPosition === 'home'
        ? DOCK_PADDING + (SIDE_WIDTH - MARKER_WIDTH) / 2
        : selectedPosition === 'notifications'
          ? dockWidth - DOCK_PADDING - (SIDE_WIDTH + MARKER_WIDTH) / 2
          : moreCenterX - MARKER_WIDTH / 2;
    const targetY =
      selectedPosition === 'more'
        ? FLOATING_TOP - 8 // Marker rises over the + button.
        : sideTop + SIDE_HEIGHT - 4;

    Animated.parallel([
      Animated.spring(activeX, {
        toValue: targetX,
        damping: 20,
        stiffness: 185,
        mass: 0.85,
        useNativeDriver: true,
      }),
      Animated.spring(activeY, {
        toValue: targetY,
        damping: 20,
        stiffness: 185,
        mass: 0.85,
        useNativeDriver: true,
      }),
    ]).start();
  }, [activeX, activeY, dockWidth, moreCenterX, selectedPosition, sideTop]);

  const openTab = (name: string) => {
    const target = state.routes.find(route => route.name === name);
    if (!target) {
      return;
    }

    const event = navigation.emit({
      type: 'tabPress',
      target: target.key,
      canPreventDefault: true,
    });

    if (!event.defaultPrevented) {
      navigation.navigate(target.name, target.params);
    }
  };

  const goHome = () => {
    setPanel(null);
    openTab('Home');
  };

  const navigateFromSheet = (route: NavSheetRoute) => {
    setPanel(null);
    openTab(route);
  };

  const togglePanel = (next: NavPanel) => {
    setPanel(current => (current === next ? null : next));
  };

  const moreBackground = night ? '#77E4B6' : '#376C50';
  const moreForeground = night ? '#103127' : '#FFFFFF';
  const indicatorColor = night ? '#77E4B6' : '#376C50';
  const homeColor = selectedPosition === 'home' ? indicatorColor : colors.text;
  const bellColor = selectedPosition === 'notifications' ? indicatorColor : colors.text;

  // The same dock is displayed in the app and above the open navigation modal.
  // Both copies share panel state and the animated selection indicator.
  const renderDock = () => (
    <View style={styles.outer}>
      <View
        onLayout={event => {
          const width = event.nativeEvent.layout.width;
          if (width !== dockWidth) {
            setDockWidth(width);
          }
        }}
        style={[
          styles.dock,
          {height: dockHeight, paddingBottom: sideBottomPadding},
        ]}>
        {/* Custom background with the recess centered under the + button. */}
        {dockWidth > 0 && (
          <Svg
            width={dockWidth}
            height={dockHeight}
            pointerEvents="none"
            style={styles.dockShape}>
            <Path
              d={makeCurvedDockPath(dockWidth, dockHeight, moreCenterX)}
              fill={colors.tabBar}
              stroke={colors.border}
              strokeWidth={1}
              strokeLinejoin="round"
            />
          </Svg>
        )}

        {/* Small sliding marker: no large selected rectangles. */}
        {dockWidth > 0 && (
          <Animated.View
            pointerEvents="none"
            style={[
              styles.activeMarker,
              {
                backgroundColor: indicatorColor,
                transform: [{translateX: activeX}, {translateY: activeY}],
              },
            ]}
          />
        )}

        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Go to Home"
          accessibilityState={{selected: selectedPosition === 'home'}}
          onPress={goHome}
          style={styles.sideButton}>
          <House size={23} strokeWidth={2} color={homeColor} />
        </Pressable>

        {/* The + button uses the exact SAME X coordinate as the cutout. */}
        <View style={[styles.centerArea, {left: moreCenterX - MORE_AREA_WIDTH / 2}]}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open More menu"
            accessibilityState={{expanded: panel === 'more'}}
            onPress={() => togglePanel('more')}
            style={[
              styles.moreButton,
              {
                backgroundColor: moreBackground,
                borderColor: selectedPosition === 'more'
                  ? indicatorColor
                  : colors.border,
                borderWidth: selectedPosition === 'more' ? 2 : 1,
              },
            ]}>
            <Plus size={29} strokeWidth={2.3} color={moreForeground} />
          </Pressable>
        </View>

        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open Notifications, ${activeAlertCount} active alerts`}
          accessibilityState={{expanded: panel === 'notifications'}}
          onPress={() => togglePanel('notifications')}
          style={styles.sideButton}>
          <Bell size={23} strokeWidth={2} color={bellColor} />
          {activeAlertCount > 0 && (
            <View style={[styles.alertDot, {borderColor: colors.tabBar}]} />
          )}
        </Pressable>
      </View>
    </View>
  );

  return (
    <>
      {renderDock()}
      <ExpandableNavSheet
        panel={panel}
        activeRoute={activeSheetRoute}
        onClose={() => setPanel(null)}
        onNavigate={navigateFromSheet}
        dock={renderDock()}
      />
    </>
  );
}

const styles = StyleSheet.create({
  outer: {
    paddingHorizontal: DOCK_HORIZONTAL_MARGIN,
    paddingTop: 22, // Space for the + button to float above the curved dock.
    backgroundColor: 'transparent',
  },
  dock: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
    paddingHorizontal: DOCK_PADDING,
    overflow: 'visible',
  },
  dockShape: {
    position: 'absolute',
    left: 0,
    top: 0,
  },
  activeMarker: {
    position: 'absolute',
    left: 0,
    top: 0,
    width: MARKER_WIDTH,
    height: 4,
    borderRadius: 2,
    zIndex: 4,
  },
  alertDot: {
    position: 'absolute',
    right: 22,
    top: 7,
    width: 11,
    height: 11,
    borderRadius: 6,
    borderWidth: 2,
    backgroundColor: '#F26F77',
    zIndex: 5,
  },
  sideButton: {
    width: SIDE_WIDTH,
    height: SIDE_HEIGHT,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  centerArea: {
    position: 'absolute',
    top: FLOATING_TOP,
    width: MORE_AREA_WIDTH,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 3,
  },
  moreButton: {
    width: MORE_BUTTON_SIZE,
    height: MORE_BUTTON_SIZE,
    borderRadius: MORE_BUTTON_SIZE / 2,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 9,
  },
});
